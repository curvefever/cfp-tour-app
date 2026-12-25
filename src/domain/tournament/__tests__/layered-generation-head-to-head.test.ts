import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { planLayeredFor } from '../layered-form';
import { poolingPlaces } from '../pooling-place';
import { roundsInPlay } from '../round-columns';
import { scoreKeysForPosition } from '../scoring';
import { createDefaultSetup } from '../state-defaults';
import type { TournamentState } from '../types';
import {
  expectEveryUnitRankedOnce,
  indexOf,
  playDependency,
  playToBracketEntry,
  scoreBySeat,
  STRATEGIES,
} from './dependency-play-fixtures';
import { built, generate, layeredPlanOf, plannedLevelRounds, seatedRooms } from './layered-test-support';
import { pressNextRound } from './play-through';
import type { Setup } from './test-fixtures';

/**
 * A layered bracket for head to head (rooms of two) generated from the Setup form: 1v1 and 3v3 after a table at the
 * awkward counts, 3v3 after a Swiss, 4v4 after a group stage, 1v1 with no pooling phase; and a 1v1 bracket played to
 * the Final, its best losers chosen by pooling place.
 */

const ONE_V_ONE_QUAL = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;
const COUNTS = [31, 37, 43, 53];
const ONE_V_ONE_NONE = { gameFormat: 'individual-1v1', poolingPhase: 'none' } as const;
const ONE_V_ONE_GROUPS = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'group-stage',
  groupSize: '4',
  groupExit: 'fair-cut',
} as const;

/** Fields with a level of more than 26 rooms, so Rooms AA and on: the last number is the rooms of the biggest level. */
const PAST_Z: Array<[string, number, Setup, number]> = [
  ['1v1 with no pooling phase', 78, ONE_V_ONE_NONE, 27],
  ['1v1 with no pooling phase', 91, ONE_V_ONE_NONE, 37],
  ['1v1 with no pooling phase', 109, ONE_V_ONE_NONE, 45],
  ['1v1 after a table', 92, ONE_V_ONE_QUAL, 27],
  ['1v1 after a table', 97, ONE_V_ONE_QUAL, 28],
  ['1v1 after groups of 4, fair cut', 109, ONE_V_ONE_GROUPS, 32],
];

const CASES: Array<[string, number, Setup]> = [
  ...COUNTS.flatMap((count): Array<[string, number, Setup]> => [
    ['1v1 after a table', count, ONE_V_ONE_QUAL],
    ['3v3 after a table', count, { gameFormat: 'team-3v3', poolingPhase: 'qual-table' }],
  ]),
  ['3v3 after a Swiss of 5 rounds', 31, { gameFormat: 'team-3v3', poolingPhase: 'swiss' }],
  ...[16, 24].flatMap((count): Array<[string, number, Setup]> => [
    [
      '4v4 after groups of 4, qualifiers per group',
      count,
      { gameFormat: 'team-4v4', poolingPhase: 'group-stage', groupSize: '4', groupExit: 'per-group' },
    ],
    [
      '4v4 after groups of 4, fair cut',
      count,
      { gameFormat: 'team-4v4', poolingPhase: 'group-stage', groupSize: '4', groupExit: 'fair-cut' },
    ],
  ]),
  ['1v1 with no pooling phase', 31, ONE_V_ONE_NONE],
  ...PAST_Z.map(([name, count, setup]): [string, number, Setup] => [name, count, setup]),
];

const bracketRounds = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);

describe.each(CASES)('a layered bracket for %s, %i registered', (_, count, setup) => {
  const state = built(count, setup);
  const { plan, firstRound } = layeredPlanOf(count, setup);
  const planned = plannedLevelRounds(plan, firstRound);

  it('is a Custom bracket the app marks as layered, with the planned rounds and rooms, every room of two', () => {
    expect(bracketLogicOf(state)).toBe('layered');
    expect(bracketRounds(state).map((round) => [round.customLabel, round.rooms])).toEqual(
      planned.map(({ name, rooms }) => [name, rooms]),
    );
    expect(bracketRounds(state).every((round) => round.rooms.every((seats) => seats === 2))).toBe(true);
  });

  it('stores every round with best losers as the best of place 2 by pooling place, where its winners go', () => {
    for (const { name, level } of planned) {
      const round = state.rounds[indexOf(state, name)];
      if (!level || level.best === 0) {
        expect(round.waterfallBest, name).toBeUndefined();
        continue;
      }
      expect(round.waterfallBest, name).toMatchObject({ place: 2, count: level.best, byPoolingPlace: true });
      const destination = state.rounds[round.waterfallBest?.destination ?? -1];
      expect(destination.customLabel, name).toBe(
        level.topGoes === 'stay'
          ? `Round ${Number(name.split(' ')[1]) + 1} - ${level.level}`
          : 'Semi-Final B',
      );
    }
  });

  it('marks the stages as for FFA: the Semi-Finals Semis, the Final Finals, the others the bracket rounds', () => {
    for (const round of bracketRounds(state)) {
      const label = round.customLabel ?? '';
      const stage = label.startsWith('Semi-Final') ? 'semis' : label === 'Final' ? 'finals' : 'bracket';
      expect(round.graphMatchStage, label).toBe(stage);
    }
  });
});

