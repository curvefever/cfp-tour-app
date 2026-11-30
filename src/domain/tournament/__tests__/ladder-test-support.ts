import { deriveRoomSize } from '../formats';
import { generateTournament } from '../generation';
import { USUAL_FORM_VALUES } from '../layered-form';
import { planLadder, type LadderPlan } from '../ladder-plan';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { playRound, players } from './layered-test-support';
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

/**
 * A ladder of 31 registered, planned for 28, under way: with `absent` of them away from round 1 on, round 2 is in play
 * and 31 less `absent` play. With none, round 1 is in play and nothing is known of who is away.
 */
export function ladderAt(absent = 0): TournamentState {
  const start = builtLadder(31);
  return absent === 0 ? start : playRound(start, players(start).slice(0, absent));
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
