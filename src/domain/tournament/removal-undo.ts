import { seatAbsenceAnswers, withSeatsShiftedDown } from './absences';
import { computeQualificationStandings } from './advancement';
import { sameStoredValueIgnoringEmpty, storedJson } from './app-written-bracket';
import { rebuildFixedDrawHistory } from './fixed-draws';
import { unitNameInUse } from './member-swaps';
import { isCountedPoolingRound } from './pooling';
import { invalidateStaleTieResolutions } from './room-ties';
import { findUnit, insertingUnit, rosterKeys } from './roster';
import { drawnAheadStatus, lockedDrawnAheadRounds } from './redraw';
import { isCurrentRound, roundColumn, roundInPlayOf } from './round-columns';
import { scoredTeamSize, scoreKeysForPosition } from './scoring';
import type { FutureRounds, RemovalInPlayUndo, RemovalUndo, TournamentState, WithdrawnUnit } from './types';

/**
 * Undoing a removal. `removeRosterUnit` keeps, in the unit's withdrawal entry, what the removal changed (`RemovalUndo`);
 * the undo puts it back while the round in play is still the one the unit left, and only if nothing the removal
 * touched has changed since (the room's line-up, the rounds after the round in play).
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
function futureOf(state: TournamentState): FutureRounds {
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

function occurrences(names: string[] | undefined, key: string): number[] {
  return (names ?? []).flatMap((name, index) => (name === key ? [index] : []));
}

function seatRecord(before: TournamentState, after: TournamentState, key: string): RemovalInPlayUndo['seat'] {
  const roundIndex = roundInPlayOf(before, key);
  const entries = before.assignments[roundIndex] ?? [];
  const assignmentIndex = entries.findIndex((entry) => entry.name === key);
  if (assignmentIndex < 0) return undefined;
  const entry = entries[assignmentIndex];
  const room = entry.room;
  const position = entries.filter((other) => other.room === room).findIndex((other) => other.name === key);
  const lineup = (after.assignments[roundIndex] ?? [])
    .filter((other) => other.room === room)
    .map((other) => other.name);
  if (room === null) return { roundIndex, assignmentIndex, entry, room, position, lineup };
  const keys = scoreKeysForPosition({
    roundIndex,
    room,
    position,
    numGames: Math.max(before.rounds[roundIndex]?.numGames ?? 1, 1),
    teamSize: scoredTeamSize(before),
  });
  const scores = Object.fromEntries(
    keys.flatMap((scoreKey) =>
      before.scores[scoreKey] === undefined ? [] : [[scoreKey, before.scores[scoreKey]]],
    ),
  );
  return {
    roundIndex,
    assignmentIndex,
    entry,
    room,
    position,
    scores,
    absences: seatAbsenceAnswers(before.absences, roundIndex, room, position),
    lineup,
  };
}

/**
 * The points the unit's seat had earned in the round in play, from the standings before the removal: a counted table or
 * Swiss round whose room is complete. Undefined when the round gave none, or 0: nothing is lost then. A bye is no room
 * result: it comes back as a bye (unit-return.ts).
 */
function seatPoints(
  before: TournamentState,
  seat: RemovalInPlayUndo['seat'],
  key: string,
): number | undefined {
  const round = seat ? before.rounds[seat.roundIndex] : undefined;
  if (!seat || seat.room === null || !round || !isCountedPoolingRound(round)) return undefined;
  const standing = computeQualificationStandings(before, { liveRound: seat.roundIndex }).find(
    (entry) => entry.name === key,
  );
  const points = standing?.rounds?.find((result) => result.roundIndex === seat.roundIndex)?.points;
  return points || undefined;
}

function inPlayRecord(before: TournamentState, after: TournamentState, key: string): RemovalInPlayUndo {
  const roundsUpTo = (lists: string[][]) =>
    lists
      .slice(0, before.curRound + 1)
      .flatMap((names, round) => occurrences(names, key).map((index) => ({ round, index })));
  const pools = Object.entries(before.pendingBracketSeeds).flatMap(([destination, seeds]) =>
    seeds.flatMap((seed, index) => (seed.name === key ? [{ destination, index, seed }] : [])),
  );
  const seat = seatRecord(before, after, key);
  const points = seatPoints(before, seat, key);
  const lockedRounds = lockedDrawnAheadRounds(before).filter((round) =>
    (before.assignments[round] ?? []).some((entry) => entry.name === key),
  );
  return {
    curRound: before.curRound,
    seat,
    ...(lockedRounds.length ? { lockedRounds } : {}),
    ...(points === undefined ? {} : { points }),
    qualTable: before.qualTable.flatMap((entry, index) => (entry.name === key ? [{ index, entry }] : [])),
    pools,
    poolsAfter: Object.fromEntries(
      [...new Set(pools.map((pool) => pool.destination))].map((destination) => [
        destination,
        after.pendingBracketSeeds[destination] ?? [],
      ]),
    ),
    luckyLosers: roundsUpTo(before.luckyLosers),
    byes: roundsUpTo(before.byes),
    groups: before.groups.flatMap((group, groupIndex) =>
      occurrences(group.members, key).map((index) => ({ group: groupIndex, index })),
    ),
    future: {
      before: futureOf(before),
      afterFingerprint: fingerprintOf(futureAsRemovalLeftIt(after, before.curRound)),
    },
  };
}