describe('the pooling exit of a head-to-head layered bracket', () => {
  it('3v3 after a Swiss: the bracket starts after its 5 rounds', () => {
    expect(layeredPlanOf(31, { gameFormat: 'team-3v3', poolingPhase: 'swiss' }).firstRound).toBe(6);
  });

  it('4v4 at 24 after 6 groups of 4: qualifiers per group send a size the groups share, a fair cut the clean 16', () => {
    const perGroup = { gameFormat: 'team-4v4', poolingPhase: 'group-stage', groupSize: '4' } as const;
    expect(layeredPlanOf(24, { ...perGroup, groupExit: 'per-group' }).plan.inBracket.value).toBe(18);
    expect(layeredPlanOf(24, { ...perGroup, groupExit: 'fair-cut' }).plan.inBracket.value).toBe(16);
  });

  it('4v4 at 24 per group: a typed 20 in the bracket the 6 groups can’t share is refused in the group exit’s words', () => {
    const planned = planLayeredFor(
      createDefaultSetup({
        scheduleLogic: 'layered',
        gameFormat: 'team-4v4',
        poolingPhase: 'group-stage',
        groupSize: '4',
        groupExit: 'per-group',
        layeredInBracket: '20',
      }),
      24,
    );
    expect(planned).toEqual({
      ok: false,
      message:
        "6 groups can't each send the same number of teams to a layered bracket: choose Even split or Fair cut.",
    });
  });

  it('4v4 at 24 per group: each group sends the same number on, 3 of 4', () => {
    const state = built(24, {
      gameFormat: 'team-4v4',
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit: 'per-group',
    });
    expect(state.cfg.qualifiersPerGroup).toBe(3);
  });

  it('1v1 with no pooling phase at 31: all 28 who play are in; with 27 expected to play, 26', () => {
    const none = { gameFormat: 'individual-1v1', poolingPhase: 'none' } as const;
    expect(layeredPlanOf(31, none).plan.inBracket.value).toBe(28);
    const planned = planLayeredFor(
      createDefaultSetup({ scheduleLogic: 'layered', ...none, layeredExpected: '27' }),
      31,
    );
    if (!planned.ok) throw new Error(planned.message);
    expect([planned.plan.play.value, planned.plan.inBracket.value]).toEqual([27, 26]);
  });

  it('the match format selects reach their own rounds, as for FFA', () => {
    const state = built(53, { ...ONE_V_ONE_QUAL, bracketBestOf: '3', semisBestOf: '5', finalsBestOf: '7' });
    const bestOf = (label: string) => state.rounds[indexOf(state, label)].bestOf;
    expect([
      bestOf('Round 5 - Lower'),
      bestOf('Semi-Final A'),
      bestOf('Semi-Final B'),
      bestOf('Final'),
    ]).toEqual([3, 5, 5, 7]);
  });

  it('a Swiss before a format of three teams a room is refused at generation', () => {
    expect(generate(31, { gameFormat: 'team-2v2v2', poolingPhase: 'swiss' }).status).toBe('invalid');
  });
});

/**
 * Each room of two of a round scored: the better-placed unit (by pooling place) wins 100, the other loses by
 * 50 + its pooling place, so the worse-placed a loser the closer its loss: by score the worst-placed losers would be
 * the best.
 */
