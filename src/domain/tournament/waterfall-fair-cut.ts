import { roundLineUps } from './room-results';
import { sharesSeatsBySize } from './rule-versions';
import type { TournamentRound, TournamentState } from './types';
import { roundDestinations } from './waterfall-best';
import { waterfallDestination } from './waterfall-bracket';

/**
 * The fair cut in a Custom bracket round (`roomSizeCutVersion` 1): a round whose rooms each send the same top places
 * to one round and the rest to one other round (or out) shares those seats across rooms of different present sizes
 * by the fair cut (`fair-cut.ts`), as single elimination does. Rule: `docs/rules.md`, "Waterfall bracket".
 */

/** A round's one boundary: places 1 to `keep` of every room go to `on`, the rest to `rest` (null: out). */
export interface OneBoundary {
  keep: number;
  on: number;
  rest: number | null;
}

/** A Custom bracket round the fair cut shares, with what reaches `on` today: the sum over rooms of `min(keep, present units)`. */
export interface CustomFairCut extends OneBoundary {
  target: number;
}

/** A room's boundary, read through its own routes for its `size` places, or null when it has none or more than one. */
function roomBoundary(round: TournamentRound, room: number, size: number): OneBoundary | null {
  const destinations = Array.from({ length: size }, (_, rank) => waterfallDestination(round, room, rank));
  const on = destinations[0];
  if (on === null) return null;
  const keep = destinations.findIndex((destination) => destination !== on);
  if (keep < 1) return null;
  const rest = destinations[keep];
  return destinations.slice(keep).every((destination) => destination === rest) ? { keep, on, rest } : null;
}

function sameBoundary(first: OneBoundary, second: OneBoundary): boolean {
  return first.keep === second.keep && first.on === second.on && first.rest === second.rest;
}

/**
 * The structural test: a Custom bracket round of two or more rooms, with no BEST line, whose every room sends places 1
 * to k to one round and places k + 1 to its last to one other round (or out), with the same k and destinations in
 * every room. Null for any other round: a room of its own k, or a third band, keeps the round's lines.
 */
export function oneBoundaryOf(round: TournamentRound): OneBoundary | null {
  if (!round.isWaterfall || round.rooms.length < 2 || round.waterfallBest) return null;
  const boundaries = round.rooms.map((size, index) => roomBoundary(round, index + 1, size));
  const [first] = boundaries;
  if (!first) return null;
  return boundaries.every((boundary) => boundary !== null && sameBoundary(boundary, first)) ? first : null;
}

/**
 * The one predicate every reader asks: the round's boundary and the cut's target when the fair cut shares its seats,
 * else null (an unmarked tournament, or a round that fails the structural test). `round` is the round as passed (an
 * edited one, in the live edit's replay), `state.rounds[roundIndex]` by default.
 */
export function customFairCut(
  state: TournamentState,
  roundIndex: number,
  round: TournamentRound | undefined = state.rounds[roundIndex],
): CustomFairCut | null {
  if (!round || !sharesSeatsBySize(state)) return null;
  const boundary = oneBoundaryOf(round);
  if (!boundary) return null;
  const target = roundLineUps(state, roundIndex, round).reduce(
    (sum, units) => sum + Math.min(boundary.keep, units),
    0,
  );
  return { ...boundary, target };
}

/**
 * The rounds a Custom bracket round's cut reads its percentiles from: the pooling rounds, the round's ancestors (every
 * round that routes into it, directly or through others) and the round itself, ascending. All of them are played before
 * it is sent on, whatever the order of play, so the cut never moves once pressed. A round routes only to later rounds.
 */
export function customCutPoolRounds(rounds: readonly TournamentRound[], roundIndex: number): number[] {
  const reached = new Set([roundIndex]);
  for (let index = roundIndex - 1; index >= 0; index -= 1) {
    const round = rounds[index];
    if (!round.isWaterfall || roundDestinations(round).some((destination) => reached.has(destination))) {
      reached.add(index);
    }
  }
  return [...reached].sort((first, second) => first - second);
}
