import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { kingsValleyRoundMoves, type KingsValleyRoomBandCounts } from '../kings-valley';
import { distributeRooms, isSeatable } from '../room-distribution';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

const FFA_ROOM_SIZE: RoomSize = { min: 6, max: 8, ideal: 8 };
const TEAM_2V2V2V2_ROOM_SIZE: RoomSize = { min: 3, max: 4, ideal: 4 };
const TEAM_3V3V3_ROOM_SIZE: RoomSize = { min: 2, max: 3, ideal: 3 };
// No room size: the plain per-room maths (the holding fallback).
function holdingBands(sizes: number[]): KingsValleyRoomBandCounts[] {
  return kingsValleyRoundMoves(sizes, undefined).bands;
}

describe('kingsValleyRoundMoves -- holding fallback', () => {
  it('a room with 0 or 1 units holds: promote 0, cut 0, eliminates false', () => {
    expect(holdingBands([1])).toEqual([{ promote: 0, cut: 0, eliminates: false }]);
  });

  it('[2,2,1] -- bottom lone: the last room with a real match (room 2) eliminates, room 3 holds', () => {
    const bands = holdingBands([2, 2, 1]);
    expect(bands).toEqual([
      { promote: 1, cut: 1, eliminates: false },
      { promote: 1, cut: 1, eliminates: true },
      { promote: 0, cut: 0, eliminates: false },
    ]);
  });

  it('[2,1,2] -- middle lone: the literal bottom room (room 3) still eliminates, room 2 holds', () => {
    const bands = holdingBands([2, 1, 2]);
    expect(bands).toEqual([
      { promote: 1, cut: 1, eliminates: false },
      { promote: 0, cut: 0, eliminates: false },
      { promote: 1, cut: 1, eliminates: true },
    ]);
  });

  it('[1,2,2] -- top lone: room 1 holds, the literal bottom room (room 3) eliminates', () => {
    const bands = holdingBands([1, 2, 2]);
    expect(bands).toEqual([
      { promote: 0, cut: 0, eliminates: false },
      { promote: 1, cut: 1, eliminates: false },
      { promote: 1, cut: 1, eliminates: true },
    ]);
  });

  it('[8,8,4] -- no lone room: matches the pre-fix formula exactly', () => {
    const bands = holdingBands([8, 8, 4]);
    expect(bands).toEqual([
      { promote: 2, cut: 2, eliminates: false },
      { promote: 2, cut: 2, eliminates: false },
      { promote: 1, cut: 2, eliminates: true },
    ]);
  });

  it('never lets promote + cut exceed the room size, for every case above', () => {
    for (const sizes of [[1], [2, 2, 1], [2, 1, 2], [1, 2, 2], [8, 8, 4]]) {
      for (const [index, band] of holdingBands(sizes).entries()) {
        expect(band.promote + band.cut).toBeLessThanOrEqual(sizes[index]);
      }
    }
  });
});

describe('kingsValleyRoundMoves -- solver', () => {
  // [rooms, cut, nextRooms, promote, demote for rooms 1..bottom-1, room size (default 2v2v2v2)]
  const table: [number[], number, number[], number[], number[], RoomSize?][] = [
    [[4, 4, 4, 4], 2, [4, 4, 3, 3], [1, 1, 1, 1], [1, 1, 2]],
    [[4, 4, 3, 3], 2, [4, 4, 4], [1, 1, 1, 1], [1, 1, 0]],
    [[4, 4, 4], 2, [4, 3, 3], [1, 1, 1], [1, 2]],
    [[4, 3, 3], 2, [4, 4], [1, 1, 1], [1, 0]],
    [[4, 4], 2, [3, 3], [1, 1], [2]],
    [[3, 3], 2, [4], [1, 1], [0]],
    [[3, 3, 3], 2, [4, 3], [1, 1, 1], [0, 0]],
    [[4, 3], 1, [3, 3], [1, 1], [2]],
    // FFA: the default half (4) would leave 17, which can't be seated; 3 and 5 tie, the smaller wins.
    [[7, 7, 7], 3, [6, 6, 6], [2, 2, 2], [3, 4], FFA_ROOM_SIZE],
  ];

  it.each(table)(
    '%j: cut %i -> %j',
    (rooms, cut, nextRooms, promote, demote, roomSize = TEAM_2V2V2V2_ROOM_SIZE) => {
      const moves = kingsValleyRoundMoves(rooms, roomSize);
      expect(moves.nextRooms).toEqual(nextRooms);
      expect(moves.bands.map((band) => band.promote)).toEqual(promote);
      expect(moves.bands.slice(0, -1).map((band) => band.cut)).toEqual(demote);
      expect(moves.bands[moves.bands.length - 1]).toMatchObject({ cut, eliminates: true });
    },
  );
});

