import type { TournamentState } from '../../domain/tournament/types';
import { changedDescription, type TournamentDescription } from '../tournaments/tournament-summary';
import type { PatchTransport } from './sync-transport';
import {
  carriesScores,
  holds,
  layOver,
  mergeRemote,
  PendingEdits,
  readStored,
  type GivenUp,
  type PendingEdit,
  type Redo,
} from './pending-edits';
import { PushRetry } from './push-retry';
import {
  backToStart,
  carriedPaths,
  coversStored,
  includesPath,
  replacedSince,
  setBackSince,
  SetBacks,
  tellReplaced,
} from './set-backs';
import { StampHistory } from './stamp-history';
import { buildTournamentPatch, withoutServerOwned, withWritten, writtenPaths } from './tournament-patch';
import type { PatchOutcome, PatchStamp } from './tournament-write.shared';
import { kindsOf, knownStamps, newWriteId, writtenStamps } from './write-kinds';

export {
  FIREBASE_EMPTY_ARRAY_SENTINEL_KEY,
  FIREBASE_EMPTY_OBJECT_SENTINEL_KEY,
  FIREBASE_NULL_SENTINEL_KEY,
  marshalForFirebase,
  unmarshalFromFirebase,
} from './firebase-marshal';

export interface SyncTransport extends Pick<PatchTransport<Record<string, unknown>>, 'subscribe'> {
  /** Applies a multi-path update (see `buildTournamentPatch`) to the stored tournament, unless it is stale. */
  update(
    tournamentId: string,
    patch: Record<string, unknown>,
    stamp: PatchStamp,
    summary?: Partial<TournamentDescription>,
  ): Promise<PatchOutcome>;
}

export type SyncMode = 'writer' | 'viewer';
export type SyncStatus =
  | { kind: 'idle' }
  | { kind: 'unavailable' }
  | { kind: 'connecting' }
  | { kind: 'waiting' }
  | { kind: 'active' }
  | { kind: 'error'; message: string }
  | { kind: 'stale' };

/**
 * One write of this tab as it was sent: the pending changes it carried, and what it wrote. A Start or back to draft
 * call lists no paths: only its stamp tells that it was stored.
 */
interface SentWrite {
  id: string;
  edits: PendingEdit[];
  paths: string[];
  state: TournamentState;
  /** The stamp values seen when it was sent: those of the stamps it sets are gone once it is saved. */
  known: string[];
  /** Its send ended in an error: it may have been stored all the same. */
  failed?: boolean;
  builtOn: TournamentState | null;
  /** A snapshot held its values before its answer, without its stamp. */
  heard?: boolean;
}

/** A Start or back to draft call: it lists no paths. */
const isStatusCall = (write: SentWrite) => write.paths.length === 0;

/**
 * Whether what `stored` has of a patch is this tab's: every stamp the patch sets still holds its id. A patch that
 * stamps nothing has nothing to tell by but what it wrote.
 */
function isProvenOurs(write: SentWrite, stored: TournamentState): boolean {
  const stamps = writtenStamps(kindsOf(Object.fromEntries(write.paths.map((path) => [path, true]))));
  if (!stamps.length) return holds(stored, write.state, write.paths);
  return stamps.every((stamp) => stored.revision?.[stamp] === write.id);
}

/**
 * The paths of `writes` that `stored` proves are this tab's, and those they may have stored: a write that has not failed
 * counts too, `justSaved` among them.
 */
function writtenByThisTab(writes: readonly SentWrite[], stored: TournamentState, justSaved?: SentWrite) {
  const proven = writes.filter((write) => !isStatusCall(write) && isProvenOurs(write, stored));
  const carried = [...writes, ...(justSaved ? [justSaved] : [])]
    .filter((write) => !write.failed || proven.includes(write))
    .flatMap(carriedPaths);
  return { proven: proven.flatMap((write) => write.paths), carried };
}

/** `not-sent`: there was nothing to send, or nothing could be sent yet. */
type PushResult = PatchOutcome['status'] | 'not-sent' | 'failed';

