import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { distributeRooms, distributeRoomsWithBye } from '../room-distribution';
import { seatBeyondNormal, splitEvenly } from '../room-size-policy';
import type { GameFormatKey, RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

const roomSizeOf = (key: GameFormatKey): RoomSize => deriveRoomSize(requireGameFormat(key));

const FFA = roomSizeOf('ffa-individual');
/** What a tournament stored before the last resorts were kept with it holds. */
const FFA_STORED_BEFORE: RoomSize = { min: 6, max: 8, ideal: 8 };

describe('splitEvenly', () => {
  it('fills the rooms evenly, the larger rooms first', () => {
    expect(splitEvenly(23, 3)).toEqual([8, 8, 7]);
    expect(splitEvenly(40, 5)).toEqual([8, 8, 8, 8, 8]);
    expect(splitEvenly(13, 2)).toEqual([7, 6]);
  });
});

describe('the room sizes of FFA', () => {
  it('keeps its last resorts in order, as a copy of its own', () => {
    expect(FFA.lastResort).toEqual([5, 9, 4, 10]);
    expect(FFA.lastResort).not.toBe(requireGameFormat('ffa-individual').defaultRoomSize?.lastResort);
  });

  it('is the only format with last resorts', () => {
    for (const key of ['team-2v2v2v2', 'team-3v3v3'] as const) {
      expect(roomSizeOf(key)).not.toHaveProperty('lastResort');
    }
    expect(deriveRoomSize(requireGameFormat('individual-1v1'), 'bye')).not.toHaveProperty('lastResort');
    expect(deriveRoomSize(requireGameFormat('team-3v3'), 'flex')).not.toHaveProperty('lastResort');
  });
});

describe('FFA counts that no split into rooms of 6 to 8 fits', () => {
  it.each([
    [4, [4]],
    [5, [5]],
    [9, [9]],
    [10, [5, 5]],
    [11, [6, 5]],
    [17, [6, 6, 5]],
  ])('seats %i as %j', (count, rooms) => {
    expect(distributeRooms(count, FFA)).toEqual(rooms);
    expect(seatBeyondNormal(count, FFA)).toEqual(rooms);
  });

  it('has no split for 1, 2 or 3, which stay in one room of their own size', () => {
    for (const count of [1, 2, 3]) expect(seatBeyondNormal(count, FFA)).toBeNull();
    expect(distributeRooms(2, FFA)).toEqual([2]);
    expect(distributeRooms(3, FFA)).toEqual([3]);
  });

  it('seats every count from 18 to 80 as before: the fewest rooms, all of 6 to 8', () => {
    for (let count = 18; count <= 80; count += 1) {
      const rooms = distributeRooms(count, FFA);
      expect(rooms, `${count} players`).toEqual(splitEvenly(count, Math.ceil(count / 8)));
      expect(
        rooms.every((size) => size >= 6 && size <= 8),
        `${count} players`,
      ).toBe(true);
    }
  });

  it('keeps the earlier split for a tournament stored without the last resorts', () => {
    expect(seatBeyondNormal(9, FFA_STORED_BEFORE)).toBeNull();
    expect(distributeRooms(9, FFA_STORED_BEFORE)).toEqual([5, 4]);
    expect(distributeRooms(17, FFA_STORED_BEFORE)).toEqual([6, 6, 5]);
  });

  it('uses a size only when it is normal or listed', () => {
    const onlyNine: RoomSize = { min: 6, max: 8, ideal: 8, lastResort: [9] };
    expect(seatBeyondNormal(17, onlyNine)).toEqual([9, 8]);
    expect(seatBeyondNormal(10, onlyNine)).toBeNull();
    expect(distributeRooms(10, onlyNine)).toEqual([5, 5]);
  });
});

describe('formats without last resorts keep their split', () => {
  it.each<[GameFormatKey, number, number[]]>([
    ['team-2v2v2v2', 5, [3, 2]],
    ['team-2v2v2v2', 25, [4, 4, 4, 4, 3, 3, 3]],
    ['team-2v2v2v2', 31, [4, 4, 4, 4, 4, 4, 4, 3]],
    ['team-3v3v3', 4, [2, 2]],
    ['team-3v3v3', 5, [3, 2]],
  ])('%s with %i teams: %j', (key, count, rooms) => {
    expect(distributeRooms(count, roomSizeOf(key))).toEqual(rooms);
  });

  it('head to head at 31 with Bye: 15 rooms of 2 and one bye', () => {
    const roomSize = deriveRoomSize(requireGameFormat('individual-1v1'), 'bye');
    expect(distributeRoomsWithBye(31, roomSize, 'bye')).toEqual({ rooms: Array(15).fill(2), byeCount: 1 });
  });
});
