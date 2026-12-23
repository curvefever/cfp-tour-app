import { circleMethodSchedule } from './pooling';
import { selectPoolingBye } from './pooling-exit-draw';
import { fillRoomsByWaves, type RoomChoiceWeights, type WaveMember } from './wave-fill';
import { meetingCounts, recordRoomHistory } from './room-history';
import {
  countSmallerRoomSeats,
  smallerRoomSeatWeight,
  splitForSmallerRooms,
  type SeatWeightRound,
} from './smaller-room-seats';
import type { RoundAssignment, TournamentRound } from './types';

/**
 * The whole qual-table/Swiss room schedule, computed once at generation
 * time from the order of the units it is given (generation.ts shuffles the
 * roster) -- never from live results. Used when
 * gamemodeConfig.drawPublication === 'fixed' instead of the live
 * tieredSeed()/swissPair() reseed every other tournament uses. Stored
 * per-round on TournamentRound.fixedRoomAssignments (mirroring group-stage's
 * own matches/groupByes precedent) rather than pre-populated into
 * state.assignments, since a non-empty state.assignments[roundIndex] is
 * used elsewhere in the app as the "this round has been reached" signal
 * (see round-columns.ts's lastAssignedRound, BracketView.tsx's PlaceholderRound
 * gate) -- populating it ahead of time would silently break both.
 */

export interface FixedRoomScheduleResult {
  rounds: RoundAssignment[][];
  roomHistory: Record<string, number>;
  poolingByeCounts: Record<string, number>;
}

/**
 * Swiss is always room-size-2 (pooling restricted to head-to-head formats),
 * so its fixed schedule is exactly circleMethodSchedule()'s own pairwise
 * round-robin over the whole roster -- the same primitive Group Stage
 * already uses per-group -- which guarantees zero repeat pairings through
 * its own numRounds. `roundCount` cycles through that schedule if it
 * exceeds numRounds (only reachable via a manual round-count override on a
 * very small roster) -- a true zero-repeat pairwise round-robin cannot
 * exceed numRounds without repeating, so cycling is the best any fixed
 * schedule can do at that point.
 */
export function buildFixedSwissSchedule(roster: string[], roundCount: number): RoundAssignment[][] {
  const schedule = circleMethodSchedule(roster.length);
  const rounds: RoundAssignment[][] = [];
  for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
    const pairs = schedule.rounds[roundIndex % schedule.numRounds] ?? [];
    const assignments: RoundAssignment[] = [];
    let room = 1;
    for (const [first, second] of pairs) {
      if (first === schedule.phantomPosition) {
        assignments.push({ name: roster[second], room: null, isLucky: false });
      } else if (second === schedule.phantomPosition) {
        assignments.push({ name: roster[first], room: null, isLucky: false });
      } else {
        assignments.push(
          { name: roster[first], room, isLucky: false },
          { name: roster[second], room, isLucky: false },
        );
        room += 1;
      }
    }
    rounds.push(assignments);
  }
  return rounds;
}

/**
 * The byes of a fixed round: `count` units from `roster`, the fewest byes so far first (`selectPoolingBye`), counted into
 * `poolingByeCounts`. A unit in `spare` is given a bye only when nobody else is left to take it. Returns the units
 * still to be seated and the byes.
 */
export function takeFixedByes(
  roster: string[],
  count: number,
  poolingByeCounts: Record<string, number>,
  spare: ReadonlySet<string>,
): { pool: string[]; byes: RoundAssignment[] } {
  let pool = roster;
  const byes: RoundAssignment[] = [];
  for (let i = 0; i < count; i += 1) {
    const others = pool.filter((name) => !spare.has(name));
    const candidate = selectPoolingBye(
      (others.length > 0 ? others : pool).map((name) => ({ name })),
      poolingByeCounts,
    );
    if (!candidate) break;
    byes.push({ name: candidate.name, room: null, isLucky: false });
    poolingByeCounts[candidate.name] = (poolingByeCounts[candidate.name] ?? 0) + 1;
    pool = pool.filter((name) => name !== candidate.name);
  }
  return { pool, byes };
}

