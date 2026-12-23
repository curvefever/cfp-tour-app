import { beforeEach, describe, expect, it, vi } from 'vitest';
import { projectFutureRoundSlots } from '../bracket';
import { roomPairKey } from '../room-history';
import type { PendingBracketSeed, RoundAssignment, TournamentState } from '../types';
import { tieredBracketSeed, type SeedingOverride } from '../wave-draw';
import { fillRoomsByWaves, roomChoiceCost, type RoomPlacement, type WaveMember } from '../wave-fill';
import { improveWaveFill, SEARCH_STEP_LIMIT, type WaveSearchOptions } from '../wave-search';
import type * as WaveSearch from '../wave-search';
import { graphText } from './best-place-fixtures';
import { mulberry32 } from './fair-cut-fixtures';
import {
  buildState,
  pressNextRound,
  scoreColumn,
  settleFairCutTies,
  withRulesVersion1,
} from './play-through';
import { generated } from './test-fixtures';

/**
 * Rules version 2: a bracket draw looks for the best combination of all its waves (`improveWaveFill`), and never takes
 * a draw whose rooms are less balanced than the wave-by-wave one.
 */

interface Search {
  start: RoomPlacement[];
  options: WaveSearchOptions;
  result: RoomPlacement[];
}

/** Every search the engine made, recorded around the real one. */
const searches = vi.hoisted(() => [] as Search[]);

vi.mock('../wave-search', async (importOriginal) => {
  const real = await importOriginal<typeof WaveSearch>();
  return {
    ...real,
    improveWaveFill: (fill: RoomPlacement[], options: WaveSearchOptions) => {
      const searched = real.improveWaveFill(fill, options);
      searches.push({ start: fill, options, result: searched.fill });
      return searched;
    },
  };
});

beforeEach(() => {
  searches.length = 0;
});

const TARGET_ROUND = 4;

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** Each wave of a fill: its units in member order, and the room numbers open at its depth. */
function wavesOf({ members, roomNumbers, roomSizes }: WaveSearchOptions) {
  const waves: Array<{ units: WaveMember[]; rooms: number[] }> = [];
  let cursor = 0;
  for (let wave = 0; cursor < members.length; wave += 1) {
    const rooms = roomNumbers.filter((room) => roomSizes[room - 1] > wave);
    waves.push({ units: members.slice(cursor, cursor + rooms.length), rooms });
    cursor += rooms.length;
  }
  return waves;
}

/** What the wave-by-wave draw charges a fill: each unit against its room before its wave. */
function costOf(options: WaveSearchOptions, fill: RoomPlacement[]): number {
  const roomOf = new Map(fill.map(({ name, room }) => [name, room]));
  const members = new Map<number, string[]>();
  const totals = new Map<number, number>();
  let cost = 0;
  let tierTotal = 0;
  for (const { units } of wavesOf(options)) {
    tierTotal += sum(units.map((unit) => unit.tierRank));
    const mean = tierTotal / options.roomNumbers.length;
    for (const unit of units) {
      cost += roomChoiceCost(unit, roomOf.get(unit.name) as number, members, totals, mean, options);
    }
    for (const unit of units) {
      const room = roomOf.get(unit.name) as number;
      members.set(room, [...(members.get(room) ?? []), unit.name]);
      totals.set(room, (totals.get(room) ?? 0) + unit.tierRank);
    }
  }
  return cost;
}

/** The sum over the rooms of |tier total − mean|, the units already seated included. */
function imbalanceOf(options: WaveSearchOptions, fill: RoomPlacement[]): number {
  const tierOf = new Map(options.members.map((member) => [member.name, member.tierRank]));
  const totals = options.roomNumbers.map(
    (room, index) =>
      (options.seatedTiers?.[index] ?? 0) +
      sum(fill.filter((unit) => unit.room === room).map((unit) => tierOf.get(unit.name) as number)),
  );
  const mean = sum(totals) / totals.length;
  return sum(totals.map((total) => Math.abs(total - mean)));
}