/**
 * What undoing the removal of `key` needs: the unit and its place in the roster, and, after the start, what the removal
 * changed in the rounds in play. `before` is the state the removal started from, `after` the state it left. Undefined
 * for a unit that is on neither list.
 */
export function removalUndoRecord(
  before: TournamentState,
  after: TournamentState,
  key: string,
): RemovalUndo | undefined {
  const list = findUnit(before.players, key) === undefined ? 'reserves' : 'players';
  const roster = before[list];
  const unit = findUnit(roster, key);
  if (unit === undefined) return undefined;
  const index = rosterKeys(roster).indexOf(key);
  return { unit, list, index, ...(before.started ? { inPlay: inPlayRecord(before, after, key) } : {}) };
}

/**
 * The unit's latest withdrawal when it is a removal that left an undo record, and the unit is not back on a list. Also
 * null once its name, or the name of one of its members, is registered again (as another unit, a member or an
 * individual reserve): the undo would register a person twice.
 */
export function removalToUndo(state: TournamentState, name: string): WithdrawnUnit | null {
  const entry = [...state.withdrawnUnits].reverse().find((unit) => unit.name === name);
  if (!entry || entry.reason !== 'removed' || !entry.undo) return null;
  const inUse = findUnit(state.players, name) !== undefined || findUnit(state.reserves, name) !== undefined;
  return inUse || unitNameInUse(state, entry.undo.unit, entry.sharedNames) !== undefined ? null : entry;
}

/** The roster with the removed unit back at its place, and its withdrawal entry dropped. */
export function withRemovalReversed(state: TournamentState, entry: WithdrawnUnit): TournamentState {
  const undo = entry.undo as RemovalUndo;
  return {
    ...state,
    [undo.list]: insertingUnit(state[undo.list], undo.index, undo.unit),
    withdrawnUnits: state.withdrawnUnits.filter((unit) => unit !== entry),
  };
}

function inPlayStillHolds(state: TournamentState, play: RemovalInPlayUndo): boolean {
  // The removal also took the unit out of a round drawn ahead with scores, which the undo does not put back.
  if (play.lockedRounds) return false;
  if (state.curRound !== play.curRound) return false;
  const { seat } = play;
  if (seat) {
    if (!isCurrentRound(state, seat.roundIndex)) return false;
    const lineup = (state.assignments[seat.roundIndex] ?? [])
      .filter((entry) => entry.room === seat.room)
      .map((entry) => entry.name);
    if (!sameStoredValueIgnoringEmpty(lineup, seat.lineup)) return false;
  }
  const pools = Object.fromEntries(
    Object.keys(play.poolsAfter ?? {}).map((destination) => [
      destination,
      state.pendingBracketSeeds[destination] ?? [],
    ]),
  );
  if (!sameStoredValueIgnoringEmpty(pools, play.poolsAfter)) return false;
  return fingerprintOf(futureAsRemovalLeftIt(state, play.curRound)) === play.future.afterFingerprint;
}

/**
 * Whether the removal of `name` can be undone. Before the start any removal can be, unless its name is in use again;
 * after it, only while the round the unit left is still in play, its room has the line-up the removal left and the
 * rounds after it are as the removal left them. A swap, and a removal stored without its record, cannot.
 */
export function canUndoRemoval(state: TournamentState, name: string): boolean {
  const entry = removalToUndo(state, name);
  if (!entry) return false;
  if (!state.started) return true;
  const play = entry.undo?.inPlay;
  return play !== undefined && inPlayStillHolds(state, play);
}

/** The rounds, line-ups, byes and lucky losers after `curRound`, as they were before the removal. */
function withFutureBack(state: TournamentState, play: RemovalInPlayUndo): TournamentState {
  const head = play.curRound + 1;
  const before = play.future.before;
  const rounds = [...state.rounds.slice(0, head), ...listOf(before.rounds)];
  const padded = (kept: string[][], restored: string[][] | undefined) => {
    const rest = listOf(restored).map((names) => listOf(names));
    return Array.from({ length: Math.max(rounds.length, head + rest.length) }, (_, round) =>
      round < head ? (kept[round] ?? []) : (rest[round - head] ?? []),
    );
  };
  return {
    ...state,
    rounds,
    assignments: [
      ...state.assignments.slice(0, head),
      ...listOf(before.assignments).map((entries) => listOf(entries)),
    ],
    byes: padded(state.byes.slice(0, head), before.byes),
    luckyLosers: padded(state.luckyLosers.slice(0, head), before.luckyLosers),
  };
}