function scoreBetterPlaceWins(state: TournamentState, label: string): TournamentState {
  const roundIndex = indexOf(state, label);
  const place = poolingPlaces(state);
  const scores = { ...state.scores };
  const seats = (state.assignments[roundIndex] ?? []).filter((seat) => seat.room !== null);
  for (const room of new Set(seats.map((seat) => seat.room as number))) {
    const pair = seats.filter((seat) => seat.room === room);
    const better = Math.min(...pair.map((seat) => place(seat.name) ?? 0));
    pair.forEach((seat, position) => {
      const own = place(seat.name) ?? 0;
      scores[scoreKeysForPosition({ roundIndex, room, position })[0]] = own === better ? 100 : 50 + own;
    });
  }
  return { ...state, scores };
}

/** The pooling places of a round's units, room by room in the order drawn. */
function placesByRoom(state: TournamentState, label: string): number[][] {
  const place = poolingPlaces(state);
  const rooms = new Map<number, number[]>();
  for (const seat of state.assignments[indexOf(state, label)] ?? []) {
    const room = seat.room as number;
    rooms.set(room, [...(rooms.get(room) ?? []), place(seat.name) ?? 0]);
  }
  return [...rooms.keys()].sort((first, second) => first - second).map((room) => rooms.get(room) ?? []);
}

const namesIn = (state: TournamentState, label: string): string[] =>
  (state.assignments[indexOf(state, label)] ?? []).map((seat) => seat.name);

describe('playing the 53-registered 1v1 layered bracket to the Final', () => {
  const entered = playToBracketEntry(built(53, ONE_V_ONE_QUAL));
  const afterFirst = pressNextRound(
    scoreBetterPlaceWins(scoreBetterPlaceWins(entered, 'Round 4 - Upper'), 'Round 4 - Lower'),
  );

  it('the 4 best-placed losers of Round 4 - Lower go on (25 to 28), not the 4 closest losses', () => {
    const place = poolingPlaces(afterFirst);
    const lowerPlaces = namesIn(afterFirst, 'Round 5 - Lower').map((name) => place(name));
    expect(lowerPlaces).toEqual(expect.arrayContaining([25, 26, 27, 28]));
    for (const out of [29, 30, 37, 40]) expect(lowerPlaces).not.toContain(out);
  });

  it('pins the draw of Round 5 - Lower: the Upper level’s losers meet the 4 best losers, the last seeds, the 1st pick the highest', () => {
    expect(placesByRoom(afterFirst, 'Round 5 - Lower')).toEqual([
      [8, 28],
      [7, 27],
      [6, 26],
      [5, 25],
      [9, 24],
      [10, 23],
      [11, 22],
      [12, 21],
      [13, 20],
      [14, 19],
      [15, 18],
      [16, 17],
    ]);
  });

  it('Semi-Final A’s loser plays on in Round 7 - Lower, and Semi-Final B and the Final are filled', () => {
    let state = afterFirst;
    for (let guard = 0; guard < 10 && !state.rounds[state.curRound].isFinal; guard += 1) {
      for (const index of roundsInPlay(state))
        if (!state.rounds[index].isFinal) state = scoreBySeat(state, index);
      state = pressNextRound(state);
    }
    const semiFinalA = state.assignments[indexOf(state, 'Semi-Final A')] ?? [];
    const loser = semiFinalA[1]?.name;
    expect(namesIn(state, 'Round 7 - Lower')).toContain(loser);
    expect(namesIn(state, 'Semi-Final B')).toHaveLength(2);
    expect(namesIn(state, 'Final')).toEqual(expect.arrayContaining([semiFinalA[0]?.name]));
    expect(namesIn(state, 'Final')).toHaveLength(2);
  });
});

/**
 * The best losers by pooling place are the last seeds of the round they join, in their race order (`bestPickSeedVersion`
 * 1): the pick with the k-th best place meets the k-th best of the units that came by a line, counted from the other end.
 */
/** Only the plan for 53 registered has best losers: the awkward counts of a BEST line are in `best-pick-seed.test.ts`. */
describe.each([53])('the best losers of a 1v1 layered bracket at %i registered', (count) => {
  it('are seeded after every other arrival of each round, in the order of their pooling places', () => {
    let state = playToBracketEntry(built(count, ONE_V_ONE_QUAL));
    let checked = 0;
    for (let guard = 0; guard < 12 && !state.rounds[state.curRound].isFinal; guard += 1) {
      for (const index of roundsInPlay(state)) {
        state = scoreBetterPlaceWins(state, state.rounds[index].customLabel ?? '');
      }
      state = pressNextRound(state);
      for (const index of roundsInPlay(state)) checked += checkPicksSeededLast(state, index);
    }
    expect(checked).toBeGreaterThan(0);
  });
});

