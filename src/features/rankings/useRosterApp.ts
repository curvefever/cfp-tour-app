import { mirroredRosterBox } from '../../domain/tournament/roster-box';
import type { TournamentState } from '../../domain/tournament/types';
import { useSetupUpdate } from '../admin/setup/useSetupChange';
import { useTournamentApp } from '../tournament/TournamentProvider';

type StateUpdate = TournamentState | ((current: TournamentState) => TournamentState);

/**
 * The app for the roster tools of the Players tab: `updateState` also rewrites Setup's roster boxes when the edit is
 * made before Confirm & Start, so they always show the roster in use (what the other admins see as any Setup edit).
 * Only an edit made here rewrites them: opening a tournament or a change from another admin never does. Lines typed
 * in the boxes and not loaded yet stay (`mirroredRosterBox`).
 */
export function useRosterApp() {
  const app = useTournamentApp();
  const updateSetup = useSetupUpdate();
  const { state, updateState } = app;

  function updateRoster(updater: StateUpdate) {
    // The stored state is always the caller's own update, run on the latest state: only the boxes read the render's.
    updateState(updater);
    if (state.started) return;
    const next = typeof updater === 'function' ? updater(state) : updater;
    if (next === state) return;
    updateSetup((current) => {
      const texts = mirroredRosterBox(state, next, current);
      const same =
        texts.roster === current.roster &&
        texts.reserves === current.reserves &&
        texts.reserveIndividuals === current.reserveIndividuals;
      return same ? current : { ...current, ...texts };
    });
  }

  return { ...app, updateState: updateRoster };
}
