import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { getGameFormat } from '../../domain/tournament/formats';
import { canUndoRemoval } from '../../domain/tournament/removal-undo';
import { drawCannotTakeNewcomer } from '../../domain/tournament/reserves';
import { findUnit } from '../../domain/tournament/roster';
import { nextColumnStart } from '../../domain/tournament/round-columns';
import { returnRefusal, type ReturnRefusal } from '../../domain/tournament/unit-return';
import type { ReturnedUnit, TournamentState, WithdrawnUnit } from '../../domain/tournament/types';
import { destinationLabel } from '../tournament/components/exit-text';

type Labels = ReturnType<typeof bracketRoundLabels>;

/** A unit that left and is not back: what the ABSENT panel lists, what it can do and why it can't come back. */
export interface LeftRow {
  name: string;
  label: string;
  /** The muted words after the name: "removed in Round 3 · never played". */
  detail: string;
  /** The removal can be taken back (↺ Undo) exactly as it was. */
  canUndo: boolean;
  /** Why it can't come back now; null when it can. */
  refusal: ReturnRefusal | null;
}

/** A unit that left and came back during the pooling phase. */
export interface BackRow {
  name: string;
  label: string;
  detail: string;
}

/** The refusals that are the same for every unit that left (the draw, the window); the others belong to one unit. */
const GENERAL_REFUSALS: ReadonlyArray<ReturnRefusal['reason']> = ['closed', 'waterfall-bracket'];

export const isGeneralRefusal = (refusal: ReturnRefusal): boolean =>
  GENERAL_REFUSALS.includes(refusal.reason);

/** The line shown once when nobody can come back, and the reason of one unit that can't while the others can. */
export function returnRefusalText(refusal: ReturnRefusal): string {
  switch (refusal.reason) {
    case 'closed':
      return 'No one can come back once eliminations have started.';
    case 'waterfall-bracket':
      return 'No one can come back to a custom bracket without a pooling phase — its routing is built for the exact entrant count.';
    case 'name-in-use':
      return `can't come back: "${refusal.name}" is registered again`;
    case 'unit-unknown':
      return "can't come back: its players were not recorded when it left";
    case 'group-no-rest':
      return "can't come back: its group has no free match in the rounds left";
    case 'group-replaced':
      return "can't come back during the group stage: its replacement holds its group seat";
    case 'not-left':
      return "can't come back: it is on the roster already";
  }
}

/** The round the unit left in: its name, "the start" before Confirm & Start, nothing for a withdrawal stored without a round. */
function whenText(state: TournamentState, round: number | undefined, labels: Labels): string {
  if (!state.started) return ' before the start';
  return round === undefined ? '' : ` in ${destinationLabel(round, labels)}`;
}

function replacementText(state: TournamentState, replacedBy: string | undefined): string {
  if (replacedBy === undefined) return '';
  const unit = findUnit(state.players, replacedBy) ?? findUnit(state.reserves, replacedBy);
  const label = typeof unit === 'object' ? unit.teamName : replacedBy;
  return ` for ${label}`;
}

function leftDetail(state: TournamentState, unit: WithdrawnUnit, labels: Labels): string {
  const when = whenText(state, unit.round, labels);
  const how =
    unit.reason === 'swapped'
      ? `swapped out${when}${replacementText(state, unit.replacedBy)}`
      : `removed${when}`;
  return state.started && !unit.playedAnyMatch ? `${how} · never played` : how;
}

/** The newest withdrawal of each unit, newest first: a unit that left twice is one row. */
function latestWithdrawals(state: TournamentState): WithdrawnUnit[] {
  const seen = new Set<string>();
  return [...state.withdrawnUnits].reverse().filter((unit) => {
    if (seen.has(unit.name)) return false;
    seen.add(unit.name);
    return true;
  });
}

