import { setFinalScore } from '../../domain/tournament/score-edits';
import type { TournamentState } from '../../domain/tournament/types';
import { CommitScoreInput } from '../../components/ui';
import { FINAL_SCORES_FIELD } from '../presence/presence.shared';
import { handOversOfPath } from '../sync/score-seats';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { useLostBoxReport } from './ScoreDraftContext';
import { compactScoreClass } from './ScoreFields';

/** A score box of the Final: a finalist's, a team member's, or an anonymous finalist's alias's. */
export function FinalScoreInput({ state, scoreKey }: { state: TournamentState; scoreKey: string }) {
  const app = useTournamentApp();
  const reportLost = useLostBoxReport();
  const withScore = (current: TournamentState, value: string) => setFinalScore(current, scoreKey, value);
  return (
    <CommitScoreInput
      key={handOversOfPath(state, `finalScores/${scoreKey}`)}
      className={compactScoreClass}
      min='0'
      step={1}
      data-presence-field={FINAL_SCORES_FIELD}
      value={String(state.finalScores[scoreKey] ?? '')}
      onCommit={(value) => app.updateState((current) => withScore(current, value))}
      onDiscard={(draft) => reportLost?.(state, withScore(state, draft))}
    />
  );
}
