import { generatedConfig } from './generated-config';
import { fixedRoomLineUp, rebuildFixedDrawHistory, takeFixedByes } from './fixed-draws';
import { refitPoolingRound } from './pooling';
import { firstRoundLeft } from './redraw';
import { meetingCounts, recordRoomHistory } from './room-history';
import { rosterKeys } from './roster';
import { countSmallerRoomSeats, smallerRoomSeatWeight } from './smaller-room-seats';
import { closestPairing, type Pair } from './swiss-closest-pairing';
import type { RoundAssignment, TournamentRound, TournamentState } from './types';

/**
 * A unit that joins a fixed draw (a walk-up, a reserve, a unit coming back) after the start: every round left is drawn
 * again for the new head count, from the rounds reached (docs/rules.md, "Reserve admission"). The rounds reached and
 * the round in play never change; the joiner sits the round in play out like any late joiner.
 */

/** The rounds left that carry a published draw: after the round in play, or after a round drawn ahead that stays as it is. */
function fixedRoundsLeft(state: TournamentState, first: number): number[] {
  return state.rounds.flatMap((round, index) =>
    index >= first && round.fixedRoomAssignments ? [index] : [],
  );
}

/** The units that have no place in the last round reached: the ones that joined since it was drawn. */
function joinersOf(state: TournamentState, lastReached: number): Set<string> {
  const placed = new Set((state.assignments[lastReached] ?? []).map((entry) => entry.name));
  return new Set(rosterKeys(state.players).filter((name) => !placed.has(name)));
}

/**
 * The rooms of two for the units in `pool`: the pairing with the fewest rematches, then the fewest earlier meetings
 * over them, nearest the order `pool` is in (every unit is on 0 points, so nothing else tells them apart; the same
 * search a Swiss round uses). Rooms are numbered in pairing order.
 */
function pairedRooms(pool: string[], meetings: ReadonlyMap<string, number>): RoundAssignment[] {
  const search = closestPairing({
    order: pool,
    preference: (_unit, others) => others,
    points: new Map(pool.map((name) => [name, 0])),
    meetings,
  });
  return search.pairs.flatMap(([first, second]: Pair, index) => [
    { name: first, room: index + 1, isLucky: false },
    { name: second, room: index + 1, isLucky: false },
  ]);
}

/** Whether every room of the round holds two units (a Swiss round, or a head-to-head qualification table). */
const isHeadToHead = (round: TournamentRound): boolean =>
  round.rooms.length > 0 && round.rooms.every((size) => size === 2);

/** What the draw of each round left reads from, and adds to as it goes: the line-ups so far, the room history and the byes taken. */
interface DrawSoFar {
  lineUps: RoundAssignment[][];
  roomHistory: Record<string, number>;
  poolingByeCounts: Record<string, number>;
}

/** One round left drawn again for `roster`: its byes first (a joiner only when nobody else is left), then its rooms. */
function drawRound(
  round: TournamentRound,
  roundIndex: number,
  roster: string[],
  soFar: DrawSoFar,
  spare: ReadonlySet<string>,
  seatWeights: number[],
): RoundAssignment[] {
  const { pool, byes } = takeFixedByes(roster, round.byeCount, soFar.poolingByeCounts, spare);
  const rooms = isHeadToHead(round)
    ? pairedRooms(pool, meetingCounts({ assignments: soFar.lineUps }, soFar.lineUps.length - 1))
    : fixedRoomLineUp(
        pool,
        round.rooms,
        soFar.roomHistory,
        countSmallerRoomSeats(soFar.lineUps, seatWeights),
        spare,
        roundIndex,
      );
  return [...rooms, ...byes];
}

/**
 * Every round left of a fixed draw, drawn again for the roster as it stands, round by round: each is refitted to the
 * head count (`refitPoolingRound`), then drawn with the room history, the byes and the smaller-room seats of the rounds
 * reached and of the rounds drawn before it. The units that joined are not given the bye of the first round left unless
 * nobody else is left to take it, and take the smaller rooms last (the live draw's rule). A head-to-head round is
 * paired with no rematch while a pairing without one exists. `state.roomHistory` and `poolingByeCounts` are rebuilt
 * from the result. Unchanged when no round left carries a published draw, or the tournament was not generated.
 */
export function redrawFixedRoundsLeft(state: TournamentState): TournamentState {
  const first = firstRoundLeft(state);
  const left = fixedRoundsLeft(state, first);
  const config = generatedConfig(state);
  if (left.length === 0 || !config) return state;
  const roster = rosterKeys(state.players);
  const seatWeights = state.rounds.map(smallerRoomSeatWeight);
  const reached = rebuildFixedDrawHistory(state.rounds.slice(0, first), state.assignments, first - 1);
  const soFar: DrawSoFar = { lineUps: state.assignments.slice(0, first), ...reached };
  let spare = joinersOf(state, first - 1);
  const rounds = [...state.rounds];
  for (const index of left) {
    const refitted = refitPoolingRound(
      state.rounds[index],
      roster.length,
      config.roomSize,
      state.gamemodeConfig.oddCountStrategy,
    );
    const drawn = drawRound(refitted, index, roster, soFar, spare, seatWeights);
    rounds[index] = { ...refitted, fixedRoomAssignments: drawn };
    soFar.lineUps = [...soFar.lineUps, drawn];
    soFar.roomHistory = recordRoomHistory(soFar.roomHistory, drawn, index);
    spare = new Set();
  }
  return { ...state, rounds, ...rebuildFixedDrawHistory(rounds, state.assignments, first - 1) };
}

/**
 * The state `replanned` made after a join, with the rounds drawn ahead that stay as they are put back: a round with
 * scores (`drawnAheadStatus` 'locked') keeps its shape, its line-up and its byes, and so does every round before it.
 * `before` is the state with the joiner, the replan not yet made. Only the rounds after those are the replan's.
 */
export function keepDrawnRounds(before: TournamentState, replanned: TournamentState): TournamentState {
  const through = firstRoundLeft(before) - 1;
  if (through <= before.curRound) return replanned;
  const kept = <T>(old: T[], fresh: T[]): T[] => [...old.slice(0, through + 1), ...fresh.slice(through + 1)];
  return {
    ...replanned,
    rounds: kept(before.rounds, replanned.rounds),
    assignments: before.assignments,
    byes: kept(before.byes, replanned.byes),
    luckyLosers: kept(before.luckyLosers, replanned.luckyLosers),
  };
}
