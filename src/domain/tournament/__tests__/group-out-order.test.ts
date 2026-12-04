import { describe, expect, it } from 'vitest';
import { groupOutOrder } from '../group-out-order';
import type { TournamentStanding } from '../types';

function standing(name: string, points: number | null, share = 1): TournamentStanding {
  return {
    name,
    totalFP: points === null ? null : points * 3,
    totalScore: 0,
    played: points === null ? 0 : 3,
    matches: points === null ? 0 : 3,
    averagePoints: points ?? undefined,
    roomShare: points === null ? undefined : share,
  };
}

/** A group's table, best first: `A1`, `A2`, … with the given points per match. */
const table = (label: string, points: Array<number | null>): TournamentStanding[] =>
  points.map((value, index) => standing(`${label}${index + 1}`, value));

const sizesOf = (tables: TournamentStanding[][]) => tables.map((rows) => rows.length);

describe('groupOutOrder', () => {
  it('the Curveblast shape (4, 4, 3): the 3rd of 3 with the worst points per match ranks last of the out units', () => {
    const tables = [
      [standing('A1', 3), standing('A2', 2), standing('A3', 1), standing('A4', 0, 0.78)],
      [standing('B1', 3), standing('B2', 2), standing('B3', 0.67), standing('B4', 0.33)],
      [standing('C1', 3), standing('C2', 1.5), standing('C3', 0, 0.62)],
    ];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A4', 'B4', 'C3']))).toEqual([
      ['B4'],
      ['A4'],
      ['C3'],
    ]);
  });

  it('a 3rd of 3 with better points per match than both 4ths ranks above them: a merge, not "small group last"', () => {
    const tables = [table('A', [3, 2, 1, 0]), table('B', [3, 2, 1, 0.5]), table('C', [3, 2, 0.8])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A4', 'B4', 'C3']))).toEqual([
      ['C3'],
      ['B4'],
      ['A4'],
    ]);
  });

  it('within one size place comes first, even below a better standing at a later place', () => {
    const tables = [table('A', [3, 2, 0.4, 0.3]), table('B', [3, 2, 1, 0.9])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A3', 'A4', 'B3', 'B4']))).toEqual([
      ['B3'],
      ['A3'],
      ['B4'],
      ['A4'],
    ]);
  });

  it('only the out units are ranked', () => {
    const tables = [table('A', [3, 2, 1, 0]), table('B', [3, 2, 1])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A4']))).toEqual([['A4']]);
  });

  it('level across sizes on equal points per match and relative score; never within a size at different places', () => {
    const tables = [table('A', [3, 2, 1, 1]), table('B', [3, 2, 1])];
    // A3 and A4 are level but at places 3 and 4; B3 is level with both and takes A3's level (the smaller size first).
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A3', 'A4', 'B3']))).toEqual([
      ['B3', 'A3'],
      ['A4'],
    ]);
  });

  it('within one size, equal standings at the same place share a level', () => {
    const tables = [table('A', [3, 2, 1, 0]), table('B', [3, 2, 1, 0])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A4', 'B4']))).toEqual([['A4', 'B4']]);
  });

  it('a unit with no counted match ranks after every unit with one, whatever its group size', () => {
    const tables = [table('A', [3, 2, 1, null]), table('B', [3, 2, 0])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A4', 'B3']))).toEqual([['B3'], ['A4']]);
  });

  it('groups all of one size: place, then standing', () => {
    const tables = [table('A', [3, 2, 1, 0]), table('B', [3, 2, 0.5, 0.2]), table('C', [3, 2, 1.5, 0.1])];
    expect(groupOutOrder(tables, sizesOf(tables), new Set(['A3', 'A4', 'B3', 'B4', 'C3', 'C4']))).toEqual([
      ['C3'],
      ['A3'],
      ['B3'],
      ['B4'],
      ['C4'],
      ['A4'],
    ]);
  });
});
