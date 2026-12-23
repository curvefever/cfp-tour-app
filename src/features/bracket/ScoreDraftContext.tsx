import { createContext, useContext } from 'react';
import type { TournamentState } from '../../domain/tournament/types';
import { useTournamentApp } from '../tournament/TournamentProvider';

type ScoreWriter = (updater: (current: TournamentState) => TournamentState) => void;

const ScoreDraftContext = createContext<ScoreWriter | null>(null);

/** Inside it the score boxes write to a draft of the state (a past room being corrected) instead of the tournament. */
export const ScoreDraftProvider = ScoreDraftContext.Provider;

/** Where a score box writes: the draft of an open correction when there is one, else the tournament. */
export function useScoreWriter(): ScoreWriter {
  const draft = useContext(ScoreDraftContext);
  const app = useTournamentApp();
  return draft ?? app.updateState;
}

/** Who is told of a box that goes with a typed score in it: nobody inside a draft, which is not the tournament. */
export function useLostBoxReport() {
  const draft = useContext(ScoreDraftContext);
  const app = useTournamentApp();
  return draft ? undefined : app.reportLostBox;
}
