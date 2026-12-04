import { describe, expect, it } from 'vitest';
import { roundExitRule, type RoomExitBand } from '../room-exits';
import type { TournamentState } from '../types';
import { layered31Lower, unmarked, upperWithAbsentee } from './custom-fair-cut-fixtures';
import { indexOf } from './dependency-play-fixtures';
import { built } from './layered-test-support';

/** The bands of every room of a round. */
function roomBands(state: TournamentState, roundIndex: number): RoomExitBand[][] {
  const rule = roundExitRule(state, roundIndex);
  if (rule.kind !== 'per-room') throw new Error(`expected per-room bands, got ${rule.kind}`);
  return rule.rooms;
}

describe('the exit bands of a Custom bracket round the fair cut shares', () => {
  it('layered 31, Round 4 - Lower (8+7): the ★ at the 5th of room A and the 4th of room B, the rest out', () => {
    const { entered, lower, next } = layered31Lower();
    const [roomA, roomB] = roomBands(entered, lower);
    expect(roomA).toEqual([
      expect.objectContaining({ kind: 'advance', fromRank: 1, toRank: 4, destination: next }),
      expect.objectContaining({ kind: 'lucky-chance', rank: 5, spots: 1, minSpots: 0, size: 8, rooms: 1 }),
      { kind: 'eliminate', fromRank: 6, toRank: 8 },
    ]);
    expect(roomB).toEqual([
      expect.objectContaining({ kind: 'advance', fromRank: 1, toRank: 3, destination: next }),
      expect.objectContaining({ kind: 'lucky-chance', rank: 4, spots: 1, minSpots: 0, size: 7, rooms: 1 }),
      { kind: 'eliminate', fromRank: 5, toRank: 7 },
    ]);
    // The ★ carries where its lucky loser goes (its row's colour), as the advance band names it.
    const {
      kind: _kind,
      fromRank: _from,
      toRank: _to,
      destination,
      ...stamps
    } = roomA[0] as Extract<RoomExitBand, { kind: 'advance' }>;
    expect(roomA[1]).toMatchObject({ otherwise: 'eliminate', to: { advance: destination, ...stamps } });
  });

  it('upper and lower 31, Upper 8+7 by an absentee: the ★ units not taken go down a level, like the rest', () => {
    const { state, upper } = upperWithAbsentee();
    const [semiA, lowerNext] = [indexOf(state, 'Semi-Final A'), indexOf(state, 'Round 5 - Lower')];
    for (const bands of roomBands(state, upper)) {
      const lucky = bands.find((band) => band.kind === 'lucky-chance');
      const rest = bands.at(-1);
      expect(bands[0]).toMatchObject({ kind: 'advance', fromRank: 1, destination: semiA });
      expect(rest).toMatchObject({ kind: 'advance', destination: lowerNext, toRank: 8 });
      if (lucky?.kind !== 'lucky-chance' || rest?.kind !== 'advance')
        throw new Error('expected a ★ and a rest');
      // The ★'s "otherwise" is the rest band's own destination, group and ranking flag.
      const { kind: _kind, fromRank: _from, toRank: _to, destination, ...stamps } = rest;
      expect(lucky.otherwise).toEqual({ advance: destination, ...stamps });
    }
  });

  it('rooms of one size: the same bands as fixed places (layered 37, Round 4 - Upper)', () => {
    const state = built(37);
    const upper = indexOf(state, 'Round 4 - Upper');
    expect(roundExitRule(state, upper)).toEqual(roundExitRule(unmarked(state), upper));
  });

  it('no mark: the 8+7 round keeps its fixed bands (the top 4 of each room)', () => {
    const { entered, lower } = layered31Lower();
    const [roomA, roomB] = roomBands(unmarked(entered), lower);
    expect(roomA[0]).toMatchObject({ kind: 'advance', fromRank: 1, toRank: 4 });
    expect(roomB[0]).toMatchObject({ kind: 'advance', fromRank: 1, toRank: 4 });
    expect([...roomA, ...roomB].some((band) => band.kind === 'lucky-chance')).toBe(false);
  });
});
