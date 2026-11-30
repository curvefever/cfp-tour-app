import {
  acceptAppPlan,
  appPlanPlayNow,
  checkAppPlan,
  keepAppPlan,
  type AppPlanCheck,
  type AppPlanKind,
  type AppPlanSaved,
} from './app-plan-replan';
import { layeredReplannable } from './app-written-bracket';
import { planLayeredFor } from './layered-form';
import { layeredGraphText } from './layered-graph';
import type { LayeredPlan } from './layered-plan';
import type { BracketRound } from './layered-search';
import {
  layeredKeptPlayOf,
  layeredPlayOf,
  withLayeredKept,
  withLayeredPlay,
  withoutLayeredPlayNumbers,
} from './rule-versions';
import type { TournamentSettings, TournamentState } from './types';

/**
 * A layered bracket planned again while the table runs (`docs/rules.md`, "Layered bracket"): what `app-plan-replan.ts`
 * does for any bracket the app wrote, with the layered bracket's own plan, and no card for a change that only moves the
 * first Lower rooms.
 */

/** The typed numbers the organiser may change when a new plan is offered. "Expected to play" is the number who play now. */
export const LAYERED_OVERRIDE_KEYS = [
  'layeredInBracket',
  'layeredRounds',
  'layeredLevels',
  'layeredTop',
  'layeredTopCounts',
  'layeredSemiOthers',
] as const;

export type LayeredOverrides = Partial<Pick<TournamentSettings, (typeof LAYERED_OVERRIDE_KEYS)[number]>>;

export type LayeredPlanCheck = AppPlanCheck<LayeredPlan>;

const sameValue = (first: unknown, second: unknown): boolean =>
  JSON.stringify(first) === JSON.stringify(second);

/** The first bracket round of two plans, the Lower level's room sizes and number out left aside: the rest must be equal. */
function sameFirstRoundBesidesLower(inUse: BracketRound, next: BracketRound): boolean {
  if (inUse.waiting !== next.waiting || !sameValue(inUse.firstSemiFinal, next.firstSemiFinal)) return false;
  if (inUse.levels.length !== next.levels.length) return false;
  return inUse.levels.every((level, index) => {
    const other = next.levels[index];
    if (level.level !== 'Lower') return sameValue(level, other);
    return (
      level.level === other.level &&
      level.rooms.length === other.rooms.length &&
      level.top === other.top &&
      level.topGoes === other.topGoes
    );
  });
}

/**
 * Whether two plans differ only in the Lower level's first bracket round: the same levels and rounds, every other level
 * starting with the same players in the same rooms, the Lower level with the same number of rooms and the same top `k`
 * (only its room sizes and the number out differ), and every later round the same. Such a change leaves the later
 * bracket as it is, so it is not worth ending one more player's tournament for (`docs/rules.md`, "Layered bracket").
 */
export function differsOnlyInFirstLowerRooms(inUse: LayeredPlan, next: LayeredPlan): boolean {
  const [inUseFirst, ...inUseLater] = inUse.rounds;
  const [nextFirst, ...nextLater] = next.rounds;
  if (!inUseFirst || !nextFirst) return false;
  const entryBesidesLower = (plan: LayeredPlan) => plan.levels.filter((level) => level.name !== 'Lower');
  const lowerLevels = (plan: LayeredPlan) => plan.levels.filter((level) => level.name === 'Lower').length;
  const sameShape = (plan: LayeredPlan) => [
    plan.levelCount.value,
    plan.topLevel.value,
    plan.bracketRounds.value,
    plan.semiOthers.value,
    plan.lastSemiFinal,
    plan.finalPlayers,
    plan.topCounts,
  ];
  return (
    lowerLevels(inUse) === 1 &&
    lowerLevels(next) === 1 &&
    sameValue(sameShape(inUse), sameShape(next)) &&
    sameValue(entryBesidesLower(inUse), entryBesidesLower(next)) &&
    sameFirstRoundBesidesLower(inUseFirst, nextFirst) &&
    sameValue(inUseLater, nextLater)
  );
}

const LAYERED: AppPlanKind<LayeredPlan> = {
  replannable: layeredReplannable,
  playOf: layeredPlayOf,
  keptPlayOf: layeredKeptPlayOf,
  withPlay: withLayeredPlay,
  withKept: withLayeredKept,
  withoutPlayNumbers: withoutLayeredPlayNumbers,
  expectedKey: 'layeredExpected',
  overrideKeys: LAYERED_OVERRIDE_KEYS,
  planFor: (settings, registered, firstRound) => planLayeredFor(settings, registered, firstRound),
  graphText: layeredGraphText,
  // A card is for a change in the bracket's shape: not for one that only moves the first Lower rooms, unless the plan in
  // use can no longer be played (fewer play than it has in the bracket).
  needsNoCard: (inUse, next, playNow) =>
    playNow >= inUse.inBracket.value && differsOnlyInFirstLowerRooms(inUse, next),
};

/** The number who play now: the roster less the units absent from their last round and not back; before the first table round is sent on, the number expected. */
export const layeredPlayNow = (state: TournamentState): number => appPlanPlayNow(LAYERED, state);

/** Whether the running Admin offers a new plan. `overrides` are the typed numbers the organiser is trying in the card. */
export const checkLayeredPlan = (
  state: TournamentState,
  overrides: LayeredOverrides = {},
): LayeredPlanCheck => checkAppPlan(LAYERED, state, overrides);

/** "Use the new plan": the plan for the number who play now saved, with the typed numbers of the card, or why not. */
export const acceptLayeredPlan = (state: TournamentState, overrides: LayeredOverrides = {}): AppPlanSaved =>
  acceptAppPlan(LAYERED, state, overrides);

/** "Keep the current plan": the card stays away until the number who play moves from the number it is kept at. */
export const keepLayeredPlan = (state: TournamentState): TournamentState => keepAppPlan(LAYERED, state);

/** Whether a new plan is waiting in the running Admin (the card is shown): for the Next Round warning. */
export const layeredPlanWaiting = (state: TournamentState): boolean => checkLayeredPlan(state).kind === 'new';
