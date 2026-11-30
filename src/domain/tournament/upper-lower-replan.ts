import { NOT_REPLANNABLE, type AppPlanCheck, type AppPlanSaved } from './app-plan-replan';
import { markAppWrittenStages, replannable, sameStoredValue } from './app-written-bracket';
import { unitLabelPluralLower } from './formats';
import { groupSettingsOf, groupSizesOf } from './group-settings';
import { applyMatchFormats } from './round-match-formats';
import { rosterKeys } from './roster';
import {
  asksBeforeUpperLowerReplan,
  upperLowerKeptPlayOf,
  upperLowerPlayOf,
  withUpperLowerKept,
  withUpperLowerPlay,
} from './rule-versions';
import type { RoomSize, TournamentState } from './types';
import { resolveUpperLowerEntry, upperLowerEntry, upperLowerGraphText, upperLowerUpper } from './upper-lower';
import { upperLowerFinalWins, type UpperLowerFinalWins } from './upper-lower-wins';
import { applyWaterfallGraphEdit } from './waterfall-live-edit';

const sameOf = (before: TournamentState, after: TournamentState): boolean =>
  sameStoredValue(
    [before.rounds, before.cfg, before.gamemodeConfig],
    [after.rounds, after.cfg, after.gamemodeConfig],
  );

export type UpperLowerReplan = { ok: true; state: TournamentState } | { ok: false; message: string };

/**
 * The number entering for `units` units (those still in the roster, when left out), from the settings' "Advance to
 * bracket" or, left empty, from the pooling setting (`resolveUpperLowerEntry`), or why not. A group stage's groups are
 * the real ones.
 */
function entryOf(state: TournamentState, roomSize: RoomSize, units = rosterKeys(state.players).length) {
  const settings = state.settings;
  if (!settings) return upperLowerEntry(units, null, roomSize);
  const groupCount = state.groups.length || groupSizesOf(units, groupSettingsOf(settings).groupSize).length;
  return resolveUpperLowerEntry(
    settings,
    units,
    groupCount,
    roomSize,
    unitLabelPluralLower(state.gameFormat),
  );
}

/**
 * The note the running Admin shows when the typed "Upper rooms" no longer seats with the units entering now: the
 * rooms are then split evenly, by the re-work or, where the bracket asks first, by the new plan. Null when nothing is
 * typed, it seats, or the bracket can't be worked out again.
 */
export function upperLowerUpperFallback(state: TournamentState): string | null {
  const planned = replannable(state);
  const typed = state.settings?.upperLowerUpper.trim() ?? '';
  if (!planned || !typed) return null;
  const entry = entryOf(state, planned.roomSize);
  if (!entry.ok) return null;
  const upper = upperLowerUpper(entry.entry, typed, planned.roomSize);
  if (upper.ok) return null;
  const evenly = asksBeforeUpperLowerReplan(state)
    ? 'The new plan splits the rooms evenly.'
    : 'The rooms are split evenly instead.';
  return `${upper.message} ${evenly}`;
}

/** What an upper and lower bracket comes to for a number of units in the roster. */
export interface UpperLowerPlanned {
  units: number;
  entry: number;
  /** The units that start in the upper rooms, null for half each. */
  upper: number | null;
  /** The typed "Upper rooms" that cannot be seated with `entry`, so that the rooms are split evenly; null otherwise. */
  unseatedUpper: string | null;
  firstRound: number;
  finalWins: UpperLowerFinalWins | null;
}

/**
 * The bracket the settings give `units` units. With `strict` an "Upper rooms" that cannot be seated is refused; otherwise
 * the rooms are split evenly. The Final's uneven wins stay as the settings snapshot has them; a typed number that can't
 * be used reads as the default.
 */
function planFor(
  state: TournamentState,
  bracket: { first: number; roomSize: RoomSize },
  units: number,
  strict: boolean,
): { ok: true; plan: UpperLowerPlanned } | { ok: false; message: string } {
  const entry = entryOf(state, bracket.roomSize, units);
  if (!entry.ok) return entry;
  const upper = upperLowerUpper(entry.entry, state.settings?.upperLowerUpper ?? '', bracket.roomSize);
  if (!upper.ok && strict) return upper;
  const finalWins = upperLowerFinalWins(state.settings, bracket.roomSize);
  return {
    ok: true,
    plan: {
      units,
      entry: entry.entry,
      upper: upper.ok ? upper.upper : null,
      unseatedUpper: upper.ok ? null : (state.settings?.upperLowerUpper.trim() ?? ''),
      firstRound: state.rounds[bracket.first].roundNum,
      finalWins: finalWins.ok ? finalWins.wins : null,
    },
  };
}

