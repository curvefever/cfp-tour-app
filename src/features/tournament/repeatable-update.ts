import type { TournamentState } from '../../domain/tournament/types';

/**
 * A change the screen can hand to `updateState` as a function, so that it can be worked out again on a newer
 * tournament: `action` run on it, or nothing when it is refused there.
 */
export function ifAccepted(
  action: (current: TournamentState) => { ok: true; state: TournamentState } | { ok: false },
) {
  return (current: TournamentState): TournamentState => {
    const result = action(current);
    return result.ok ? result.state : current;
  };
}
