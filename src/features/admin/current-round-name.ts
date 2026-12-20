import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import type { TournamentState } from '../../domain/tournament/types';

/** The current round's name ("Round 5", "Semis", "Final"); a column of several rounds, or rounds in play in several columns, is named by all of them. */
export function currentRoundName(state: TournamentState): string {
  const labels = bracketRoundLabels(state).map((entry) => entry.label);
  return roundsInPlay(state)
    .map((index) => labels[index] ?? '')
    .join(' + ');
}
