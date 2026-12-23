import { describe, expect, it } from 'vitest';
import { buildFixedRoomSchedule } from '../fixed-draws';
import { expectedRounds } from '../expected-draw';
import { generatedConfig } from '../generated-config';
import { groupSettingsOfCfg } from '../group-settings';
import { newRound } from '../new-round';
import { meetingCounts, recordRoomHistory } from '../room-history';
import { seedRoundFromPendingPool } from '../round-advance-tools';
import { rosterKeys } from '../roster';
import { buildScheduleRounds } from '../schedule-generation';
import { countSmallerRoomSeats } from '../smaller-room-seats';
import { createDefaultTournamentState } from '../state-defaults';
import type { RoundAssignment, TournamentRound, TournamentState } from '../types';
import { recencyWeight, roomChoiceCost, type RoomChoiceWeights } from '../wave-fill';
import { tieredSeed } from '../wave-draw';
import { mulberry32 } from './fair-cut-fixtures';
import { buildState, scoreCurrentRound, withRulesVersion1 } from './play-through';
import { withSeededRandom } from './seeded-random';
import {
  addLateJoiner,
  advanceScored,
  playToRound,
  scoreByHash,
  spreadConfig,
  startSpread,
  type SpreadKind,
} from './spread-play';

/**
 * Rules version 2: a room draw counts how often a pair has met (`countsMeetings`). A third meeting costs more than a
 * second, in full in pooling and less the nearer the draw is to the end.
 */

const POOLING_ROUNDS = 6;
const SEEDS = [1, 2, 3, 4];

function sixRounds(kind: SpreadKind, count: number, fixed = false) {
  const config = spreadConfig(kind, count, { fixed, nonCounting: 0 });
  return { ...config, setup: { ...config.setup, qualRoundsOverride: String(POOLING_ROUNDS) } };
}

function built(kind: SpreadKind, count: number, fixed = false): TournamentState {
  const state = buildState(sixRounds(kind, count, fixed));
  if (!state) throw new Error(`generation refused: ${kind} ${count}`);
  return state;
}

describe('what a repeat costs (roomChoiceCost)', () => {
  /** A joining a room holding B: the pair met `met` times, last in round 2; round 4 is being drawn. */
  function cost(met: number, weight: number | null, lastRound = 2): number {
    const options: RoomChoiceWeights = {
      roomHistory: { 'a|b': lastRound },
      targetRoundIndex: 4,
      diversityWeight: 1,
      balanceWeight: 0,
      ...(weight === null ? {} : { meetings: { counts: new Map([['a|b', met]]), weight } }),
    };
    return roomChoiceCost({ name: 'a', tierRank: 0 }, 1, new Map([[1, ['b']]]), new Map(), 0, options);
  }

  it('charges a pair met 3 times 3 repeats in full, 2 at half weight and 1 at none', () => {
    const once = recencyWeight(2);
    expect(cost(3, 1)).toBeCloseTo(3 * once, 12);
    expect(cost(3, 0.5)).toBeCloseTo(2 * once, 12);
    expect(cost(3, 0)).toBe(once);
    expect(cost(3, null)).toBe(once);
  });

  it('charges a pair met once the same at every weight', () => {
    for (const weight of [0, 0.3, 1, null]) expect(cost(1, weight)).toBe(recencyWeight(2));
  });

  it('charges nothing for a meeting at or after the round being drawn', () => {
    for (const lastRound of [4, 5]) expect(cost(3, 1, lastRound)).toBe(0);
  });
});

/**
 * Four units and two rooms of two. A met D in three early rounds, and in the round just played A met C and B met D.
 * A and B won that round, so C and D (level on tier) each join one of them: C with A repeats two single meetings,
 * D with A repeats one pair, A and D, for a fourth meeting. Counted in full that fourth meeting is the dearer;
 * uncounted, one repeat beats two.
 */
const PAST_ROOMS = [
  [
    ['A', 'D'],
    ['B', 'C'],
  ],
  [
    ['A', 'D'],
    ['B', 'C'],
  ],
  [
    ['A', 'D'],
    ['B', 'C'],
  ],
  [
    ['A', 'C'],
    ['B', 'D'],
  ],
];

/** A with C in rounds 1 and 2, then with D in rounds 3 and 4: two meetings each, as long as round 4 is counted. */
const TWICE_EACH = [
  [
    ['A', 'C'],
    ['B', 'D'],
  ],
  [
    ['A', 'C'],
    ['B', 'D'],
  ],
  [
    ['A', 'D'],
    ['B', 'C'],
  ],
  [
    ['A', 'D'],
    ['B', 'C'],
  ],
];

