import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { layeredGraphText } from '../layered-graph';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import { indexOf, playToBracketEntry } from './dependency-play-fixtures';
import { built, layeredPlanOf, plannedLevelRounds } from './layered-test-support';
import { pressNextRound } from './play-through';
import type { Setup } from './test-fixtures';

/**
 * A layered bracket for full rooms of three teams (2v2v2, 3v3v3) and of five (2v2v2v2v2), generated from the Setup
 * form after a qualification table and with no pooling phase, at the awkward counts of registered teams; and two of
 * them played to the Final.
 */

const COUNTS = [31, 37, 43, 53];

const bracketRounds = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);

/** The round that comes after `name` for its level: Semi-Final A for the Upper level when the next round plays it. */
function nextRoundOf(
  plan: ReturnType<typeof layeredPlanOf>['plan'],
  firstRound: number,
  name: string,
): string {
  const [, number, , level] = name.split(' ');
  const index = Number(number) - firstRound + 1;
  if (level === 'Upper' && plan.rounds[index]?.firstSemiFinal) return 'Semi-Final A';
  return `Round ${Number(number) + 1} - ${level}`;
}

const CASES: Array<[string, number, Setup]> = [
  ...COUNTS.flatMap((count): Array<[string, number, Setup]> => [
    ['2v2v2 after a table', count, { gameFormat: 'team-2v2v2', poolingPhase: 'qual-table' }],
    ['2v2v2 with no pooling phase', count, { gameFormat: 'team-2v2v2', poolingPhase: 'none' }],
    ['2v2v2v2v2 after a table', count, { gameFormat: 'team-2v2v2v2v2', poolingPhase: 'qual-table' }],
    ['2v2v2v2v2 with no pooling phase', count, { gameFormat: 'team-2v2v2v2v2', poolingPhase: 'none' }],
  ]),
  ['3v3v3 after a table', 37, { gameFormat: 'team-3v3v3', poolingPhase: 'qual-table' }],
];