/** Every unit once, each wave giving one unit to every room open at its depth. */
function expectSameWaves(options: WaveSearchOptions, fill: RoomPlacement[]): void {
  const roomOf = new Map(fill.map(({ name, room }) => [name, room]));
  expect(fill).toHaveLength(options.members.length);
  for (const { units, rooms } of wavesOf(options)) {
    expect(units.map((unit) => roomOf.get(unit.name)).sort()).toEqual([...rooms].sort());
  }
}

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]),
  );
}

/** Every fill with the waves of `options`: every combination of every wave's rooms. */
function everyFill(options: WaveSearchOptions): RoomPlacement[][] {
  let fills: RoomPlacement[][] = [[]];
  for (const { units, rooms } of wavesOf(options)) {
    const ways = permutations(rooms).map((order) =>
      units.map((unit, index) => ({ name: unit.name, room: order[index] })),
    );
    fills = fills.flatMap((fill) => ways.map((way) => [...fill, ...way]));
  }
  return fills;
}

/** Every fill one swap away: two units of one wave trade rooms. */
function swapsOf(options: WaveSearchOptions, fill: RoomPlacement[]): RoomPlacement[][] {
  const roomOf = new Map(fill.map(({ name, room }) => [name, room]));
  return wavesOf(options).flatMap(({ units }) =>
    units.flatMap((first, index) =>
      units.slice(index + 1).map((second) => {
        const swapped = new Map(roomOf);
        swapped.set(first.name, roomOf.get(second.name) as number);
        swapped.set(second.name, roomOf.get(first.name) as number);
        return fill.map(({ name }) => ({ name, room: swapped.get(name) as number }));
      }),
    ),
  );
}

const WEIGHTS = [
  [10, 1],
  [5.5, 3.5],
  [1, 6],
  [1, 0],
  [0, 1],
];

/** Random tiers (best first), pairs that met with their counts, weights and, now and then, units already seated. */
function randomCase(sizes: number[], seed: number): WaveSearchOptions {
  const random = mulberry32(seed);
  const below = (limit: number) => Math.floor(random() * limit);
  const members = Array.from({ length: sum(sizes) }, () => below(Math.max(...sizes)))
    .sort((first, second) => first - second)
    .map((tierRank, index) => ({ name: `u${String(index).padStart(2, '0')}`, tierRank }));
  const roomHistory: Record<string, number> = {};
  const counts = new Map<string, number>();
  for (const [index, member] of members.entries()) {
    for (const other of members.slice(index + 1)) {
      if (random() >= 0.4) continue;
      roomHistory[roomPairKey(member.name, other.name)] = below(TARGET_ROUND);
      counts.set(roomPairKey(member.name, other.name), 1 + below(3));
    }
  }
  const [diversityWeight, balanceWeight] = WEIGHTS[below(WEIGHTS.length)];
  return {
    members,
    roomNumbers: sizes.map((_, index) => index + 1),
    roomSizes: sizes,
    roomHistory,
    targetRoundIndex: TARGET_ROUND,
    diversityWeight,
    balanceWeight,
    meetings: { counts, weight: below(3) / 2 },
    ...(random() < 0.3 ? { seatedTiers: sizes.map(() => below(4)) } : {}),
  };
}

/** A hand-made case: rooms of 3, the units `a` to `f` in three waves, the pairs that met and how often. */
function handCase(
  tiers: number[],
  met: Array<[string, number]>,
  weights: { diversityWeight: number; balanceWeight: number },
): WaveSearchOptions {
  return {
    members: tiers.map((tierRank, index) => ({ name: 'abcdef'[index], tierRank })),
    roomNumbers: [1, 2],
    roomSizes: [3, 3],
    roomHistory: Object.fromEntries(met.map(([pair]) => [roomPairKey(pair[0], pair[1]), 0])),
    targetRoundIndex: TARGET_ROUND,
    ...weights,
    meetings: {
      counts: new Map(met.map(([pair, times]) => [roomPairKey(pair[0], pair[1]), times])),
      weight: 1,
    },
  };
}

