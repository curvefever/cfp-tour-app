import { compareTypedRoster } from './roster-box';
import { removalToUndo, withRemovalReversed } from './removal-undo';
import { removeRosterUnit } from './unit-removal';
import { withLoadedRoster, withoutDrawnSchedule } from './tournament-resets';
import { regenerateForRoster } from './pre-start-roster';
import { rosterKeys } from './roster';
import type { TournamentRuntime } from './runtime';
import { readTournamentSettings } from './tournament-settings';
import type { GameFormatKey, TournamentState } from './types';

/** The state after a pre-start roster edit, and why the schedule could not be redrawn (when it could not). */
export interface PreStartEdit {
  state: TournamentState;
  redrawRefusal?: string;
  /** The redraw was refused and the drawn schedule dropped, so the organiser generates again. */
  scheduleCleared?: boolean;
  /** A reload: the typed units left out because they were removed or swapped out earlier. */
  skipped?: string[];
}

const withRosterCount = (state: TournamentState): TournamentState => ({
  ...state,
  confirmedCount: rosterKeys(state.players).length,
});

/** The three lists a loaded roster is made of. */
type LoadedRoster = Pick<TournamentState, 'players' | 'reserves' | 'reserveIndividuals'>;

const hasGroupStage = (state: TournamentState) => state.rounds.some((round) => round.isGroupStage);

/**
 * Removes a unit before Confirm & Start. `removeRosterUnit` records the withdrawal (the unit shows in
 * ABSENT) and strips it; with a schedule drawn, the schedule is then redone for the smaller roster. A
 * removal is never refused: when generation can't redraw (below the format's minimum, a graph built for
 * the exact count), the plain removal stands (Round 1 keeps a short room) and `redrawRefusal` says why.
 * A group stage is the exception: its settings (a total, qualifiers per group) would stay on a roster
 * they are refused for, so the schedule is cleared (`scheduleCleared`) and the organiser generates again.
 */
export function removeUnitBeforeStart(
  state: TournamentState,
  key: string,
  runtime: TournamentRuntime,
): PreStartEdit {
  const removed = removeRosterUnit(state, key);
  if (!state.rounds.length) return { state: withRosterCount(removed) };
  const regenerated = regenerateForRoster(removed, runtime);
  if (regenerated.status === 'generated') return { state: regenerated.state };
  if (regenerated.status === 'invalid') {
    if (hasGroupStage(removed)) {
      return {
        state: withRosterCount(withoutDrawnSchedule(removed)),
        redrawRefusal: regenerated.message,
        scheduleCleared: true,
      };
    }
    return { state: withRosterCount(removed), redrawRefusal: regenerated.message };
  }
  return { state: withRosterCount(removed) };
}

/**
 * Takes the removal of `name` back before Confirm & Start: the unit is back at its place in the roster, its withdrawal
 * entry is dropped, and a drawn schedule is redone for the roster (the mirror of `removeUnitBeforeStart`). Before
 * Generate that is the roster change alone, and a group stage whose schedule the removal cleared stays cleared. When
 * the schedule cannot be redone for the larger roster nothing changes and `redrawRefusal` says why. Unchanged for a
 * removal that cannot be undone (`canUndoRemoval`).
 */
export function undoRemovalBeforeStart(
  state: TournamentState,
  name: string,
  runtime: TournamentRuntime,
): PreStartEdit {
  const entry = removalToUndo(state, name);
  if (!entry || state.started) return { state };
  const restored = withRosterCount(withRemovalReversed(state, entry));
  if (!state.rounds.length) return { state: restored };
  const regenerated = regenerateForRoster(restored, runtime);
  if (regenerated.status === 'generated') return { state: regenerated.state };
  return { state, redrawRefusal: regenerated.status === 'invalid' ? regenerated.message : NO_SETTINGS };
}

const FORMAT_CHANGED = 'The game format changed, so the drawn schedule no longer fits.';
const NO_SETTINGS = 'This schedule was generated before its settings were stored, so it cannot be redone.';

/** Whether the roster to store is the one in use, unit for unit, in the same order, in the same format. */
function isRosterInUse(state: TournamentState, gameFormat: GameFormatKey, stored: LoadedRoster): boolean {
  const lists = (roster: LoadedRoster) =>
    JSON.stringify([roster.players, roster.reserves, roster.reserveIndividuals]);
  return (
    state.gameFormat === gameFormat &&
    state.confirmedCount === stored.players.length &&
    lists(state) === lists(stored)
  );
}

/**
 * Loads the roster typed in Setup, compared with the roster in use (`compareTypedRoster`): a unit typed again keeps
 * its id, one not typed any more goes, a new one is added, one that left earlier is skipped (`skipped`). A roster
 * that comes out the same is no change: the state is returned as it is and nothing is redrawn. Otherwise, with a
 * schedule already generated, the schedule is redone for the new roster before the start, or dropped (the organiser
 * generates again) when it can't be; `redrawRefusal` says why.
 */
export function reloadRosterBeforeStart(
  state: TournamentState,
  gameFormat: GameFormatKey,
  typed: LoadedRoster,
  runtime: TournamentRuntime,
): PreStartEdit {
  const { skipped, ...stored } = compareTypedRoster(state, typed, runtime.ids);
  if (isRosterInUse(state, gameFormat, stored)) return { state, skipped };
  const reloaded = withLoadedRoster(state, gameFormat, stored);
  if (!state.rounds.length) return { state: reloaded, skipped };
  const dropped = (redrawRefusal: string): PreStartEdit => ({
    state: withoutDrawnSchedule(reloaded),
    redrawRefusal,
    skipped,
  });
  const settings = readTournamentSettings(state.settings);
  if (!settings) return dropped(NO_SETTINGS);
  if (settings.gameFormat !== gameFormat) return dropped(FORMAT_CHANGED);
  const regenerated = regenerateForRoster(reloaded, runtime);
  if (regenerated.status === 'generated') return { state: regenerated.state, skipped };
  return dropped(regenerated.status === 'invalid' ? regenerated.message : NO_SETTINGS);
}
