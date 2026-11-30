import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { ladderMoves, type LadderMoves, type RoomMove } from '../ladder-moves';
import { seatLevel } from '../layered-seating';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/** Who moves where after a ladder round (`plans/2026-11-29-ladder.md`, rule 2). */

const FFA: RoomSize = deriveRoomSize(requireGameFormat('ffa-individual'));
const seated = (players: number): number[] => seatLevel(players, FFA)!.rooms;

const room = (size: number, up: number, stay: number, down: number, out = 0): RoomMove => ({
  size,
  up,
  stay,
  down,
  out,
});

const movesOf = (rooms: number[], next: number[], out: number): LadderMoves => {
  const moves = ladderMoves(rooms, next, out);
  if (!moves) throw new Error(`no moves from ${rooms.join()} to ${next.join()} with ${out} out`);
  return moves;
};

/** Every ladder round there can be from 17 to 56 players: the rooms, the next rooms, the cut and the moves. */
const everyRound = Array.from({ length: 40 }, (_, index) => 17 + index).flatMap((players) => {
  const rooms = seated(players);
  const bottom = rooms[rooms.length - 1];
  return Array.from({ length: bottom - 2 }, (_, index) => index + 1)
    .filter((out) => players - out >= 2 * FFA.ideal)
    .map((out) => ({ rooms, next: seated(players - out), out }));
});

const UPS = [2, 3, 1, 4, 5];
const fromUsual = (count: number): number => Math.max(0, 2 - count, count - 3);

/** The rule tried out in full: every choice of ups in the order 2, 3, 1, 4, 5 from the top room down, the first of the best. */
function byTryingEveryChoice(rooms: number[], next: number[], out: number): LadderMoves | null {
  const count = rooms.length;
  const disappears = next.length === count - 1;
  if (!disappears && next.length !== count) return null;
  let best: LadderMoves | null = null;
  const tryUps = (ups: number[]): void => {
    const downs: number[] = [];
    const moves: RoomMove[] = [];
    let distance = 0;
    for (let index = 0; index < count; index += 1) {
      const isBottom = index === count - 1;
      const into = disappears && index === count - 2;
      const above = index === 0 ? 0 : downs[index - 1];
      const down = isBottom ? 0 : rooms[index] - ups[index] + ups[index + 1] + above - (next[index] ?? 0);
      downs.push(down);
      const leaving = isBottom ? out : 0;
      const stay = rooms[index] - ups[index] - down - leaving;
      if (stay < 0 || (!isBottom && (down < 0 || (down === 0 && !into)))) return;
      if (disappears && isBottom && stay !== 0) return;
      if (index > 0 && !(disappears && isBottom)) distance += fromUsual(ups[index]);
      if (!isBottom && !into) distance += fromUsual(down);
      if (index > 0 && !isBottom) distance += fromUsual(stay);
      moves.push(room(rooms[index], ups[index], stay, down, leaving));
    }
    if (!best || distance < best.distance) best = { rooms: moves, distance };
  };
  const walk = (ups: number[]): void => {
    const index = ups.length;
    if (index === count) return tryUps(ups);
    if (disappears && index === count - 1) {
      const forced = rooms[index] - out;
      if (forced >= 1) walk([...ups, forced]);
      return;
    }
    UPS.forEach((up) => walk([...ups, up]));
  };
  walk([0]);
  return best;
}

describe('the ladder rounds of 31 registered, as drawn and approved', () => {
  it('Round 5: 8, 8, 7 with 2 out', () => {
    expect(movesOf([8, 8, 7], [7, 7, 7], 2).rooms).toEqual([
      room(8, 0, 5, 3),
      room(8, 2, 2, 4),
      room(7, 2, 3, 0, 2),
    ]);
  });

  it('Round 6: 7, 7, 7 with 2 out', () => {
    expect(movesOf([7, 7, 7], [7, 6, 6], 2).rooms).toEqual([
      room(7, 0, 5, 2),
      room(7, 2, 2, 3),
      room(7, 2, 3, 0, 2),
    ]);
  });

  it('Round 7: 7, 6, 6 with 3 out, and room 3 ends', () => {
    expect(movesOf([7, 6, 6], [8, 8], 3).rooms).toEqual([
      room(7, 0, 5, 2),
      room(6, 3, 3, 0),
      room(6, 3, 0, 0, 3),
    ]);
  });
});

describe('every ladder round from 17 to 56 players', () => {
  const found = everyRound.flatMap((round) => {
    const moves = ladderMoves(round.rooms, round.next, round.out);
    return moves ? [{ ...round, moves: moves.rooms }] : [];
  });

  it('has rounds with moves, rooms that stay and rooms that disappear', () => {
    expect(found.filter((round) => round.next.length === round.rooms.length).length).toBeGreaterThan(100);
    expect(found.filter((round) => round.next.length < round.rooms.length).length).toBeGreaterThan(20);
  });

  it('fills the next rooms exactly, with no count under zero', () => {
    for (const { next, moves } of found) {
      const filled = moves.map(
        (move, index) => move.stay + (moves[index + 1]?.up ?? 0) + (moves[index - 1]?.down ?? 0),
      );
      expect(filled.slice(0, next.length)).toEqual(next);
      expect(filled.slice(next.length).every((players) => players === 0)).toBe(true);
      for (const move of moves) {
        expect(Math.min(move.up, move.stay, move.down, move.out)).toBeGreaterThanOrEqual(0);
        expect(move.up + move.stay + move.down + move.out).toBe(move.size);
      }
    }
  });

  it('sends nobody up from room 1, somebody up from every other and somebody down from every room but the bottom', () => {
    for (const { rooms, next, out, moves } of found) {
      expect(moves[0].up).toBe(0);
      expect(moves.slice(1).every((move) => move.up >= 1)).toBe(true);
      const disappears = next.length < rooms.length;
      moves.forEach((move, index) => {
        const intoDisappearing = disappears && index === rooms.length - 2;
        if (index === rooms.length - 1) expect([move.down, move.out]).toEqual([0, out]);
        else if (intoDisappearing) expect([move.down, move.out]).toEqual([0, 0]);
        else expect(move.down >= 1 && move.out === 0).toBe(true);
      });
    }
  });

  it('lets a disappearing room send everyone not out up', () => {
    for (const { rooms, next, out, moves } of found.filter(
      (round) => round.next.length < round.rooms.length,
    )) {
      expect(moves[next.length]).toEqual(room(rooms[next.length], rooms[next.length] - out, 0, 0, out));
    }
  });

  it('is the first of the best of every choice, trying 2, 3, 1, 4, 5 from the top room down', () => {
    for (const { rooms, next, out } of everyRound) {
      expect(ladderMoves(rooms, next, out)).toEqual(byTryingEveryChoice(rooms, next, out));
    }
  });
});

describe('no moves', () => {
  it('when the cut leaves a room negative', () => {
    expect(ladderMoves([7, 6, 6], [6, 6], 7)).toBeNull();
    expect(ladderMoves([8, 8, 7], [7, 7, 1], 8)).toBeNull();
  });

  it('when more than one room goes, or a room is added', () => {
    expect(ladderMoves([8, 8, 8], [8], 16)).toBeNull();
    expect(ladderMoves([8, 8], [6, 6, 3], 1)).toBeNull();
  });
});
