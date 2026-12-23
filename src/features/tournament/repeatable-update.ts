import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import type { TournamentState } from '../../domain/tournament/types';

/** What is entered about a round: another admin's write can add to these without stopping a change being run again. */
const ENTERED = ['scores', 'absences', 'tieResolutions'] as const;

type EnteredMap = (typeof ENTERED)[number];

/** Whether going from `current` to `next` drops an entry that `shown` did not hold, one the admin never saw. */
function clearsUnseen(
  shown: TournamentState,
  current: TournamentState,
  next: TournamentState,
  maps: readonly EnteredMap[],
): boolean {
  // A tournament stored before a map existed has none of it.
  return maps.some((map) =>
    Object.entries(current[map] ?? {}).some(
      ([key, value]) =>
        value !== null && !(key in (next[map] ?? {})) && !sameStoredValue(shown[map]?.[key], value),
    ),
  );
}

/**
 * A change the screen can hand to `updateState` as a function, so that it can be worked out again on a newer
 * tournament: `action` run on it, or nothing when it is refused there or would clear something entered since the
 * press on `shown`. `guarded` leaves out the maps whose entries `action` moves to another key.
 */
export function ifAccepted(
  shown: TournamentState,
  action: (current: TournamentState) => { ok: true; state: TournamentState } | { ok: false },
  guarded: readonly EnteredMap[] = ENTERED,
) {
  return (current: TournamentState): TournamentState => {
    const result = action(current);
    return result.ok && !clearsUnseen(shown, current, result.state, guarded) ? result.state : current;
  };
}
