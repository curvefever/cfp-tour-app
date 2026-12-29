import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scoreModelFor } from './matched-model';
import { estimate, type Estimate } from './pooling-cells';
import { GenerationRefused } from './simulate';
import { familyOf, type Family } from './whole-families';
import { jobKey, type WholeJob } from './whole-jobs';
import { MEASURES, measureTournament, type Measure } from './whole-measures';
import { playTournament, type Tournament } from './whole-run';

/** A cell's saved result: every run's measures, so a difference to another cell is paired run by run. */

export interface CellShape {
  poolingRounds: number;
  countedRounds: number;
  /** The bracket's rounds in the first run: the rooms' sizes, and the games where a round has more than one. */
  bracket: Array<{ rooms: number[]; games: number }>;
}

export interface PlayedCell {
  job: WholeJob;
  runs: number;
  seconds: number;
  shape: CellShape;
  columns: Record<Measure, number[]>;
  /** Per run: a hash of the strengths and absentees, and one of the standings after the last pooling round. */
  fieldHashes: string[];
  poolingHashes: string[];
}

export type CellResult = PlayedCell | { job: WholeJob; refused: string };

export const isPlayed = (cell: CellResult | undefined): cell is PlayedCell =>
  cell !== undefined && !('refused' in cell);

const hashOf = (value: unknown) =>
  createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 12);

export const fieldHash = (run: Tournament): string =>
  hashOf([[...run.strengths], [...run.absences.roundOne], [...run.absences.noShows]]);

export const poolingHash = (run: Tournament): string => hashOf(run.poolingStandings);

function shapeOf(run: Tournament): CellShape {
  const { rounds } = run.state;
  return {
    poolingRounds: run.poolingRounds,
    countedRounds: rounds.slice(0, run.poolingRounds).filter((round) => !round.excludeFromStandings).length,
    bracket: rounds
      .slice(run.poolingRounds)
      .map((round) => ({ rooms: round.rooms ?? [], games: round.numGames ?? 1 })),
  };
}

const emptyColumns = () =>
  Object.fromEntries(MEASURES.map((name) => [name, [] as number[]])) as PlayedCell['columns'];

/** Plays a cell's runs; a field the engine refuses to generate is saved with the engine's message. */
export function playCell(job: WholeJob, runs: number, family: Family = familyOf(job.family)): CellResult {
  const started = Date.now();
  const model = scoreModelFor(family.kind, job.level, 'little');
  const columns = emptyColumns();
  const fieldHashes: string[] = [];
  const poolingHashes: string[] = [];
  let shape: CellShape | undefined;
  try {
    for (let index = 0; index < runs; index += 1) {
      const run = playTournament(job, family, model, index);
      if (run.faults.length > 0) throw new Error(`run ${index}: ${run.faults.join('; ')}`);
      const measures = measureTournament(run);
      for (const name of MEASURES) columns[name].push(Math.round(1000 * measures[name]) / 1000);
      fieldHashes.push(fieldHash(run));
      poolingHashes.push(poolingHash(run));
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
    fieldHashes,
    poolingHashes,
  };
}

export const cellPath = (dir: string, job: WholeJob) => join(dir, `${jobKey(job)}.json`);

/** Written under another name first, so a run that is stopped leaves no half cell behind. */
export function saveCell(dir: string, cell: CellResult): void {
  const path = cellPath(dir, cell.job);
  writeFileSync(`${path}.part`, JSON.stringify(cell));
  renameSync(`${path}.part`, path);
}

export const readCell = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as CellResult;

/** Every saved cell of a directory, by key. */
export function loadCells(dir: string): Map<string, CellResult> {
  if (!existsSync(dir)) throw new Error(`no directory ${dir}`);
  const files = readdirSync(dir).filter((file) => file.endsWith('.json'));
  return new Map(
    files.map((file) => {
      const cell = readCell(join(dir, file));
      return [jobKey(cell.job), cell];
    }),
  );
}

/** The paired difference of a measure to another cell's, run by run (the same strengths and absentees). */
export function difference(cell: PlayedCell, other: PlayedCell, measure: Measure): Estimate {
  const length = Math.min(cell.runs, other.runs);
  return estimate(
    Array.from({ length }, (_, run) => cell.columns[measure][run] - other.columns[measure][run]),
  );
}

export const meanOf = (cell: PlayedCell, measure: Measure) => estimate(cell.columns[measure]).mean;
