import type { RoomSize } from './types';

/**
 * The order of preference of room sizes, and how it seats a number of units that no split into normal rooms
 * (`roomSize.min` to `roomSize.max`) fits (`docs/rules.md`, "Game formats"). The normal sizes come first, the
 * largest best, then the format's last resorts (`roomSize.lastResort`) as listed. Pure, and nothing here names a game
 * format.
 */

/** `total` split over `parts` rooms as evenly as possible, the larger rooms first. */
export function splitEvenly(total: number, parts: number): number[] {
  const base = Math.floor(total / parts);
  const extra = total % parts;
  return Array.from({ length: parts }, (_, index) => base + (index < extra ? 1 : 0));
}

export const isNormalSize = (size: number, roomSize: RoomSize): boolean =>
  size >= roomSize.min && size <= roomSize.max;

/**
 * A stored Kings Valley's ladder was planned in normal sizes and relies on the even split below them (9 → 5 + 4), so
 * its exit chips (`kingsValleyRoundMoves`) read the room size this way.
 */
export const normalSizesOnly = ({ min, max, ideal }: RoomSize): RoomSize => ({ min, max, ideal });

/** The shared-Final double elimination plans short rooms in a team format too; every other size stays. */
export const withoutFullRooms = ({ fullRooms: _fullRooms, ...roomSize }: RoomSize): RoomSize => roomSize;

/** A size's place in the order of preference, 0 the best; null for a size that is never used. */
function sizeRank(size: number, roomSize: RoomSize, lastResort: readonly number[]): number | null {
  if (isNormalSize(size, roomSize)) return roomSize.max - size;
  const place = lastResort.indexOf(size);
  return place < 0 ? null : roomSize.max - roomSize.min + 1 + place;
}

interface RankedSplit {
  rooms: number[];
  /** The ranks of the rooms, the worst first. */
  worstFirst: number[];
}

/** The split with its rooms' ranks, or null when one of its rooms has a size that is never used. */
function rankedSplit(rooms: number[], roomSize: RoomSize, lastResort: readonly number[]): RankedSplit | null {
  const ranks = rooms.map((size) => sizeRank(size, roomSize, lastResort));
  if (ranks.some((rank) => rank === null)) return null;
  return { rooms, worstFirst: (ranks as number[]).sort((a, b) => b - a) };
}

/**
 * Negative when `a` is better: the better worst room, then the better next worst and so on. Two splits of the same
 * number always differ before either runs out of rooms, since each size has its own rank and both add up to it.
 */
function compareSplits(a: RankedSplit, b: RankedSplit): number {
  const first = a.worstFirst.findIndex((rank, index) => rank !== b.worstFirst[index]);
  return a.worstFirst[first] - b.worstFirst[first];
}

/**
 * The rooms for `n` units that no split into normal rooms fits: the best of the even splits whose rooms all have a
 * normal or a last-resort size. Null when the room size declares no last resorts (a team format, head to head, a
 * tournament stored before the sizes were kept with it) or no such split exists.
 */
export function seatBeyondNormal(n: number, roomSize: RoomSize): number[] | null {
  const { lastResort } = roomSize;
  if (!lastResort) return null;
  const splits = Array.from({ length: Math.max(0, n) }, (_, index) =>
    rankedSplit(splitEvenly(n, index + 1), roomSize, lastResort),
  ).filter((split) => split !== null);
  return splits.sort(compareSplits)[0]?.rooms ?? null;
}