/**
 * Next round's room sizes implied by applying the bands to a round's rooms,
 * written independently of the solver: room j receives the demote band above
 * it (room 1 keeps its own promote band), its own stay band, and the promote
 * band below it. Trailing empty rooms are dropped.
 */
function sizesProducedBy(rooms: number[], bands: KingsValleyRoomBandCounts[]): number[] {
  const produced = rooms.map((size, index) => {
    const stay = size - bands[index].promote - bands[index].cut;
    const fromAbove = index === 0 ? bands[0].promote : bands[index - 1].cut;
    const fromBelow = index === rooms.length - 1 ? 0 : bands[index + 1].promote;
    return fromAbove + stay + fromBelow;
  });
  while (produced.length > 0 && produced[produced.length - 1] === 0) produced.pop();
  return produced;
}

describe('kingsValleyRoundMoves -- every seatable room layout', () => {
  // Every count from two rooms of the ideal size to 80, including the awkward 31, 37, 43 and 53, followed down the
  // ladder to one room.
  const formats: [string, RoomSize][] = [
    ['team-2v2v2v2', TEAM_2V2V2V2_ROOM_SIZE],
    ['team-3v3v3', TEAM_3V3V3_ROOM_SIZE],
    ['ffa-individual', FFA_ROOM_SIZE],
  ];

  it.each(formats)('%s: rooms stay legal and the moves land exactly on the next rooms', (_name, roomSize) => {
    for (let count = 2 * roomSize.ideal; count <= 80; count += 1) {
      // An entry count that can't be seated is distributeRooms' open item, not this rule's.
      if (!isSeatable(count, roomSize)) continue;
      let rooms = distributeRooms(count, roomSize);
      while (rooms.length > 1) {
        const label = `${count} units, rooms ${rooms.join('+')}`;
        const { bands, nextRooms } = kingsValleyRoundMoves(rooms, roomSize);
        expect(sizesProducedBy(rooms, bands), label).toEqual(nextRooms);
        for (const [index, band] of bands.entries()) {
          expect(rooms[index], label).toBeGreaterThanOrEqual(roomSize.min);
          expect(rooms[index], label).toBeLessThanOrEqual(roomSize.max);
          expect(band.promote, label).toBeGreaterThanOrEqual(0);
          expect(band.cut, label).toBeGreaterThanOrEqual(0);
          expect(band.promote + band.cut, label).toBeLessThanOrEqual(rooms[index]);
        }
        rooms = nextRooms;
      }
    }
  });
});

describe('a stored Kings Valley reads its room size in normal sizes only', () => {
  // The FFA room size a tournament stores, with its last resorts; FFA_ROOM_SIZE is the one without them.
  const derived = deriveRoomSize(requireGameFormat('ffa-individual'));

  // A removal leaves the rooms as they are: every pair, a room of one player included.
  it('moves every pair of room sizes as with a room size without last resorts', () => {
    for (let top = 1; top <= 8; top += 1) {
      for (let bottom = 1; bottom <= 8; bottom += 1) {
        const rooms = [top, bottom];
        expect(kingsValleyRoundMoves(rooms, derived), rooms.join('+')).toEqual(
          kingsValleyRoundMoves(rooms, FFA_ROOM_SIZE),
        );
      }
    }
  });
});