function lineUp(rooms: string[][]): RoundAssignment[] {
  return rooms.flatMap((names, index) => names.map((name) => ({ name, room: index + 1, isLucky: false })));
}

/** The state before the draw of round 5, round 4 scored (the first of each room wins), with the given rounds. */
function metOften(rulesVersion: 1 | 2, rounds: TournamentRound[], pastRooms = PAST_ROOMS): TournamentState {
  const assignments = pastRooms.map(lineUp);
  const base = createDefaultTournamentState({ confirmedCount: 4, players: ['A', 'B', 'C', 'D'] });
  const state: TournamentState = {
    ...base,
    gameFormat: 'individual-1v1',
    gamemodeConfig: { rulesVersion, scoring: 'fairpoints' },
    rounds,
    assignments,
    curRound: 3,
    roomHistory: assignments.reduce(
      (history, round, index) => recordRoomHistory(history, round, index),
      {} as Record<string, number>,
    ),
  };
  return scoreCurrentRound(state, 0);
}

const round = (fields: Partial<TournamentRound> = {}) =>
  newRound({ roundNum: 1, players: 4, rooms: [2, 2], advTotal: 4, ...fields });

/** Rounds 1-5 where round 5 is the Semis: the draw of round 5 has progress 1. */
const INTO_SEMIS = [
  round({ isNoElim: true }),
  round({ isNoElim: true }),
  round({ isNoElim: true }),
  round(),
  round({ isSemis: true }),
  round({ isFinal: true }),
];
/** Rounds 1-5 all without elimination: progress 0. */
const IN_POOLING = [1, 2, 3, 4, 5].map(() => round({ isNoElim: true }));
/** Round 5 is the first draw of a double elimination side of two rounds. */
const FIRST_OF_SIDE = [
  ...[1, 2, 3, 4].map(() => round()),
  round({ bracket: 'winners' }),
  round({ bracket: 'winners' }),
];

function partners(seeded: RoundAssignment[]): string[] {
  return [1, 2]
    .map((room) =>
      seeded
        .filter((entry) => entry.room === room)
        .map((entry) => entry.name)
        .sort()
        .join(''),
    )
    .sort();
}

function drawRound5(rulesVersion: 1 | 2, rounds: TournamentRound[], seedingOverride?: 'diversity'): string[] {
  const state = metOften(rulesVersion, rounds);
  const advancing = ['A', 'B', 'C', 'D'].map((name) => ({ name }));
  return partners(tieredSeed({ state, roundIndex: 3, advancing, seedingOverride }).seeded);
}

describe('the count fades as the tournament nears its end', () => {
  it('counts in full in a pooling draw: the pair that met three times is kept apart', () => {
    expect(drawRound5(2, IN_POOLING)).toEqual(['AC', 'BD']);
    expect(drawRound5(1, IN_POOLING)).toEqual(['AD', 'BC']);
  });

  it('counts for nothing in the draw into the Semis: the same draw with and without counts', () => {
    expect(drawRound5(1, INTO_SEMIS)).toEqual(['AD', 'BC']);
    expect(drawRound5(2, INTO_SEMIS)).toEqual(['AD', 'BC']);
  });

  it('counts in full under a diversity override, even into the Semis', () => {
    expect(drawRound5(1, INTO_SEMIS, 'diversity')).toEqual(['AD', 'BC']);
    expect(drawRound5(2, INTO_SEMIS, 'diversity')).toEqual(['AC', 'BD']);
  });

  /** The same pool, drawn as round 5 by the path of double elimination and Custom brackets. */
  function drawFromPool(rulesVersion: 1 | 2, rounds: TournamentRound[], pastRooms = PAST_ROOMS): string[] {
    const state = metOften(rulesVersion, rounds, pastRooms);
    state.pendingBracketSeeds = {
      4: ['A', 'B', 'C', 'D'].map((name, index) => ({
        name,
        tierRank: index < 2 ? 0 : 1,
        pct: 1,
        isLucky: false,
      })),
    };
    expect(seedRoundFromPendingPool(state, 4)).toBeNull();
    return partners(state.assignments[4]);
  }

  it('counts in full in the first draw of a double elimination side, and not in the draw into its last round', () => {
    const early = IN_POOLING.map((entry) => ({ ...entry, isNoElim: false }));
    const lastOfSide = [...early.slice(0, 3), round({ bracket: 'winners' }), round({ bracket: 'winners' })];
    expect(drawFromPool(2, FIRST_OF_SIDE)).toEqual(['AC', 'BD']);
    expect(drawFromPool(1, FIRST_OF_SIDE)).toEqual(['AD', 'BC']);
    expect(drawFromPool(2, lastOfSide)).toEqual(['AD', 'BC']);
  });

  it('counts the round just played in a pool draw', () => {
    // Without round 4, A has met D once and C twice: D would join A again.
    expect(drawFromPool(2, FIRST_OF_SIDE, TWICE_EACH)).toEqual(['AC', 'BD']);
  });
});

