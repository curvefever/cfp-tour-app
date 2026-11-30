import { deriveRoomSize } from '../formats';
import { generateTournament } from '../generation';
import { USUAL_FORM_VALUES } from '../layered-form';
import { planLadder, type LadderPlan } from '../ladder-plan';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentState } from '../types';
import { requireGameFormat, rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';

/** What the tests of a ladder generated from the Setup form share. */

/** FFA with the organiser's usual table: four rounds with the first not counted, so the ladder starts at Round 5. */
export const LADDER_SETUP = {
  gameFormat: 'ffa-individual',
  poolingPhase: 'qual-table',
  ...USUAL_FORM_VALUES,
} as const;

export const FIRST_LADDER_ROUND = 5;

export const LADDER_ROOM = deriveRoomSize(requireGameFormat('ffa-individual'));

export const ladderForm = (setup: Setup = {}) =>
  createDefaultSetup({ scheduleLogic: 'ladder', ...LADDER_SETUP, ...setup });

export function generateLadder(count: number, setup: Setup = {}) {
  const form = ladderForm(setup);
  return generateTournament(
    createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
    form,
    testRuntime(),
  );
}

export function builtLadder(count: number, setup: Setup = {}): TournamentState {
  return startedState(generateLadder(count, setup));
}

export function ladderPlanFor(count: number): LadderPlan {
  const planned = planLadder({ registered: count, roomSize: LADDER_ROOM, firstRound: FIRST_LADDER_ROUND });
  if (!planned.ok) throw new Error(planned.message);
  return planned.plan;
}

/** What the plan calls room `room` of ladder round `round` (both from 0); the round after the last is the two-room stage. */
export const ladderRoomName = (plan: LadderPlan, round: number, room: number): string =>
  round === plan.rounds.length && room === 0
    ? 'Semi-Final A'
    : `Round ${FIRST_LADDER_ROUND + round} - Room ${room + 1}`;
