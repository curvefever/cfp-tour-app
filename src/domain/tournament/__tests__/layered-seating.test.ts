import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { missingSeats, seatLevel, seatsNormally } from '../layered-seating';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

const FFA: RoomSize = deriveRoomSize(requireGameFormat('ffa-individual'));

describe('seatLevel: the fewest rooms that keep every room normal', () => {
  it.each([
    [6, [6]],
    [8, [8]],
    [12, [6, 6]],
    [13, [7, 6]],
    [16, [8, 8]],
    [23, [8, 8, 7]],
    [24, [8, 8, 8]],
    [25, [7, 6, 6, 6]],
    [40, [8, 8, 8, 8, 8]],
  ])('seats %i as %j in normal rooms', (players, rooms) => {
    expect(seatLevel(players, FFA)).toEqual({ rooms, lastResortRooms: 0 });
  });

  it.each([
    [4, [4], 1],
    [5, [5], 1],
    [9, [9], 1],
    [10, [5, 5], 2],
    [11, [6, 5], 1],
    [17, [6, 6, 5], 1],
  ])(
    'seats %i as %j with rooms of a last-resort size, by the room-size policy',
    (players, rooms, resorts) => {
      expect(seatLevel(players, FFA)).toEqual({ rooms, lastResortRooms: resorts });
    },
  );

  it('does not seat a level that no room size reaches', () => {
    expect(seatLevel(0, FFA)).toBeNull();
    expect(seatLevel(3, FFA)).toBeNull();
  });

  it('seats nothing beyond the normal sizes for a room size without last resorts', () => {
    expect(seatLevel(9, { min: 6, max: 8, ideal: 8 })).toBeNull();
  });

  it('follows the room size it is given, not the FFA one', () => {
    const rooms: RoomSize = { min: 4, max: 5, ideal: 4, lastResort: [3] };
    expect(seatLevel(9, rooms)).toEqual({ rooms: [5, 4], lastResortRooms: 0 });
    expect(seatLevel(7, rooms)).toEqual({ rooms: [4, 3], lastResortRooms: 1 });
  });
});

describe('seatsNormally and missingSeats', () => {
  it('says whether a level seats in normal rooms only', () => {
    expect(seatsNormally(23, FFA)).toBe(true);
    expect(seatsNormally(5, FFA)).toBe(false);
    expect(seatsNormally(3, FFA)).toBe(false);
    expect(seatsNormally(4, FFA)).toBe(false);
  });

  it('counts the seats under a full room over all the rooms', () => {
    expect(missingSeats([8, 8, 7], FFA)).toBe(1);
    expect(missingSeats([7, 7, 6], FFA)).toBe(4);
    expect(missingSeats([8, 8], FFA)).toBe(0);
  });
});
