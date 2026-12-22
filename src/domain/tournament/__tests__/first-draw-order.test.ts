import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { previewRuntime, previewSchedule } from '../schedule-preview';
import { rosterKeys } from '../roster';
import { createTournamentRuntime, type RandomSource } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { RoundAssignment, TournamentState } from '../types';
import { mulberry32 } from './fair-cut-fixtures';
import { fixedIdSource, generatedState, rosterFor, type Setup } from './test-fixtures';

/** What the roster order decides of a draw: round 1's bye, and with it a fixed table or Swiss. */

const SEEDS = Array.from({ length: 40 }, (_, index) => index + 1);

const ONE_V_ONE: Setup = { gameFormat: 'individual-1v1', qualAdv: '8', oddCountStrategy: 'bye' };

const loaded = (count: number, setup: Setup) =>
  createDefaultTournamentState({
    confirmedCount: count,
    players: rosterFor(setup?.gameFormat ?? 'ffa-individual', count),
  });

const generate = (count: number, setup: Setup, random: RandomSource): TournamentState =>
  generatedState(
    generateTournament(
      loaded(count, setup),
      createDefaultSetup(setup),
      createTournamentRuntime({ ids: fixedIdSource(), random }),
    ),
  );

/** One tournament per seed, all from the same roster and form. */
const overSeeds = (count: number, setup: Setup): TournamentState[] =>
  SEEDS.map((seed) => generate(count, setup, { next: mulberry32(seed) }));

/** Round 1 has exactly one bye, counted and seated with no room, and every other unit has one seat. */
function expectOneByeAndEveryoneSeated(state: TournamentState): void {
  const roster = rosterKeys(state.players);
  const [bye, ...more] = state.byes[0];
  expect(more).toEqual([]);
  expect(state.poolingByeCounts[bye]).toBeGreaterThanOrEqual(1);
  expect(state.assignments[0].filter((entry) => entry.room === null)).toEqual([
    { name: bye, room: null, isLucky: false },
  ]);
  expect(state.assignments[0].map((entry) => entry.name).sort()).toEqual([...roster].sort());
}

const distinct = (values: string[]) => new Set(values).size;

/** The other unit of `name`'s room in round 1, or 'bye'. */
function opponentOf(state: TournamentState, name: string): string {
  const lineUp = state.assignments[0];
  const room = lineUp.find((entry) => entry.name === name)?.room;
  return lineUp.find((entry) => entry.room === room && entry.name !== name)?.name ?? 'bye';
}

/** The published line-up of every pooling round of a fixed draw. */
const fixedRounds = (state: TournamentState): RoundAssignment[][] =>
  state.rounds.flatMap((round) => (round.fixedRoomAssignments ? [round.fixedRoomAssignments] : []));

const pairsOf = (lineUp: RoundAssignment[]): string[] => {
  const rooms = new Map<number, string[]>();
  for (const { name, room } of lineUp) {
    if (room !== null) rooms.set(room, [...(rooms.get(room) ?? []), name]);
  }
  return [...rooms.values()].map((names) => [...names].sort().join('|'));
};

describe("round 1's bye in an adaptive draw", () => {
  it.each(
    (['qual-table', 'swiss', 'none'] as const).flatMap((poolingPhase) =>
      [31, 37, 43, 53].map((count) => [poolingPhase, count] as const),
    ),
  )(
    '%s, %i players: one bye, everyone else seated once, the bye and the pairings change with the draw',
    (phase, count) => {
      const states = overSeeds(count, { ...ONE_V_ONE, poolingPhase: phase });
      for (const state of states) expectOneByeAndEveryoneSeated(state);
      expect(distinct(states.map((state) => state.byes[0][0]))).toBeGreaterThanOrEqual(10);
      expect(distinct(states.map((state) => opponentOf(state, 'P2')))).toBeGreaterThanOrEqual(10);
    },
  );

  it('31 teams of two: the same, by team key', () => {
    const states = overSeeds(31, { ...ONE_V_ONE, gameFormat: 'team-2v2', poolingPhase: 'qual-table' });
    const keys = rosterKeys(states[0].players);
    expect(keys).toHaveLength(31);
    for (const state of states) {
      expectOneByeAndEveryoneSeated(state);
      expect(keys).toContain(state.byes[0][0]);
    }
    expect(distinct(states.map((state) => state.byes[0][0]))).toBeGreaterThanOrEqual(10);
  });
});