/** One wave at a time, as the live path does, with every tier equal: repeat avoidance is the only signal. */
function fillFixedRooms(
  members: WaveMember[],
  roomNumbers: number[],
  roomSizes: number[],
  weights: RoomChoiceWeights,
): RoundAssignment[] {
  return fillRoomsByWaves({ ...weights, members, roomNumbers, roomSizes }).map(({ name, room }) => ({
    name,
    room,
    isLucky: false,
  }));
}

/**
 * The rooms of one fixed round for the units in `pool`, who have no tier to tell them apart: a round with mixed room
 * sizes fills its smaller rooms apart, by the units with the fewest smaller-room seats so far
 * (`smallerSeats`, smaller-room-seats.ts), the units in `lastForSmaller` after every other. With `counts` (how often each
 * pair met) a repeat costs more the more often the pair has met, in full: a published draw has no results to weigh it against.
 */
export function fixedRoomLineUp(
  pool: string[],
  roomSizes: number[],
  roomHistory: Record<string, number>,
  smallerSeats: Record<string, number>,
  lastForSmaller: ReadonlySet<string>,
  roundIndex: number,
  counts?: ReadonlyMap<string, number>,
): RoundAssignment[] {
  const allRoomNumbers = roomSizes.map((_, index) => index + 1);
  const members = pool.map((name) => ({ name, tierRank: 0 }));
  const weights = {
    roomHistory,
    targetRoundIndex: roundIndex,
    diversityWeight: 1,
    balanceWeight: 0,
    meetings: counts && { counts, weight: 1 },
  };
  const split = splitForSmallerRooms(members, roomSizes, smallerSeats, lastForSmaller);
  if (!split) return fillFixedRooms(members, allRoomNumbers, roomSizes, weights);
  return [
    ...fillFixedRooms(split.small, split.smallRooms, roomSizes, weights),
    ...fillFixedRooms(
      split.large,
      allRoomNumbers.filter((room) => !split.smallRooms.includes(room)),
      roomSizes,
      weights,
    ),
  ];
}

/**
 * Qual-table's fixed schedule -- room size can exceed 2 and vary round to
 * round, so circleMethodSchedule's pairwise construction doesn't apply.
 * Reuses assignWaveToRooms() (the same room-choice primitive tieredSeed
 * itself uses) wave by wave, with every candidate's tierRank held constant
 * at 0 -- there's no live skill signal to balance in a fixed draw, so
 * balanceCost is inert by construction and repeat-avoidance (diversityWeight
 * 1, balanceWeight 0) is the only real signal, matching the quality bar
 * tieredSeed already sets for the adaptive path, not exceeding it. Byes are
 * picked purely structurally via selectPoolingBye (fewest-byes-so-far),
 * exactly as the live path does.
 * With `countsRepeats` (`countsMeetings`) a repeat also counts how often the pair met in the rounds built so far.
 *
 * Known, accepted limitation: this is a greedy, no-lookahead search, same as
 * tieredSeed already is -- it can be forced into an avoidable-looking repeat
 * in a later wave by an earlier wave's locally-optimal choice, particularly
 * for dense small-field/large-room shapes. Not a new weakness introduced
 * here.
 */
export function buildFixedRoomSchedule(
  roster: string[],
  rounds: ReadonlyArray<Pick<TournamentRound, 'rooms' | 'byeCount'> & SeatWeightRound>,
  countsRepeats = false,
): FixedRoomScheduleResult {
  let roomHistory: Record<string, number> = {};
  const poolingByeCounts: Record<string, number> = {};
  const result: RoundAssignment[][] = [];

  const seatWeights = rounds.map(smallerRoomSeatWeight);
  for (const [roundIndex, round] of rounds.entries()) {
    // Nobody is a late joiner at generation, so none go last.
    const { pool, byes } = takeFixedByes(roster, round.byeCount, poolingByeCounts, new Set());
    const smallerSeats = countSmallerRoomSeats(result, seatWeights);
    const counts = countsRepeats ? meetingCounts({ assignments: result }, roundIndex - 1) : undefined;
    const rooms = fixedRoomLineUp(
      pool,
      round.rooms,
      roomHistory,
      smallerSeats,
      new Set(),
      roundIndex,
      counts,
    );
    const roundAssignments = [...rooms, ...byes];
    result.push(roundAssignments);
    roomHistory = recordRoomHistory(roomHistory, roundAssignments, roundIndex);
  }

  return { rounds: result, roomHistory, poolingByeCounts };
}

