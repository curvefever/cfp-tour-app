import { ladderMoves, type RoomMove } from './ladder-moves';
import { compareKeys } from './layered-search';
import { missingSeats, seatLevel } from './layered-seating';
import type { RoomSize } from './types';

/**
 * The best ladder of one size (`docs/rules.md`, "Ladder"): from the players in the ladder down to two full rooms in a
 * number of ladder rounds, each round cutting from its bottom room. Pure, and nothing here names a game format.
 */

export interface LadderRound {
  /** The rooms, the top first, with who moves where. */
  rooms: RoomMove[];
  out: number;
  /** Rooms of a last-resort size. */
  lastResortRooms: number;
  /** The bottom room loses more than half of its players, half rounded up. */
  overHalf: boolean;
}

export interface Ladder {
  rounds: LadderRound[];
  /**
   * What ladders are compared by, the smaller first, in this order: rooms of a last-resort size, rounds whose bottom room
   * loses more than half, rounds with a single player out, seats missing from full rooms, the sum of the squares of the
   * cuts (the most even cut), how far the moves are from 2 or 3.
   */
  cost: number[];
}

/** How many of the cost's first entries a ladder is judged by before its length is: last-resort rooms, over-half cuts, single cuts. */
export const COSTS_BEFORE_LENGTH = 3;

/** The cost of a ladder that pays none of the costs. */
export const NO_COST = [0, 0, 0, 0, 0, 0];

const addCosts = (first: number[], second: number[]): number[] =>
  first.map((value, index) => value + second[index]);

/** The players of the stage after the ladder: two full rooms. */
export const afterTheLadder = (roomSize: RoomSize): number => 2 * roomSize.ideal;

/**
 * What the ending holds: the players of each room of the two-room stage, the semi-final and the Final, and how many go on
 * from each: Semi-Final A to the Final, the other room to Semi-Final B, Semi-Final B to the Final.
 */
export interface LadderEnding {
  room: number;
  fromSemiFinalA: number;
  fromRoom2: number;
  fromSemiFinalB: number;
}

/** Half a room goes on from each; an odd room sends one more from the two-room stage and one fewer from Semi-Final B. */
export const endingOf = (roomSize: RoomSize): LadderEnding => ({
  room: roomSize.ideal,
  fromSemiFinalA: Math.ceil(roomSize.ideal / 2),
  fromRoom2: Math.ceil(roomSize.ideal / 2),
  fromSemiFinalB: Math.floor(roomSize.ideal / 2),
});

interface Step {
  round: LadderRound;
  cost: number[];
}

/** One round of `players` that sends `out` of them out, or null when it does not seat or has no moves. */
function stepOf(players: number, out: number, roomSize: RoomSize): Step | null {
  const seating = seatLevel(players, roomSize);
  const next = seatLevel(players - out, roomSize);
  if (!seating || !next) return null;
  const bottom = seating.rooms[seating.rooms.length - 1];
  // Two of the bottom room always stay in the ladder.
  if (out < 1 || out > bottom - 2) return null;
  const moves = ladderMoves(seating.rooms, next.rooms, out);
  if (!moves) return null;
  const overHalf = out > Math.ceil(bottom / 2);
  return {
    round: { rooms: moves.rooms, out, lastResortRooms: seating.lastResortRooms, overHalf },
    cost: [
      seating.lastResortRooms,
      Number(overHalf),
      Number(out === 1),
      missingSeats(seating.rooms, roomSize),
      out * out,
      moves.distance,
    ],
  };
}

/**
 * The search for the best ladder of `players` over `rounds` ladder rounds. `fixedOut` holds the cuts that are given, by
 * round (0 is the first). The costs add up round by round, so each number of players left at each round is worked out
 * once; of two equal ladders the one with the smaller cut first is used.
 */
export function createLadderSearch(
  roomSize: RoomSize,
  fixedOut: ReadonlyMap<number, number> = new Map(),
): (players: number, rounds: number) => Ladder | null {
  const end = afterTheLadder(roomSize);
  const steps = new Map<string, Step | null>();
  const tails = new Map<string, Ladder | null>();

  function step(players: number, out: number): Step | null {
    const key = `${players}:${out}`;
    let found = steps.get(key);
    if (found === undefined) {
      found = stepOf(players, out, roomSize);
      steps.set(key, found);
    }
    return found;
  }

  const cutsAt = (round: number): number[] => {
    const fixed = fixedOut.get(round);
    return fixed === undefined ? Array.from({ length: roomSize.max }, (_, index) => index + 1) : [fixed];
  };

  /** The best way from `players` at round `round` to the end of a ladder of `rounds` rounds. */
  function from(players: number, round: number, rounds: number): Ladder | null {
    if (round === rounds) return players === end ? { rounds: [], cost: NO_COST } : null;
    const key = `${players}:${round}:${rounds}`;
    const found = tails.get(key);
    if (found !== undefined) return found;
    let best: Ladder | null = null;
    for (const out of cutsAt(round)) {
      const first = players - out >= end ? step(players, out) : null;
      const rest = first && from(players - out, round + 1, rounds);
      if (!first || !rest) continue;
      const cost = addCosts(first.cost, rest.cost);
      if (!best || compareKeys(cost, best.cost) < 0) best = { rounds: [first.round, ...rest.rounds], cost };
    }
    tails.set(key, best);
    return best;
  }

  return (players, rounds) => from(players, 0, rounds);
}
