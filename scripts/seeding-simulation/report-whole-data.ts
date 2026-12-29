import { difference, isPlayed, meanOf, type CellResult, type PlayedCell } from './whole-cells';
import { BRACKETS, familyOf, type Bracket, type FamilyKey } from './whole-families';
import { jobKey, mainJobOf, type WholeJob } from './whole-jobs';
import type { Measure } from './whole-measures';

/** What the report's tables read: a field's cells, their means and their paired differences. */

export type Cells = Map<string, CellResult>;

export const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function cellOf(cells: Cells, job: WholeJob): PlayedCell {
  const cell = cells.get(jobKey(job));
  if (!isPlayed(cell)) throw new Error(`no played cell ${jobKey(job)}`);
  return cell;
}

/** A bracket's main cells in one field, one per level of the family. */
export function mainOf(cells: Cells, key: FamilyKey, count: number, bracket: Bracket): PlayedCell[] {
  const family = familyOf(key);
  return family.levels.map((level) =>
    cellOf(
      cells,
      mainJobOf({ set: 'main', family: key, count, level, bracket, length: { rounds: 0, uncounted: 0 } }),
    ),
  );
}

export const valueOf = (cells: PlayedCell[], measure: Measure) =>
  average(cells.map((cell) => meanOf(cell, measure)));

export interface Gap {
  mean: number;
  se: number;
  /** +1 or -1 when the difference is beyond 2 SE at every level, the same way; 0 otherwise. */
  real: -1 | 0 | 1;
}

/** The sign every level agrees on, or 0 where one is within 2 SE or they differ. */
function agreedSign(each: Array<{ mean: number; se: number }>): Gap['real'] {
  const signs = each.map(({ mean, se }) => (Math.abs(mean) <= 2 * se ? 0 : Math.sign(mean)));
  return new Set(signs).size === 1 ? (signs[0] as Gap['real']) : 0;
}

/** The levels' paired differences, averaged: the levels have random streams of their own. */
export function gapOfEach(each: Array<{ mean: number; se: number }>): Gap {
  return {
    mean: average(each.map(({ mean }) => mean)),
    se: Math.sqrt(each.reduce((sum, { se }) => sum + se ** 2, 0)) / each.length,
    real: agreedSign(each),
  };
}

export const gapOf = (cells: PlayedCell[], others: PlayedCell[], measure: Measure): Gap =>
  gapOfEach(cells.map((cell, level) => difference(cell, others[level], measure)));

/** Whether the pooling alone decides the top 16: no bracket of the field ever takes more than 16. */
export function pooledSixteen(cells: Cells, key: FamilyKey, count: number): boolean {
  return BRACKETS.every((bracket) =>
    mainOf(cells, key, count, bracket).every((cell) => cell.columns.inBracket.every((units) => units <= 16)),
  );
}

/** A result that decides "what to use". */
export interface Result {
  measure: Measure;
  name: string;
  /** Turns a mean or a difference into the figure shown. */
  show: (value: number) => string;
}

export const RESULTS: Result[] = [
  { measure: 'top8', name: 'Right top 8', show: (value) => value.toFixed(2) },
  { measure: 'top16', name: 'Right top 16', show: (value) => value.toFixed(2) },
  { measure: 'inFinal', name: 'Best in the Final', show: (value) => `${(100 * value).toFixed(1)}%` },
];

/** FFA's Final has 8 places, so "best in the Final" is its right top 8 over 8 and is shown once. */
export const resultsOf = (key: FamilyKey): Result[] =>
  key === 'ffa' ? RESULTS.filter((result) => result.measure !== 'inFinal') : RESULTS;

/** Whether a result says anything in a field: the top 16 does not where the pooling alone decides it. */
export function resultShown(cells: Cells, key: FamilyKey, count: number, measure: Measure): boolean {
  return measure !== 'top16' || (count >= 23 && !pooledSixteen(cells, key, count));
}

export const markdownTable = (header: string[], rows: string[][]): string[] => [
  `| ${header.join(' | ')} |`,
  `|${header.map(() => '---').join('|')}|`,
  ...rows.map((row) => `| ${row.join(' | ')} |`),
];

export const signed = (value: number, show: (value: number) => string) =>
  `${value < 0 ? '−' : '+'}${show(Math.abs(value))}`;
