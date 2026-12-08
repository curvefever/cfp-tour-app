import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { planLadderFor } from '../ladder-form';
import type { LadderPlan } from '../ladder-plan';
import { ladderPlayOf } from '../rule-versions';
import { roundsInPlay } from '../round-columns';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import { isRoundScored } from '../waterfall-steps';
import {
  expectEveryUnitRankedOnce,
  indexOf,
  onlyFinalInPlay,
  playToBracketEntry,
  scoreRound,
} from './dependency-play-fixtures';
import { builtLadder, ladderForm } from './ladder-test-support';
import { pressNextRound } from './play-through';
import type { Setup } from './test-fixtures';

/**
 * A ladder for head to head (rooms of two) generated from the Setup form: 1v1 after a table, 3v3 after a Swiss, 4v4
 * after a group stage, 2v2 with no pooling phase, 1v1 capped at 30; and a 30-team 1v1 ladder played to the Final in
 * dependency play. Every number is the plan's, which is the model's (`plans/b3-ladder-model/expected.txt`).
 */

const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;
const GROUPS = {
  gameFormat: 'team-4v4',
  poolingPhase: 'group-stage',
  groupSize: '4',
  groupExit: 'per-group',
} as const;

function planOf(count: number, setup: Setup): { plan: LadderPlan; firstRound: number } {
  const planned = planLadderFor(ladderForm(setup), count);
  if (!planned.ok) throw new Error(planned.message);
  return planned;
}

/** What room `room` of ladder round `round` is called (both from 0); the round after the last is the two-room stage. */
const roomName = (plan: LadderPlan, firstRound: number, round: number, room: number): string =>
  round === plan.rounds.length && room === 0
    ? 'Semi-Final A'
    : `Round ${firstRound + round} - Room ${room + 1}`;

/** Every bracket round's name, in the plan's order, each a room of two. */
const plannedNames = (plan: LadderPlan, firstRound: number): string[] => [
  ...plan.rounds.flatMap((round, index) =>
    round.rooms.map((_, room) => roomName(plan, firstRound, index, room)),
  ),
  'Semi-Final A',
  roomName(plan, firstRound, plan.rounds.length, 1),
  'Semi-Final B',
  'Final',
];

const bracketRounds = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);

describe.each<[string, number, Setup, number]>([
  ['1v1 after a table', 31, ONE_V_ONE, 22],
  ['3v3 after a Swiss', 37, { gameFormat: 'team-3v3', poolingPhase: 'swiss' }, 26],
  ['4v4 after a group stage, qualifiers per group', 24, GROUPS, 18],
  ['2v2 with no pooling phase', 31, { gameFormat: 'team-2v2', poolingPhase: 'none' }, 28],
  ['1v1 after a table, capped at 30', 53, ONE_V_ONE, 30],
])('a ladder for %s, %i registered', (_, count, setup, inLadder) => {
  const state = builtLadder(count, setup);
  const { plan, firstRound } = planOf(count, setup);

  it(`is a Custom bracket the app marks as a ladder, ${inLadder} in it`, () => {
    expect(bracketLogicOf(state)).toBe('ladder');
    expect(plan.inLadder.value).toBe(inLadder);
    expect(ladderPlayOf(state)).toBe(plan.play.value);
  });

  it('has the planned rounds, every one a room of two', () => {
    expect(bracketRounds(state).map((round) => round.customLabel)).toEqual(plannedNames(plan, firstRound));
    expect(bracketRounds(state).every((round) => round.rooms.length === 1 && round.rooms[0] === 2)).toBe(
      true,
    );
  });

  it('sends pooling places 1-2 to Room 1 of the first ladder round, 3-4 to Room 2, and so on', () => {
    const routes = state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes;
    const rooms = Array.from({ length: inLadder / 2 }, (_, room) =>
      indexOf(state, `Round ${firstRound} - Room ${room + 1}`),
    );
    expect(routes).toEqual(rooms.flatMap((room) => [room, room]));
  });
});

describe('the pooling exit of a head-to-head ladder', () => {
  it('after a Swiss, the ladder starts after its rounds: Round 6 at 31 registered (5 rounds), Round 7 at 37 (6)', () => {
    const swiss = { gameFormat: 'team-3v3', poolingPhase: 'swiss' } as const;
    expect([planOf(31, swiss).firstRound, planOf(37, swiss).firstRound]).toEqual([6, 7]);
  });

  it('after a group stage, each of the 6 groups sends 3 of 4 on', () => {
    expect(builtLadder(24, GROUPS).cfg.qualifiersPerGroup).toBe(3);
  });

  it('a typed 20 the 6 groups cannot share is refused in the group exit’s words, naming the ladder', () => {
    expect(planLadderFor(ladderForm({ ...GROUPS, ladderInLadder: '20' }), 24)).toEqual({
      ok: false,
      message:
        "6 groups can't each send the same number of teams to a ladder: choose Even split or Fair cut.",
    });
  });

  it('with no pooling phase, the entry round sends on everyone who plays, less the last of it on an odd number', () => {
    const none = { gameFormat: 'team-2v2', poolingPhase: 'none' } as const;
    expect(builtLadder(31, none).cfg.qualAdv).toBe(28);
    expect(builtLadder(31, { ...none, ladderExpected: '29' }).cfg.qualAdv).toBe(28);
  });

  it('with no pooling phase above 30, the entry round sends on its best 30', () => {
    expect(builtLadder(37, { gameFormat: 'individual-1v1', poolingPhase: 'none' }).cfg.qualAdv).toBe(30);
  });
});