function roomsOf(fill: RoomPlacement[]): string[] {
  return [1, 2].map((room) =>
    fill
      .filter((unit) => unit.room === room)
      .map((unit) => unit.name)
      .sort()
      .join(''),
  );
}

describe('the search over all waves (improveWaveFill)', () => {
  const SHAPES = [
    [3, 3],
    [4, 3],
    [4, 4],
    [3, 3, 3],
    [4, 4, 3],
    [8, 7],
    [8, 8],
  ];

  it.each(SHAPES.map((sizes) => [sizes.join('+'), sizes] as const))(
    'finds the cheapest draw no less balanced than the start, rooms of %s',
    (_, sizes) => {
      let improved = 0;
      for (let seed = 1; seed <= 40; seed += 1) {
        const options = randomCase(sizes, seed * 31 + sum(sizes));
        const start = fillRoomsByWaves(options);
        const { fill } = improveWaveFill(start, options);
        const allowed = everyFill(options).filter(
          (candidate) => imbalanceOf(options, candidate) <= imbalanceOf(options, start) + 1e-9,
        );
        const cheapest = Math.min(...allowed.map((candidate) => costOf(options, candidate)));
        expectSameWaves(options, fill);
        expect(costOf(options, fill)).toBeCloseTo(cheapest, 6);
        expect(imbalanceOf(options, fill)).toBeLessThanOrEqual(imbalanceOf(options, start) + 1e-9);
        if (fill !== start) improved += 1;
      }
      expect(improved).toBeGreaterThan(0);
    },
  );

  it('avoids a repeat the wave-by-wave draw cannot take back', () => {
    // Waves a b, c d, e f; e has met b and c. Nothing speaks against c joining a, so wave by wave it does, and then e
    // meets c in a's room or b in the other. With c and d swapped, e joins a and d: no repeat, both rooms tier 3.
    const options = handCase(
      [0, 0, 1, 1, 2, 2],
      [
        ['be', 1],
        ['ce', 1],
      ],
      { diversityWeight: 10, balanceWeight: 1 },
    );
    const start = fillRoomsByWaves(options);
    expect(roomsOf(start)).toEqual(['ace', 'bdf']);
    expect(roomsOf(improveWaveFill(start, options).fill)).toEqual(['ade', 'bcf']);
  });

  it('does not take the cheapest draw of all when its rooms are less balanced', () => {
    // Only repeats cost here. e has met a twice and c once, f has met c. Wave by wave: ac, bd, then f joins a and c,
    // one repeat, both rooms tier 4. The draw adf, bce has no repeat at all, but its rooms hold tiers 5 and 3.
    const options = handCase(
      [0, 0, 1, 2, 2, 3],
      [
        ['ae', 2],
        ['cf', 1],
      ],
      { diversityWeight: 1, balanceWeight: 0 },
    );
    const start = fillRoomsByWaves(options);
    const unbalanced = everyFill(options).find((fill) => roomsOf(fill).join(' ') === 'adf bce');
    expect(roomsOf(start)).toEqual(['acf', 'bde']);
    expect(imbalanceOf(options, start)).toBe(0);
    expect(costOf(options, unbalanced as RoomPlacement[])).toBeLessThan(costOf(options, start));
    expect(improveWaveFill(start, options).fill).toBe(start);
  });

  it('gives back the starting draw when no draw is cheaper', () => {
    const options = handCase([0, 0, 1, 1, 2, 2], [], { diversityWeight: 10, balanceWeight: 1 });
    const start = fillRoomsByWaves(options);
    expect(improveWaveFill(start, options).fill).toBe(start);
  });

  it('leaves a single room or a single wave alone, without a step', () => {
    for (const sizes of [[6], [1, 1, 1]]) {
      const options = randomCase(sizes, 7);
      const start = fillRoomsByWaves(options);
      expect(improveWaveFill(start, options)).toEqual({ fill: start, steps: 0 });
    }
  });

  it.each([
    ['five rooms of 4', [4, 4, 4, 4, 4]],
    ['three rooms of 8', [8, 8, 8]],
    ['31 teams', [4, 4, 4, 4, 4, 4, 4, 3]],
    ['31 players', [8, 8, 8, 7]],
  ])('stops at the step limit and then swaps, the same way every time: %s', (_, sizes) => {
    let stopped = 0;
    for (let seed = 1; seed <= 8; seed += 1) {
      const options = randomCase(sizes, seed);
      const start = fillRoomsByWaves(options);
      const searched = improveWaveFill(start, options);
      expect(searched.steps).toBeLessThanOrEqual(SEARCH_STEP_LIMIT);
      expectSameWaves(options, searched.fill);
      expect(costOf(options, searched.fill)).toBeLessThanOrEqual(costOf(options, start) + 1e-9);
      expect(imbalanceOf(options, searched.fill)).toBeLessThanOrEqual(imbalanceOf(options, start) + 1e-9);
      expect(improveWaveFill(start, options)).toEqual(searched);
      if (searched.steps < SEARCH_STEP_LIMIT) continue;
      stopped += 1;
      // The swaps ran to the end: no two units of a wave can still trade rooms for less at the balance allowed.
      const cost = costOf(options, searched.fill);
      const allowed = imbalanceOf(options, start) + 1e-9;
      const better = swapsOf(options, searched.fill).filter(
        (fill) => costOf(options, fill) < cost - 1e-6 && imbalanceOf(options, fill) <= allowed,
      );
      expect(better).toEqual([]);
    }
    expect(stopped).toBeGreaterThan(0);
  });
});

