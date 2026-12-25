import {
  acceptAppPlan,
  appPlanPlayNow,
  checkAppPlan,
  keepAppPlan,
  type AppPlanCheck,
  type AppPlanKind,
  type AppPlanSaved,
} from './app-plan-replan';
import { poolingSourceOf } from './app-plan-form';
import { finalWinsOf } from './finals-wins';
import { ladderReplannable } from './app-written-bracket';
import { planLadderFor } from './ladder-form';
import { ladderGraphText } from './ladder-graph';
import type { LadderPlan } from './ladder-plan';
import {
  ladderKeptPlayOf,
  ladderPlayOf,
  withLadderKept,
  withLadderPlay,
  withoutLadderPlayNumbers,
} from './rule-versions';
import type { TournamentSettings, TournamentState } from './types';

/**
 * A ladder planned again while the table runs (`docs/rules.md`, "Ladder"): what `app-plan-replan.ts` does for any
 * bracket the app wrote, with the ladder's own plan. Every change of the ladder has a card: one player more or less
 * moves a room in the middle and changes the later cuts.
 */

/** The typed numbers the organiser may change when a new plan is offered. "Expected to play" is the number who play now. */
export const LADDER_OVERRIDE_KEYS = ['ladderInLadder', 'ladderRounds', 'ladderOutCounts'] as const;

export type LadderOverrides = Partial<Pick<TournamentSettings, (typeof LADDER_OVERRIDE_KEYS)[number]>>;

export type LadderPlanCheck = AppPlanCheck<LadderPlan>;

const LADDER: AppPlanKind<LadderPlan> = {
  replannable: ladderReplannable,
  playOf: ladderPlayOf,
  keptPlayOf: ladderKeptPlayOf,
  withPlay: withLadderPlay,
  withKept: withLadderKept,
  withoutPlayNumbers: withoutLadderPlayNumbers,
  expectedKey: 'ladderExpected',
  planFor: (settings, registered, firstRound) => planLadderFor(settings, registered, firstRound),
  graphText: (plan, firstRound, settings) =>
    ladderGraphText(plan, firstRound, {
      source: poolingSourceOf(settings),
      finalWins: finalWinsOf(settings),
    }),
};

/** The number who play now: the roster less the units absent from their last round and not back; before the first table round is sent on, the number expected. */
export const ladderPlayNow = (state: TournamentState): number => appPlanPlayNow(LADDER, state);

/** Whether the running Admin offers a new plan. `overrides` are the typed numbers the organiser is trying in the card. */
export const checkLadderPlan = (state: TournamentState, overrides: LadderOverrides = {}): LadderPlanCheck =>
  checkAppPlan(LADDER, state, overrides);

/** "Use the new plan": the plan for the number who play now saved, with the typed numbers of the card, or why not. */
export const acceptLadderPlan = (state: TournamentState, overrides: LadderOverrides = {}): AppPlanSaved =>
  acceptAppPlan(LADDER, state, overrides);

/** "Keep the current plan": the card stays away until the number who play moves from the number it is kept at. */
export const keepLadderPlan = (state: TournamentState): TournamentState => keepAppPlan(LADDER, state);
