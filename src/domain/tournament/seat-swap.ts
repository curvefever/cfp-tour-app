import { type ClearedRoom, roomsWithResults, withoutRoomResults } from './cleared-rooms';
import { groupSwapWindow } from './group-swap';
import { type LineupEditResult, tradeSeats } from './lineup-edit';
import { keepsOwnCorrections } from './own-corrections';
import { isCurrentRound } from './round-columns';
import { plainRoundName } from './round-name';
import { unitDisplay } from './roster';
import type { RoundAssignment, TournamentState } from './types';

/**
 * Swapping two units of a round in play (docs/rules.md, "Line-up corrections"): each takes the other's seat, a bye
 * included, and nobody else moves. The units of the round, its room sizes, its byes count, `advTotal` and every pool stay
 * as they are, so every replay that compares line-ups as sets still explains the pools. A room that has results loses
 * them (their games were played against the old opponents); the other rooms keep theirs.
 */

const roundNameOf = (state: TournamentState, roundIndex: number) => plainRoundName(state.rounds[roundIndex]);

const labelOf = (state: TournamentState, name: string) => unitDisplay(state, name).label;

const seatOf = (state: TournamentState, roundIndex: number, name: string): RoundAssignment | undefined =>
  (state.assignments[roundIndex] ?? []).find((entry) => entry.name === name);

/** The places a swap can trade between: every room of the round, and the byes as one place. */
function placesIn(entries: RoundAssignment[]): number {
  const rooms = new Set(entries.flatMap((entry) => (entry.room === null ? [] : [entry.room])));
  return rooms.size + (entries.some((entry) => entry.room === null) ? 1 : 0);
}

/**
 * Why no swap can be made in round `roundIndex`, or null when the round allows one: a started tournament, the round in
 * play with a line-up and at least two places to trade between, and not a format that keeps its own corrections or a
 * group stage round.
 */
export function seatSwapRefusal(state: TournamentState, roundIndex: number): string | null {
  const round = state.rounds[roundIndex];
  if (!state.started) return 'The tournament has not started.';
  if (!round) return "This round doesn't exist.";
  if (round.isGroupStage) {
    return groupSwapWindow(state) === null
      ? 'In a group stage, use ⇄ Swap groups on the Standings tab.'
      : 'Groups are fixed from here: a swap would break the round robin.';
  }
  if (keepsOwnCorrections(state, round)) return "A swap isn't available in this kind of round.";
  const name = roundNameOf(state, roundIndex);
  if (!isCurrentRound(state, roundIndex)) return `${name} is not in play.`;
  const entries = state.assignments[roundIndex] ?? [];
  if (entries.length === 0) return `${name} has no line-up yet.`;
  if (placesIn(entries) < 2) return `${name} has one room: there is nothing to swap.`;
  return null;
}

/** Why `first` and `second` cannot trade seats in round `roundIndex`, or null when they can. */
export function seatSwapProblem(
  state: TournamentState,
  roundIndex: number,
  first: string,
  second: string,
): string | null {
  const refusal = seatSwapRefusal(state, roundIndex);
  if (refusal) return refusal;
  if (first === second) return 'Pick two different units.';
  const seats = [first, second].map((name) => seatOf(state, roundIndex, name));
  for (const [index, name] of [first, second].entries()) {
    if (!seats[index]) return `${labelOf(state, name)} is not in ${roundNameOf(state, roundIndex)}.`;
  }
  const [a, b] = [labelOf(state, first), labelOf(state, second)];
  if (seats[0]?.room === null && seats[1]?.room === null) return `${a} and ${b} both have a bye.`;
  if (seats[0]?.room === seats[1]?.room) return `${a} and ${b} are in the same room.`;
  return null;
}

/**
 * The rooms of `first` and `second` in round `roundIndex` that hold results a swap would clear: scores (a team's
 * members and a Best of round's games included), absence answers and room tie decisions. Empty for a unit on a bye
 * and for rooms nothing has been entered in.
 */
export function seatSwapClears(
  state: TournamentState,
  roundIndex: number,
  first: string,
  second: string,
): ClearedRoom[] {
  const entries = state.assignments[roundIndex] ?? [];
  const rooms = new Set(
    [first, second].flatMap((name) => {
      const room = seatOf(state, roundIndex, name)?.room;
      return room === null || room === undefined ? [] : [room];
    }),
  );
  const seated = [...rooms]
    .sort((left, right) => left - right)
    .map((room) => ({
      room,
      units: entries.filter((entry) => entry.room === room).map((entry) => entry.name),
    }));
  return roomsWithResults(state, roundIndex, seated);
}

/**
 * `first` and `second` trade seats in round `roundIndex`. The rooms with results lose them first (the caller confirms
 * with `seatSwapClears`), then the seats are traded (`tradeSeats`): both units are marked as placed by hand, the round's
 * room history is recorded again, and a bye's holder follows `byes` and `poolingByeCounts`. A likely absentee's bye mark
 * is dropped: the new holder has a normal bye. What belongs to the unit (its seed, lucky-loser mark, points by hand,
 * absences it declared, confirmation) stays with it.
 */
export function swapSeats(
  state: TournamentState,
  roundIndex: number,
  first: string,
  second: string,
): LineupEditResult {
  const problem = seatSwapProblem(state, roundIndex, first, second);
  if (problem) return { ok: false, error: problem };
  const cleared = withoutRoomResults(state, roundIndex, seatSwapClears(state, roundIndex, first, second));
  return tradeSeats({ ...state, ...cleared }, roundIndex, first, second);
}
