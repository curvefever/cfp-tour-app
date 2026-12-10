import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { samePoints } from '../../src/domain/tournament/standing-compare';
import { bracketEntrants, trueOrder } from './pooling-measures';
import type { PoolingJob } from './pooling-jobs';
import type { PoolingRun } from './pooling-run';
import { VARIANTS, type Variant } from './swiss-h2h-variants';
import { ruleBreaches, walkoverRoomCount, walkoverThenBye } from './swiss-walkover-bye';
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

export const TIEBREAK_MEASURES = [
  'tieAccuracy',
  'tieAccuracyHard',
  'ownLevel',
  'kept',
  'top4',
  'top8',
  'rankError',
] as const;
export type TiebreakMeasure = (typeof TIEBREAK_MEASURES)[number];

/**
 * Breaches, each counted, never silent. `todayEngine`: the TODAY variant's order is not the engine's. `orderBreaks`: a candidate's
 * order that is no permutation of the playing units or puts a unit above one with more points. `readerBreaks`: a unit
 * whose reader rounds are not the counted rounds or whose points do not sum to its total. `asymmetric`: a real match
 * read from one side only. `exitMismatch`: TODAY's first k are not the bracket entrants. `pairsAgree`: a group of 2 the
 * variants do not all order alike (with two units every variant is the one match, or room share). `byeCounts`: the
 * engine's own `poolingByeCounts` are not each unit's byes in `state.byes` (checks the walkover rule's write-back).
 * `byeRule`: under the walkover rule, a unit with a free win given a present bye while an eligible unit had none.
 */
export const INVARIANTS = [
  'todayEngine',
  'orderBreaks',
  'readerBreaks',
  'asymmetric',
  'exitMismatch',
  'pairsAgree',
  'byeCounts',
  'byeRule',
] as const;
export type Invariants = Record<(typeof INVARIANTS)[number], number>;

/**
 * What a run counts besides the measures: its tied groups of 2, of 3 and of 4 or more; of those of 3 or more the ones
 * every pair of which met; per variant the groups of 3 or more it orders unlike room share (`rs`) and unlike today's
 * rule (`td`), split by whether every pair met (`met`, `unmet`); the groups of 3 or more not all met in which F63 placed
 * nobody; the walkover rooms, the units that took a walkover win and later a present bye and the points those byes gave.
 * `ruleBreaches` counts the same under today's rule: how often it did what the walkover rule forbids.
 */
const GROUP_COUNTS = ['pairs', 'trios', 'quads', 'bigMet', 'bigUnmet', 'f63None'] as const;
const VARIANT_COUNTS = VARIANTS.flatMap((variant) =>
  (['rs', 'td'] as const).flatMap((base) =>
    (['met', 'unmet'] as const).map((met) => `${base}:${variant}:${met}`),
  ),
);
export const COUNT_NAMES = [
  ...GROUP_COUNTS,
  ...VARIANT_COUNTS,
  'walkoverRooms',
  'walkoverThenBye',
  'walkoverThenByePoints',
  'ruleBreaches',
] as const;
export type CountName = (typeof COUNT_NAMES)[number];

export interface RunTiebreaks {
  measures: Record<Candidate, Record<TiebreakMeasure, number>>;
  /** Pairs of playing units level on points: the same for every candidate. */
  levelPairs: number;
  counts: Record<CountName, number>;
  invariants: Invariants;
}

