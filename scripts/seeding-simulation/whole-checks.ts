import { estimate } from './pooling-cells';
import { difference, isPlayed, loadCells, meanOf, type CellResult, type PlayedCell } from './whole-cells';
import { BRACKETS, REFERENCE_BRACKET } from './whole-families';
import { jobKey } from './whole-jobs';
import { MEASURES, type Measure } from './whole-measures';

/** The checks on a full run's saved cells, before its figures are read: `run-whole.ts --check <dir> <trial>`. */

const groupBy = (cells: PlayedCell[], key: (cell: PlayedCell) => string) => {
  const groups = new Map<string, PlayedCell[]>();
  for (const cell of cells) groups.set(key(cell), [...(groups.get(key(cell)) ?? []), cell]);
  return groups;
};

/** Whether every cell has the first one's hashes, over the runs both have. */
const sameRuns = (cells: PlayedCell[], hashes: (cell: PlayedCell) => string[]) =>
  cells.every((cell) => hashes(cell).every((hash, run) => hash === (hashes(cells[0])[run] ?? hash)));

const fieldOf = ({ job }: PlayedCell) => `${job.family}-${job.count}-${job.level}`;

/** The gate's point 1 over the saved cells: one field per run whatever the bracket or length, a new one each run. */
function checkFields(cells: PlayedCell[]): void {
  const fields = [...groupBy(cells, fieldOf)];
  const differing = fields.filter(([, group]) => !sameRuns(group, (cell) => cell.fieldHashes));
  const repeated = cells.filter((cell) => new Set(cell.fieldHashes).size !== cell.runs);
  console.log(
    `1. strengths and absentees: ${fields.length} fields, ${differing.length} where the cells differ, ` +
      `${repeated.length} cells with two runs alike`,
  );
  for (const [name] of differing.slice(0, 5)) console.log(`     ${name}`);
}

/** The gate's point 2: the four brackets of one field, set and length have the same pooling standings. */
function checkPooling(cells: PlayedCell[]): void {
  const groups = [...groupBy(cells, (cell) => jobKey({ ...cell.job, bracket: REFERENCE_BRACKET })).values()];
  // A length cell lengthens some brackets only: it shares its pooling with any cell of as many rounds.
  const byRounds = [
    ...groupBy(cells, (cell) => {
      const { rounds, uncounted } = cell.job.length;
      return `${fieldOf(cell)}-r${rounds}u${uncounted}`;
    }).values(),
  ];
  const differing = byRounds.filter((group) => !sameRuns(group, (cell) => cell.poolingHashes));
  console.log(
    `2. pooling standings: ${byRounds.length} pooling setups (${groups.length} cell groups), ` +
      `${differing.length} where the cells differ`,
  );
  for (const group of differing.slice(0, 5)) console.log(`     ${group.map((c) => jobKey(c.job)).join(' ')}`);
}

const RESULTS: Measure[] = ['top8', 'inFinal'];

/** A difference to the layered bracket, and which way it goes beyond 2 SE. */
function against(cell: PlayedCell, reference: PlayedCell, measure: Measure): string {
  const { mean, se } = difference(cell, reference, measure);
  const way = Math.abs(mean) <= 2 * se ? 'level' : mean > 0 ? 'ahead' : 'behind';
  return `${mean >= 0 ? '+' : ''}${mean.toFixed(3)} ± ${(2 * se).toFixed(3)} ${way}`;
}

/** 2v2 on its own at 23 teams beside the head-to-head teams family at 23. */
function checkPairs(cells: PlayedCell[]): void {
  console.log('\n2v2 (its own margin and scores) against 3v3 (the head-to-head teams family), 23 teams:');
  console.log(
    '| measure | bracket | 2v2 | against the layered bracket | 3v3 | against the layered bracket |',
  );
  console.log('|---|---|---|---|---|---|');
  const at = (family: string, bracket: string) =>
    cells.find(
      ({ job }) =>
        job.family === family && job.count === 23 && job.bracket === bracket && job.set !== 'length',
    ) as PlayedCell;
  for (const measure of RESULTS) {
    for (const bracket of BRACKETS) {
      const sides = ['pairs', 'teams'].flatMap((family) => {
        const cell = at(family, bracket);
        const reference = at(family, REFERENCE_BRACKET);
        const gap = bracket === REFERENCE_BRACKET ? '–' : against(cell, reference, measure);
        return [meanOf(cell, measure).toFixed(3), gap];
      });
      console.log(`| ${measure} | ${bracket} | ${sides.join(' | ')} |`);
    }
  }
}

/**
 * The error of a trial mean: the spread of the full run, which holds every trial run, over as few runs as the trial's.
 * The trial's own spread is no guide for what is rare: nothing seen in 60 runs gives a spread of 0.
 */
function trialError(full: PlayedCell, trialRuns: number, measure: Measure): number {
  const { se } = estimate(full.columns[measure]);
  return se * Math.sqrt(full.runs / trialRuns - 1);
}

interface TrialCount {
  means: number;
  identical: number;
  beyondOwnSpread: number;
  beyond: string[];
}

function compareTrialCell(count: TrialCount, small: PlayedCell, full: PlayedCell): void {
  for (const measure of MEASURES) {
    const first = full.columns[measure].slice(0, small.runs);
    if (small.columns[measure].join() === first.join()) count.identical += 1;
    const { mean, se } = estimate(small.columns[measure]);
    const gap = Math.abs(mean - meanOf(full, measure));
    count.means += 1;
    if (gap > 3 * se + 1e-9) count.beyondOwnSpread += 1;
    if (gap > 3 * trialError(full, small.runs, measure) + 1e-9) {
      const figures = `${mean.toFixed(3)} against ${meanOf(full, measure).toFixed(3)}`;
      count.beyond.push(`${jobKey(small.job)} ${measure}: ${figures}`);
    }
  }
}

/** The trial's means against the full run's, and whether the trial's runs came out the same again. */
function checkTrial(cells: Map<string, CellResult>, trial: Map<string, CellResult>): void {
  const count: TrialCount = { means: 0, identical: 0, beyondOwnSpread: 0, beyond: [] };
  for (const [key, small] of trial) {
    const full = cells.get(key);
    if (isPlayed(small) && isPlayed(full)) compareTrialCell(count, small, full);
  }
  console.log(
    `\nTrial: ${count.identical} of ${count.means} columns identical to the full run's first runs. ` +
      `Means more than 3 SE from the full run's: ${count.beyond.length} (chance alone: about ` +
      `${Math.round(0.0027 * count.means)}); ${count.beyondOwnSpread} with the trial's own spread.`,
  );
  for (const line of count.beyond) console.log(`     ${line}`);
}

export function checkResults(dir: string, trialDir: string): void {
  const cells = loadCells(dir);
  const played = [...cells.values()].filter(isPlayed);
  console.log(`${cells.size} cells, ${cells.size - played.length} refused`);
  checkFields(played);
  checkPooling(played);
  checkPairs(played);
  checkTrial(cells, loadCells(trialDir));
}
