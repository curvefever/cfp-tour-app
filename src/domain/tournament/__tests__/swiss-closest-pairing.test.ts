import { describe, expect, it } from 'vitest';
import { roomPairKey } from '../room-history';
import {
  closestPairing,
  compareCost,
  pairingCost,
  type Pair,
  type PairingCost,
  type PairingInput,
} from '../swiss-closest-pairing';

/** A small repeatable generator, so every run checks the same cases. */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every perfect matching of `units` (an even list). */
function allPairings(units: string[]): Pair[][] {
  if (units.length === 0) return [[]];
  const [first, ...rest] = units;
  return rest.flatMap((partner) =>
    allPairings(rest.filter((name) => name !== partner)).map((pairs): Pair[] => [[first, partner], ...pairs]),
  );
}

/** Units U1…Un, best first, with points in steps of 1 to 4 (levels shared at random) and some pairs met once or twice. */
function randomField(count: number, random: () => number): PairingInput {
  const order = Array.from({ length: count }, (_, index) => `U${index + 1}`);
  let level = 3 * count;
  const points = new Map<string, number>();
  for (const name of order) {
    points.set(name, level);
    if (random() < 0.6) level -= 1 + Math.floor(random() * 4);
  }
  const meetings = new Map<string, number>();
  for (const [index, first] of order.entries()) {
    for (const second of order.slice(index + 1)) {
      const roll = random();
      if (roll < 0.25) meetings.set(roomPairKey(first, second), roll < 0.05 ? 2 : 1);
    }
  }
  return { order, preference: (_unit, others) => others, points, meetings };
}

/** The same field with every unit trying its opponents in a random order of its own, so the first pairing found is far from the closest and the bound has to cut. */
function shuffledPreference(input: PairingInput, random: () => number): PairingInput {
  const priority = new Map<string, number>();
  for (const first of input.order) {
    for (const second of input.order) priority.set(`${first}|${second}`, random());
  }
  const rank = (unit: string, other: string) => priority.get(`${unit}|${other}`) ?? 0;
  return {
    ...input,
    preference: (unit, others) => [...others].sort((first, second) => rank(unit, first) - rank(unit, second)),
  };
}

function cheapestOfAll(input: PairingInput): PairingCost {
  return allPairings(input.order)
    .map((pairs) => pairingCost(pairs, input))
    .reduce((best, cost) => (compareCost(cost, best) < 0 ? cost : best));
}

describe('the closest pairing', () => {
  describe.each([6, 8, 10])('of %i units, against every perfect matching', (count) => {
    it.each(Array.from({ length: 10 }, (_, index) => 100 * count + index))(
      'costs the minimum (seed %i)',
      (seed) => {
        const input = randomField(count, seededRandom(seed));
        const search = closestPairing(input);
        expect(search.capped).toBe(false);
        expect(search.pairs.flat().sort()).toEqual([...input.order].sort());
        expect(pairingCost(search.pairs, input)).toEqual(search.cost);
        expect(compareCost(search.cost, cheapestOfAll(input))).toBe(0);
      },
    );

    it.each(Array.from({ length: 10 }, (_, index) => 100 * count + index))(
      'costs the minimum when each unit tries its opponents in a shuffled order (seed %i)',
      (seed) => {
        const random = seededRandom(seed);
        const input = shuffledPreference(randomField(count, random), random);
        const search = closestPairing(input);
        expect(search.capped).toBe(false);
        expect(compareCost(search.cost, cheapestOfAll(input))).toBe(0);
      },
    );
  });

  it('never pairs a third meeting while a second will do: four units who all met once, A and B twice', () => {
    const order = ['A', 'B', 'C', 'D'];
    const meetings = new Map<string, number>();
    for (const [index, first] of order.entries()) {
      for (const second of order.slice(index + 1)) meetings.set(roomPairKey(first, second), 1);
    }
    meetings.set(roomPairKey('A', 'B'), 2);
    const points = new Map(order.map((name) => [name, 0]));
    const search = closestPairing({ order, preference: (_unit, others) => others, points, meetings });
    expect(search.pairs).toEqual([
      ['A', 'C'],
      ['B', 'D'],
    ]);
    expect(search.cost).toEqual({ met: 2, meetings: 2, gap: 0 });
  });

  it('takes the biggest points gaps rather than a rematch: A and B on 6, C and D on 0, A v B and C v D met', () => {
    const order = ['A', 'B', 'C', 'D'];
    const points = new Map([
      ['A', 6],
      ['B', 6],
      ['C', 0],
      ['D', 0],
    ]);
    const meetings = new Map([
      [roomPairKey('A', 'B'), 1],
      [roomPairKey('C', 'D'), 1],
    ]);
    const search = closestPairing({ order, preference: (_unit, others) => others, points, meetings });
    // A v B, C v D would have no gap at all (0), but two rematches.
    expect(search.pairs).toEqual([
      ['A', 'C'],
      ['B', 'D'],
    ]);
    expect(search.cost).toEqual({ met: 0, meetings: 0, gap: 72 });
  });

  it('keeps the first of equally close pairings in preference order', () => {
    const order = ['A', 'B', 'C', 'D'];
    const points = new Map(order.map((name) => [name, 0]));
    const search = closestPairing({
      order,
      preference: (_unit, others) => [...others].reverse(),
      points,
      meetings: new Map(),
    });
    expect(search.pairs).toEqual([
      ['A', 'D'],
      ['B', 'C'],
    ]);
  });
});
