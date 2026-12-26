import { vi } from 'vitest';
import { createTournamentRuntime } from '../domain/tournament/runtime';
import type { TournamentState } from '../domain/tournament/types';
import { marshalForFirebase } from '../features/sync/firebase-marshal';
import {
  SyncCoordinator,
  type GivenUpReport,
  type SyncStatus,
  type SyncTransport,
} from '../features/sync/live-sync';
import { readStored, type Redo } from '../features/sync/pending-edits';
import { writeTournamentPatch } from '../features/sync/tournament-write.server-fns';
import { normalizeLiveTournamentState } from '../lib/persistence/live-state';
import { fakeFirebaseValue, resetFakeFirebase } from './fake-firebase';
import { lifecycleOf, testPaths } from './server-test-data';

/**
 * Two admins on one tournament: each has a real `SyncCoordinator`, fed as the app feeds it, writing through the real
 * server function. Nothing is sent until a test says so and no snapshot arrives until it hands one over, so each order
 * of events is written out. The test file replaces `createServerFn`, the database and the permission check.
 */

const TOURNAMENT_ID = 'cup';
const paths = testPaths(TOURNAMENT_ID);

export function storeTournament(state: TournamentState): void {
  const stored = { ...state, tournamentId: TOURNAMENT_ID, lifecycle: lifecycleOf('published') };
  resetFakeFirebase({ [paths.tournament]: marshalForFirebase(stored) });
}

/** The stored tournament as a snapshot carries it: kept, it can be handed over late. */
export const storedValue = () => fakeFirebaseValue(paths.tournament);

export const storedTournament = () => readStored(storedValue()) as TournamentState;

/** An admin with the stored tournament open. */
export function createAdmin() {
  const runtime = createTournamentRuntime();
  let onValue: (payload: unknown) => void = () => {};
  let loseAnswer = false;
  let loseWrite = false;
  let snapshotFirst: (() => unknown) | null = null;
  const reports: GivenUpReport[] = [];
  const statuses: SyncStatus[] = [];
  const outcomes: string[] = [];
  const stored: Record<string, unknown>[] = [];
  const unanswered: Record<string, unknown>[] = [];
  /** The scores a lost send carried, by box, until the box is typed in again or a snapshot shows the value. */
  const lost = new Map<string, unknown>();
  const resent = new WeakMap<Record<string, unknown>, string[]>();
  let shown = normalizeLiveTournamentState(storedTournament(), runtime.ids);

  const scoresOf = (patch: Record<string, unknown>) =>
    Object.entries(patch).flatMap(([path, value]) => {
      const [map, key] = path.split('/');
      return map === 'scores' && key ? [[key, value] as const] : [];
    });
  const lose = (patch: Record<string, unknown>) =>
    scoresOf(patch).forEach(([key, value]) => lost.set(key, value));

  function save(patch: Record<string, unknown>, afterFailed: boolean) {
    stored.push(patch);
    const again = scoresOf(patch).filter(([key]) => lost.delete(key));
    if (afterFailed)
      resent.set(
        patch,
        again.map(([key]) => key),
      );
  }

  /** A lost send whose value the snapshot holds was stored after all. */
  function forgetShown(snapshot: unknown) {
    const scores = readStored(snapshot)?.scores ?? {};
    lost.forEach((value, key) => {
      if ((scores[key] ?? null) === value) lost.delete(key);
    });
  }

  const transport: SyncTransport = {
    async update(tournamentId, patch, stamp, summary) {
      if (loseWrite) {
        loseWrite = false;
        lose(patch);
        throw new Error('The write never arrived.');
      }
      const outcome = await writeTournamentPatch({ data: { tournamentId, patch, summary, ...stamp } });
      outcomes.push(outcome.status);
      if (outcome.status === 'saved') save(patch, stamp.afterFailed === true);
      if (snapshotFirst) {
        const snapshot = snapshotFirst;
        snapshotFirst = null;
        onValue(snapshot());
      }
      if (!loseAnswer) return outcome;
      loseAnswer = false;
      if (outcome.status === 'saved') unanswered.push(patch);
      lose(patch);
      throw new Error('The answer was lost.');
    },
    subscribe(_tournamentId, receive) {
      onValue = receive;
      return () => {};
    },
  };
  const coordinator = new SyncCoordinator(shown, {
    transport,
    onStatus: (status) => statuses.push(status),
    onGivenUp: (report) => reports.push(report),
    onRemote(remote) {
      shown = normalizeLiveTournamentState(remote, runtime.ids);
      coordinator.setCurrent(shown);
    },
    // No push goes out by itself.
    delayMs: 3_600_000,
  });
  coordinator.configure('writer', TOURNAMENT_ID);
  onValue(storedValue());

  function apply(change: Redo, redo?: Redo): void {
    const next = change(shown);
    coordinator.updateLocal(shown, next, redo);
    shown = next;
  }

  const admin = {
    reports,
    statuses,
    /** What the server answered to each patch. */
    outcomes,
    /** The patches the server stored, those whose answer was then lost included. */
    stored,
    /** Those of them whose answer was lost. */
    unanswered,
    /** The boxes a lost send carried that are still to be typed in again or shown stored. */
    lost: lost as ReadonlyMap<string, unknown>,
    /** The boxes of a stored patch that a lost send carried before, and that it sent again with the mark. */
    resent: (patch: Record<string, unknown>) => resent.get(patch) ?? [],
    /** The box was typed in again: what it gets now is no resend. */
    typedAgain: (key: string) => void lost.delete(key),
    shown: () => shown,
    /** A change the screen hands over as a function. */
    change: (redo: Redo) => apply(redo, redo),
    /** A change the screen hands over as a finished state. */
    set: (change: Redo) => apply(change),
    /** A snapshot reaches this admin: the newest stored tournament, or one kept from earlier. */
    deliver(snapshot: unknown = storedValue()) {
      forgetShown(snapshot);
      onValue(snapshot);
    },
    send: () => coordinator.flush(),
    /** Another tournament is opened, and then this one again: its first snapshot is still to come. */
    reopen() {
      coordinator.configure('writer', null);
      coordinator.configure('writer', TOURNAMENT_ID);
    },
    ownWrite: (next: TournamentState) => coordinator.ownWrite(next),
    /** Sends what was built on an older tournament; the newer one arrives while it waits, and it goes again. */
    async sendOutdated() {
      const sending = coordinator.flush();
      await vi.advanceTimersByTimeAsync(0);
      admin.deliver();
      await sending;
    },
    loseNextAnswer: () => (loseAnswer = true),
    /** The next write fails before the server has it. */
    loseNextWrite: () => (loseWrite = true),
    /** A snapshot arrives before the answer to the next write: that of the write, or one kept from earlier. */
    deliverBeforeAnswer: (snapshot: () => unknown = storedValue) => (snapshotFirst = snapshot),
    dispose: () => coordinator.dispose(),
  };
  return admin;
}
