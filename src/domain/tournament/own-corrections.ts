import { isUpperLowerBracket } from './rule-versions';
import type { TournamentRound, TournamentState } from './types';

/**
 * Whether a round belongs to a format that keeps the corrections it has: Kings Valley, the upper and lower bracket, a
 * Final and the grand final. The corrections added later (a past room, a seat swap) leave these rounds alone.
 */
export function keepsOwnCorrections(state: TournamentState, round: TournamentRound): boolean {
  return (
    round.isFinal === true ||
    round.bracket === 'grand-final' ||
    round.isKingsValley === true ||
    state.scheduleLogic === 'kings-valley' ||
    isUpperLowerBracket(state)
  );
}
