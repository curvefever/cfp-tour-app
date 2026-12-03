import { roomPairKey } from './room-history';
import { samePoints } from './standing-compare';

/**
 * The closest pairing of a Swiss round (`docs/rules.md`, "Pooling phases"): of every way to pair the field, the one with
 * the fewest pairs that have met, then the fewest earlier meetings over them, then the lowest sum of squared standing
 * points gaps. Pure: the caller gives the order, the preference, the points and the meetings.
 */

/** The most steps the search may take; when it is reached, the best pairing found so far is used. */
const MAX_SEARCH_STEPS = 100_000;

export type Pair = [string, string];

/**
 * What a pair, or a pairing (the sum over its pairs), costs: the pairs that have met, their earlier meetings, and the
 * squared gaps of their standing points. Compared in that order, so a rematch is never taken while a pairing without
 * one exists, a third meeting never while a second will do, and among the rest the points are closest.
 */
export interface PairingCost {
  met: number;
  meetings: number;
  gap: number;
}

const NO_COST: PairingCost = { met: 0, meetings: 0, gap: 0 };

function addCost(first: PairingCost, second: PairingCost): PairingCost {
  return {
    met: first.met + second.met,
    meetings: first.meetings + second.meetings,
    gap: first.gap + second.gap,
  };
}

/** Negative when `first` is cheaper. Gaps equal within the standings' tolerance are equal (shared places make points fractional). */
export function compareCost(first: PairingCost, second: PairingCost): number {
  if (first.met !== second.met) return first.met - second.met;
  if (first.meetings !== second.meetings) return first.meetings - second.meetings;
  return samePoints(first.gap, second.gap) ? 0 : first.gap - second.gap;
}

/** What the search pairs: the units best first (an even list), each unit's opponents in the order to try, the points each is paired on and how often each pair met. */
export interface PairingInput {
  order: string[];
  preference: (unit: string, others: string[]) => string[];
  points: ReadonlyMap<string, number>;
  meetings: ReadonlyMap<string, number>;
}

/** The cost of pairing two units: whether and how often they met, and their squared points gap. */
function pairCost(
  first: string,
  second: string,
  input: Pick<PairingInput, 'points' | 'meetings'>,
): PairingCost {
  const count = input.meetings.get(roomPairKey(first, second)) ?? 0;
  const gap = (input.points.get(first) ?? 0) - (input.points.get(second) ?? 0);
  return { met: count > 0 ? 1 : 0, meetings: count, gap: gap * gap };
}

/** The cost of a whole pairing. */
export function pairingCost(
  pairs: readonly Pair[],
  input: Pick<PairingInput, 'points' | 'meetings'>,
): PairingCost {
  return pairs.reduce((total, [first, second]) => addCost(total, pairCost(first, second, input)), NO_COST);
}

/** Every pair's cost, worked out once, and every unit's possible partners, cheapest first. */
interface CostTable {
  cost: (first: string, second: string) => PairingCost;
  cheapest: Map<string, Array<{ name: string; cost: PairingCost }>>;
}

function costTable(input: PairingInput): CostTable {
  const units = input.order;
  const costs = new Map<string, PairingCost>();
  for (const [index, first] of units.entries()) {
    for (const second of units.slice(index + 1))
      costs.set(roomPairKey(first, second), pairCost(first, second, input));
  }
  const cost = (first: string, second: string) => costs.get(roomPairKey(first, second)) ?? NO_COST;
  const cheapest = new Map(
    units.map((unit) => [
      unit,
      units
        .filter((other) => other !== unit)
        .map((name) => ({ name, cost: cost(unit, name) }))
        .sort((first, second) => compareCost(first.cost, second.cost)),
    ]),
  );
  return { cost, cheapest };
}

/**
 * The least the squared gaps of `remaining` can add up to: wherever an odd number of units stands above a step in
 * points, some pair crosses that step, and a pair's squared gap is at least the sum of the squared steps it crosses.
 * This is what an odd score group's floater costs, so the plain pairing is proven closest at once when it has no rematch.
 */
function parityGapBound(remaining: readonly string[], points: ReadonlyMap<string, number>): number {
  const values = remaining.map((name) => points.get(name) ?? 0).sort((first, second) => second - first);
  let bound = 0;
  for (let above = 1; above < values.length; above += 1) {
    const step = values[above - 1] - values[above];
    if (above % 2 !== 0 && !samePoints(values[above - 1], values[above])) bound += step * step;
  }
  return bound;
}

/**
 * No pairing of `remaining` costs less than this: each unit's cheapest partner among them, summed and halved (each pair
 * is counted from both ends), with the gap raised to the parity bound when that is higher. Sums of lexicographic lower
 * bounds are lower bounds, and the parity bound holds for the gap alone, so it can only be raised where the first two
 * parts are equal: there the gap decides.
 */
function lowerBound(remaining: string[], table: CostTable, points: ReadonlyMap<string, number>): PairingCost {
  const left = new Set(remaining);
  let total = NO_COST;
  for (const unit of remaining) {
    const nearest = table.cheapest.get(unit)?.find((partner) => left.has(partner.name));
    if (nearest) total = addCost(total, nearest.cost);
  }
  return {
    met: total.met / 2,
    meetings: total.meetings / 2,
    gap: Math.max(total.gap / 2, parityGapBound(remaining, points)),
  };
}

/** The pairing a search settled on, its cost, and whether it stopped at the step cap before it could prove it the closest. */
export interface PairingSearch {
  pairs: Pair[];
  cost: PairingCost;
  capped: boolean;
}

/**
 * The cheapest pairing of `input.order`: a branch-and-bound walk that pairs the highest unpaired unit with its opponents
 * in `preference` order. Only a strictly cheaper pairing replaces the best found, so of equally cheap pairings the one
 * nearest the preference order wins, and the first one found (the plain pairing) is the bound to beat. At
 * `MAX_SEARCH_STEPS` the best found so far is used.
 */
export function closestPairing(input: PairingInput): PairingSearch {
  const table = costTable(input);
  const best: { pairs: Pair[]; cost: PairingCost | null } = { pairs: [], cost: null };
  const pairs: Pair[] = [];
  let steps = 0;
  let capped = false;
  const search = (remaining: string[], spent: PairingCost): void => {
    if (!remaining.length) {
      if (best.cost === null || compareCost(spent, best.cost) < 0)
        Object.assign(best, { pairs: [...pairs], cost: spent });
      return;
    }
    const bound = addCost(spent, lowerBound(remaining, table, input.points));
    if (best.cost !== null && compareCost(bound, best.cost) >= 0) return;
    const [unit, ...others] = remaining;
    for (const opponent of input.preference(unit, others)) {
      if (steps >= MAX_SEARCH_STEPS) {
        capped = true;
        return;
      }
      steps += 1;
      pairs.push([unit, opponent]);
      search(
        others.filter((name) => name !== opponent),
        addCost(spent, table.cost(unit, opponent)),
      );
      pairs.pop();
    }
  };
  search(input.order, NO_COST);
  return { pairs: best.pairs, cost: best.cost ?? NO_COST, capped };
}
