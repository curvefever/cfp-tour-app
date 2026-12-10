import { existsSync, readFileSync } from 'node:fs';
import { scoreModelFor } from './matched-model';
import { cellPath, estimate, type Estimate } from './pooling-cells';
import { jobKey, type PoolingJob } from './pooling-jobs';
import { playPooling } from './pooling-run';
import { tiebreakJobs } from './swiss-tiebreak-jobs';
import {
  COUNT_NAMES,
  INVARIANTS,
  measureTiebreaks,
  type CountName,
  TIEBREAK_MEASURES,
  type Invariants,
  type TiebreakMeasure,
} from './swiss-tiebreak-measures';
import { CANDIDATES, type Candidate } from './swiss-tiebreaks';

/** A cell of the tie-break study: every run's measures per candidate (paired by run), and its invariant counts. */

export interface TiebreakCell {
  job: PoolingJob;
  runs: number;
  seconds: number;
  columns: Record<Candidate, Record<TiebreakMeasure, number[]>>;
  /** Per run: the pairs of playing units level on points. */
  levelPairs: number[];
  /** Per run, what `COUNT_NAMES` lists: the tied groups by size and variant, the walkover rooms and byes. */
  counts: Record<CountName, number[]>;
  invariants: Invariants;
}

const emptyColumns = () =>
  Object.fromEntries(
    CANDIDATES.map((candidate) => [
      candidate,
      Object.fromEntries(TIEBREAK_MEASURES.map((measure) => [measure, [] as number[]])),
    ]),
  ) as TiebreakCell['columns'];

const emptyCounts = () =>
  Object.fromEntries(COUNT_NAMES.map((name) => [name, [] as number[]])) as TiebreakCell['counts'];

const emptyInvariants = () => Object.fromEntries(INVARIANTS.map((name) => [name, 0])) as Invariants;

/** Plays a cell's runs with the model `playCell` builds: the same job reproduces A1's runs. */
export function playTiebreakCell(job: PoolingJob, runs: number): TiebreakCell {
  const started = Date.now();
  const model = scoreModelFor(job.mode, job.level, 'little');
  const columns = emptyColumns();
  const invariants = emptyInvariants();
  const levelPairs: number[] = [];
  const counts = emptyCounts();
  try {
    for (let index = 0; index < runs; index += 1) {
      const measured = measureTiebreaks(playPooling(job, model, index), job.byeRule);
      for (const candidate of CANDIDATES) {
        for (const measure of TIEBREAK_MEASURES) {
          const value = measured.measures[candidate][measure];
          columns[candidate][measure].push(Math.round(1000 * value) / 1000);
        }
      }
      for (const name of INVARIANTS) invariants[name] += measured.invariants[name];
      levelPairs.push(measured.levelPairs);
      for (const name of COUNT_NAMES) counts[name].push(measured.counts[name]);
    }
  } catch (error) {
    throw new Error(`${jobKey(job)}: ${(error as Error).message}`);
  }
  return { job, runs, seconds: (Date.now() - started) / 1000, columns, levelPairs, counts, invariants };
}

/** Every saved cell of a directory, by key. */
export function loadTiebreakCells(dir: string): Map<string, TiebreakCell> {
  const cells = new Map<string, TiebreakCell>();
  for (const job of tiebreakJobs()) {
    const path = cellPath(dir, job);
    if (existsSync(path)) cells.set(jobKey(job), JSON.parse(readFileSync(path, 'utf8')) as TiebreakCell);
  }
  return cells;
}

/** A candidate's measure less the baseline's, run by run; runs where the measure does not apply (-1) are skipped. */
export function differencesFrom(
  cell: TiebreakCell,
  candidate: Candidate,
  measure: TiebreakMeasure,
  baseline: Candidate,
): number[] {
  const own = cell.columns[candidate][measure];
  const reference = cell.columns[baseline][measure];
  return own.flatMap((value, run) => (value < 0 ? [] : [value - reference[run]]));
}

/** A candidate's values of a measure over the runs where it applies. */
export const valuesOf = (cell: TiebreakCell, candidate: Candidate, measure: TiebreakMeasure): number[] =>
  cell.columns[candidate][measure].filter((value) => value >= 0);

export const differenceFrom = (
  cell: TiebreakCell,
  candidate: Candidate,
  measure: TiebreakMeasure,
  baseline: Candidate,
): Estimate => estimate(differencesFrom(cell, candidate, measure, baseline));

export const meanOf = (cell: TiebreakCell, candidate: Candidate, measure: TiebreakMeasure): Estimate =>
  estimate(valuesOf(cell, candidate, measure));