/** How long a flush waits for the snapshot that a stale patch has to be worked out from again. */
const SNAPSHOT_WAIT_MS = 3000;
const STALE_MESSAGE = 'Not saved yet: the tournament changed at the same moment.';

/** The state a saved write leaves stored, with the stamps it makes known. */
function savedState(sent: SentWrite, base: TournamentState, patch: Record<string, unknown>): TournamentState {
  const revision = { ...base.revision };
  for (const stamp of knownStamps(kindsOf(patch))) revision[stamp] = sent.id;
  return { ...sent.state, revision };
}

export interface SyncCoordinatorOptions {
  transport: SyncTransport | null;
  onRemote(state: TournamentState): void;
  onStatus(status: SyncStatus): void;
  delayMs?: number;
  /** The tournament-list fields to keep in step with the state; the changed ones go with each patch. */
  describe?(state: TournamentState): Partial<TournamentDescription>;
  /** Changes made here that a newer tournament would not take; `state` is the one now shown. */
  onGivenUp?(report: GivenUpReport): void;
}

export interface GivenUpReport extends GivenUp {
  state: TournamentState;
}

export class SyncCoordinator {
  private readonly transport: SyncTransport | null;
  private readonly onRemote: (state: TournamentState) => void;
  private readonly onStatus: (status: SyncStatus) => void;
  private readonly delayMs: number;
  private readonly describe: ((state: TournamentState) => Partial<TournamentDescription>) | undefined;
  private readonly onGivenUp: ((report: GivenUpReport) => void) | undefined;
  private current: TournamentState;
  private mode: SyncMode = 'writer';
  private tournamentId: string | null = null;
  /** The state last known to be stored in Firebase; `null` while nothing is known to be stored there. */
  private base: TournamentState | null = null;
  /** What `base` was before the newest snapshot replaced it. */
  private previousBase: TournamentState | null = null;
  private remoteReceivedSincePush = false;
  private readonly pending = new PendingEdits();
  /**
   * The writes a snapshot may still prove stored: the patch in flight, a Start or back to draft call, and those that
   * failed, which may have been stored all the same.
   */
  private unconfirmed: SentWrite[] = [];
  private readonly setBacks = new SetBacks();
  /** Whether the status shows a send that failed. */
  private sendFailed = false;
  /** The ids of the writes sent for this tournament: a stamp holding one was set from here. */
  private readonly ownIds = new Set<string>();
  private history = new StampHistory();
  private readonly snapshotWaiters = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private pushInFlight = false;
  /** Settles when the push in flight has; null while nothing is being sent. */
  private inFlight: Promise<void> | null = null;
  private readonly retry = new PushRetry();

  constructor(initial: TournamentState, options: SyncCoordinatorOptions) {
    this.current = initial;
    this.transport = options.transport;
    this.onRemote = options.onRemote;
    this.onStatus = options.onStatus;
    this.delayMs = options.delayMs ?? 400;
    this.describe = options.describe;
    this.onGivenUp = options.onGivenUp;
  }

