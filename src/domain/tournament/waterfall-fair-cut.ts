import { roundLineUps } from './room-results';
import { sharesSeatsBySize } from './rule-versions';
import type { TournamentRound, TournamentState } from './types';
import { roundDestinations } from './waterfall-best';
import { waterfallDestination } from './waterfall-bracket';
import type { WaterfallDraft } from './waterfall-draft';

/**
 * The fair cut in a Custom bracket round (`roomSizeCutVersion` 1): a round whose rooms each send the same top places
 * to one round and the rest to one other round (or out) shares those seats across rooms of different present sizes
 * by the fair cut (`fair-cut.ts`), as single elimination does. Rule: `docs/rules.md`, "Waterfall bracket".
 */

/** A round's one boundary: places 1 to `keep` of every room go to `on`, the rest to `rest` (null: out). */
export interface Boundary<Destination> {
  keep: number;
  on: Destination;
  rest: Destination | null;
}

/** The boundary of a built round: its destinations are round indexes. */
export type OneBoundary = Boundary<number>;

/** A Custom bracket round the fair cut shares, with what reaches `on` today: the sum over rooms of `min(keep, present units)`. */
export interface CustomFairCut extends OneBoundary {
  target: number;
}

/** Where place `rankIndex + 1` of room `room` goes, or null when it is out. */
type DestinationOf<Destination> = (room: number, rankIndex: number) => Destination | null;

/** A room's boundary, read through its own routes for its `size` places, or null when it has none or more than one. */
function roomBoundary<Destination>(
  room: number,
  size: number,
  destinationOf: DestinationOf<Destination>,
): Boundary<Destination> | null {
  const destinations = Array.from({ length: size }, (_, rank) => destinationOf(room, rank));
  const on = destinations[0];
  if (on === null) return null;
  const keep = destinations.findIndex((destination) => destination !== on);
  if (keep < 1) return null;
  const rest = destinations[keep];
  return destinations.slice(keep).every((destination) => destination === rest) ? { keep, on, rest } : null;
}

function sameBoundary<Destination>(first: Boundary<Destination>, second: Boundary<Destination>): boolean {
  return first.keep === second.keep && first.on === second.on && first.rest === second.rest;
}

/** The boundary every room shares (two rooms or more), or null when a room has none or its own. */
function sharedBoundary<Destination>(
  roomSizes: readonly number[],
  destinationOf: DestinationOf<Destination>,
): Boundary<Destination> | null {
  if (roomSizes.length < 2) return null;
  const boundaries = roomSizes.map((size, index) => roomBoundary(index + 1, size, destinationOf));
  const [first] = boundaries;
  if (!first) return null;
  return boundaries.every((boundary) => boundary !== null && sameBoundary(boundary, first)) ? first : null;
}

/**
 * The structural test: a Custom bracket round of two or more rooms, with no BEST line, whose every room sends places 1
 * to k to one round and places k + 1 to its last to one other round (or out), with the same k and destinations in
 * every room. Null for any other round: a room of its own k, or a third band, keeps the round's lines.
 */
export function oneBoundaryOf(round: TournamentRound): OneBoundary | null {
  if (!round.isWaterfall || round.waterfallBest) return null;
  return sharedBoundary(round.rooms, (room, rank) => waterfallDestination(round, room, rank));
}

/** The labels of the rounds of a Custom bracket draft that pass the structural test (`oneBoundaryOf`), in its order. */
export function fairCutRoundLabels(draft: Pick<WaterfallDraft, 'rounds' | 'routes' | 'best'>): string[] {
  return draft.rounds
    .filter((round) => !draft.best?.[round.label])
    .filter((round) => {
      const routes = draft.routes[round.label] ?? [];
      return sharedBoundary(round.roomSizes, (room, rank) => routes[room - 1]?.[rank] ?? null) !== null;
    })
    .map((round) => round.label);
}

/** The Setup line under the graph: "If the rooms of Round 5 Upper or Round 5 Lower play with different numbers, …", or null. */
export function fairCutNote(draft: Pick<WaterfallDraft, 'rounds' | 'routes' | 'best'>): string | null {
  const labels = fairCutRoundLabels(draft);
  if (labels.length === 0) return null;
  const listed = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(', ')} or ${labels.at(-1)}`;
  return `If the rooms of ${listed} play with different numbers, the fair cut shares their seats (★).`;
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