/**
 * The upper and lower bracket worked out again from the units still in the roster, with the settings' "Advance to
 * bracket" and "Upper rooms". With `strict` a value that can't be used is refused with the words generation uses (the
 * running Admin's Save); otherwise it is left as it was (an entry no bracket exists for) or, for "Upper rooms", falls
 * back to evenly, so a removal is never blocked by it. A save the Custom bracket engine refuses (a group stage's
 * exit) is refused in both, and the state stays.
 */
function tryReplanUpperLower(state: TournamentState, strict = false): UpperLowerReplan {
  const planned = replannable(state);
  if (!planned) return { ok: true, state };
  const { first, roomSize } = planned;
  const made = planFor(state, planned, rosterKeys(state.players).length, strict);
  if (!made.ok) return strict ? made : { ok: true, state };
  const { entry, upper, firstRound, finalWins } = made.plan;
  const source = state.cfg.poolingPhase === 'group-stage' ? 'groups' : 'qual';
  const edited = applyWaterfallGraphEdit(
    state,
    upperLowerGraphText(entry, roomSize, firstRound, source, upper, undefined, finalWins),
  );
  if (!edited.ok) return strict ? { ok: false, message: edited.error } : { ok: true, state };
  const { gamemodeConfig, rounds } = edited.state;
  const staged = [...rounds.slice(0, first), ...markAppWrittenStages(rounds.slice(first))];
  const replanned = {
    ...edited.state,
    // The snapshot keeps what the form said; the graph is derived, not typed.
    settings: state.settings,
    rounds: applyMatchFormats(staged, gamemodeConfig, first),
  };
  return { ok: true, state: sameOf(state, replanned) ? state : replanned };
}

/**
 * The head count changed during pooling (a withdrawal, a late joiner): an upper and lower bracket of version 1 works its
 * rooms out again from the units still in the roster, the way it did at generation, so the Upper and Lower rooms
 * (and the shortfall check at the entry) follow the real count (`tryReplanUpperLower`, never strict). From version 2
 * nothing changes here: the running Admin offers the new plan (`checkUpperLowerPlan`).
 *
 * Only while the bracket has not been entered: once a bracket round is drawn the rooms stand and a withdrawal ripples
 * as in any Custom bracket. Only while the version is set: a hand edit of the graph ends it. The new text goes through
 * the same save a hand edit does (`applyWaterfallGraphEdit`), which keeps the pooling rounds and their scores, drops
 * the tie picks the new cut lines make stale and checks a group stage's exit against the groups as they stand. The
 * number of the first bracket round stays what the state has (a Swiss's or a group stage's rounds are not counted
 * again once it has started). The new bracket rounds are given their stages again and the match formats, so
 * every format set live or by a per-round override (kept by round name) carries over.
 *
 * A text the count has no bracket for, or a save that is refused, leaves the state as it was: a removal is never
 * blocked by it (the shortfall message at the entry then applies).
 */
export function replanUpperLower(state: TournamentState): TournamentState {
  if (asksBeforeUpperLowerReplan(state)) return state;
  const replan = tryReplanUpperLower(state);
  return replan.ok ? replan.state : state;
}

/** Where a new plan can be offered or used: the bracket asks first, can still be worked out again and has its settings. */
const asking = (state: TournamentState) =>
  asksBeforeUpperLowerReplan(state) && state.settings ? replannable(state) : null;

/** The state saved by a re-work, marked as planned for the units now in the roster. */
const plannedForRoster = (state: TournamentState): TournamentState => ({
  ...state,
  gamemodeConfig: withUpperLowerPlay(state.gamemodeConfig, rosterKeys(state.players).length),
});

/**
 * The re-work "Use the new plan" saves, for the units now in the roster: what the card shows. An "Upper rooms" that no
 * longer seats is split evenly and cleared, so nothing later picks up a number that did not seat. A count no bracket
 * exists for, and a save the Custom bracket engine refuses, are refused.
 */