  configure(mode: SyncMode, tournamentId: string | null): void {
    this.retry.reset();
    const subscriptionChanged = mode !== this.mode || tournamentId !== this.tournamentId;
    this.mode = mode;
    this.tournamentId = tournamentId;
    if (!subscriptionChanged) return;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.base = null;
    this.previousBase = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // Edits still waiting belong to the tournament left behind.
    this.pending.clear();
    this.unconfirmed = [];
    this.setBacks.clear();
    this.sendFailed = false;
    this.ownIds.clear();
    this.history = new StampHistory();
    if (!tournamentId) {
      this.onStatus({ kind: 'idle' });
      return;
    }
    if (!this.transport) {
      this.onStatus({ kind: 'unavailable' });
      return;
    }
    this.onStatus({ kind: 'connecting' });
    this.unsubscribe = this.transport.subscribe(
      tournamentId,
      (payload) => this.receive(payload),
      (error) => {
        if (this.mode === 'viewer') this.onStatus({ kind: 'stale' });
        else
          this.onStatus({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      },
    );
  }

  /** The state last known to be stored in Firebase; `null` until the first snapshot has arrived. */
  storedState(): TournamentState | null {
    return this.base;
  }

  /** What was stored before the newest snapshot: what a box now leaving the screen was drawn from. */
  storedBefore(): TournamentState | null {
    return this.previousBase;
  }

  /**
   * Sends what is waiting now instead of after the debounce, e.g. before leaving the tournament or signing in again.
   * A push already in flight is waited for first, and what was typed during a send is sent after it, until nothing
   * is left. A send that fails ends the wait: it leaves its edits for the retry, and typing never keeps it going. A
   * stale one is sent again once the newer tournament has arrived, and counts as failed if it does not.
   */
  async flush(): Promise<void> {
    this.retry.reset();
    for (;;) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.inFlight) {
        await this.inFlight;
        continue;
      }
      // A push that failed leaves no timer behind, but its edits are still unsent: `push` finds them in the diff.
      const result = await this.push();
      if (result === 'saved') continue;
      if (result !== 'stale') return;
      if (!(await this.nextSnapshot())) return this.fail(STALE_MESSAGE);
    }
  }

  setCurrent(state: TournamentState): void {
    this.current = state;
  }

  /**
   * The id for a write another server call makes for this tab (Start, back to draft) towards `next`, so that its
   * stamps count as this tab's own. That call carries every change still waiting: call `saved` once it has stored it.
   */
  ownWrite(next: TournamentState): { writeId: string; saved(): void } {
    const { base, history } = this;
    const sent = this.startWrite([], next);
    const saved = () => {
      // Another tournament is open by now.
      if (history !== this.history) return;
      history.replace(sent.known, writtenStamps(['draw']), sent.id);
      this.forget([sent], sent.edits);
      // Nothing the call wrote may go out again, over what others write after it.
      if (this.base === base) this.base = base && withWritten(base, next);
      else if (this.base) this.adopt(this.base);
    };
    return { writeId: sent.id, saved };
  }

  /** `redo` is the change itself when the screen gave a function, to run again on a newer tournament. */
  updateLocal(previous: TournamentState, next: TournamentState, redo?: Redo): void {
    this.retry.reset();
    this.current = next;
    this.setBacks.forgetChanged(previous, next);
    this.pending.record(previous, next, redo);
    this.schedulePush();
  }

