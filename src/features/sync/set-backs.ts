import type { TournamentState } from '../../domain/tournament/types';
import {
  holds,
  judgedPaths,
  layOver,
  oldestChanges,
  type GivenUp,
  type LostScore,
  type PendingEdit,
} from './pending-edits';
import { lossOf, renamedFinalist, seatOfPath } from './score-seats';
import { kindsOf } from './write-kinds';

/** A write that failed: what it carried, and may have stored all the same. */
export interface FailedWrite {
  paths: readonly string[];
  state: TournamentState;
  edits: readonly PendingEdit[];
  /** What was stored when it was sent; null when nothing was known to be. */
  builtOn: TournamentState | null;
}

/** A value another admin saved under one a failed write wanted; `sent` is what that write carried. */
interface Replaced {
  path: string;
  sent: TournamentState;
}

/** A value a failed write sent and that was set back since. */
interface SetBack {
  path: string;
  /** The states that hold the value that was sent and the one wanted instead. */
  sent: TournamentState;
  wanted: TournamentState;
  /** The patches sent since, and whether one of them was answered as saved. */
  later: Set<string>;
  saved: boolean;
}

const overlaps = (first: string, second: string) =>
  first === second || first.startsWith(`${second}/`) || second.startsWith(`${first}/`);

/** Whether one of `paths` is `path`, or holds it, or is held by it. */
export const includesPath = (paths: readonly string[], path: string) =>
  paths.some((other) => overlaps(other, path));

/** A path of the draw: its stamp protects it, so a change back of it is applied like any other change. */
const isDrawPath = (path: string) => kindsOf({ [path]: true }).includes('draw');

/** A path that holds one value of its own: not one of the draw, nor a note, whose place in the list says nothing. */
const isOwnValue = (path: string) => !isDrawPath(path) && !path.startsWith('annotations');

/** The paths a write may store: a status call lists none, and carries the changes that were waiting. */
export const carriedPaths = (write: Pick<FailedWrite, 'paths' | 'edits'>) =>
  write.paths.length ? write.paths : write.edits.flatMap((edit) => edit.paths);

/**
 * Whether `now` holds at `path` what `base` does. A note is compared with its whole list: removing one empties the
 * last place of the list, where another note that is wanted was first written.
 */
function isBack(base: TournamentState, now: TournamentState, path: string): boolean {
  return holds(base, now, [path.startsWith('annotations/') ? 'annotations' : path]);
}

/**
 * Whether `now` holds at a path what it held before the first change still waiting for it. `base` may hold another
 * admin's value there by now, which that change covered on this screen and never stored.
 */
export function backToStart(
  pending: readonly PendingEdit[],
  now: TournamentState,
): (path: string) => boolean {
  // Worked out at once: applying the changes again moves what they started from.
  const back = [...oldestChanges(pending)]
    .filter(([path, oldest]) => isOwnValue(path) && holds(oldest.previous, now, [path]))
    .map(([path]) => path);
  return (path) => back.includes(path);
}

/** Whether a change was taken back although `base` holds something newer than what it started from. */
export function coversStored(
  pending: readonly PendingEdit[],
  base: TournamentState,
  now: TournamentState,
): boolean {
  const isBackToStart = backToStart(pending, now);
  return pending.some((edit) => edit.paths.some((path) => isBackToStart(path) && !holds(base, now, [path])));
}

/**
 * Which paths of the pending changes are set back: `now` holds there what `base` does, or what it held before them,
 * and no write that may have stored them (`carried`: the paths of those on their way or proven ours) sent them.
 * Applied to a newer tournament again, the change and the change back would write the old value over what another
 * admin stored meanwhile.
 */
export function setBackSince(
  carried: readonly string[],
  base: TournamentState,
  now: TournamentState,
  isBackToStart: (path: string) => boolean,
): (path: string) => boolean {
  return (path) =>
    !isDrawPath(path) && (isBack(base, now, path) || isBackToStart(path)) && !includesPath(carried, path);
}

/** A snapshot that arrives while failed writes wait to be judged, and what was known before it. */
interface Arrival {
  base: TournamentState;
  now: TournamentState;
  stored: TournamentState;
  /** Every write whose values may be this tab's doing, and the paths of those on their way or proven ours. */
  ours: readonly FailedWrite[];
  carried: readonly string[];
}

/** Whether `stored` holds at `path` what one of this tab's own sends carried. */
const isOwnSend = (ours: readonly FailedWrite[], stored: TournamentState, path: string) =>
  ours.some((other) => includesPath(carriedPaths(other), path) && holds(other.state, stored, [path]));

/** Whether another admin saved a different value at `path` since `write` was built, where `now` still wants its own. */
function isReplaced(write: FailedWrite, path: string, { base, now, stored, ours, carried }: Arrival) {
  const { builtOn, state } = write;
  if (!builtOn || includesPath(carried, path)) return false;
  // Nothing saved there since, or nothing wanted there any more: the change back is judged as one.
  if (holds(stored, builtOn, [path]) || holds(builtOn, now, [path]) || holds(base, now, [path])) return false;
  if (holds(stored, now, [path])) return false;
  if (isOwnSend(ours, stored, path)) return false;
  // A box that moved or closed is named as such, and a renamed finalist is followed.
  return !lossOf(path, state, stored) && !renamedFinalist(state, stored, path);
}