/** How many pairs met `times` times or more over the line-ups. */
function pairsMet(lineUps: RoundAssignment[][], times: number): number {
  const counts = meetingCounts({ assignments: lineUps }, lineUps.length - 1);
  return [...counts.values()].filter((met) => met >= times).length;
}

function expectEveryUnitOnce(lineUps: RoundAssignment[][], units: string[]): void {
  expect(lineUps).toHaveLength(POOLING_ROUNDS);
  for (const entries of lineUps) {
    expect(entries.map((entry) => entry.name).sort()).toEqual([...units].sort());
  }
}

function expectSmallerSeatsLevel(lineUps: RoundAssignment[][], units: string[]): void {
  const counts = countSmallerRoomSeats(lineUps);
  const seats = units.map((name) => counts[name] ?? 0);
  expect(Math.max(...seats) - Math.min(...seats)).toBeLessThanOrEqual(1);
}

/** The six rounds of an adaptive table played out, round 1 shuffled by the seed. */
function playedTable(kind: SpreadKind, count: number, seed: number, version1: boolean): RoundAssignment[][] {
  return withSeededRandom(seed, () => {
    const state = built(kind, count);
    const start = version1 ? withRulesVersion1(state) : state;
    return playToRound(start, POOLING_ROUNDS - 1).state.assignments.slice(0, POOLING_ROUNDS);
  });
}

/** The six published rounds of a table, from the roster in an order shuffled by the seed, as generation builds them. */
function publishedTable(state: TournamentState, seed: number, rulesVersion: 1 | 2): RoundAssignment[][] {
  const config = generatedConfig(state);
  if (!config) throw new Error('not generated');
  const random = mulberry32(seed);
  const roster = rosterKeys(state.players)
    .map((name) => ({ name, order: random() }))
    .sort((a, b) => a.order - b.order)
    .map(({ name }) => name);
  const schedule = buildScheduleRounds({
    bracketPhase: 'single-elimination',
    poolingPhase: 'qual-table',
    config: { n: roster.length, qualAdv: state.cfg.qualAdv ?? 16, ...groupSettingsOfCfg(state.cfg) },
    format: { ...config, rulesVersion },
    roster,
  });
  if (!schedule.ok) throw new Error(schedule.error);
  return schedule.rounds.slice(0, POOLING_ROUNDS).map((entry) => entry.fixedRoomAssignments ?? []);
}

/**
 * The repeats counted per shape: pairs meeting 4 times or more in FFA; 3 times or more in rooms of four teams, where
 * six rounds never reach 4. At 37 teams no pair reaches 3 either, at both versions.
 */
const SHAPES: Array<[SpreadKind, number, number, 'fewer' | 'none']> = [
  ['ffa', 31, 4, 'fewer'],
  ['ffa', 37, 4, 'fewer'],
  ['ffa', 43, 4, 'fewer'],
  ['ffa', 53, 4, 'fewer'],
  ['2v2v2v2', 25, 3, 'fewer'],
  ['2v2v2v2', 37, 3, 'none'],
];

function expectRepeats(counted: number, uncounted: number, outcome: 'fewer' | 'none'): void {
  if (outcome === 'none') expect([counted, uncounted]).toEqual([0, 0]);
  else expect(counted).toBeLessThan(uncounted);
}