describe('a fixed table or Swiss is drawn from a shuffled roster', () => {
  const cases = (['qual-table', 'swiss'] as const).flatMap((poolingPhase) =>
    [31, 37].map((count) => [poolingPhase, count] as const),
  );

  it.each(cases)("%s, %i players: round 1's bye and pairings change with the draw", (phase, count) => {
    const states = overSeeds(count, { ...ONE_V_ONE, poolingPhase: phase, drawPublication: 'fixed' });
    for (const state of states) {
      expectOneByeAndEveryoneSeated(state);
      expect(state.players).toEqual(rosterFor('individual-1v1', count));
      expect(state.qualTable.map((row) => row.name)).toEqual(rosterKeys(state.players));
    }
    expect(distinct(states.map((state) => state.byes[0][0]))).toBeGreaterThanOrEqual(10);
    expect(distinct(states.map((state) => opponentOf(state, 'P2')))).toBeGreaterThanOrEqual(10);
    const roster = rosterKeys(states[0].players);
    for (const [index, name] of roster.slice(1).entries()) {
      expect(states.every((state) => opponentOf(state, name) === roster[index])).toBe(false);
    }
  });

  it.each([31, 37])('swiss, %i players: no pair meets twice, whatever the draw', (count) => {
    for (const state of overSeeds(count, {
      ...ONE_V_ONE,
      poolingPhase: 'swiss',
      drawPublication: 'fixed',
    })) {
      const lineUps = fixedRounds(state);
      expect(lineUps.length).toBeGreaterThan(0);
      const pairs = lineUps.flatMap(pairsOf);
      expect(distinct(pairs)).toBe(pairs.length);
    }
  });

  it.each([31, 37])(
    'qual-table, %i players: nobody has two byes while somebody has none, whatever the draw',
    (count) => {
      for (const state of overSeeds(count, {
        ...ONE_V_ONE,
        poolingPhase: 'qual-table',
        drawPublication: 'fixed',
      })) {
        const byes = fixedRounds(state).flatMap((lineUp) =>
          lineUp.filter((entry) => entry.room === null).map((entry) => entry.name),
        );
        expect(byes.length).toBeGreaterThan(1);
        expect(distinct(byes)).toBe(byes.length);
        expect(Object.keys(state.poolingByeCounts).sort()).toEqual([...byes].sort());
      }
    },
  );

  it('the preview of a fixed draw is the same from one call to the next', () => {
    const setup: Setup = { ...ONE_V_ONE, poolingPhase: 'swiss', drawPublication: 'fixed' };
    const preview = () => previewSchedule(loaded(37, setup), createDefaultSetup(setup), 37, previewRuntime());
    expect(preview()).toEqual(preview());
  });
});

describe('a group stage keeps the roster order', () => {
  it.each(['adaptive', 'fixed'] as const)(
    "31 players, with '%s' left in the form: the groups and byes don't follow the random source",
    (drawPublication) => {
      const setup: Setup = { ...ONE_V_ONE, poolingPhase: 'group-stage', drawPublication };
      const [first, second] = [1, 2].map((seed) => generate(31, setup, { next: mulberry32(seed) }));
      expect(second.groups).toEqual(first.groups);
      expect(second.byes).toEqual(first.byes);
      expect(second.assignments).toEqual(first.assignments);
      expect(second.rounds).toEqual(first.rounds);
      expect(first.groups[0].members[0]).toBe('P1');
    },
  );
});
