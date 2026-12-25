import { distributeRooms, isSeatable } from './room-distribution';
import { normalSizesOnly } from './room-size-policy';
import type { RoomSize } from './types';

/**
 * The moves of a stored Kings Valley round, for its exit chips (`room-exits.ts`). The format is no longer in the app:
 * nothing generates or advances it.
 */

const KINGS_VALLEY_MOVE_FRACTION = 0.25;
const KINGS_VALLEY_ELIMINATION_FRACTION = 0.5;

function bandCount(roomSize: number, fraction: number): number {
  return Math.max(1, Math.round(roomSize * fraction));
}

export interface KingsValleyRoomBandCounts {
  promote: number;
  /** This room's own demote band, or its eliminate band when `eliminates` is true -- never both. */
  cut: number;
  eliminates: boolean;
}

export interface KingsValleyRoundMoves {
  bands: KingsValleyRoomBandCounts[];
  /** The next round's room sizes; length 1 means the Final. */
  nextRooms: number[];
}

/**
 * The plain per-room maths, computed from each room's own size only. Used as
 * the fallback when a room has fewer than 2 units (only after a removal) or
 * the room size is unknown: a room with no real match holds (promote 0,
 * cut 0), and the elimination cut comes from the *effective bottom* -- the
 * last room that still has a real match, not necessarily the literal last
 * room -- so a lone room can sit anywhere in the ladder (the organiser's
 * rule).
 */
function holdingRoundMoves(roomSizes: number[], roomSize: RoomSize | undefined): KingsValleyRoundMoves {
  let eliminateIndex = -1;
  for (let index = roomSizes.length - 1; index >= 0; index -= 1) {
    if (roomSizes[index] >= 2) {
      eliminateIndex = index;
      break;
    }
  }
  const bands = roomSizes.map((size, index) => {
    if (size < 2) return { promote: 0, cut: 0, eliminates: false };
    const eliminates = index === eliminateIndex;
    const promote = bandCount(size, KINGS_VALLEY_MOVE_FRACTION);
    const cutFraction = eliminates ? KINGS_VALLEY_ELIMINATION_FRACTION : KINGS_VALLEY_MOVE_FRACTION;
    const cut = Math.min(bandCount(size, cutFraction), size - promote);
    return { promote, cut, eliminates };
  });
  const total = roomSizes.reduce((sum, size) => sum + size, 0);
  const eliminated = bands.find((band) => band.eliminates)?.cut ?? 0;
  const nextRooms = roomSize ? distributeRooms(total - eliminated, normalSizesOnly(roomSize)) : [];
  return { bands, nextRooms };
}

/** The bottom room's cut: the seatable one nearest the default half, the smaller on a tie. */
function bottomCut(total: number, bottomSize: number, bottomPromote: number, roomSize: RoomSize): number {
  const maxCut = bottomSize - bottomPromote;
  const preferred = Math.min(bandCount(bottomSize, KINGS_VALLEY_ELIMINATION_FRACTION), maxCut);
  let best = preferred;
  let bestDistance = Infinity;
  for (let cut = 1; cut <= maxCut; cut += 1) {
    if (!isSeatable(total - cut, roomSize)) continue;
    const distance = Math.abs(cut - preferred);
    if (distance < bestDistance) {
      best = cut;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * One round of the ladder: every room's promote/cut counts AND the next
 * round's room sizes, solved together so the moves land exactly on those
 * sizes.
 *
 * Promotions stay at the default 25% of each room. The bottom room alone
 * eliminates, by the seatable cut nearest half of it (so the survivors can
 * always be split into legal rooms). Demotions are then sized top-down to
 * absorb whatever difference the new room layout needs; a promotion is only
 * lowered when a room couldn't otherwise supply its demotions. Without
 * `roomSize`, or when any room holds fewer than 2 units (a removal), the
 * plain per-room maths applies instead (holdingRoundMoves).
 */
export function kingsValleyRoundMoves(
  roomSizes: number[],
  roomSize: RoomSize | undefined,
): KingsValleyRoundMoves {
  if (!roomSize || roomSizes.some((size) => size < 2)) return holdingRoundMoves(roomSizes, roomSize);

  const bottom = roomSizes.length - 1;
  const total = roomSizes.reduce((sum, size) => sum + size, 0);
  const promote = roomSizes.map((size) => bandCount(size, KINGS_VALLEY_MOVE_FRACTION));
  const eliminated = bottomCut(total, roomSizes[bottom], promote[bottom], roomSize);
  const nextRooms = distributeRooms(total - eliminated, normalSizesOnly(roomSize));

  const demote: number[] = [];
  let net = 0;
  for (let index = 0; index < bottom; index += 1) {
    net += roomSizes[index] - (nextRooms[index] ?? 0);
    let cut = net + promote[index + 1];
    if (cut < 0) {
      promote[index + 1] -= cut;
      cut = 0;
    }
    const over = (index > 0 ? promote[index] : 0) + cut - roomSizes[index];
    if (over > 0) {
      const relief = Math.min(over, promote[index + 1]);
      promote[index + 1] -= relief;
      cut -= relief;
    }
    demote.push(cut);
  }

  const bands = roomSizes.map((_, index) =>
    index < bottom
      ? { promote: promote[index], cut: demote[index], eliminates: false }
      : { promote: promote[index], cut: eliminated, eliminates: true },
  );
  return { bands, nextRooms };
}
