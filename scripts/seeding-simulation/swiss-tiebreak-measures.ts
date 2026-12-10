import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { samePoints } from '../../src/domain/tournament/standing-compare';
import { bracketEntrants, trueOrder } from './pooling-measures';
import type { PoolingRun } from './pooling-run';
import {
  CANDIDATES,
  countedSwissRounds,
  isVariant,
  swissTiebreaks,
  type Candidate,
  type TiebreakResult,
  type UnitValues,
} from './swiss-tiebreaks';

/** The measures of one run per candidate, and the invariants the comparison rests on (E2, stage 2). */

export const TIEBREAK_MEASURES = ['tieAccuracy', 'ownLevel', 'kept', 'top4', 'top8', 'rankError'] as const;
export type TiebreakMeasure = (typeof TIEBREAK_MEASURES)[number];

/**
 * Breaches, each counted, never silent. `todayEngine`: the TODAY variant's order is not the engine's. `orderBreaks`: a candidate's
 * order that is no permutation of the playing units or puts a unit above one with more points. `readerBreaks`: a unit
 * whose reader rounds are not the counted rounds or whose points do not sum to its total. `asymmetric`: a real match
 * read from one side only. `exitMismatch`: room share's first k are not the bracket entrants.
 */
export const INVARIANTS = [
  'todayEngine',
  'orderBreaks',
  'readerBreaks',
  'asymmetric',
  'exitMismatch',
] as const;
export type Invariants = Record<(typeof INVARIANTS)[number], number>;

export interface RunTiebreaks {
  measures: Record<Candidate, Record<TiebreakMeasure, number>>;
  /** Pairs of playing units level on points: the same for every candidate. */
  levelPairs: number;
  invariants: Invariants;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const placesOf = (order: string[]) => new Map(order.map((unit, place) => [unit, place]));
const countIn = (units: string[], among: string[]) => {
  const set = new Set(among);
  return units.filter((unit) => set.has(unit)).length;
};

/** Pairs level on points, the truly better unit first. */
function levelPairsOf(units: UnitValues[], truth: Map<string, number>): Array<[UnitValues, UnitValues]> {
  const pairs: Array<[UnitValues, UnitValues]> = [];
  units.forEach((first, index) => {
    for (const second of units.slice(index + 1)) {
      if (!samePoints(first.points, second.points)) continue;
      const better = (truth.get(first.name) ?? 0) < (truth.get(second.name) ?? 0);
      pairs.push(better ? [first, second] : [second, first]);
    }
  });
  return pairs;
}

interface Truth {
  order: string[];
  places: Map<string, number>;
  k: number;
  pairs: Array<[UnitValues, UnitValues]>;
}

function measuresOf(order: string[], candidate: Candidate, truth: Truth): Record<TiebreakMeasure, number> {
  const places = placesOf(order);
  const { pairs, k } = truth;
  const right = pairs.filter(
    ([better, worse]) => (places.get(better.name) ?? 0) < (places.get(worse.name) ?? 0),
  );
  const level = isVariant(candidate)
    ? null
    : pairs.filter(([first, second]) => Math.abs(first.values[candidate] - second.values[candidate]) < 1e-9);
  const share = (part: unknown[]) => (pairs.length === 0 ? -1 : part.length / pairs.length);
  const top = (size: number) => countIn(truth.order.slice(0, size), order.slice(0, size));
  return {
    tieAccuracy: share(right),
    ownLevel: level ? share(level) : -1,
    kept: top(k),
    top4: top(4),
    top8: top(8),
    rankError:
      sum(order.map((unit, place) => Math.abs(place - (truth.places.get(unit) ?? 0)))) / order.length,
  };
}

/** Not a permutation of the playing units, or a unit above one with more points. */
function breaksOrder(order: string[], truth: string[], points: Map<string, number>): boolean {
  if (order.length !== truth.length || [...order].sort().join('|') !== [...truth].sort().join('|'))
    return true;
  return order.some(
    (unit, place) => place > 0 && (points.get(unit) ?? 0) > (points.get(order[place - 1]) ?? 0) + 1e-9,
  );
}

function readerBreaks(result: TiebreakResult, counted: number): number {
  return result.units.filter(
    (unit) =>
      unit.rounds.length !== counted ||
      Math.abs(sum(unit.rounds.map((round) => round.points)) - unit.points) > 1e-9,
  ).length;
}

function asymmetricMatches(result: TiebreakResult): number {
  const rounds = new Map(result.units.map((unit) => [unit.name, unit.rounds]));
  return result.units
    .flatMap((unit) => unit.rounds.map((round) => ({ unit: unit.name, round })))
    .filter(({ unit, round }) => {
      if (round.opponent === null) return false;
      const other = rounds.get(round.opponent)?.find((entry) => entry.roundIndex === round.roundIndex);
      return other?.opponent !== unit;
    }).length;
}

function invariantsOf(
  run: PoolingRun,
  result: TiebreakResult,
  truth: Truth,
  playing: Set<string>,
): Invariants {
  const engine = orderedQualificationTable(run.pooling)
    .ordered.map((standing) => standing.name)
    .filter((unit) => playing.has(unit));
  const points = new Map(result.units.map((unit) => [unit.name, unit.points]));
  const entrants = bracketEntrants(run);
  const firstK = result.orders.TODAY.slice(0, entrants.length);
  return {
    todayEngine: engine.join('|') === result.orders.TODAY.join('|') ? 0 : 1,
    orderBreaks: CANDIDATES.filter((candidate) => breaksOrder(result.orders[candidate], truth.order, points))
      .length,
    readerBreaks: readerBreaks(result, countedSwissRounds(run.pooling).length),
    asymmetric: asymmetricMatches(result),
    exitMismatch: countIn(entrants, firstK) === entrants.length ? 0 : 1,
  };
}

export function measureTiebreaks(run: PoolingRun): RunTiebreaks {
  const order = trueOrder(run);
  const playing = new Set(order);
  const result = swissTiebreaks(run.pooling, playing);
  const places = placesOf(order);
  const truth: Truth = {
    order,
    places,
    k: bracketEntrants(run).length,
    pairs: levelPairsOf(result.units, places),
  };
  const measures = Object.fromEntries(
    CANDIDATES.map((candidate) => [candidate, measuresOf(result.orders[candidate], candidate, truth)]),
  ) as RunTiebreaks['measures'];
  return { measures, levelPairs: truth.pairs.length, invariants: invariantsOf(run, result, truth, playing) };
}