  schedulePush(): void {
    if (this.mode === 'viewer' || !this.transport || !this.tournamentId) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.push(), this.delayMs);
  }

  /** After a failed push: try again after the next delay of the schedule, unless an edit already has a push waiting. */
  private scheduleRetry(): void {
    if (this.timer) return;
    const delay = this.retry.next();
    if (delay !== null) this.timer = setTimeout(() => void this.push(), delay);
  }

  private async push(): Promise<PushResult> {
    let settleInFlight: () => void = () => {};
    this.timer = null;
    if (this.mode === 'viewer' || !this.transport || !this.tournamentId) return 'not-sent';
    // Every tournament exists in Firebase before it is edited, so nothing is sent until its first snapshot has
    // arrived: the edits made meanwhile stay pending and go out as a patch afterwards.
    const base = this.base;
    if (!base) return 'not-sent';
    if (this.pushInFlight) {
      // A previous push (e.g. a slow or hung write) is still settling — coalesce
      // instead of firing another concurrent request on top of it, so a stalled
      // sync backend can never accumulate an unbounded backlog of open writes.
      this.schedulePush();
      return 'not-sent';
    }
    // What another admin saved under a change since taken back is shown again, instead of replaced.
    if (coversStored(this.pending.all(), base, this.current)) this.adopt(base);
    const stateAtPush = JSON.parse(JSON.stringify(this.current)) as TournamentState;
    const patch = this.patchFor(base, stateAtPush);
    if (!patch) return this.nothingToSend(base, stateAtPush);
    this.noteSetBacks(base, stateAtPush);
    const sent = this.startWrite(Object.keys(patch), stateAtPush);
    const tournamentId = this.tournamentId;
    this.setBacks.sending(sent.id, sent.paths);
    this.pushInFlight = true;
    this.inFlight = new Promise<void>((resolve) => (settleInFlight = resolve));
    this.remoteReceivedSincePush = false;
    try {
      const summary = this.describe
        ? changedDescription(this.describe(base), this.describe(stateAtPush))
        : {};
      // A failed write may still be sent again here, over a score saved since that has not arrived yet.
      const afterFailed = this.unconfirmed.some((write) => write.failed);
      const stamp = { writeId: sent.id, builtOn: base.revision ?? {}, ...(afterFailed && { afterFailed }) };
      const outcome = Object.keys(summary).length
        ? await this.transport.update(tournamentId, patch, stamp, summary)
        : await this.transport.update(tournamentId, patch, stamp);
      // An answer about the tournament left behind says nothing about the one now open.
      if (tournamentId !== this.tournamentId) return 'not-sent';
      if (outcome.status === 'stale') this.sendAgainLater(sent);
      else this.confirm(sent, base, patch);
      return outcome.status;
    } catch (error) {
      sent.failed = true;
      if (this.unconfirmed.includes(sent)) this.readAgain();
      this.fail(error instanceof Error ? error.message : String(error));
      return 'failed';
    } finally {
      this.pushInFlight = false;
      this.inFlight = null;
      settleInFlight();
    }
  }

  /** A snapshot that arrived during a send that failed or was refused was read as if it might be stored: read again. */
  private readAgain(): void {
    if (!this.remoteReceivedSincePush || !this.base) return;
    // The send is over: what was changed back during it is judged as after any failed one.
    this.pushInFlight = false;
    this.adopt(this.base);
  }

  /**
   * Nothing differs from what Firebase is known to hold. While a failed patch may have been stored all the same, what
   * was set back since is kept until the next snapshot tells (`settleLanded`); otherwise nothing is waiting any more.
   */
  private nothingToSend(base: TournamentState, now: TournamentState): 'not-sent' {
    if (this.unconfirmed.some((write) => !isStatusCall(write))) {
      this.noteSetBacks(base, now);
      return 'not-sent';
    }
    this.pending.clear();
    this.unconfirmed = [];
    if (this.sendFailed) this.showActive();
    return 'not-sent';
  }

  /**
   * The patch that turns `base` into `now`, without the writes that leave `base` as it is (an emptied box that never
   * held a score): such a write says nothing, and would remove what another admin saved meanwhile.
   */
  private patchFor(base: TournamentState, now: TournamentState): Record<string, unknown> | null {
    const patch = buildTournamentPatch(withoutServerOwned(base), withoutServerOwned(now));
    if (!patch) return null;
    for (const path of writtenPaths(patch)) if (holds(base, now, [path])) delete patch[path];
    return writtenPaths(patch).length ? patch : null;
  }

  /** Remembers what was set back since a send failed; `now` is what the screen wants instead. */
  private noteSetBacks(base: TournamentState, now: TournamentState): void {
    const failed = this.unconfirmed.filter((write) => write.failed);
    this.setBacks.note(failed, this.pending.all(), base, now);
  }

  private startWrite(paths: string[], state: TournamentState): SentWrite {
    const sent = {
      id: newWriteId(),
      edits: this.pending.all(),
      paths,
      state,
      known: this.history.known(),
      builtOn: this.base,
    };
    this.unconfirmed.push(sent);
    this.ownIds.add(sent.id);
    return sent;
  }

  private confirm(sent: SentWrite, base: TournamentState, patch: Record<string, unknown>): void {
    // Whether a snapshot that carries the write has arrived: then it, or a later one, is what is stored.
    const seen = !this.unconfirmed.includes(sent) || sent.heard;
    this.forget([sent], sent.edits);
    // This patch covers the ones that failed before it. A status call still waiting stays: it may carry later changes.
    this.unconfirmed = this.unconfirmed.filter(isStatusCall);
    this.history.replace(sent.known, writtenStamps(kindsOf(patch)), sent.id);
    if (!this.remoteReceivedSincePush) this.base = savedState(sent, base, patch);
    // Every snapshot that arrived during the send was taken before the write: the write is laid over the last of them,
    // and nothing of it goes out again, over what others may have written since.
    else if (!seen && this.base) {
      const laidOver = layOver(this.base, writtenPaths(patch), sent.state);
      this.showOwnWrite(savedState({ ...sent, state: laidOver }, this.base, patch), sent);
    }
    // Only now: what was just laid over is no snapshot to judge a set-back on.
    this.setBacks.saved(sent.id);
    // The changes kept in case it failed are not applied over what arrived since.
    if (sent.heard && this.base) this.adopt(this.base, this.current, sent);
    this.retry.reset();
    this.showActive();
  }

  /** Forgets `edits`, which `writes` (oldest first) stored: what is still waiting starts from what they wrote. */
  private forget(writes: readonly SentWrite[], edits: readonly PendingEdit[]): void {
    const wrote = writes.flatMap(carriedPaths);
    this.pending.drop(edits, (path) => includesPath(wrote, path));
    for (const write of writes) {
      const sent = carriedPaths(write);
      this.pending.startFrom(write.state, (path) => includesPath(sent, path), write.edits);
    }
  }

  private showActive(): void {
    this.sendFailed = false;
    this.onStatus({ kind: 'active' });
  }

  /** A stale patch stored nothing and is no error: it goes out again once built on the newer tournament. */
  private sendAgainLater(sent: SentWrite): void {
    this.unconfirmed = this.unconfirmed.filter((write) => write !== sent);
    if (!this.remoteReceivedSincePush) return this.scheduleRetry();
    this.readAgain();
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.push(), 0);
  }

  private fail(message: string): void {
    this.sendFailed = true;
    this.onStatus({ kind: 'error', message });
    this.scheduleRetry();
  }

  /** True once a snapshot newer than the last push has arrived; false when none does in time. */
  private nextSnapshot(): Promise<boolean> {
    if (this.remoteReceivedSincePush) return Promise.resolve(true);
    return new Promise((resolve) => {
      const settle = (arrived: boolean) => {
        clearTimeout(timeout);
        this.snapshotWaiters.delete(onSnapshot);
        resolve(arrived);
      };
      const onSnapshot = () => settle(true);
      const timeout = setTimeout(() => settle(false), SNAPSHOT_WAIT_MS);
      this.snapshotWaiters.add(onSnapshot);
    });
  }

  private receive(payload: unknown): void {
    this.retry.reset();
    if (!payload) {
      this.base = null;
      this.onStatus({ kind: 'waiting' });
      return;
    }
    const stored = readStored(payload);
    // A snapshot older than a write already saved is passed over: the one with that write is on its way.
    if (!stored || this.history.isOutdated(stored.revision)) return;
    this.history.see(stored.revision);
    this.adopt(stored);
    this.remoteReceivedSincePush = true;
    this.showActive();
    // Edits made before this first snapshot arrived can go out now.
    this.schedulePush();
    [...this.snapshotWaiters].forEach((onSnapshot) => onSnapshot());
  }

  /**
   * Takes `stored` as what is stored: the pending changes are applied to it again, and the result is shown. What was
   * set back is judged on `screen`, what the admin saw last; `justSaved` is a write `stored` has already.
   */
  private adopt(stored: TournamentState, screen = this.current, justSaved?: SentWrite): void {
    const rebased = this.mode === 'writer' ? this.rebase(stored, screen, justSaved) : null;
    const next = rebased?.state ?? mergeRemote(this.current, stored);
    this.previousBase = this.base;
    this.base = stored;
    this.current = next;
    this.onRemote(next);
    if (rebased && (rebased.lateScores.length || rebased.changeDropped)) this.onGivenUp?.(rebased);
  }

  /** Replaces what an older snapshot put on the screen: nothing of the screen's own state is kept under `saved`. */
  private showOwnWrite(saved: TournamentState, sent: SentWrite): void {
    const screen = this.current;
    this.current = saved;
    this.adopt(saved, screen, sent);
  }

  private rebase(stored: TournamentState, screen: TournamentState, justSaved?: SentWrite) {
    const { judged, isSetBack, isReplaced } = this.settleLanded(stored, screen, justSaved);
    const { current, base, ownIds } = this;
    const rebased = this.pending.rebase(current, stored, base, ownIds, isSetBack, isReplaced);
    return {
      state: rebased.state,
      lateScores: [...judged.lateScores, ...rebased.lateScores],
      changeDropped: judged.changeDropped || rebased.changeDropped,
    };
  }

  /**
   * A write whose answer is not in yet was stored when `stored` carries its stamp, or, for a patch that stamps nothing,
   * everything it wrote: its changes must not be applied a second time.
   *
   * What was set back cancels out, unless a write on its way or proven this tab's sent it: applied again, a change and
   * the change back would write the old value over what another admin stored meanwhile. So does what a failed write
   * wanted where another admin has saved since. Returns which paths those are, and the values to tell about.
   */
  private settleLanded(stored: TournamentState, screen: TournamentState, justSaved?: SentWrite) {
    // A patch in flight may carry the value again: what was set back then goes out after it.
    if (this.base && !this.pushInFlight) this.noteSetBacks(this.base, screen);
    const stamps = new Set(Object.values(stored.revision ?? {}));
    const landed = this.unconfirmed.filter(
      (write) => stamps.has(write.id) || (write.paths.length > 0 && holds(stored, write.state, write.paths)),
    );
    const { proven, carried } = writtenByThisTab(this.unconfirmed, stored, justSaved);
    // Both read while every change is still there, and `base` is what was stored before this snapshot.
    const replaced = this.replacedByOthers(stored, screen, { landed, carried, justSaved });
    const isTakenBack = this.base
      ? setBackSince(carried, this.base, screen, backToStart(this.pending.all(), screen))
      : () => false;
    this.forgetLanded(landed, stamps);
    const judged = this.setBacks.judge(stored, new Set(landed.map((write) => write.id)), (path) =>
      includesPath(proven, path),
    );
    const told = tellReplaced(replaced, screen);
    const isReplaced = (path: string) => replaced.some((value) => value.path === path);
    return {
      judged: {
        lateScores: [...judged.lateScores, ...told.lateScores],
        changeDropped: judged.changeDropped || told.changeDropped,
      },
      isReplaced,
      isSetBack: (path: string) => isReplaced(path) || isTakenBack(path),
    };
  }

  /** What a failed write wanted where another admin has saved a different value since. */
  private replacedByOthers(
    stored: TournamentState,
    screen: TournamentState,
    known: { landed: readonly SentWrite[]; carried: readonly string[]; justSaved?: SentWrite },
  ) {
    const { landed, carried, justSaved } = known;
    if (!this.base) return [];
    const failed = this.unconfirmed.filter((write) => write.failed && !landed.includes(write));
    const ours = [...this.unconfirmed, ...(justSaved ? [justSaved] : [])];
    return replacedSince(failed, { base: this.base, now: screen, stored, ours, carried });
  }

  /**
   * Forgets the writes `stored` has, and their changes. A score still on its way that only its value points to may be
   * another admin's: the write keeps it until the answer, to be judged if the send fails.
   */
  private forgetLanded(landed: readonly SentWrite[], stamps: ReadonlySet<string>): void {
    const awaited = landed.filter(
      (write) => !write.failed && !stamps.has(write.id) && write.edits.some(carriesScores),
    );
    const stored = landed.flatMap((write) =>
      awaited.includes(write) ? write.edits.filter((edit) => !carriesScores(edit)) : write.edits,
    );
    this.forget(landed, stored);
    awaited.forEach((write) => (write.heard = true));
    this.unconfirmed = this.unconfirmed.filter((write) => !landed.includes(write) || awaited.includes(write));
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }
}