describe.each(CASES)('a layered bracket for %s, %i registered teams', (_, count, setup) => {
  const state = built(count, setup);
  const { plan, firstRound } = layeredPlanOf(count, setup);
  const planned = plannedLevelRounds(plan, firstRound);
  const full = plan.finalPlayers;
  const graph = layeredGraphText(plan, firstRound);

  it('is a Custom bracket the app marks as layered, with the planned rounds and rooms', () => {
    expect(bracketLogicOf(state)).toBe('layered');
    expect(bracketRounds(state).map((round) => [round.customLabel, round.rooms])).toEqual(
      planned.map(({ name, rooms }) => [name, rooms]),
    );
  });

  it('has full rooms, and rooms one short only in the Lower level of the first bracket round with no pooling phase', () => {
    const firstLower = `Round ${firstRound} - Lower`;
    for (const round of bracketRounds(state)) {
      const oneShort = setup?.poolingPhase === 'none' && round.customLabel === firstLower;
      const allowed = oneShort ? [full - 1, full] : [full];
      expect(
        round.rooms.every((size) => allowed.includes(size)),
        `${round.customLabel}`,
      ).toBe(true);
    }
  });

  it('routes the larger half of Semi-Final A and the smaller half of Semi-Final B to a Final of a full room', () => {
    // A band of one place is written as that place: 3->, not 3-3->.
    const places = (first: number, last: number) => (first === last ? `${first}` : `${first}-${last}`);
    const toFinalA = Math.ceil(full / 2);
    const toFinalB = Math.floor(full / 2);
    const semiA = `^Semi-Final A: ${places(1, toFinalA)}->Final, ${places(toFinalA + 1, full)}->`;
    expect(graph).toMatch(new RegExp(semiA, 'm'));
    expect(graph).toMatch(new RegExp(`^Semi-Final B: ${places(1, toFinalB)}->Final$`, 'm'));
    expect(bracketRounds(state).find((round) => round.customLabel === 'Final')?.rooms).toEqual([full]);
  });

  it('stores every round that sends the best of a place with waterfallBest, place k + 1 to where the top k go', () => {
    for (const { name, level } of planned) {
      const round = state.rounds[indexOf(state, name)];
      if (!level || level.best === 0) {
        expect(round.waterfallBest, name).toBeUndefined();
        continue;
      }
      expect(round.waterfallBest, name).toMatchObject({ place: level.top + 1, count: level.best });
      const destination = state.rounds[round.waterfallBest?.destination ?? -1];
      expect(destination.customLabel, name).toBe(
        level.topGoes === 'stay' ? nextRoundOf(plan, firstRound, name) : 'Semi-Final B',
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

/** Every seat of every room of a round scored: the room's scores by seat, each member of a team the same. */
function scoreRooms(state: TournamentState, label: string, perRoom: number[][]): TournamentState {
  const roundIndex = indexOf(state, label);
  const scores = { ...state.scores };
  perRoom.forEach((roomScores, room) =>
    roomScores.forEach((score, position) => {
      for (const key of scoreKeysForPosition({ roundIndex, room: room + 1, position, teamSize: 2 })) {
        scores[key] = score;
      }
    }),
  );
  return { ...state, scores };
}

/**
 * The seats of a room scored from the first seat down, each room's places apart from every other room's, by score and
 * by score relative to the room, so that no best of a place ties.
 */
const seatScores = (seats: number, room: number): number[] =>
  Array.from({ length: seats }, (_, seat) => 300 - 30 * seat - room * seat * seat);

/** Every round drawn and not yet scored, scored by `seatScores`. */
function scoreDrawn(state: TournamentState): TournamentState {
  let scored = state;
  for (const round of bracketRounds(state)) {
    const index = state.rounds.indexOf(round);
    const label = round.customLabel ?? '';
    const drawn = (state.assignments[index] ?? []).length > 0;
    const keys = scoreKeysForPosition({ roundIndex: index, room: 1, position: 0, teamSize: 2 });
    if (!drawn || label === 'Final' || keys.some((key) => scored.scores[key] !== undefined)) continue;
    scored = scoreRooms(
      scored,
      label,
      round.rooms.map((seats, room) => seatScores(seats, room)),
    );
  }
  return scored;
}

/** The unit at a seat of a round, as drawn. */
function seatOf(state: TournamentState, label: string, room: number, position: number): string {
  const seats = (state.assignments[indexOf(state, label)] ?? []).filter((entry) => entry.room === room);
  return seats[position].name;
}

const namesIn = (state: TournamentState, label: string): string[] =>
  (state.assignments[indexOf(state, label)] ?? []).map((entry) => entry.name);

/** Scores every drawn round and presses Next Round until the Final is drawn, keeping the state after each press. */
function playToFinal(start: TournamentState): TournamentState[] {
  const states = [start];
  let state = start;
  for (let guard = 0; guard < 12 && namesIn(state, 'Final').length === 0; guard += 1) {
    state = pressNextRound(scoreDrawn(state));
    states.push(state);
  }
  return states;
}

/** The state in which a round was last scored before the Final: the last state where it is drawn. */
const lastWith = (states: TournamentState[], label: string): TournamentState => {
  const found = [...states].reverse().find((state) => namesIn(state, label).length > 0);
  if (!found) throw new Error(`${label} is never drawn`);
  return found;
};

describe('playing a 2v2v2v2v2 layered bracket at 37 registered, after a table, to the Final', () => {
  const setup = { gameFormat: 'team-2v2v2v2v2', poolingPhase: 'qual-table' } as const;
  const entered = playToBracketEntry(built(37, setup));
  const { plan, firstRound } = layeredPlanOf(37, setup);
  const upper = `Round ${firstRound} - Upper`;
  const lower = `Round ${firstRound} - Lower`;
  // Room A's 3rd place scores better than room B's, by score and relative to its room.
  const opened = scoreRooms(
    scoreRooms(entered, upper, [
      [50, 40, 30, 20, 10],
      [50, 40, 25, 20, 10],
    ]),
    lower,
    plan.rounds[0].levels[1].rooms.map((seats, room) => seatScores(seats, room)),
  );
  const afterFirst = pressNextRound(opened);

  it('plans 25 in the bracket (Upper 10 / Lower 15) with Semi-Final A in the second bracket round', () => {
    expect(plan.levels.map((level) => level.players)).toEqual([10, 15]);
    expect(plan.rounds[1].firstSemiFinal).not.toBeNull();
    expect(entered.rounds[indexOf(entered, upper)].waterfallBest).toMatchObject({ place: 3, count: 1 });
  });

  it('sends the Upper top 2 of each room and the best 3rd to Semi-Final A', () => {
    const semi = namesIn(afterFirst, 'Semi-Final A');
    const expected = [
      seatOf(entered, upper, 1, 0),
      seatOf(entered, upper, 1, 1),
      seatOf(entered, upper, 1, 2),
      seatOf(entered, upper, 2, 0),
      seatOf(entered, upper, 2, 1),
    ];
    expect([...semi].sort()).toEqual([...expected].sort());
  });

  it('fills the Final with Semi-Final A’s top 3 and Semi-Final B’s top 2', () => {
    const states = playToFinal(afterFirst);
    const final = states[states.length - 1];
    const semiA = lastWith(states, 'Semi-Final A');
    const semiB = lastWith(states, 'Semi-Final B');
    const expected = [
      ...[0, 1, 2].map((seat) => seatOf(semiA, 'Semi-Final A', 1, seat)),
      ...[0, 1].map((seat) => seatOf(semiB, 'Semi-Final B', 1, seat)),
    ];
    expect([...namesIn(final, 'Final')].sort()).toEqual([...expected].sort());
  });
});

describe('playing a 2v2v2 layered bracket at 37 registered, after a table, to the Final', () => {
  it('fills the Final with Semi-Final A’s top 2 and Semi-Final B’s top 1', () => {
    const entered = playToBracketEntry(built(37, { gameFormat: 'team-2v2v2', poolingPhase: 'qual-table' }));
    const states = playToFinal(entered);
    const final = states[states.length - 1];
    const semiA = lastWith(states, 'Semi-Final A');
    const semiB = lastWith(states, 'Semi-Final B');
    const expected = [seatOf(semiA, 'Semi-Final A', 1, 0), seatOf(semiA, 'Semi-Final A', 1, 1)];
    expected.push(seatOf(semiB, 'Semi-Final B', 1, 0));
    expect([...namesIn(final, 'Final')].sort()).toEqual([...expected].sort());
  });
});
