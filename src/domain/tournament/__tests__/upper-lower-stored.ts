import type { TournamentState } from '../types';

/**
 * The state as a tournament stored before the upper and lower bracket asked first: version 1, which works its rooms
 * out again by itself when the head count changes.
 */
export function storedAtVersionOne(state: TournamentState): TournamentState {
  const { upperLowerPlay: _play, ...gamemodeConfig } = state.gamemodeConfig;
  return { ...state, gamemodeConfig: { ...gamemodeConfig, upperLowerVersion: 1 } };
}