describe('the likely absentees (tieredBracketSeed)', () => {
  const OVERRIDES: Array<SeedingOverride | undefined> = [undefined, 'diversity', 'balance'];

  it.each([
    ['four rooms of 4', [4, 4, 4, 4], OVERRIDES],
    ['31 players', [8, 8, 8, 7], [undefined, 'diversity'] as const],
  ])('sit where they sit without the search, in rooms never less balanced: %s', (_, sizes, mustChange) => {
    const changed = new Set<SeedingOverride | undefined>();
    for (let seed = 1; seed <= 30; seed += 1) {
      const { members, roomHistory } = randomCase(sizes, seed);
      const pool: PendingBracketSeed[] = members.map((member) => ({ ...member, pct: 1, isLucky: false }));
      const likelyAbsent = new Set([members[1].name, members[6].name, members[13].name]);
      const draw = (searchWholeDraw: boolean) =>
        tieredBracketSeed({
          pool,
          roomSizes: sizes,
          roomHistory,
          rounds: [],
          targetRoundIndex: TARGET_ROUND,
          seedingOverride: OVERRIDES[seed % OVERRIDES.length],
          likelyAbsent,
          searchWholeDraw,
        }).seeded;
      const whole = { members, roomNumbers: sizes.map((_size, index) => index + 1) } as WaveSearchOptions;
      const seats = (seeded: RoundAssignment[]) => seeded as RoomPlacement[];
      const absentees = (seeded: RoundAssignment[]) => seeded.filter((entry) => likelyAbsent.has(entry.name));
      const plain = draw(false);
      const searched = draw(true);
      expect(absentees(searched)).toEqual(absentees(plain));
      expect(imbalanceOf(whole, seats(searched))).toBeLessThanOrEqual(
        imbalanceOf(whole, seats(plain)) + 1e-9,
      );
      if (JSON.stringify(plain) !== JSON.stringify(searched)) changed.add(OVERRIDES[seed % OVERRIDES.length]);
    }
    // Under each of these overrides the search moves someone, so none of them skips it.
    expect([...changed]).toEqual(expect.arrayContaining([...mustChange]));
  });
});

