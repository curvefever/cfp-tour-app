import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { applyAttempt, playerSwapAttempt, teamSwapAttempt } from './roster-swaps';
import { SwapBox } from './SwapBox';
import { useRosterApp } from './useRosterApp';
import { teamLinePlaceholder } from './walk-up-team';

/** The ⇄ box of a player or a team (MANAGE panels and the ABSENT panel): a name, or "Team name, Player1, …"; a reserve's name takes that reserve. */
export function UnitSwapBox({
  onClose,
  state,
  unit,
}: {
  onClose: () => void;
  state: TournamentState;
  unit: string | TournamentTeam;
}) {
  const app = useRosterApp();
  if (typeof unit === 'string') {
    return (
      <SwapBox
        label={unit}
        onClose={onClose}
        placeholder="Replacement's name, or a reserve's name"
        submit={(text) => applyAttempt(playerSwapAttempt(state, unit, text), app.updateState)}
      />
    );
  }
  return (
    <SwapBox
      label={unit.teamName}
      onClose={onClose}
      placeholder={`${teamLinePlaceholder(unit.members.length)} — or a reserve team's name`}
      submit={(text) =>
        applyAttempt(
          teamSwapAttempt(state, unit, unit.members.length, text, app.runtime.ids),
          app.updateState,
        )
      }
    />
  );
}
