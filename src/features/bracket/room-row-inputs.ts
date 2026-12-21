import { bestPlaceChoice } from '../../domain/tournament/best-place';
import { fairCutResultOf } from '../../domain/tournament/fair-cut';
import { customFairCut } from '../../domain/tournament/waterfall-fair-cut';
import { isWinsRound, roomMatch, unneededGames } from '../../domain/tournament/match-format';
import { getUnitScore, getUnitScoreForGame } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';

/** The units named lucky losers of the round that follows `roundIndex` (known once that round is advanced); in a Custom bracket round with a best of a place, the units that place sends on; in one the fair cut shares, the cut's lucky losers. */
export function luckyLoserNames(state: TournamentState, roundIndex: number): string[] {
  const round = state.rounds[roundIndex];
  if (round.waterfallBest) return bestPlaceChoice(state, roundIndex)?.chosen ?? [];
  if (customFairCut(state, roundIndex)) return fairCutResultOf(state, roundIndex)?.luckyNames ?? [];
  return state.luckyLosers[round.winnersTo ?? roundIndex + 1] ?? [];
}

/** "1/2": the games a unit has won over the games it needs, in a WINS round. */
export function winsText(wins: number, needed: number): string {
  return `${wins}/${needed}`;
}

/** The wins box of a WINS round's unit: "1/2" and its title "1 of 2 wins needed". Null outside a WINS round. */
export function winsBox(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): { text: string; title: string } | null {
  if (!isWinsRound(state.rounds[roundIndex])) return null;
  const unit = roomMatch(state, roundIndex, room)?.units[position];
  if (!unit) return null;
  return { text: winsText(unit.wins, unit.needed), title: winsBoxTitle(unit.wins, unit.needed) };
}

/** "1 of 2 wins needed". */
export function winsBoxTitle(wins: number, needed: number): string {
  return `${wins} of ${needed} wins needed`;
}

/** The games a Best-of unit has won so far; null outside a Best-of room and before any game counts. */
export function winsSoFar(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): number | null {
  const match = roomMatch(state, roundIndex, room);
  return match && match.countedGames > 0 ? (match.units[position]?.wins ?? null) : null;
}

/**
 * What a unit's games typed so far add up to, for the result cell of a room still being played: the games won in a
 * Best-of match, and for an admin's boxes (`editable`) the total of a summed round. Null before a score is in.
 */
export function runningResult(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  editable: boolean,
): { value: number; title: 'Games won so far' | 'Total so far' } | null {
  const wins = winsSoFar(state, roundIndex, room, position);
  if (wins !== null) return { value: wins, title: 'Games won so far' };
  if (!editable || roomMatch(state, roundIndex, room)) return null;
  if (roomGameScores(state, roundIndex, room, position).every((score) => score === null)) return null;
  const total = getUnitScore(state, roundIndex, room, position, 0);
  return total === null ? null : { value: total, title: 'Total so far' };
}

/** One unit's score in each game of its room: null for a game not typed yet or not needed (a decided Best of). Empty for a single game. */
export function roomGameScores(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): Array<number | null> {
  const games = state.rounds[roundIndex]?.numGames ?? 1;
  if (games <= 1) return [];
  const notNeeded = unneededGames(state, roundIndex, room);
  return Array.from({ length: games }, (_, index) =>
    notNeeded.includes(index + 1)
      ? null
      : getUnitScoreForGame(state, roundIndex, room, position, index + 1, null),
  );
}