/** Every drawn round seats each of its units once, in rooms of the declared sizes. */
function expectFullRooms(state: TournamentState): void {
  for (const [index, round] of state.rounds.entries()) {
    const seated = (state.assignments[index] ?? []).filter((entry) => entry.room !== null);
    if (seated.length === 0) continue;
    expect(new Set(seated.map((entry) => entry.name)).size).toBe(seated.length);
    expect(round.rooms.map((_, room) => seated.filter((entry) => entry.room === room + 1).length)).toEqual(
      round.rooms,
    );
  }
}

/** Plays to the Final; every Next Round, pressed again after Previous, draws the same line-up. */
function playToFinal(start: TournamentState, teamSize: number): TournamentState {
  let state = start;
  for (let guard = 0; guard < 30 && !state.rounds[state.curRound].isFinal; guard += 1) {
    const scored = settleFairCutTies(scoreColumn(state, teamSize));
    state = pressNextRound(scored);
    expect(pressNextRound({ ...state, curRound: scored.curRound }).assignments).toEqual(state.assignments);
  }
  expect(state.rounds[state.curRound].isFinal).toBe(true);
  return state;
}

function doubleElimination(gameFormat: 'ffa-individual' | 'team-2v2v2v2', count: number): TournamentState {
  const teams = gameFormat !== 'ffa-individual';
  const state = buildState({
    label: `${gameFormat} ${count}`,
    count,
    teams,
    setup: { gameFormat, scheduleLogic: 'double-elimination-shared-final', poolingPhase: 'none' },
  });
  if (!state) throw new Error(`generation refused: ${gameFormat} ${count}`);
  return state;
}

describe('whole double elimination tournaments with a shared Final', () => {
  const CASES = [
    ...[31, 37, 43, 53].map((count) => ['ffa-individual', count, 0] as const),
    ...[17, 25, 31, 37].map((count) => ['team-2v2v2v2', count, 2] as const),
  ];

  it.each(CASES)(
    '%s, %i registered: full rooms, and no draw less balanced than wave by wave',
    (gameFormat, count, teamSize) => {
      const played = playToFinal(doubleElimination(gameFormat, count), teamSize);
      expectFullRooms(played);
      expect(searches.length).toBeGreaterThan(0);
      for (const { start, options, result } of searches) {
        expectSameWaves(options, result);
        expect(imbalanceOf(options, result)).toBeLessThanOrEqual(imbalanceOf(options, start) + 1e-9);
        expect(costOf(options, result)).toBeLessThanOrEqual(costOf(options, start) + 1e-9);
      }
      expect(searches.some(({ start, result }) => start !== result)).toBe(true);
    },
  );

  it('never searches at rules version 1', () => {
    playToFinal(withRulesVersion1(doubleElimination('ffa-individual', 37)), 0);
    expect(searches).toHaveLength(0);
  });
});

describe("the Bracket's preview of a Custom bracket round", () => {
  const rooms = ['A', 'B', 'C'].map((room) => `R4.${room}: 1-4->R5, 5-8->eliminated`);
  const graph = graphText(
    ['R4 = 3x8', 'R5 = 2x6', 'Final = 8 FINAL'],
    ['Qual: 1-24->R4', ...rooms, 'R5.A: 1-4->Final, 5-6->eliminated', 'R5.B: 1-4->Final, 5-6->eliminated'],
  );

  it('searches from rules version 2, as the real draw does', () => {
    const state = generated(31, {
      scheduleLogic: 'waterfall-bracket',
      gameFormat: 'ffa-individual',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      waterfallGraph: graph,
    });
    projectFutureRoundSlots(withRulesVersion1(state));
    expect(searches).toHaveLength(0);
    projectFutureRoundSlots(state);
    expect(searches.length).toBeGreaterThan(0);
  });
});
