/**
 * Who moves where after one round of the ladder (`docs/rules.md`, "Ladder"): rooms are ranked top to bottom, a room's
 * best go up one room, its last go down one, and only the bottom room sends players out. In full rooms of teams
 * (`ladder-plan-full-rooms.ts` works those out) the winner goes up two rooms and the two lowest rooms send teams out.
 * Pure, and nothing here names a game format.
 */

/** One room of a ladder round: its players, and how many go up a room, stay, go down a room or are out. */
export interface RoomMove {
  size: number;
  /** Those who go up two rooms; written only when there are any. */
  upTwo?: number;
  up: number;
  stay: number;
  down: number;
  out: number;
}

export interface LadderMoves {
  rooms: RoomMove[];
  /** How far the counts that could be chosen are from 2 or 3, added up. */
  distance: number;
}

/** What a room below the top may send up, in the order tried: of two equally good ladders the first found is used. */
const UPS = [2, 3, 1, 4, 5];

const fromUsual = (count: number): number => Math.max(0, 2 - count, count - 3);

/** The moves of the rooms from one of them to the bottom. */
type Tail = LadderMoves | null;

/**
 * The moves from `rooms` to the next round's `next`, with `out` players out of the bottom room: the ups of every room
 * below the top, chosen so that the counts are as close to 2 or 3 as they can be. When `next` has one room fewer, the
 * bottom room disappears: nobody moves down into it and everyone in it who is not out moves up. Null when the cut leaves
 * no such moves.
 */
export function ladderMoves(rooms: number[], next: number[], out: number): LadderMoves | null {
  const bottom = rooms.length - 1;
  const disappears = next.length === bottom;
  if (!disappears && next.length !== rooms.length) return null;

  // What room `i` sends down is what the rooms down to it have over their next sizes, plus what the room below sends up.
  const surplus: number[] = [];
  rooms.forEach((size, index) => surplus.push((surplus[index - 1] ?? 0) + size - (next[index] ?? 0)));

  const upsOf = (index: number): number[] => {
    if (!disappears || index < bottom) return UPS;
    return rooms[bottom] - out >= 1 ? [rooms[bottom] - out] : [];
  };

  /** One room's move and its distance, given what it and the room below send up. */
  function roomAt(index: number, up: number, upBelow: number): { move: RoomMove; distance: number } | null {
    const isBottom = index === bottom;
    const intoDisappearing = disappears && index === bottom - 1;
    const down = isBottom ? 0 : surplus[index] + upBelow;
    const leaving = isBottom ? out : 0;
    const stay = rooms[index] - up - down - leaving;
    // Every room but the bottom sends somebody down, except into a room that disappears.
    if (stay < 0 || (!isBottom && (down < 0 || (down === 0 && !intoDisappearing)))) return null;
    const upIsFree = index > 0 && !(disappears && isBottom);
    const distance =
      (upIsFree ? fromUsual(up) : 0) +
      (isBottom || intoDisappearing ? 0 : fromUsual(down)) +
      (index > 0 && !isBottom ? fromUsual(stay) : 0);
    return { move: { size: rooms[index], up, stay, down, out: leaving }, distance };
  }

  const known = new Map<string, Tail>();

  /** The best moves from room `index` down, when it sends `up` up: the first of the best in the order of `UPS`. */
  function from(index: number, up: number): Tail {
    const key = `${index}:${up}`;
    const found = known.get(key);
    if (found !== undefined) return found;
    let best: Tail = null;
    for (const upBelow of index === bottom ? [0] : upsOf(index + 1)) {
      const room = roomAt(index, up, upBelow);
      const below = index === bottom ? { rooms: [], distance: 0 } : from(index + 1, upBelow);
      if (!room || !below) continue;
      const distance = room.distance + below.distance;
      if (!best || distance < best.distance) best = { rooms: [room.move, ...below.rooms], distance };
    }
    known.set(key, best);
    return best;
  }

  return from(0, 0);
}