const pairKey = (first: string, second: string) =>
  first < second ? `${first}|${second}` : `${second}|${first}`;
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
  /** The pairs inside a group of 3 or more that did not all meet, by their key. */
  hard: Set<string>;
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
  const hardPairs = pairs.filter(([better, worse]) => truth.hard.has(pairKey(better.name, worse.name)));
  const hardRight = hardPairs.filter(
    ([better, worse]) => (places.get(better.name) ?? 0) < (places.get(worse.name) ?? 0),
  );
  const top = (size: number) => countIn(truth.order.slice(0, size), order.slice(0, size));
  return {
    tieAccuracy: share(right),
    tieAccuracyHard: hardPairs.length === 0 ? -1 : hardRight.length / hardPairs.length,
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

/** Every unit's byes in \`state.byes\` against the engine's own counts: 1 when any differs. */
function byeCountBreaks(run: PoolingRun): number {
  const { pooling } = run;
  const given: Record<string, number> = {};
  pooling.rounds.forEach((round, roundIndex) => {
    if (round.isSwiss)
      for (const name of pooling.byes[roundIndex] ?? []) given[name] = (given[name] ?? 0) + 1;
  });
  const kept = pooling.poolingByeCounts;
  const names = new Set([...Object.keys(given), ...Object.keys(kept)]);
  return [...names].some((name) => (given[name] ?? 0) !== (kept[name] ?? 0)) ? 1 : 0;
}

/** A group of 2 the variants do not all order alike. */
const pairsDisagree = (result: TiebreakResult): number =>
  result.groups.filter(
    (group) =>
      group.members.length === 2 &&
      VARIANTS.some((variant) => group.orders[variant].join('|') !== group.orders.TODAY.join('|')),
  ).length;

function invariantsOf(
  run: PoolingRun,
  result: TiebreakResult,
  truth: Truth,
  playing: Set<string>,
  byeRule: PoolingJob['byeRule'],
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
    pairsAgree: pairsDisagree(result),
    byeCounts: byeCountBreaks(run),
    byeRule: byeRule === 'walkover' ? ruleBreaches(run.pooling) : 0,
  };
}

/** The pairs inside the groups of 3 or more that did not all meet. */
function hardPairsOf(result: TiebreakResult): Set<string> {
  const hard = new Set<string>();
  for (const group of result.groups) {
    if (group.members.length < 3 || group.allMet) continue;
    group.members.forEach((first, index) => {
      for (const second of group.members.slice(index + 1)) hard.add(pairKey(first, second));
    });
  }
  return hard;
}

const differs = (first: string[], second: string[]) => first.join('|') !== second.join('|');

/** The run's group counts and its walkover-then-bye count (see \`COUNT_NAMES\`). */
function countsOf(run: PoolingRun, result: TiebreakResult): Record<CountName, number> {
  const counts = Object.fromEntries(COUNT_NAMES.map((name) => [name, 0])) as Record<CountName, number>;
  for (const group of result.groups) {
    const size = group.members.length;
    if (size === 2) counts.pairs += 1;
    if (size === 3) counts.trios += 1;
    if (size >= 4) counts.quads += 1;
    if (size < 3) continue;
    const met = group.allMet ? 'met' : 'unmet';
    counts[group.allMet ? 'bigMet' : 'bigUnmet'] += 1;
    if (!group.allMet && group.f63Placed === 0) counts.f63None += 1;
    for (const variant of VARIANTS) {
      if (differs(group.orders[variant], group.orders.RS)) counts[`rs:${variant}:${met}`] += 1;
      if (differs(group.orders[variant], group.orders.TODAY)) counts[`td:${variant}:${met}`] += 1;
    }
  }
  const later = walkoverThenBye(run.pooling);
  const standings = new Map(
    orderedQualificationTable(run.pooling).ordered.map((entry) => [entry.name, entry]),
  );
  counts.walkoverRooms = walkoverRoomCount(run.pooling);
  counts.walkoverThenBye = later.length;
  counts.walkoverThenByePoints = sum(
    later.flatMap(({ name, byeRounds }) =>
      byeRounds.map(
        (roundIndex) =>
          standings.get(name)?.rounds?.find((entry) => entry.roundIndex === roundIndex)?.points ?? 0,
      ),
    ),
  );
  counts.ruleBreaches = ruleBreaches(run.pooling);
  return counts;
}

export function measureTiebreaks(run: PoolingRun, byeRule?: PoolingJob['byeRule']): RunTiebreaks {
  const order = trueOrder(run);
  const playing = new Set(order);
  const result = swissTiebreaks(run.pooling, playing);
  const places = placesOf(order);
  const truth: Truth = {
    order,
    places,
    k: bracketEntrants(run).length,
    pairs: levelPairsOf(result.units, places),
    hard: hardPairsOf(result),
  };
  const measures = Object.fromEntries(
    CANDIDATES.map((candidate) => [candidate, measuresOf(result.orders[candidate], candidate, truth)]),
  ) as RunTiebreaks['measures'];
  return {
    measures,
    levelPairs: truth.pairs.length,
    counts: countsOf(run, result),
    invariants: invariantsOf(run, result, truth, playing, byeRule),
  };
}
