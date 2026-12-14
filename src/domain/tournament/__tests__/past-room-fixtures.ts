import { correctPastRoom, type PastRoomCorrection } from '../past-room-corrections';
import { scoreRoom } from '../room-results';
import { describeStandings } from '../standings-display';
import { orderRoomByScore, scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import { atEntry } from './dependency-play-fixtures';
import { withDependencyPlay } from './qual-waterfall';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';

/** Helpers for the tests of corrected past rooms. */

export const NOW = 1_800_000_000_000;

/** The score key of seat `position` (from 0) of a room. */
export const keyOf = (roundIndex: number, room: number, position: number): string =>
  scoreKeysForPosition({ roundIndex, room, position, numGames: 1 })[0];

/** A room's units, best first. */
export const placesOf = (state: TournamentState, roundIndex: number, room: number): string[] =>
  orderRoomByScore(scoreRoom(state, roundIndex, room, 0), roundIndex, room, state).map(({ name }) => name);

/** The seat key of a unit of a round. */
export function seatOf(state: TournamentState, roundIndex: number, name: string): string {
  const seen: Record<number, number> = {};
  for (const entry of state.assignments[roundIndex] ?? []) {
    if (entry.room === null) continue;
    const position = (seen[entry.room] = (seen[entry.room] ?? -1) + 1);
    if (entry.name === name) return keyOf(roundIndex, entry.room, position);
  }
  throw new Error(`${name} has no seat in round ${roundIndex}`);
}

export function corrected(state: TournamentState, correction: PastRoomCorrection): TournamentState {
  const result = correctPastRoom(state, correction, NOW);
  if (result.status !== 'done') throw new Error(`refused: ${result.message}`);
  return result.state;
}

/** Room `room` of a round with the units at places `first` and `second` (from 1) trading their scores. */
export function swapPlaces(
  state: TournamentState,
  roundIndex: number,
  room: number,
  first: number,
  second: number,
): PastRoomCorrection {
  const order = placesOf(state, roundIndex, room);
  const [a, b] = [seatOf(state, roundIndex, order[first - 1]), seatOf(state, roundIndex, order[second - 1])];
  return { roundIndex, room, scores: { [a]: state.scores[b], [b]: state.scores[a] } };
}

/**
 * A Custom bracket of 43 (the upper and lower graph, 32 through the table) at its entry, and the same with a table
 * round corrected afterwards: the table's last unit wins its room of that round by far, which moves units across the cut.
 */
export function tableCorrectedAfterExit() {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const last = describeStandings(entry)?.tables[0].entries.at(-1)?.name as string;
  const roundIndex = entry.rounds.findIndex((round) => round.isQual);
  const room = entry.assignments[roundIndex].find((seat) => seat.name === last)?.room as number;
  const result = corrected(entry, {
    roundIndex,
    room,
    scores: { [seatOf(entry, roundIndex, last)]: 99_999 },
  });
  return { entry, result, last, roundIndex, room };
}
