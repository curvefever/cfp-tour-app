import { bracketRoundLabels } from '../../../domain/tournament/bracket';
import {
  confirmationSource,
  isInField,
  rosterConfirmationSummary,
  scoredPlayers,
  teamConfirmation,
  type ConfirmationSource,
  type RosterConfirmationSummary,
  type TeamConfirmation,
} from '../../../domain/tournament/confirmations';
import { canDeclare } from '../../../domain/tournament/declared-absences';
import { absenceMarks } from '../../../domain/tournament/likely-absentees';
import { playersOfUnit } from '../../../domain/tournament/unit-seat';
import { buildTeamMap } from '../../../domain/tournament/roster';
import type { TournamentState, TournamentTeam } from '../../../domain/tournament/types';
import { destinationLabel } from './exit-text';

/** What a toggle shows: why the name is confirmed (null: not), and for a likely absentee or a back mark the round it answers. */
export interface ToggleMark {
  source: ConfirmationSource;
  /** "Round 2", named as the Bracket names it: the round a likely absentee was absent from, a back mark answers, or a declaration starts from. */
  round: string | null;
  /** The "?" is the organiser's declaration (absent from `round`), not an absence read from a score. */
  declared: boolean;
  /** After the start a ✓ can be clicked to declare the player absent from the next round (a score no longer locks it). */
  declarable: boolean;
}

/** What the organiser tools show about confirmations; every status read in the components goes through it. */
export interface ConfirmationView {
  toggle: (name: string) => ToggleMark;
  team: (team: TournamentTeam) => TeamConfirmation;
  /** Whether every player of the team is absent (declared, or from their scores): the team's box reads absent. */
  teamAbsent: (team: TournamentTeam) => boolean;
  summary: RosterConfirmationSummary;
}

/** Built once per render of a tools panel and passed down: the scored names are worked out here, not by each row. */
export function confirmationView(state: TournamentState): ConfirmationView {
  const scored = scoredPlayers(state);
  const marks = absenceMarks(state);
  const labels = bracketRoundLabels(state);
  return {
    toggle: (name) => {
      const round = marks.absent.get(name) ?? marks.declared.get(name) ?? marks.back.get(name);
      return {
        source: confirmationSource(state, name, scored, marks),
        round: round === undefined ? null : destinationLabel(round, labels),
        declared:
          marks.declared.has(name) ||
          (round !== undefined && marks.absent.has(name) && state.declaredAbsent?.[name] === round),
        declarable: canDeclare(state) && isInField(state, name),
      };
    },
    team: (team) => teamConfirmation(state, team, scored, marks),
    teamAbsent: (team) => {
      const names = playersOfUnit(buildTeamMap(state), team.teamId);
      return names.length > 0 && names.every((name) => marks.absent.has(name));
    },
    summary: rosterConfirmationSummary(state, scored, marks),
  };
}

/** The muted count in a panel header: "24 of 37 confirmed", or "9 of 13 teams confirmed · 31 of 39 players". */
export function confirmationCountText(summary: RosterConfirmationSummary): string {
  if (summary.teams === undefined) return `${summary.confirmed} of ${summary.total} confirmed`;
  return `${summary.teamsConfirmed} of ${summary.teams} teams confirmed · ${summary.confirmed} of ${summary.total} players`;
}

/** What a screen reader hears for a team's dot. */
export function teamConfirmationText({ confirmed, level, total }: TeamConfirmation): string {
  if (level === 'all') return 'all confirmed';
  if (level === 'none') return 'none confirmed';
  return `${confirmed} of ${total} confirmed`;
}

/** The hover text of a name's toggle: what it shows and what a click does. */
export function toggleTitle({ declarable, declared, round, source }: ToggleMark): string {
  if (declarable && source === 'back') return `Back from ${round} — click to mark absent from the next round`;
  if (declarable && source !== null) return 'Present — click to mark absent from the next round';
  if (source === 'score') return 'Confirmed — has a score';
  if (source === 'back') return `Back from ${round} — click to undo`;
  if (source === 'manual') return 'Confirmed — click to undo';
  if (declared) return `Marked absent from ${round} — click when back`;
  return round === null ? 'Not confirmed yet — click to confirm' : `Absent in ${round} — click when back`;
}