/** The two units of a room of two, the winner first: the better total over the round's games (distinct scores). */
function winnerFirst(state: TournamentState, label: string): string[] {
  const round = indexOf(state, label);
  const numGames = state.rounds[round].numGames ?? 1;
  const seats = (state.assignments[round] ?? []).filter((entry) => entry.room === 1);
  const scored = seats.map((entry, position) => {
    const keys = scoreKeysForPosition({ roundIndex: round, room: 1, position, numGames });
    return { name: entry.name, score: keys.reduce((total, key) => total + Number(state.scores[key]), 0) };
  });
  expect(scored[0].score, `${label} has no tie`).not.toBe(scored[1].score);
  return scored.sort((first, second) => second.score - first.score).map((unit) => unit.name);
}

/** The first later bracket round each unit is seated in, or null when it is out. */
function nextRoundOf(state: TournamentState, label: string, unit: string): string | null {
  const after = state.rounds.slice(indexOf(state, label) + 1);
  const seated = (round: (typeof after)[number]) =>
    (state.assignments[state.rounds.indexOf(round)] ?? []).some(
      (entry) => entry.name === unit && entry.room !== null,
    );
  return after.find(seated)?.customLabel ?? null;
}

/** Played to the Final in dependency play, every round in play scored before each press; the slowest press, in ms. */
function playToTheFinal(start: TournamentState): { state: TournamentState; slowest: number } {
  let state = start;
  let slowest = 0;
  for (let guard = 0; guard < 40 && !onlyFinalInPlay(state); guard += 1) {
    const unscored = roundsInPlay(state).filter(
      (index) => !state.rounds[index].isFinal && !isRoundScored(state, index),
    );
    for (const index of unscored) state = scoreRound(state, index);
    const started = performance.now();
    state = pressNextRound(state);
    slowest = Math.max(slowest, performance.now() - started);
  }
  expect(onlyFinalInPlay(state), 'the walk reached the Final').toBe(true);
  return { state, slowest };
}

describe('a 30-team 1v1 ladder (43 registered), played to the Final', () => {
  const { plan, firstRound } = planOf(43, ONE_V_ONE);
  const { state: played } = playToTheFinal(playToBracketEntry(builtLadder(43, ONE_V_ONE)));
  const name = (round: number, room: number) => roomName(plan, firstRound, round, room);

  it('is 30 in the ladder, 16 bracket rounds', () => {
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([30, 16]);
  });

  it('sends each match’s winner up a room and its loser down a room, or out from the two lowest matches', () => {
    plan.rounds.forEach((round, index) => {
      round.rooms.forEach((move, room) => {
        const label = name(index, room);
        const [winner, loser] = winnerFirst(played, label);
        expect(nextRoundOf(played, label, winner), `${label} winner`).toBe(
          name(index + 1, move.up ? room - 1 : room),
        );
        const loserGoes = move.out ? null : name(index + 1, move.down ? room + 1 : room);
        expect(nextRoundOf(played, label, loser), `${label} loser`).toBe(loserGoes);
      });
    });
  });

  it('ends in the two-room stage: Semi-Final A to the Final and Semi-Final B, Room 2 to Semi-Final B or out', () => {
    const secondRoom = name(plan.rounds.length, 1);
    const [semiAWinner, semiALoser] = winnerFirst(played, 'Semi-Final A');
    const [roomTwoWinner, roomTwoLoser] = winnerFirst(played, secondRoom);
    const [semiBWinner] = winnerFirst(played, 'Semi-Final B');
    expect(nextRoundOf(played, 'Semi-Final A', semiALoser)).toBe('Semi-Final B');
    expect(nextRoundOf(played, secondRoom, roomTwoWinner)).toBe('Semi-Final B');
    expect(nextRoundOf(played, secondRoom, roomTwoLoser)).toBeNull();
    const finalists = (played.assignments[indexOf(played, 'Final')] ?? []).map((entry) => entry.name);
    expect(finalists.sort()).toEqual([semiAWinner, semiBWinner].sort());
  });

  it('ranks all 43', () => {
    expectEveryUnitRankedOnce(played, 43);
  });
});
