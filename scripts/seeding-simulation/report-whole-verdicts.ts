import { average, cellOf, resultShown, resultsOf, type Cells, type Result } from './report-whole-data';
import { difference, type PlayedCell } from './whole-cells';
import { BRACKETS, type Bracket } from './whole-families';
import { jobKey, lengthJobs, mainJobOf, LENGTH_FIELDS, type LengthField, type WholeJob } from './whole-jobs';
import type { Measure } from './whole-measures';

/**
 * The length check's verdicts: where one bracket beats another and also takes more games, is it better or only longer?
 * Every figure of one verdict comes from the same runs, the lengthened cell's, so that gaps before and after compare.
 */

export type Kind = 'level' | 'not-length' | 'worth' | 'skip' | 'unchecked';

export interface Longer {
  job: WholeJob;
  /** Games its finalists reach. */
  games: number;
  /** What the winner still has over it, ± 2 SE. */
  left: { mean: number; se: number };
  /** The share of the gap the longer play closes. */
  closed: number;
}

export interface Verdict {
  field: LengthField;
  result: Result;
  winner: Bracket;
  loser: Bracket;
  gap: { mean: number; se: number };
  winnerGames: number;
  loserGames: number;
  kind: Kind;
  longer?: Longer;
}

const jobAt = ({ family, count, level }: LengthField, bracket: Bracket): WholeJob =>
  mainJobOf({ set: 'main', family, count, level, bracket, length: { rounds: 0, uncounted: 0 } });

export const lengthCellsOf = (cells: Cells, field: LengthField, bracket: Bracket): PlayedCell[] =>
  lengthJobs()
    .filter((job) => job.family === field.family && job.count === field.count && job.bracket === bracket)
    .filter((job) => cells.has(jobKey(job)))
    .map((job) => cellOf(cells, job));

/** A planned cell cut to the lengthened cells' runs. */
export function firstRuns(cell: PlayedCell, runs: number): PlayedCell {
  const columns = Object.fromEntries(
    Object.entries(cell.columns).map(([name, values]) => [name, values.slice(0, runs)]),
  ) as PlayedCell['columns'];
  return { ...cell, runs, columns };
}

const runsOfField = (cells: Cells, field: LengthField) =>
  Math.min(...BRACKETS.flatMap((bracket) => lengthCellsOf(cells, field, bracket)).map((cell) => cell.runs));

const gamesOf = (cell: PlayedCell) => average(cell.columns.finalistGames);

/** Games a lengthened cell's finalists must gain to count: less is the same length, and any gain of it chance. */
const LEAST_LONGER = 0.5;

/** Of the loser's cells that did get longer, the one that does best on the result, against the winner as planned. */
function bestLonger(
  winner: PlayedCell,
  loser: PlayedCell,
  lengthened: PlayedCell[],
  measure: Measure,
): Longer | undefined {
  const gap = difference(winner, loser, measure).mean;
  const [best] = lengthened
    .filter((cell) => gamesOf(cell) - gamesOf(loser) >= LEAST_LONGER)
    .sort((first, second) => average(second.columns[measure]) - average(first.columns[measure]));
  if (!best) return undefined;
  const left = difference(winner, best, measure);
  return { job: best.job, games: gamesOf(best), left, closed: (gap - left.mean) / gap };
}

function kindOf(verdict: Omit<Verdict, 'kind'>): Kind {
  if (Math.abs(verdict.gap.mean) <= 2 * verdict.gap.se) return 'level';
  if (verdict.winnerGames - verdict.loserGames < 1) return 'not-length';
  if (!verdict.longer) return 'unchecked';
  const { closed, left } = verdict.longer;
  return closed >= 0.5 || Math.abs(left.mean) <= 2 * left.se ? 'worth' : 'skip';
}

function verdictOf(cells: Cells, field: LengthField, result: Result, pair: [Bracket, Bracket]): Verdict {
  const runs = runsOfField(cells, field);
  const planned = (bracket: Bracket) => firstRuns(cellOf(cells, jobAt(field, bracket)), runs);
  const ahead = difference(planned(pair[0]), planned(pair[1]), result.measure).mean >= 0;
  const [winner, loser] = ahead ? pair : [pair[1], pair[0]];
  const found = {
    field,
    result,
    winner,
    loser,
    gap: difference(planned(winner), planned(loser), result.measure),
    winnerGames: gamesOf(planned(winner)),
    loserGames: gamesOf(planned(loser)),
    longer: bestLonger(planned(winner), planned(loser), lengthCellsOf(cells, field, loser), result.measure),
  };
  return { ...found, kind: kindOf(found) };
}

const PAIRS: Array<[Bracket, Bracket]> = BRACKETS.flatMap((first, index) =>
  BRACKETS.slice(index + 1).map((second): [Bracket, Bracket] => [first, second]),
);

/** Every pair's verdict, per field and result. */
export function lengthVerdicts(cells: Cells): Verdict[] {
  return LENGTH_FIELDS.flatMap((field) =>
    resultsOf(field.family)
      .filter((result) => resultShown(cells, field.family, field.count, result.measure))
      .flatMap((result) => PAIRS.map((pair) => verdictOf(cells, field, result, pair))),
  );
}