function removeFromFixedRound(round: TournamentRound, oldKey: string): TournamentRound {
  const entries = round.fixedRoomAssignments;
  if (!entries?.some((entry) => entry.name === oldKey)) return round;

  const remaining = entries.filter((entry) => entry.name !== oldKey);
  const roomSizes = new Map<number, number>();
  for (const entry of remaining) {
    if (entry.room !== null) roomSizes.set(entry.room, (roomSizes.get(entry.room) ?? 0) + 1);
  }
  // A room left with a single unit has nobody to play: that unit gets a bye,
  // like the unit whose published opponent is removed in Group Stage.
  const orphaned = (entry: RoundAssignment) => entry.room !== null && roomSizes.get(entry.room) === 1;
  const keptRooms = [...roomSizes.keys()].filter((room) => roomSizes.get(room) !== 1).sort((a, b) => a - b);
  const renumbered = new Map(keptRooms.map((room, index) => [room, index + 1]));

  const patched = remaining.map((entry) =>
    orphaned(entry) || entry.room === null
      ? { ...entry, room: null }
      : { ...entry, room: renumbered.get(entry.room) as number },
  );
  return {
    ...round,
    fixedRoomAssignments: patched,
    rooms: keptRooms.map((room) => roomSizes.get(room) as number),
    byeCount: patched.filter((entry) => entry.room === null).length,
    players: patched.length,
  };
}

function relabelFixedRound(round: TournamentRound, oldKey: string, newKey: string): TournamentRound {
  const entries = round.fixedRoomAssignments;
  if (!entries?.some((entry) => entry.name === oldKey)) return round;
  return {
    ...round,
    fixedRoomAssignments: entries.map((entry) =>
      entry.name === oldKey ? { ...entry, name: newKey } : entry,
    ),
  };
}

/**
 * Keeps the already-published future rounds of a fixed-draw tournament in
 * step with a roster change (the fixed-draw counterpart of
 * patchFutureGroupStageRounds, unit-removal.ts). Only rounds after `curRound`
 * are touched: the current round is handled by the mutation itself and past
 * rounds are history. Rounds that don't change are returned as-is.
 *
 * newKey is a string for "swapped": oldKey is relabeled, room shape is
 * unchanged. newKey is null for "removed": oldKey's entry is dropped, a room
 * left with one unit turns that unit into a bye, an emptied room disappears,
 * the remaining rooms are renumbered 1..k, and rooms/byeCount/players are
 * recomputed from the patched list.
 */
export function patchFutureFixedDrawRounds(
  rounds: TournamentRound[],
  curRound: number,
  oldKey: string,
  newKey: string | null,
): TournamentRound[] {
  const patched = rounds.map((round, index) => {
    if (index <= curRound || !round.fixedRoomAssignments) return round;
    return newKey === null ? removeFromFixedRound(round, oldKey) : relabelFixedRound(round, oldKey, newKey);
  });
  return patched.every((round, index) => round === rounds[index]) ? rounds : patched;
}

/**
 * Rebuilds roomHistory/poolingByeCounts for a fixed-draw tournament from the
 * rounds as they now stand: assignments for rounds already reached, the
 * published fixedRoomAssignments for the rest. generation.ts folds the same
 * two maps in once up front; after a roster change their future part is
 * stale (names the old unit, misses new byes, counts pairings that no longer
 * happen).
 */
export function rebuildFixedDrawHistory(
  rounds: TournamentRound[],
  assignments: RoundAssignment[][],
  curRound: number,
): Pick<FixedRoomScheduleResult, 'roomHistory' | 'poolingByeCounts'> {
  let roomHistory: Record<string, number> = {};
  const poolingByeCounts: Record<string, number> = {};
  for (const [roundIndex, round] of rounds.entries()) {
    const entries = roundIndex <= curRound ? assignments[roundIndex] : round.fixedRoomAssignments;
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.room === null) poolingByeCounts[entry.name] = (poolingByeCounts[entry.name] ?? 0) + 1;
    }
    roomHistory = recordRoomHistory(roomHistory, entries, roundIndex);
  }
  return { roomHistory, poolingByeCounts };
}