/** Checks the picks of a drawn round are its last seeds; the number of picks it holds. */
function checkPicksSeededLast(state: TournamentState, roundIndex: number): number {
  const place = poolingPlaces(state);
  const seats = (state.assignments[roundIndex] ?? []).filter((seat) => seat.room !== null);
  const picks = seats
    .filter((seat) => seat.pick !== undefined)
    .sort((first, second) => (first.pick ?? 0) - (second.pick ?? 0));
  if (picks.length === 0 || picks.length * 2 > seats.length) return 0;
  expect(picks.map((seat) => place(seat.name))).toEqual(
    [...picks.map((seat) => place(seat.name))].sort((first, second) => (first ?? 0) - (second ?? 0)),
  );
  const others = seats
    .filter((seat) => seat.pick === undefined)
    .map((seat) => seat.seed ?? 0)
    .sort((first, second) => first - second);
  picks.forEach((pick, index) => {
    const opponent = seats.find((seat) => seat.room === pick.room && seat.name !== pick.name);
    expect(opponent?.seed, `pick ${index + 1} of round ${roundIndex}`).toBe(others[picks.length - 1 - index]);
  });
  return picks.length;
}

/** The bracket played from its entry with the better pooling place always winning, until the Final is drawn. */
function playedToTheFinal(start: TournamentState): TournamentState {
  let state = playToBracketEntry(start);
  for (let guard = 0; guard < 20 && !state.rounds[state.curRound].isFinal; guard += 1) {
    for (const index of roundsInPlay(state)) {
      state = scoreBetterPlaceWins(state, state.rounds[index].customLabel ?? '');
    }
    state = pressNextRound(state);
  }
  return state;
}

/** Every bracket round seats every room of two, so the Final was reached with no empty seat. */
function expectEveryRoomFull(state: TournamentState): void {
  expect(state.rounds[state.curRound].isFinal).toBe(true);
  for (const round of bracketRounds(state)) {
    expect(seatedRooms(state, round.customLabel ?? ''), round.customLabel).toEqual(round.rooms);
  }
}

describe('a head-to-head layered bracket where the Upper level rests', () => {
  const SIXTEEN = {
    gameFormat: 'team-2v2',
    poolingPhase: 'swiss',
    swissRoundsOverride: '4',
    layeredExpected: '16',
    layeredInBracket: '16',
    layeredRounds: '7',
  } as const;

  it('16 teams: the columns leave the Upper level a round off, set on Semi-Final A', () => {
    const rounds = bracketRounds(built(16, SIXTEEN));
    expect(rounds.map((round) => round.waterfallColumn)).toEqual([1, 1, 2, 2, 3, 4, 4, 5, 6, 7]);
    expect(rounds.filter((round) => round.waterfallColumnSet).map((round) => round.customLabel)).toEqual([
      'Semi-Final A',
    ]);
  });

  it('16 teams: plays to the Final, the losers the Upper level held meeting no rematch', () => {
    const state = playedToTheFinal(built(16, SIXTEEN));
    expectEveryRoomFull(state);
    expect(placesByRoom(state, 'Round 8 - Lower')).toEqual([
      [8, 3],
      [4, 7],
    ]);
  });

  it('56 in the bracket, the Upper level resting twice: plays to the Final', () => {
    const state = playedToTheFinal(
      built(70, { gameFormat: 'team-2v2', poolingPhase: 'qual-table', layeredInBracket: '56' }),
    );
    expect(bracketRounds(state).filter((round) => round.waterfallColumnSet)).toHaveLength(2);
    expectEveryRoomFull(state);
  });
});

describe('a 1v1 layered bracket with more than 26 rooms in a level', () => {
  it.each(PAST_Z)('%s, %i registered: the biggest level has %4$i rooms', (_, count, setup, rooms) => {
    const sizes = bracketRounds(built(count, setup)).map((round) => round.rooms.length);
    expect(Math.max(...sizes)).toBe(rooms);
  });

  it('109 with no pooling phase plays to the Final with every unit ranked once', () => {
    const entered = playToBracketEntry(built(109, ONE_V_ONE_NONE));
    expectEveryUnitRankedOnce(playDependency(entered, STRATEGIES['all at once']), 109);
  });
});
