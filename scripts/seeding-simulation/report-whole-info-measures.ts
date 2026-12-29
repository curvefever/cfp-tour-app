import { estimate } from './pooling-cells';
import { average, gapOfEach, mainOf, type Cells, type Gap } from './report-whole-data';
import { difference, type PlayedCell } from './whole-cells';
import { BRACKETS, REFERENCE_BRACKET, type Bracket, type Family } from './whole-families';
import type { Measure } from './whole-measures';

/**
 * The criteria measured for information, and which of them differ a lot from the layered bracket: beyond 2 SE and at
 * least a fifth of the criterion's own run-to-run standard deviation at every level, in most of the family's counts.
 */

export interface Criterion {
  name: string;
  /** `late`: the share of late arrivals in the true top 16 that finishes there, a ratio over the runs. */
  measure: Measure | 'late';
  show: (value: number) => string;
}

const two = (value: number) => value.toFixed(2);
const percent = (value: number) => `${(100 * value).toFixed(1)}%`;

export const CRITERIA: Criterion[] = [
  { name: 'The best wins', measure: 'win', show: percent },
  { name: 'Right top 3 (of 3)', measure: 'top3', show: two },
  { name: 'Places off, true top 8', measure: 'placesOff', show: two },
  { name: 'True top 3 ending below 8th (of 3)', measure: 'best3Below8', show: two },
  { name: 'Late arrivals of the true top 16 who end there', measure: 'late', show: percent },
  { name: 'Share playing fewer than 5 games', measure: 'underFive', show: percent },
  { name: 'Fewest games anyone plays', measure: 'fewestGames', show: two },
  { name: 'Repeat meetings in the bracket', measure: 'repeats', show: (value) => value.toFixed(1) },
  { name: 'The true best out before the last two rounds', measure: 'bestEarlyOut', show: percent },
];

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The late share is a ratio of two totals over the runs, as `lateShare` in `pooling-cells.ts`. */
export function criterionValue(cell: PlayedCell, measure: Criterion['measure']): number {
  if (measure === 'late') return sum(cell.columns.lateReached) / sum(cell.columns.lateTop);
  return estimate(cell.columns[measure]).mean;
}

const deviation = (values: number[]) => estimate(values).se * Math.sqrt(values.length);

/** The per-run shares of late arrivals who end in the top 16, over the runs that have one. */
const lateRuns = ({ columns }: PlayedCell) =>
  columns.lateTop.flatMap((among, run) => (among ? [columns.lateReached[run] / among] : []));

/** Two shares' difference; both cells have the same late arrivals, run by run. */
function lateDifference(cell: PlayedCell, reference: PlayedCell) {
  const mean = criterionValue(cell, 'late') - criterionValue(reference, 'late');
  const { lateTop } = cell.columns;
  const left = estimate(
    lateTop.map(
      (among, run) => cell.columns.lateReached[run] - reference.columns.lateReached[run] - mean * among,
    ),
  );
  return { mean, se: left.se / average(lateTop) };
}

const spreadOf = (cell: PlayedCell, measure: Criterion['measure']) =>
  deviation(measure === 'late' ? lateRuns(cell) : cell.columns[measure]);

interface Compared {
  gap: Gap;
  big: boolean;
}

/** One count's difference to the layered bracket, and whether it is big at every level. */
export function compared(
  cells: PlayedCell[],
  references: PlayedCell[],
  measure: Criterion['measure'],
): Compared {
  const each = cells.map((cell, level) => {
    const reference = references[level];
    const gap = measure === 'late' ? lateDifference(cell, reference) : difference(cell, reference, measure);
    const spread = Math.sqrt((spreadOf(cell, measure) ** 2 + spreadOf(reference, measure) ** 2) / 2);
    return { ...gap, wide: Math.abs(gap.mean) >= spread / 5 };
  });
  const gap = gapOfEach(each);
  return { gap, big: gap.real !== 0 && each.every((level) => level.wide) };
}

export interface FamilyCriterion {
  criterion: Criterion;
  bracket: Bracket;
  /** Averaged over the counts and levels. */
  value: number;
  difference: number;
  /** +1 or -1 where the difference is big in most counts, that way; 0 otherwise. */
  big: -1 | 0 | 1;
  /** The counts in which it is big, that way. */
  bigCounts: number[];
}

/** Under 23 registered nearly everyone finishes in the top 16, and at 12 nobody arrives late. */
const countsOf = (family: Family, { measure }: Criterion) =>
  measure === 'late' ? family.counts.filter((count) => count >= 23) : family.counts;

function familyCriterion(
  cells: Cells,
  family: Family,
  criterion: Criterion,
  bracket: Bracket,
): FamilyCriterion {
  const counted = countsOf(family, criterion);
  const each = counted.map((count) => {
    const own = mainOf(cells, family.key, count, bracket);
    const reference = mainOf(cells, family.key, count, REFERENCE_BRACKET);
    const value = average(own.map((cell) => criterionValue(cell, criterion.measure)));
    return { count, value, ...compared(own, reference, criterion.measure) };
  });
  const counts = (sign: number) =>
    each.filter((entry) => entry.big && entry.gap.real === sign).map((entry) => entry.count);
  const big = ([1, -1] as const).find((sign) => 2 * counts(sign).length > counted.length) ?? 0;
  return {
    criterion,
    bracket,
    value: average(each.map((entry) => entry.value)),
    difference: average(each.map((entry) => entry.gap.mean)),
    big,
    bigCounts: big ? counts(big) : [],
  };
}

export const familyCriteria = (cells: Cells, family: Family): FamilyCriterion[] =>
  CRITERIA.flatMap((criterion) =>
    BRACKETS.map((bracket) => familyCriterion(cells, family, criterion, bracket)),
  );
