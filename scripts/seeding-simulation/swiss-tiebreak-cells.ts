import { existsSync, readFileSync } from 'node:fs';
import { scoreModelFor } from './matched-model';
import { cellPath, estimate, type Estimate } from './pooling-cells';
import { jobKey, type PoolingJob } from './pooling-jobs';
import { playPooling } from './pooling-run';
import { tiebreakJobs } from './swiss-tiebreak-jobs';
import {
  INVARIANTS,
  measureTiebreaks,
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
  invariants: Invariants;
}

const emptyColumns = () =>
  Object.fromEntries(
    CANDIDATES.map((candidate) => [
      candidate,
      Object.fromEntries(TIEBREAK_MEASURES.map((measure) => [measure, [] as number[]])),
    ]),
  ) as TiebreakCell['columns'];

const emptyInvariants = () => Object.fromEntries(INVARIANTS.map((name) => [name, 0])) as Invariants;

/** Plays a cell's runs with the model `playCell` builds: the same job reproduces A1's runs. */
export function playTiebreakCell(job: PoolingJob, runs: number): TiebreakCell {
  const started = Date.now();
  const model = scoreModelFor(job.mode, job.level, 'little');
  const columns = emptyColumns();
  const invariants = emptyInvariants();
  const levelPairs: number[] = [];
  try {
    for (let index = 0; index < runs; index += 1) {
      const measured = measureTiebreaks(playPooling(job, model, index));
      for (const candidate of CANDIDATES) {
        for (const measure of TIEBREAK_MEASURES) {
          const value = measured.measures[candidate][measure];
          columns[candidate][measure].push(Math.round(1000 * value) / 1000);
        }
      }
      for (const name of INVARIANTS) invariants[name] += measured.invariants[name];
      levelPairs.push(measured.levelPairs);
    }
  } catch (error) {
    throw new Error(`${jobKey(job)}: ${(error as Error).message}`);
  }
  return { job, runs, seconds: (Date.now() - started) / 1000, columns, levelPairs, invariants };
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

/** A candidate's measure less room share's, run by run; runs where the measure does not apply (-1) are skipped. */
export function differencesFromRS(
  cell: TiebreakCell,
  candidate: Candidate,
  measure: TiebreakMeasure,
): number[] {
  const own = cell.columns[candidate][measure];
  const reference = cell.columns.RS[measure];
  return own.flatMap((value, run) => (value < 0 ? [] : [value - reference[run]]));
}

/** A candidate's values of a measure over the runs where it applies. */
export const valuesOf = (cell: TiebreakCell, candidate: Candidate, measure: TiebreakMeasure): number[] =>
  cell.columns[candidate][measure].filter((value) => value >= 0);

export const differenceFromRS = (
  cell: TiebreakCell,
  candidate: Candidate,
  measure: TiebreakMeasure,
): Estimate => estimate(differencesFromRS(cell, candidate, measure));

export const meanOf = (cell: TiebreakCell, candidate: Candidate, measure: TiebreakMeasure): Estimate =>
  estimate(valuesOf(cell, candidate, measure));