/** The units that left and are not back, newest first, one row each. */
export function leftRows(state: TournamentState): LeftRow[] {
  const labels = bracketRoundLabels(state);
  return latestWithdrawals(state).map((unit) => ({
    name: unit.name,
    label: unit.label,
    detail: leftDetail(state, unit, labels),
    canUndo: canUndoRemoval(state, unit.name),
    refusal: returnRefusal(state, unit.name),
  }));
}

/** The units that left and came back, newest first, one row each; a unit that has left again is in the left rows instead. */
export function backRows(state: TournamentState): BackRow[] {
  const labels = bracketRoundLabels(state);
  const gone = new Set(state.withdrawnUnits.map((unit) => unit.name));
  const seen = new Set<string>();
  return [...state.returnedUnits]
    .reverse()
    .filter((unit) => {
      if (gone.has(unit.name) || seen.has(unit.name)) return false;
      seen.add(unit.name);
      return true;
    })
    .map((unit) => ({ name: unit.name, label: unit.label, detail: backDetail(unit, labels) }));
}

function backDetail(unit: ReturnedUnit, labels: Labels): string {
  const left = unit.reason === 'swapped' ? 'swapped out' : 'left';
  const when = unit.round === undefined ? '' : ` in ${destinationLabel(unit.round, labels)}`;
  return `${left}${when}, back from ${destinationLabel(unit.returnedRound, labels)}`;
}

/** The refusal every unit that can only come back shares, if there is one: the panel says it once instead of per row. */
export function generalRefusalOf(rows: LeftRow[]): ReturnRefusal | null {
  const refusal = rows.find((row) => !row.canUndo && row.refusal && isGeneralRefusal(row.refusal))?.refusal;
  return refusal ?? null;
}

/** True when the unit that left can be put back one way or the other: its removal can be undone, or it can come back. */
export function canRestore(state: TournamentState, name: string): boolean {
  return canUndoRemoval(state, name) || returnRefusal(state, name) === null;
}

/** What the confirm of a return says when the unit misses qualifying rounds that count as 0 points. */
export function returnConfirmText(
  state: TournamentState,
  label: string,
  missedRounds: number,
  missedMatches?: number,
): string {
  const from = destinationLabel(nextColumnStart(state), bracketRoundLabels(state));
  const misses =
    missedMatches === undefined
      ? `misses ${missedRounds} qualifying rounds, which count as 0 points`
      : missedGroupMatchesText(missedMatches);
  return `"${label}" comes back from ${from} and ${misses}. Earlier results are kept. Bring back?`;
}

/** What a late joiner misses in a group stage: the matches, not the rounds (a rest seat can make up every one). */
export function missedGroupMatchesText(missedMatches: number): string {
  if (missedMatches === 0) return 'misses no group match';
  return missedMatches === 1
    ? 'misses 1 group match, which counts as 0 points'
    : `misses ${missedMatches} group matches, which count as 0 points`;
}

/** The question typed in the Reserves field when its name is one of a unit that left. */
export function returnQuestionText(state: TournamentState, unit: WithdrawnUnit, isTeam: boolean): string {
  const when = whenText(state, unit.round, bracketRoundLabels(state));
  return `"${unit.label}" left this tournament${when}. Bring ${isTeam ? 'it' : 'them'} back with ${isTeam ? 'its' : 'their'} earlier results?`;
}

/** True when a unit that left can't come back for a reason that holds for every unit (the window, the draw). */
function nobodyCanReturn(state: TournamentState): boolean {
  return !state.reserveOpen || drawCannotTakeNewcomer(state) !== null;
}

/** What the confirmation of a removal says about taking it back, and about bringing the unit back later. */
export function undoHint(state: TournamentState): string {
  if (!state.started) return 'You can undo it until the start.';
  const undo = 'You can undo it while this round is in play';
  if (nobodyCanReturn(state)) return `${undo}.`;
  const who = getGameFormat(state.gameFormat)?.teamSize ? 'it' : 'them';
  return `${undo}, and bring ${who} back later from the Absent panel until eliminations start.`;
}
