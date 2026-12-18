import { stillAbsentRounds } from '../../domain/tournament/absence-answers';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { declaredRoundOfUnit } from '../../domain/tournament/declared-absences';
import { isLikelyAbsent, latestAbsenceRound } from '../../domain/tournament/likely-absentees';
import { tracksLikelyAbsentees } from '../../domain/tournament/rule-versions';
import { unitDisplay } from '../../domain/tournament/roster';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import type { TournamentState } from '../../domain/tournament/types';
import { toggleTitle } from '../tournament/components/confirmation-view';
import { destinationLabel } from '../tournament/components/exit-text';

/** One name of the Bracket's likely-absent line. */
export interface LikelyAbsentChip {
  /** The roster unit: the player, or the team. */
  unit: string;
  /** What the chip reads: the player's name, or the team's. */
  label: string;
  /** The name the click marks back: the player, or a team's first member (a team is back once any member is). */
  clickName: string;
  /** The hover text, the same as the Players tab's toggle for this name. */
  title: string;
  /** The label of its "Still absent" button, set when the unit's seat in a round in play can be marked absent ("Mark Ann still absent in Round 3"). */
  stillAbsentLabel: string | null;
}

/** The column's seats in the order the Bracket reads: by room, then by seat, byes last. */
function seatedUnits(state: TournamentState, roundIndex: number): string[] {
  const entries = (state.assignments[roundIndex] ?? []).map((entry, index) => ({ ...entry, index }));
  const byRoom = (room: number | null) => room ?? Number.POSITIVE_INFINITY;
  return entries
    .sort((a, b) => byRoom(a.room) - byRoom(b.room) || a.index - b.index)
    .map((entry) => entry.name);
}

/**
 * The units of the rounds in play that are likely absent (`isLikelyAbsent`): each one a name for the organiser to mark
 * back. Before Next Round these are the units answered absent in the round in play; after the draw, the units of the
 * new round still expected missing (not scored there yet). Empty before `absenceVersion` 3.
 */
export function likelyAbsentChips(state: TournamentState): LikelyAbsentChip[] {
  if (!tracksLikelyAbsentees(state)) return [];
  const labels = bracketRoundLabels(state);
  const withdrawn = new Set(state.withdrawnUnits.map((unit) => unit.name));
  const markable = stillAbsentRounds(state);
  const seen = new Set<string>();
  const chips: LikelyAbsentChip[] = [];
  for (const roundIndex of roundsInPlay(state)) {
    for (const unit of seatedUnits(state, roundIndex)) {
      if (seen.has(unit) || withdrawn.has(unit)) continue;
      seen.add(unit);
      const absenceRound = isLikelyAbsent(state, unit) ? latestAbsenceRound(state, unit) : null;
      if (absenceRound === null) continue;
      const { label, members } = unitDisplay(state, unit);
      const round = destinationLabel(absenceRound, labels);
      const markRound = markable.get(unit);
      chips.push({
        unit,
        label,
        clickName: members?.[0] ?? unit,
        title: toggleTitle({
          source: null,
          round,
          declared: declaredRoundOfUnit(state, unit) === absenceRound,
          declarable: false,
        }),
        stillAbsentLabel:
          markRound === undefined
            ? null
            : `Mark ${label} still absent in ${destinationLabel(markRound, labels)}`,
      });
    }
  }
  return chips;
}
