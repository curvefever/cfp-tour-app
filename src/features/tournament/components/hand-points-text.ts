import { formatStandingValue } from '../../../domain/tournament/scoring';
import type { StandingRoundResult, TournamentState } from '../../../domain/tournament/types';
import { standingsRoundLabel } from './standings-text';

/** What a points by hand mark says in the Bracket row: "2 points by hand · bye point". */
export function handPointsText(points: number, reason: string): string {
  return `${formatStandingValue(points)} ${points === 1 ? 'point' : 'points'} by hand · ${reason}`;
}

/** The lines of a unit's Standings mark, one per round with points by hand: "Round 3: 2 points by hand · bye point". */
export function handPointsLines(
  state: TournamentState,
  rounds: readonly StandingRoundResult[] | undefined,
): string[] {
  return (rounds ?? []).flatMap((round) =>
    round.byHand
      ? [
          `${standingsRoundLabel(state, round.roundIndex)}: ${handPointsText(round.points, round.byHand.reason)}`,
        ]
      : [],
  );
}

/** The line under a Standings table once the bracket was drawn and a pooling round was then corrected or given points by hand. */
export const CORRECTED_AFTER_EXIT_LINE =
  'Corrected after the bracket was drawn: the bracket keeps the table as it stood.';