function withSeatBack(state: TournamentState, name: string, seat: NonNullable<RemovalInPlayUndo['seat']>) {
  const { roundIndex, assignmentIndex, entry, room, position } = seat;
  const entries = state.assignments[roundIndex] ?? [];
  const seated = entries.some((other) => other.name === name);
  const assignments = state.assignments.map((list, index) =>
    index === roundIndex && !seated
      ? [...list.slice(0, assignmentIndex), entry, ...list.slice(assignmentIndex)]
      : list,
  );
  if (room === null) return { ...state, assignments };

  const round = state.rounds[roundIndex];
  const keysAt = (at: number) =>
    scoreKeysForPosition({
      roundIndex,
      room,
      position: at,
      numGames: Math.max(round?.numGames ?? 1, 1),
      teamSize: scoredTeamSize(state),
    });
  // The room as the removal left it: the seats after the removed one moved up, so they move down again.
  const left = entries.filter((other) => other.room === room && other.name !== name).length;
  const scores = { ...state.scores };
  for (let at = left - 1; at >= position; at -= 1) {
    keysAt(at).forEach((from, offset) => {
      const to = keysAt(at + 1)[offset];
      if (scores[from] !== undefined) scores[to] = scores[from];
      else delete scores[to];
    });
  }
  for (const scoreKey of keysAt(position)) delete scores[scoreKey];
  Object.assign(scores, seat.scores ?? {});
  return {
    ...state,
    assignments,
    scores,
    absences: withSeatsShiftedDown(state.absences, roundIndex, room, position, seat.absences ?? {}),
  };
}

function withListsBack(state: TournamentState, name: string, play: RemovalInPlayUndo): TournamentState {
  const putBack = (lists: string[][], places: Array<{ round: number; index: number }> | undefined) =>
    lists.map((names, round) =>
      listOf(places)
        .filter((place) => place.round === round)
        .reduce((kept, place) => [...kept.slice(0, place.index), name, ...kept.slice(place.index)], names),
    );
  const pendingBracketSeeds = { ...state.pendingBracketSeeds };
  for (const { destination, index, seed } of listOf(play.pools)) {
    const seeds = pendingBracketSeeds[destination] ?? [];
    pendingBracketSeeds[destination] = [...seeds.slice(0, index), seed, ...seeds.slice(index)];
  }
  const qualTable = listOf(play.qualTable).reduce(
    (kept, { index, entry }) => [...kept.slice(0, index), entry, ...kept.slice(index)],
    state.qualTable,
  );
  const groups = listOf(play.groups).reduce(
    (kept, { group, index }) =>
      kept.map((entry, at) =>
        at === group
          ? { ...entry, members: [...entry.members.slice(0, index), name, ...entry.members.slice(index)] }
          : entry,
      ),
    state.groups,
  );
  return {
    ...state,
    pendingBracketSeeds,
    qualTable,
    groups,
    luckyLosers: putBack(state.luckyLosers, play.luckyLosers),
    byes: putBack(state.byes, play.byes),
  };
}

/**
 * Takes a removal back after the start: the unit at its place in the roster and in its room (the later seats' scores
 * and answers moved down again), its pool, lucky-loser, bye, group and table entries, the rounds after the round in
 * play as they were, and its withdrawal entry dropped. The ties of its room are checked again, so those that included
 * it are asked again. The state as it is when `canUndoRemoval` says no. Before the start: `undoRemovalBeforeStart`.
 */
export function undoRemoval(state: TournamentState, name: string): TournamentState {
  const entry = removalToUndo(state, name);
  const play = entry?.undo?.inPlay;
  if (!entry || !state.started || !play || !inPlayStillHolds(state, play)) return state;
  let next = withFutureBack(withRemovalReversed(state, entry), play);
  if (play.seat) next = withSeatBack(next, name, play.seat);
  next = withListsBack(next, name, play);
  const hasFixedFuture = next.rounds.some(
    (round, index) => index > play.curRound && round.fixedRoomAssignments,
  );
  if (hasFixedFuture)
    next = { ...next, ...rebuildFixedDrawHistory(next.rounds, next.assignments, play.curRound) };
  const { seat } = play;
  return seat && seat.room !== null ? invalidateStaleTieResolutions(next, seat.roundIndex, seat.room) : next;
}
