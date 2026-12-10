import {
  clickConfirmationAndSeat,
  clickTeamConfirmationAndSeat,
  moveReturningUnit,
} from '../../../domain/tournament/returning-unit';
import { useTournamentApp } from '../TournamentProvider';

/** What a click leads to besides the new state (`returning-unit.ts`): the notice to show and the question to ask. */
type Click = ReturnType<typeof clickConfirmationAndSeat>;

/**
 * Applies a click: stores the new state, shows the alert that says where a returning unit went, and asks about a unit
 * back from an absence whose room is shared with another likely absentee (`window.confirm`): the app moves it to a
 * real match only on a "yes". `player` is a player of the clicked unit.
 */
function useApplyClick(): (click: Click, player: string) => void {
  const app = useTournamentApp();
  return ({ state, notice, question }, player) => {
    app.updateState(state);
    if (!question) {
      if (notice) window.alert(notice);
      return;
    }
    if (!window.confirm(question.question)) {
      window.alert(question.declined);
      return;
    }
    const moved = moveReturningUnit(state, player);
    if (moved.ok) app.updateState(moved.state);
    else window.alert(moved.error);
  };
}

/**
 * What a click on a name's "?" or ✓ does, wherever it is (the Players tab's toggle, the Bracket's likely-absent line):
 * the confirmation click, the returning unit's seat after the draw, and the alert that says where it went.
 */
export function useConfirmationClick(): (name: string) => void {
  const app = useTournamentApp();
  const apply = useApplyClick();
  return (name) => apply(clickConfirmationAndSeat(app.state, name), name);
}

/** What a click on a team's box does (`clickTeamConfirmationAndSeat`); `firstMember` is a player of the team, for a question about its match. */
export function useTeamConfirmationClick(): (team: {
  teamId: string;
  members: Array<{ name: string } | null>;
}) => void {
  const app = useTournamentApp();
  const apply = useApplyClick();
  return (team) => {
    const firstMember = team.members.find((member) => member !== null)?.name ?? team.teamId;
    apply(clickTeamConfirmationAndSeat(app.state, team.teamId), firstMember);
  };
}