function newPlanRework(state: TournamentState, bracket: { first: number; roomSize: RoomSize }) {
  const planned = planFor(state, bracket, rosterKeys(state.players).length, false);
  const unseated = planned.ok && planned.plan.unseatedUpper !== null;
  const settings = state.settings && unseated ? { ...state.settings, upperLowerUpper: '' } : state.settings;
  const result = tryReplanUpperLower({ ...state, settings }, true);
  return { planned, result };
}

/**
 * Where the plan in use cannot start the bracket, fewer units being left than the table sends on to it (what Next Round
 * checks): both numbers. Null where it can.
 */
export function upperLowerShortfall(state: TournamentState): { takes: number; units: number } | null {
  const takes = state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes?.length ?? 0;
  const units = rosterKeys(state.players).length;
  return asking(state) && units < takes ? { takes, units } : null;
}

export type UpperLowerPlanCheck = AppPlanCheck<UpperLowerPlanned>;

/**
 * Whether the running Admin offers a new plan for an upper and lower bracket: the re-work for the units now in the
 * roster, against the plan in use. `refused` where that re-work cannot be made. A plan in use that cannot start the
 * bracket (`upperLowerShortfall`) is never `kept`: the card stays until the new plan is used.
 */
export function checkUpperLowerPlan(state: TournamentState): UpperLowerPlanCheck {
  const bracket = asking(state);
  if (!bracket) return { kind: 'none' };
  const units = rosterKeys(state.players).length;
  const madeFor = upperLowerPlayOf(state);
  // At these two numbers the answer is known without working anything out (this runs on every render of Next Round).
  if (units === madeFor) return { kind: 'current', playNow: units };
  const kept = units === upperLowerKeptPlayOf(state);
  if (kept && !upperLowerShortfall(state)) return { kind: 'kept', playNow: units };
  const { planned, result } = newPlanRework(state, bracket);
  if (!result.ok) return { kind: 'refused', message: result.message };
  if (!planned.ok || sameOf(state, result.state)) return { kind: 'current', playNow: units };
  const inUse = madeFor === undefined ? null : planFor(state, bracket, madeFor, false);
  return {
    kind: 'new',
    playNow: units,
    registered: units,
    firstRound: planned.plan.firstRound,
    inUse: inUse?.ok ? inUse.plan : null,
    next: planned.plan,
  };
}

/** "Use the new plan": the re-work for the units now in the roster saved, or why not, in generation's words. */
export function acceptUpperLowerPlan(state: TournamentState): AppPlanSaved {
  const bracket = asking(state);
  if (!bracket) return { ok: false, message: NOT_REPLANNABLE };
  const { result } = newPlanRework(state, bracket);
  return result.ok ? { ok: true, state: plannedForRoster(result.state) } : result;
}

/** "Keep the current plan": the card stays away until the number of units moves from the number it is kept at. */
export function keepUpperLowerPlan(state: TournamentState): TournamentState {
  if (!asking(state) || upperLowerShortfall(state)) return state;
  const units = rosterKeys(state.players).length;
  return { ...state, gamemodeConfig: withUpperLowerKept(state.gamemodeConfig, units) };
}

/**
 * The running Admin's Save of "Advance to bracket" and "Upper rooms": both written to the settings and the bracket
 * worked out again with them, or why not. The version stays, so the app goes on working the rooms out; where it asks
 * first, the plan saved is the one for the units now in the roster.
 */
export function applyUpperLowerFields(
  state: TournamentState,
  fields: { advance: string; upper: string },
): UpperLowerReplan {
  if (!state.settings) return { ok: false, message: 'This tournament has no stored settings.' };
  if (!replannable(state)) {
    return { ok: false, message: 'The bracket has been entered: change its rounds with Edit graph.' };
  }
  const settings = { ...state.settings, upperLowerAdvance: fields.advance, upperLowerUpper: fields.upper };
  const result = tryReplanUpperLower({ ...state, settings }, true);
  if (!result.ok || !asksBeforeUpperLowerReplan(state)) return result;
  return { ok: true, state: plannedForRoster(result.state) };
}