/**
 * The values the failed writes wanted where another admin has saved a different one since, perhaps after the write was
 * stored: sent again, it would replace a value nobody here has seen. A path is judged once for what it holds: the
 * write counts as built on that from now on, so what is entered after the notice goes out.
 */
export function replacedSince(failed: readonly FailedWrite[], arrival: Arrival): Replaced[] {
  const replaced = new Map<string, Replaced>();
  for (const write of failed) {
    const edited = write.edits.flatMap(judgedPaths).filter(isOwnValue);
    const paths = edited.filter(
      (path) => includesPath(write.paths, path) && isReplaced(write, path, arrival),
    );
    paths.forEach((path) => replaced.set(path, { path, sent: write.state }));
    if (paths.length) write.builtOn = layOver(write.builtOn!, paths, arrival.stored);
  }
  // What another of this tab's sends stored counts as built on: that send is forgotten by the next snapshot.
  for (const write of arrival.ours) {
    const others = arrival.ours.filter((other) => other !== write);
    const own = write.edits.flatMap(judgedPaths).filter((path) => isOwnSend(others, arrival.stored, path));
    if (write.builtOn) write.builtOn = layOver(write.builtOn, own, arrival.stored);
  }
  return [...replaced.values()];
}

/** A value that is not saved and stays another: a score is named, anything else is a dropped change. */
function tellNotSaved(
  path: string,
  sent: TournamentState,
  wanted: TournamentState,
  reason: LostScore['reason'],
  givenUp: GivenUp,
): void {
  const [map, key] = path.split('/');
  if (map !== 'scores' && map !== 'finalScores') {
    givenUp.changeDropped = true;
    return;
  }
  const value = wanted[map]?.[key];
  givenUp.lateScores.push({
    key,
    value: typeof value === 'number' ? value : null,
    reason,
    unit: null,
    ...seatOfPath(sent, path),
  });
}

/** What the screen, `wanted`, holds where another admin's value stays instead. */
export function tellReplaced(replaced: readonly Replaced[], wanted: TournamentState): GivenUp {
  const givenUp: GivenUp = { lateScores: [], changeDropped: false };
  replaced.forEach(({ path, sent }) => tellNotSaved(path, sent, wanted, 'replaced', givenUp));
  return givenUp;
}

/** The values set back after a failed write, each kept until a snapshot tells what became of the one sent. */
export class SetBacks {
  private readonly byPath = new Map<string, SetBack>();

  /** Notes what a failed write sent and `now` has set back to what `base` holds, or to what the box started with. */
  note(
    failed: readonly FailedWrite[],
    pending: readonly PendingEdit[],
    base: TournamentState,
    now: TournamentState,
  ): void {
    const isBackToStart = backToStart(pending, now);
    for (const write of failed) {
      const since = pending.filter((edit) => !write.edits.includes(edit)).flatMap((edit) => edit.paths);
      for (const path of write.paths) {
        if (holds(write.state, now, [path])) continue;
        if (!isBack(base, now, path) && !isBackToStart(path)) continue;
        if (!includesPath(since, path)) continue;
        const known = this.byPath.get(path) ?? { later: new Set<string>(), saved: false };
        this.byPath.set(path, { ...known, path, sent: write.state, wanted: now });
      }
    }
  }

  /** A patch is about to be sent: what it writes again is no longer waiting to be judged. */
  sending(id: string, paths: readonly string[]): void {
    paths.forEach((path) => this.byPath.delete(path));
    this.byPath.forEach((entry) => entry.later.add(id));
  }

  saved(id: string): void {
    this.byPath.forEach((entry) => (entry.saved ||= entry.later.has(id)));
  }

  /** What the admin has changed again is not judged any more. */
  forgetChanged(previous: TournamentState, next: TournamentState): void {
    [...this.byPath.keys()]
      .filter((path) => !holds(previous, next, [path]))
      .forEach((path) => this.byPath.delete(path));
  }

  /**
   * Judges, once, the values nothing was sent after, and those `stored` has a later patch of (`landed`, or one saved
   * before). One whose sent value is stored is told, unless nothing was sent since and the change back is applied
   * again: the path is `proven` ours, or belongs to the draw.
   */
  judge(stored: TournamentState, landed: ReadonlySet<string>, proven: (path: string) => boolean): GivenUp {
    const givenUp: GivenUp = { lateScores: [], changeDropped: false };
    for (const entry of [...this.byPath.values()]) {
      const sentSince = entry.later.size > 0;
      if (sentSince && !entry.saved && ![...entry.later].some((id) => landed.has(id))) continue;
      this.byPath.delete(entry.path);
      if (!sentSince && (proven(entry.path) || isDrawPath(entry.path))) continue;
      const { path, sent, wanted } = entry;
      if (holds(stored, sent, [path])) tellNotSaved(path, sent, wanted, 'set-back', givenUp);
    }
    return givenUp;
  }

  clear(): void {
    this.byPath.clear();
  }
}
