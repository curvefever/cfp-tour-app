import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { scoreModelFor } from './matched-model';
import { allJobs, jobKey, type PoolingJob } from './pooling-jobs';
import { MEASURES, measureRun, type RunMeasures } from './pooling-measures';
import { playPooling, type PoolingRun } from './pooling-run';
import { GenerationRefused } from './simulate';

/** A cell's saved result: every run's measures, so a difference to the reference is paired by run, and the cell's totals. */

export interface CellTotals {
  playedZeros: number;
  spreadBreaches: number;
  /** Per pooling round: absent units, over all runs. */
  absentPerRound: number[];
  /** Rooms by the number of units present: in round 1, and in the later pooling rounds. */
  roundOneSizes: Record<string, number>;
  laterSizes: Record<string, number>;
}

export interface CellShape {
  poolingRounds: number;
  /** The declared rooms of each pooling round and of the first bracket round, in the first run. */
  rounds: number[][];
  bracket: number[];
}

export interface PlayedCell {
  job: PoolingJob;
  runs: number;
  seconds: number;
  shape: CellShape;
  columns: Record<keyof RunMeasures, number[]>;
  totals: CellTotals;
}

export type CellResult = PlayedCell | { job: PoolingJob; refused: string };

export const isPlayed = (cell: CellResult | undefined): cell is PlayedCell =>
  cell !== undefined && !('refused' in cell);

const emptyTotals = (): CellTotals => ({
  playedZeros: 0,
  spreadBreaches: 0,
  absentPerRound: [],
  roundOneSizes: {},
  laterSizes: {},
});

function addTotals(totals: CellTotals, run: PoolingRun): void {
  totals.playedZeros += run.playedZeros;
  totals.spreadBreaches += run.spreadBreaches;
  run.absentPerRound.forEach((absent, round) => {
    totals.absentPerRound[round] = (totals.absentPerRound[round] ?? 0) + absent;
  });
  run.presentSizes.forEach((rooms, round) => {
    const sizes = round === 0 ? totals.roundOneSizes : totals.laterSizes;
    for (const size of rooms) sizes[size] = (sizes[size] ?? 0) + 1;
  });
}

function shapeOf(run: PoolingRun): CellShape {
  const { poolingRounds, bracket } = run;
  return {
    poolingRounds,
    rounds: bracket.rounds.slice(0, poolingRounds).map((round) => round.rooms),
    bracket: bracket.rounds[poolingRounds].rooms,
  };
}

/** Plays a cell's runs; a field the engine refuses to generate is saved with the engine's message. */
export function playCell(job: PoolingJob, runs: number): CellResult {
  const started = Date.now();
  const model = scoreModelFor(job.mode, job.level, 'little');
  const columns = Object.fromEntries(MEASURES.map((name) => [name, [] as number[]])) as PlayedCell['columns'];
  const totals = emptyTotals();
  let shape: CellShape | undefined;
  try {
    for (let index = 0; index < runs; index += 1) {
      const run = playPooling(job, model, index);
      const measures = measureRun(run);
      for (const name of MEASURES) columns[name].push(Math.round(1000 * measures[name]) / 1000);
      addTotals(totals, run);
      shape ??= shapeOf(run);
    }
  } catch (error) {
    if (error instanceof GenerationRefused) return { job, refused: error.message };
    throw new Error(`${jobKey(job)}: ${(error as Error).message}`);
  }
  return {
    job,
    runs,
    seconds: (Date.now() - started) / 1000,
    shape: shape as CellShape,
    columns,
    totals,
  };
}

export const cellPath = (dir: string, job: PoolingJob) => join(dir, `${jobKey(job)}.json`);

/** Every saved cell of a directory, by key. */
export function loadCells(dir: string): Map<string, CellResult> {
  const cells = new Map<string, CellResult>();
  for (const job of allJobs()) {
    const path = cellPath(dir, job);
    if (existsSync(path)) cells.set(jobKey(job), JSON.parse(readFileSync(path, 'utf8')) as CellResult);
  }
  return cells;
}

export interface Estimate {
  mean: number;
  /** The standard error of the mean. */
  se: number;
}

export function estimate(values: number[]): Estimate {
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, values.length - 1);
  return { mean, se: Math.sqrt(variance / values.length) };
}

/** The paired difference of a measure to another cell's, run by run (the same strengths and absentees). */
export function difference(cell: PlayedCell, other: PlayedCell, measure: keyof RunMeasures): Estimate {
  const length = Math.min(cell.runs, other.runs);
  return estimate(
    Array.from({ length }, (_, run) => cell.columns[measure][run] - other.columns[measure][run]),
  );
}

export const meanOf = (cell: PlayedCell, measure: keyof RunMeasures) => estimate(cell.columns[measure]).mean;

export const sumOf = (cell: PlayedCell, measure: keyof RunMeasures) =>
  cell.columns[measure].reduce((sum, value) => sum + value, 0);

/**
 * Of the late arrivals among the true top k, the share that reaches the bracket, over all runs; null when there are
 * none. The runs differ in how many they have, so the error is that of a ratio of two totals.
 */
export function lateShare(cell: PlayedCell): Estimate | null {
  const among = sumOf(cell, 'lateTop');
  if (among === 0) return null;
  const share = sumOf(cell, 'lateReached') / among;
  const { lateTop, lateReached } = cell.columns;
  const left = estimate(lateReached.map((reached, run) => reached - share * lateTop[run]));
  return { mean: share, se: left.se / (among / cell.runs) };
}

/** The share of runs in which two cells send the same units to the bracket. */
export function sameEntrantsShare(cell: PlayedCell, other: PlayedCell): number {
  const length = Math.min(cell.runs, other.runs);
  const same = Array.from({ length }, (_, run) => cell.columns.entrants[run] === other.columns.entrants[run]);
  return same.filter(Boolean).length / length;
}
