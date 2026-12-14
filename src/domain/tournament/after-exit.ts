import { isPoolingRound } from './pooling';
import { isRoundReached } from './round-columns';
import type { TournamentState } from './types';

/** Whether the bracket (the rounds after the last pooling round) has been reached: the table's exit has been made, in any format. */
export function bracketReached(state: TournamentState): boolean {
  const last = state.rounds.map(isPoolingRound).lastIndexOf(true);
  return last !== -1 && last + 1 < state.rounds.length && isRoundReached(state, last + 1);
}