describe('a qualification table of six rounds meets the same pairs less often', () => {
  it.each(SHAPES)('%s at %i, drawn round by round (pairs met %i+ times)', (kind, count, times, outcome) => {
    let counted = 0;
    let uncounted = 0;
    for (const seed of SEEDS) {
      const lineUps = playedTable(kind, count, seed, false);
      const units = lineUps[0].map((entry) => entry.name);
      expectEveryUnitOnce(lineUps, units);
      expectSmallerSeatsLevel(lineUps, units);
      counted += pairsMet(lineUps, times);
      uncounted += pairsMet(playedTable(kind, count, seed, true), times);
    }
    expectRepeats(counted, uncounted, outcome);
  });

  it.each(SHAPES)('%s at %i, published (pairs met %i+ times)', (kind, count, times, outcome) => {
    const state = built(kind, count, true);
    const units = rosterKeys(state.players);
    let counted = 0;
    let uncounted = 0;
    for (const seed of SEEDS) {
      const lineUps = publishedTable(state, seed, 2);
      expectEveryUnitOnce(lineUps, units);
      expectSmallerSeatsLevel(lineUps, units);
      counted += pairsMet(lineUps, times);
      uncounted += pairsMet(publishedTable(state, seed, 1), times);
    }
    expectRepeats(counted, uncounted, outcome);
  });

  it('generation publishes the counted schedule', () => {
    // Four rooms of eight and no byes: round 1 is in the order generation drew from.
    const state = withSeededRandom(1, () => built('ffa', 32, true));
    const published = state.rounds.slice(0, POOLING_ROUNDS).map((entry) => entry.fixedRoomAssignments ?? []);
    const sizes = state.rounds.slice(0, POOLING_ROUNDS);
    const order = published[0].map((entry) => entry.name);
    expect(published).toEqual(buildFixedRoomSchedule(order, sizes, true).rounds);
    expect(published).not.toEqual(buildFixedRoomSchedule(order, sizes).rounds);
  });
});

describe('a version 2 draw is a function of the state', () => {
  it('draws the same round after Previous, and the expected draw shows it', () => {
    const played = withSeededRandom(1, () => playToRound(startSpread(sixRounds('ffa', 37)), 4).state);
    const scored = scoreByHash(played).state;
    const expected = expectedRounds(scored)?.get(5)?.assignments;
    const first = advanceScored(played).state;
    const again = advanceScored({ ...first, curRound: 4 }).state;
    expect(again.assignments[5]).toEqual(first.assignments[5]);
    expect(again.roomHistory).toEqual(first.roomHistory);
    expect(expected).toEqual(first.assignments[5]);
  });
});

describe('a published draw at rules version 1', () => {
  it('redraws the rounds left for a late joiner as before counting', () => {
    const generated = withSeededRandom(1, () => built('2v2v2v2', 13, true));
    const order = generated.rounds[0].fixedRoomAssignments?.map((entry) => entry.name) ?? [];
    const uncounted = buildFixedRoomSchedule(order, generated.rounds.slice(0, POOLING_ROUNDS));
    const rounds = generated.rounds.map((entry, index) =>
      index < POOLING_ROUNDS ? { ...entry, fixedRoomAssignments: uncounted.rounds[index] } : entry,
    );
    const state = withRulesVersion1({
      ...generated,
      rounds,
      assignments: [uncounted.rounds[0]],
      roomHistory: uncounted.roomHistory,
    });
    expect(redrawnWithJoiner(state)).toEqual(REDRAWN_13);
    const counting = { ...state, gamemodeConfig: { ...state.gamemodeConfig, rulesVersion: 2 as const } };
    expect(redrawnWithJoiner(counting)).not.toEqual(REDRAWN_13);
  });

  /** Rounds 2-6 after a late joiner, each as `unit:room`. */
  function redrawnWithJoiner(state: TournamentState): string[] {
    return addLateJoiner(state)
      .rounds.slice(1, POOLING_ROUNDS)
      .map((entry) =>
        (entry.fixedRoomAssignments ?? []).map((seat) => `${seat.name}:${seat.room ?? '-'}`).join(' '),
      );
  }
});

/** Captured from the draw before meetings were counted (d385678d). */
const REDRAWN_13 = [
  't7:3 t12:4 t2:3 t5:4 t9:3 t13:4 t11:1 t4:2 t3:2 t10:1 t6:1 t8:2 t1:2 tJOIN:1',
  't4:3 t10:4 t8:4 t2:3 t9:4 tJOIN:3 t11:1 t7:2 t3:2 t6:1 t12:2 t1:1 t5:1 t13:2',
  't11:3 t3:4 t6:3 t5:4 t13:3 tJOIN:4 t4:1 t7:2 t10:2 t12:1 t8:1 t1:2 t2:2 t9:1',
  't4:3 t3:4 t12:4 t1:3 t5:4 t13:3 t11:1 t7:2 t10:1 t6:2 t8:2 t2:1 t9:1 tJOIN:2',
  't11:3 t10:4 t6:4 t1:3 t2:4 tJOIN:3 t4:1 t7:2 t3:1 t12:2 t8:1 t5:2 t9:1 t13:2',
];
