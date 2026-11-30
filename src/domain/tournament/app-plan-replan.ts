import { markAppWrittenStages } from './app-written-bracket';
import { expectedToPlay } from './bracket-entry-default';
import { generatedConfig } from './generated-config';
import { likelyAbsentees } from './likely-absentees';
import { rosterKeys } from './roster';
import { applyMatchFormats } from './round-match-formats';
import { MISSING_ROOM_SIZE_MESSAGE } from './round-advance-tools';
import type { TournamentSettings, TournamentState } from './types';
import { applyWaterfallGraphEdit } from './waterfall-live-edit';

/**
 * A bracket the app wrote, planned again while the table runs, whatever its shape. The number who play now is the roster
 * less the players absent from their last round and not back; the app's plan for it is made from the settings the
 * tournament was generated with (everything typed stays as typed, "Expected to play" is that number). When it differs
 * from the plan in use, the running Admin shows both and the organiser chooses: nothing changes by itself. Only until
 * the first bracket round is drawn, and only while the bracket's mark is set: a hand edit ends it.
 */

type GamemodeConfig = TournamentState['gamemodeConfig'];

/** What the re-planning has to know about one kind of plan. */
export interface AppPlanKind<Plan> {
  /** Where this kind of bracket can still be planned again: its mark is set and no bracket round is drawn. */
  replannable: (state: TournamentState) => { first: number } | null;
  /** The number who play that the plan in use was made for, and the one it was kept at (`rule-versions.ts`). */
  playOf: (state: TournamentState) => number | undefined;
  keptPlayOf: (state: TournamentState) => number | undefined;
  withPlay: (config: GamemodeConfig, play: number) => GamemodeConfig;
  withKept: (config: GamemodeConfig, play: number) => GamemodeConfig;
  /** A config without those two numbers. */
  withoutPlayNumbers: (config: GamemodeConfig) => GamemodeConfig;
  /** The setting "Expected to play". */
  expectedKey: keyof TournamentSettings;
  /** The plan the settings give, "Expected to play" already set to the number to plan for. */
  planFor: (
    settings: TournamentSettings,
    registered: number,
    firstRound: number,
  ) => { ok: true; plan: Plan } | { ok: false; message: string };
  graphText: (plan: Plan, firstRound: number) => string;
  /** Whether a change from the plan in use is too small for a card (nothing typed in it). Left out: every change has one. */
  needsNoCard?: (inUse: Plan, next: Plan, playNow: number) => boolean;
}

export type AppPlanCheck<Plan> =
  /** Not this kind of bracket, its bracket is entered, or it has no settings: nothing is planned again. */
  | { kind: 'none' }
  /** The plan for the number who play now cannot be made (or saved): why, and the plan in use stays. */
  | { kind: 'refused'; message: string }
  /** The plan for the number who play now is the plan in use, or differs from it by too little for a card. */
  | { kind: 'current'; playNow: number }
  /** It differs, and the organiser kept the plan in use at this number who play. */
  | { kind: 'kept'; playNow: number }
  /** It differs: both plans, for the card. `inUse` is null when it cannot be worked out again from the settings. */
  | {
      kind: 'new';
      playNow: number;
      registered: number;
      firstRound: number;
      inUse: Plan | null;
      next: Plan;
    };

export type AppPlanSaved = { ok: true; state: TournamentState } | { ok: false; message: string };

/** The number who play now: the roster less the units absent from their last round and not back; before the first table round is sent on, the number expected. */
export function appPlanPlayNow<Plan>(kind: AppPlanKind<Plan>, state: TournamentState): number {
  const roster = rosterKeys(state.players);
  const first = state.rounds.findIndex((round) => round.isWaterfall);
  if (state.curRound === 0 || first === -1) {
    const typed = Number(state.settings?.[kind.expectedKey] ?? '');
    return Number.isInteger(typed) && typed > 0 ? typed : expectedToPlay(roster.length);
  }
  const inRoster = new Set(roster);
  const absent = [...likelyAbsentees(state, first)].filter((unit) => inRoster.has(unit));
  return roster.length - absent.length;
}

/**
 * Lists every object's keys in one order, for a text that says what a value holds: the database gives a tournament back
 * with its keys sorted, so a stored bracket and the same bracket just built do not list them alike.
 */
const withKeysInOrder = (_key: string, value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([first], [second]) => first.localeCompare(second)))
    : value;

function sameBracket<Plan>(
  kind: AppPlanKind<Plan>,
  before: TournamentState,
  after: TournamentState,
): boolean {
  const bracketOf = (state: TournamentState): string =>
    JSON.stringify([state.rounds, state.cfg, kind.withoutPlayNumbers(state.gamemodeConfig)], withKeysInOrder);
  return bracketOf(before) === bracketOf(after);
}

type Planned<Plan> =
  | { ok: false; message: string }
  | {
      ok: true;
      settings: TournamentSettings;
      firstRound: number;
      first: number;
      registered: number;
      next: Plan;
    };

/** The settings with "Expected to play" set to `play`. */
const settingsForPlay = <Plan>(
  kind: AppPlanKind<Plan>,
  settings: TournamentSettings,
  play: number,
): TournamentSettings => ({ ...settings, [kind.expectedKey]: `${play}` });

