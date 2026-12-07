import { isNormalSize, seatBeyondNormal, splitEvenly } from './room-size-policy';
import type { RoomSize } from './types';

/**
 * How the layered bracket seats `n` players in one level of one round (`docs/rules.md`, "Layered bracket"): the fewest
 * rooms that keeps every room normal (`roomSize.min` to `roomSize.max`), filled evenly with the larger rooms first
 * (23 is 8, 8, 7). When no such split exists the level is seated by the room-size policy (`room-size-policy.ts`), with
 * rooms of a last-resort size; when that has none either, the level does not seat. Pure, and nothing here names a game
 * format.
 */
export interface Seating {
  rooms: number[];
  /** The rooms outside the normal sizes (a room of 5 or 9 in FFA). */
  lastResortRooms: number;
}

export function seatLevel(n: number, roomSize: RoomSize): Seating | null {
  if (n <= 0) return null;
  const fewest = Math.ceil(n / roomSize.max);
  if (fewest <= Math.floor(n / roomSize.min)) return { rooms: splitEvenly(n, fewest), lastResortRooms: 0 };
  const rooms = seatBeyondNormal(n, roomSize);
  return rooms && { rooms, lastResortRooms: rooms.filter((size) => !isNormalSize(size, roomSize)).length };
}

/**
 * How a level is seated when the room size asks for full rooms (`roomSize.fullRooms`): in full rooms only, so a level
 * that does not divide by the full room does not seat. When `oneShortAllowed` (the Lower level's first bracket round
 * with everyone in), the fewest rooms instead, with the rooms one short last (10 is 4, 3, 3), each counted as a room of
 * a last-resort size so that fewer of them are preferred.
 */
export function seatInFullRooms(n: number, roomSize: RoomSize, oneShortAllowed: boolean): Seating | null {
  const full = roomSize.ideal;
  if (n <= 0) return null;
  if (n % full === 0) return { rooms: Array.from({ length: n / full }, () => full), lastResortRooms: 0 };
  if (!oneShortAllowed) return null;
  const rooms = splitEvenly(n, Math.ceil(n / full));
  if (rooms.some((size) => size < full - 1)) return null;
  return { rooms, lastResortRooms: rooms.filter((size) => size < full).length };
}

/** Whether `n` seats in normal rooms only. */
export function seatsNormally(n: number, roomSize: RoomSize): boolean {
  return seatLevel(n, roomSize)?.lastResortRooms === 0;
}

/** Seats missing from full rooms: how far each room of the level is under the full room. */
export function missingSeats(rooms: number[], roomSize: RoomSize): number {
  return rooms.reduce((total, size) => total + Math.max(0, roomSize.ideal - size), 0);
}
