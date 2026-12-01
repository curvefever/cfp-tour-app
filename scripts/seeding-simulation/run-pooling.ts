import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { cellPath, isPlayed, loadCells, playCell } from './pooling-cells';
import { allJobs, jobKey, type PoolingJob } from './pooling-jobs';
import { writePoolingReport } from './report-pooling';

/**
 * The pooling-system comparison (A1, "Which pooling system ranks best"). Report only: nothing in `src/` changes.
 *   the trial (100 runs a cell; the reproduction cells in full), one shard, each cell saved as <dir>/<key>.json:
 *     pnpm exec tsx scripts/seeding-simulation/run-pooling.ts --trial --out <dir> [--shard 0/7]
 *   the full runs (saved cells are skipped):
 *     pnpm exec tsx scripts/seeding-simulation/run-pooling.ts --out <dir> [--shard 0/7] [--only ffa-37] [--runs 3000]
 *   the time per cell and the projected full time of saved cells:
 *     pnpm exec tsx scripts/seeding-simulation/run-pooling.ts --timing <dir>
 *   the report:
 *     pnpm exec tsx scripts/seeding-simulation/run-pooling.ts --report <dir> <results.md>
 * The score model's moments for the room sizes only absentees make: `pooling-moments.ts`. Not part of `pnpm test`.
 */

const FULL_RUNS = 3000;
const TRIAL_RUNS = 100;
const SHARDS = 7;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

/** October's figures are only comparable at the full number of runs. */
const runsOf = (job: PoolingJob, runs: number) =>
  job.scenario === 'repro' || job.scenario === 'october' ? FULL_RUNS : runs;

function playShard(args: string[]): void {
  const runs = Number(option(args, '--runs') ?? (args.includes('--trial') ? TRIAL_RUNS : FULL_RUNS));
  const out = option(args, '--out');
  if (!out) throw new Error('--out <dir> is required');
  const [shard, shards] = (option(args, '--shard') ?? '0/1').split('/').map(Number);
  const only = option(args, '--only');
  mkdirSync(out, { recursive: true });
  const jobs = allJobs()
    .filter((job) => !only || jobKey(job).startsWith(only))
    .filter((_, index) => index % shards === shard);
  for (const job of jobs) {
    const path = cellPath(out, job);
    if (existsSync(path)) continue;
    const cell = playCell(job, runsOf(job, runs));
    writeFileSync(path, JSON.stringify(cell));
    console.log(
      `${jobKey(job)}: ${isPlayed(cell) ? `${cell.runs} runs in ${cell.seconds} s` : cell.refused}`,
    );
  }
}

/** Seconds a cell at the full runs would take, from what each saved cell took a run. */
function printTiming(dir: string): void {
  const cells = [...loadCells(dir).values()].filter(isPlayed);
  const groups = new Map<string, { cells: number; perRun: number[]; full: number }>();
  for (const cell of cells) {
    const key = `${cell.job.mode} ${cell.job.scenario}`;
    const group = groups.get(key) ?? { cells: 0, perRun: [], full: 0 };
    const perRun = cell.seconds / cell.runs;
    group.cells += 1;
    group.perRun.push(perRun);
    group.full += perRun * FULL_RUNS;
    groups.set(key, group);
  }
  console.log(
    '| mode and scenario | cells | ms a run (mean, slowest cell) | hours at 3000 runs, one process |',
  );
  console.log('|---|---|---|---|');
  for (const [key, group] of groups) {
    const mean = group.perRun.reduce((sum, value) => sum + value, 0) / group.perRun.length;
    console.log(
      `| ${key} | ${group.cells} | ${(1000 * mean).toFixed(1)}, ${(1000 * Math.max(...group.perRun)).toFixed(1)} | ${(group.full / 3600).toFixed(2)} |`,
    );
  }
  const total = [...groups.values()].reduce((sum, group) => sum + group.full, 0) / 3600;
  console.log(
    `${cells.length} cells; ${total.toFixed(2)} hours in one process, ${((60 * total) / SHARDS).toFixed(0)} minutes on ${SHARDS} shards`,
  );
}

function main(args: string[]): void {
  const timing = option(args, '--timing');
  if (timing) return printTiming(timing);
  const report = option(args, '--report');
  if (report) return writePoolingReport(report, args[args.indexOf('--report') + 2]);
  playShard(args);
}

main(process.argv.slice(2));
