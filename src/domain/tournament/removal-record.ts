import { storedJson } from './app-written-bracket';
import { drawnAheadStatus } from './redraw';
import { renameAssignments, renameRound, type Rename } from './rename-unit';
import { roundColumn } from './round-columns';
import type { FutureRounds, RemovalInPlayUndo, TournamentState, WithdrawnUnit } from './types';

/**
 * What a removal keeps to be undone (`WithdrawnUnit.undo`, removal-undo.ts) about the rest of the tournament: the
 * rounds after the round in play with a fingerprint of them, and the names of the units around the removed one, which
 * a rename has to reach. Apart from removal-undo.ts because the rename needs it, and the undo's own checks lead back
 * to the roster edits.
 */

/** A short fingerprint of a value as stored (FNV-1a over its stored JSON), to tell later whether it has changed. */
function fingerprintOf(value: unknown): string {
  let hash = 0x811c9dc5;
  for (const char of storedJson(value)) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193) >>> 0;
  }
  return hash.toString(16);
}

/** A list as stored: missing, a list, or an object of its places (what the database gives back for a list with holes). */
export function listOf<T>(value: T[] | Record<string, T> | undefined): T[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  const places = Object.entries(value).map(([place, item]) => [Number(place), item] as const);
  const length = places.reduce((most, [place]) => Math.max(most, place + 1), 0);
  return Array.from({ length }, (_, place) => places.find(([at]) => at === place)?.[1] as T);
}

/** The part of the tournament after `curRound` that a removal can change. */
export function futureOf(state: TournamentState): FutureRounds {
  const from = state.curRound + 1;
  return {
    rounds: state.rounds.slice(from),
    assignments: state.assignments.slice(from),
    byes: state.byes.slice(from),
    luckyLosers: state.luckyLosers.slice(from),
  };
}

/**
 * The rounds after `curRound` for the comparison with what the removal left. A round drawn ahead (Next Round, then
 * Previous) with no score yet is drawn again by the next press, so it counts as undrawn: its line-up, byes and lucky
 * losers are left out, as they were when the removal left them.
 */
function futureAsRemovalLeftIt(state: TournamentState, curRound: number): FutureRounds {
  const future = futureOf(state);
  if (drawnAheadStatus(state, curRound) !== 'redraw') return future;
  const undrawnFrom = roundColumn(state.rounds, curRound).end + 1 - (curRound + 1);
  const undrawn = <T>(lists: T[][] | undefined) =>
    lists?.map((list, index) => (index >= undrawnFrom ? [] : list));
  return {
    ...future,
    assignments: undrawn(future.assignments),
    byes: undrawn(future.byes),
    luckyLosers: undrawn(future.luckyLosers),
  };
}

/** The fingerprint of the rounds after `curRound`, to tell later whether they are still as a removal left them. */
export function futureFingerprint(state: TournamentState, curRound: number): string {
  return fingerprintOf(futureAsRemovalLeftIt(state, curRound));
}

/** `future` is missing when a removal in the last round is read back: the database drops a record of empty lists. */
function renameFuture(future: FutureRounds | undefined, rename: Rename): FutureRounds {
  const renameLists = (lists: string[][] | undefined) =>
    listOf(lists).map((names) => listOf(names).map(rename));
  return {
    rounds: listOf(future?.rounds).map((round) => renameRound(round, rename)),
    assignments: listOf(future?.assignments).map((round) => renameAssignments(listOf(round), rename)),
    byes: renameLists(future?.byes),
    luckyLosers: renameLists(future?.luckyLosers),
  };
}

/**
 * The withdrawal records with the unit renamed in what each removal keeps, so that the undo still finds the tournament
 * as the removal left it and gives nobody back under an old name. The fingerprint is taken again from the renamed
 * rounds only where it matched before the rename: a removal that can no longer be undone stays so.
 */
export function renameInRemovalRecords(
  before: TournamentState,
  renamed: TournamentState,
  rename: Rename,
): WithdrawnUnit[] {
  const renameRecord = (play: RemovalInPlayUndo): RemovalInPlayUndo => {
    const { seat, poolsAfter, future } = play;
    const matched =
      before.curRound === play.curRound &&
      futureFingerprint(before, play.curRound) === future.afterFingerprint;
    return {
      ...play,
      ...(seat?.lineup && { seat: { ...seat, lineup: listOf(seat.lineup).map(rename) } }),
      ...(poolsAfter && {
        poolsAfter: Object.fromEntries(
          Object.entries(poolsAfter).map(([destination, seeds]) => [
            destination,
            listOf(seeds).map((seed) => ({ ...seed, name: rename(seed.name) })),
          ]),
        ),
      }),
      future: {
        before: renameFuture(future.before, rename),
        afterFingerprint: matched ? futureFingerprint(renamed, play.curRound) : future.afterFingerprint,
      },
    };
  };
  return renamed.withdrawnUnits.map((unit) =>
    unit.undo?.inPlay ? { ...unit, undo: { ...unit.undo, inPlay: renameRecord(unit.undo.inPlay) } } : unit,
  );
}