/** The app's plan for the number who play now, from the stored settings and the typed numbers that replace some of them. */
function planFromState<Plan>(
  kind: AppPlanKind<Plan>,
  state: TournamentState,
  overrides: Partial<TournamentSettings>,
  playNow: number,
): Planned<Plan> {
  const replannable = kind.replannable(state);
  if (!replannable || !state.settings) return { ok: false, message: '' };
  if (!generatedConfig(state)) return { ok: false, message: MISSING_ROOM_SIZE_MESSAGE };
  const settings = { ...state.settings, ...overrides };
  const registered = rosterKeys(state.players).length;
  const firstRound = state.rounds[replannable.first].roundNum;
  const next = kind.planFor(settingsForPlay(kind, settings, playNow), registered, firstRound);
  if (!next.ok) return next;
  return { ok: true, settings, firstRound, first: replannable.first, registered, next: next.plan };
}

/** The plan in use, made again from the stored settings and the number it was made for. Null when that no longer gives a plan. */
function planInUse<Plan>(
  kind: AppPlanKind<Plan>,
  state: TournamentState,
  firstRound: number,
  registered: number,
): Plan | null {
  const play = kind.playOf(state);
  if (play === undefined || !state.settings) return null;
  const settings = settingsForPlay(kind, state.settings, play);
  const made = kind.planFor(settings, Math.max(registered, play), firstRound);
  return made.ok ? made.plan : null;
}

/**
 * The state with the graph of the new plan saved the way a hand edit saves it (`applyWaterfallGraphEdit`): the pooling
 * rounds, their scores and the tie picks that still apply are kept. The new bracket rounds get their stages and match
 * formats again (a per-round override stays by round name), the bracket's mark stays, and the number the plan was made
 * for becomes the number who play now.
 */
function replannedState<Plan>(
  kind: AppPlanKind<Plan>,
  state: TournamentState,
  planned: Extract<Planned<Plan>, { ok: true }>,
  playNow: number,
): AppPlanSaved {
  const text = kind.graphText(planned.next, planned.firstRound);
  const edited = applyWaterfallGraphEdit(state, text);
  if (!edited.ok) return { ok: false, message: edited.error };
  const { first } = planned;
  const staged = [
    ...edited.state.rounds.slice(0, first),
    ...markAppWrittenStages(edited.state.rounds.slice(first)),
  ];
  const gamemodeConfig = edited.state.gamemodeConfig;
  return {
    ok: true,
    state: {
      ...edited.state,
      settings: planned.settings,
      gamemodeConfig: kind.withPlay(gamemodeConfig, playNow),
      rounds: applyMatchFormats(staged, gamemodeConfig, first),
    },
  };
}

/**
 * Whether the running Admin offers a new plan: the app's plan for the number who play now, against the plan in use. It
 * differs when saving it would change the rounds, rooms or routes. `overrides` are the typed numbers the organiser is
 * trying in the card.
 */
export function checkAppPlan<Plan>(
  kind: AppPlanKind<Plan>,
  state: TournamentState,
  overrides: Partial<TournamentSettings> = {},
): AppPlanCheck<Plan> {
  if (!kind.replannable(state) || !state.settings) return { kind: 'none' };
  const playNow = appPlanPlayNow(kind, state);
  const nothingTyped = Object.keys(overrides).length === 0;
  // The plan in use was made from these settings for the number it was made for, and kept at the number it was kept at:
  // at either number the answer is known without planning (this runs on every render of the Next Round panel).
  if (nothingTyped) {
    if (playNow === kind.playOf(state)) return { kind: 'current', playNow };
    if (playNow === kind.keptPlayOf(state)) return { kind: 'kept', playNow };
  }
  const planned = planFromState(kind, state, overrides, playNow);
  if (!planned.ok) return planned.message ? { kind: 'refused', message: planned.message } : { kind: 'none' };
  const candidate = replannedState(kind, state, planned, playNow);
  if (!candidate.ok) return { kind: 'refused', message: candidate.message };
  const typedChanged = (Object.keys(overrides) as Array<keyof TournamentSettings>).some(
    (key) => overrides[key] !== state.settings?.[key],
  );
  if (!typedChanged && sameBracket(kind, state, candidate.state)) return { kind: 'current', playNow };
  const inUse = planInUse(kind, state, planned.firstRound, planned.registered);
  if (nothingTyped && inUse !== null && kind.needsNoCard?.(inUse, planned.next, playNow)) {
    return { kind: 'current', playNow };
  }
  if (!typedChanged && kind.keptPlayOf(state) === playNow) return { kind: 'kept', playNow };
  return {
    kind: 'new',
    playNow,
    registered: planned.registered,
    firstRound: planned.firstRound,
    inUse,
    next: planned.next,
  };
}

/** "Use the new plan": the plan for the number who play now saved, with the typed numbers of the card, or why not. */
export function acceptAppPlan<Plan>(
  kind: AppPlanKind<Plan>,
  state: TournamentState,
  overrides: Partial<TournamentSettings> = {},
): AppPlanSaved {
  if (!kind.replannable(state) || !state.settings) {
    return {
      ok: false,
      message: 'The bracket has been entered or edited by hand: its plan is no longer worked out again.',
    };
  }
  const playNow = appPlanPlayNow(kind, state);
  const planned = planFromState(kind, state, overrides, playNow);
  if (!planned.ok) return { ok: false, message: planned.message };
  return replannedState(kind, state, planned, playNow);
}

/** "Keep the current plan": the card stays away until the number who play moves from the number it is kept at. */
export function keepAppPlan<Plan>(kind: AppPlanKind<Plan>, state: TournamentState): TournamentState {
  if (!kind.replannable(state)) return state;
  return { ...state, gamemodeConfig: kind.withKept(state.gamemodeConfig, appPlanPlayNow(kind, state)) };
}
