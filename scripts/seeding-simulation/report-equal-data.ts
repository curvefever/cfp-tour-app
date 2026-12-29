import { outText } from './report-exits';
import { cellOf, gapOf, mainOf, resultsOf, type Cells, type Gap, type Result } from './report-whole-data';
import type { PlayedCell } from './whole-cells';
import { COUNTS, equalRows, type EqualBracket, type EqualRow } from './whole-equal';
import { FAMILIES, type Family } from './whole-families';
import type { WholeJob } from './whole-jobs';

/** What the equal-length report's tables read: a field's rows, today's brackets, and who is ahead in each. */

/** One bracket of a comparison: its cells, one per level of the family. */
export interface Side {
  cells: PlayedCell[];
  /** Units in the bracket. */
  size: number;
  /** Rounds in total, one played after another. */
  rounds: number;
  job: WholeJob;
}

/** A bracket's "out at the pooling", as "21 of 39 (54%)". */
export const sideOut = ({ job, size }: Side) => outText(job.count, size);

export interface Pairing {
  ladder: Side;
  layered: Side;
}

/** One length of a field: both brackets given `total` rounds after `pooling` pooling rounds. */
export interface Row extends Pairing {
  pooling: number;
  total: number;
}

/** A family's registered count: its rows, and today's two brackets after each pooling. */
export interface Field {
  family: Family;
  count: number;
  rows: Row[];
  today: Array<Pairing & { pooling: number }>;
}

const sideOf = (cells: PlayedCell[]): Side => ({
  cells,
  size: cells[0].columns.inBracket[0],
  rounds: cells[0].columns.rounds[0],
  job: cells[0].job,
});

function rowsOf(cells: Cells, family: Family, count: number): Row[] {
  const byLevel: EqualRow[][] = family.levels.map((level) => equalRows(family, count, level));
  const sideAt = (index: number, bracket: EqualBracket) =>
    sideOf(byLevel.map((rows) => cellOf(cells, rows[index][bracket].job)));
  return byLevel[0].map(({ poolingRounds, total }, index) => ({
    pooling: poolingRounds,
    total,
    ladder: sideAt(index, 'ladder'),
    layered: sideAt(index, 'layered'),
  }));
}

export const isOwn = ({ job }: Side) => !job.length.bracketRounds && !job.length.inBracket;

/**
 * Today's brackets, as the app writes them with nothing typed: after 5 pooling rounds from the earlier run, after fewer
 * from this run's cells with nothing typed (the earlier run played those at three fields only).
 */
function todayAfter(earlier: Cells, field: Omit<Field, 'today'>, pooling: number): Pairing {
  const rows = field.rows.filter((row) => row.pooling === pooling);
  const own = (bracket: EqualBracket) => rows.map((row) => row[bracket]).find(isOwn);
  if (pooling === 5) {
    const main = (bracket: EqualBracket) => sideOf(mainOf(earlier, field.family.key, field.count, bracket));
    return { ladder: main('ladder'), layered: main('layered') };
  }
  const ladder = own('ladder');
  const layered = own('layered');
  if (!ladder || !layered) throw new Error(`no app's own cells: ${field.family.key} ${field.count}`);
  return { ladder, layered };
}

export const poolingsIn = (rows: Row[]) => [...new Set(rows.map((row) => row.pooling))].sort();

export function fieldsOf(cells: Cells, earlier: Cells, family: Family): Field[] {
  return (COUNTS[family.key] ?? []).map((count) => {
    const field = { family, count, rows: rowsOf(cells, family, count) };
    const today = poolingsIn(field.rows).map((pooling) => ({
      pooling,
      ...todayAfter(earlier, field, pooling),
    }));
    return { ...field, today };
  });
}

export const equalFamilies = () => FAMILIES.filter((family) => COUNTS[family.key]);

export const unitsOf = ({ key }: Family) => (key === 'ffa' || key === 'solo' ? 'players' : 'teams');
export const unitOf = (family: Family) => unitsOf(family).slice(0, -1);

export const RESULT_WORDS: Record<string, string> = {
  top8: 'the top 8',
  top16: 'the top 16',
  inFinal: 'the Final',
};

export type Ahead = 'ladder' | 'layered' | 'level' | 'split';

export interface Verdict {
  ahead: Ahead;
  ladderOn: Result[];
  layeredOn: Result[];
  gaps: Array<{ result: Result; gap: Gap }>;
}

/** The first bracket ahead on at least one result and behind on none, and the other way round. */
export function verdictOf({ ladder, layered }: Pairing, family: Family): Verdict {
  const gaps = resultsOf(family.key).map((result) => ({
    result,
    gap: gapOf(ladder.cells, layered.cells, result.measure),
  }));
  const on = (sign: number) => gaps.filter(({ gap }) => gap.real === sign).map(({ result }) => result);
  const ladderOn = on(1);
  const layeredOn = on(-1);
  const one = ladderOn.length ? 'ladder' : 'layered';
  const ahead = ladderOn.length && layeredOn.length ? 'split' : one;
  const none = ladderOn.length + layeredOn.length === 0;
  return { ahead: none ? 'level' : ahead, ladderOn, layeredOn, gaps };
}

export const listed = (words: string[]) =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;

const onWords = (results: Result[]) => listed(results.map(({ measure }) => RESULT_WORDS[measure]));

export function verdictWords({ ahead, ladderOn, layeredOn }: Verdict): string {
  if (ahead === 'level') return 'level';
  if (ahead === 'ladder') return `the ladder, on ${onWords(ladderOn)}`;
  if (ahead === 'layered') return `the layered bracket, on ${onWords(layeredOn)}`;
  return `no clear pick: the ladder on ${onWords(ladderOn)}, the layered bracket on ${onWords(layeredOn)}`;
}

/** A difference at one length with every length beside it level: too little to call. */
export function onlyHere(field: Field, row: Row): boolean {
  if (verdictOf(row, field.family).ahead === 'level') return false;
  const beside = field.rows.filter(
    (other) => other.pooling === row.pooling && Math.abs(other.total - row.total) === 1,
  );
  return beside.length > 0 && beside.every((other) => verdictOf(other, field.family).ahead === 'level');
}
