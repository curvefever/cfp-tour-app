import { existsSync, mkdirSync } from 'node:fs';
import { writeEqualReport } from './report-equal';
import { writeWholeReport } from './report-whole';
import { checkResults } from './whole-checks';
import { cellPath, isPlayed, loadCells, playCell, readCell, saveCell } from './whole-cells';
import { equalJobs } from './whole-equal';
import { checkEqual } from './whole-equal-checks';
import { runGate } from './whole-gate';
import {
  checkJobs,
  FULL_RUNS,
  jobKey,
  lengthJobs,
  mainJobs,
  optionJobs,
  TRIAL_RUNS,
  type JobSet,
  type WholeJob,
} from './whole-jobs';

/**
 * Which bracket ranks best, whole tournaments to the Final (A2a). Report only: nothing in `src/` changes.
 * `tsx` is not a dependency: run it as `node node_modules/.pnpm/tsx@4.23.13/node_modules/tsx/dist/cli.mjs`.
 *   the checks to pass before any long run:
 *     tsx scripts/seeding-simulation/run-whole.ts --gate
 *   the main cells (and 2v2's check), the length check or the qualification options; one shard, each cell saved as
 *   <dir>/<key>.json, saved cells skipped, no new cell after m minutes; `--trial` is 60 runs a cell:
 *     tsx scripts/seeding-simulation/run-whole.ts --out <dir> [--length|--options] [--trial|--runs 1000]
 *       [--shard 0/6] [--minutes 5]      (--minutes 4 with --length: a cell already started runs to its end)
 *   the time per cell and the projected full time of saved cells:
 *     tsx scripts/seeding-simulation/run-whole.ts --timing <dir>
 *   the checks on a full run's saved cells, against the trial's:
 *     tsx scripts/seeding-simulation/run-whole.ts --check <dir> <trial dir>
 *   the results report of a full run's saved cells:
 *     tsx scripts/seeding-simulation/run-whole.ts --report <dir> <file.md>
 *   the ladder against the layered bracket at the same number of rounds, 1000 runs a cell, sharded as above
 *   (`--timing <dir>` projects these too):
 *     tsx scripts/seeding-simulation/run-whole.ts --out <dir> --equal [--runs 1000] [--shard 0/6] [--minutes 3]
 *   the checks on its saved cells, against the first run's full cells (`--runs` when a cell has another number):
 *     tsx scripts/seeding-simulation/run-whole.ts --check-equal <dir> <earlier full dir> [--runs 1000]
 *   the report of the equal-length run's saved cells, today's brackets read from the first run's full cells:
 *     tsx scripts/seeding-simulation/run-whole.ts --report-equal <dir> <earlier full dir> <file.md>
 * Not part of `pnpm test`.
 */

const SHARDS = 6;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function jobsOf(args: string[]): WholeJob[] {
  if (args.includes('--length')) return lengthJobs();
  if (args.includes('--options')) return optionJobs();
  if (args.includes('--equal')) return equalJobs();
  return [...mainJobs(), ...checkJobs()];
}

const runsOf = (args: string[], set: JobSet) =>
  Number(option(args, '--runs') ?? (args.includes('--trial') ? TRIAL_RUNS : FULL_RUNS[set]));

/** A saved cell of another number of runs means the directory belongs to another run. */
function checkSaved(path: string, runs: number): void {
  const cell = readCell(path);
  if (isPlayed(cell) && cell.runs !== runs) {
    throw new Error(`${path} has ${cell.runs} runs, not ${runs}: use another --out directory`);
  }
}

function playShard(args: string[]): void {
  const out = option(args, '--out');
  if (!out) throw new Error('--out <dir> is required');
  const [shard, shards] = (option(args, '--shard') ?? '0/1').split('/').map(Number);
  const deadline = Date.now() + 60_000 * Number(option(args, '--minutes') ?? Infinity);
  mkdirSync(out, { recursive: true });
  const jobs = jobsOf(args).filter((_, index) => index % shards === shard);
  let left = 0;
  let played = 0;
  for (const job of jobs) {
    const path = cellPath(out, job);
    const runs = runsOf(args, job.set);
    if (existsSync(path)) {
      checkSaved(path, runs);
      continue;
    }
    if (Date.now() >= deadline) {
      left += 1;
      continue;
    }
    const cell = playCell(job, runs);
    saveCell(out, cell);
    played += 1;
    if (!isPlayed(cell)) console.log(`${jobKey(job)}: ${cell.refused}`);
  }
  console.log(`shard ${shard}/${shards}: ${played} cells played, ${left} left of ${jobs.length}`);
}

/** What the full runs would take, from what each saved cell took a run, sharded as a real run shards the jobs. */
function printTiming(dir: string): void {
  const cells = loadCells(dir);
  const sets: Array<[string, WholeJob[]]> = [
    ['main and the 2v2 check', [...mainJobs(), ...checkJobs()]],
    ['length check', lengthJobs()],
    ['qualification options', optionJobs()],
    ['equal length', equalJobs()],
  ];
  console.log('| part | cells timed | ms a run (mean, slowest) | minutes at full runs on 6 shards |');
  console.log('|---|---|---|---|');
  let total = 0;
  for (const [name, jobs] of sets) {
    const seconds = new Array<number>(SHARDS).fill(0);
    const perRun: number[] = [];
    jobs.forEach((job, index) => {
      const cell = cells.get(jobKey(job));
      if (!isPlayed(cell)) return;
      perRun.push(cell.seconds / cell.runs);
      seconds[index % SHARDS] += (cell.seconds / cell.runs) * FULL_RUNS[job.set];
    });
    if (perRun.length === 0) continue;
    const mean = perRun.reduce((sum, value) => sum + value, 0) / perRun.length;
    const minutes = Math.max(...seconds) / 60;
    total += minutes;
    console.log(
      `| ${name} | ${perRun.length} of ${jobs.length} | ${(1000 * mean).toFixed(1)}, ${(1000 * Math.max(...perRun)).toFixed(1)} | ${minutes.toFixed(0)} |`,
    );
  }
  console.log(`In all: ${total.toFixed(0)} minutes (the slowest shard of each part).`);
}

function main(args: string[]): void {
  if (args.includes('--gate')) {
    if (!runGate()) process.exitCode = 1;
    return;
  }
  const timing = option(args, '--timing');
  if (timing) return printTiming(timing);
  const check = option(args, '--check');
  if (check) return checkResults(check, args[args.indexOf('--check') + 2]);
  const equal = option(args, '--check-equal');
  if (equal) {
    const earlier = args[args.indexOf('--check-equal') + 2];
    if (!checkEqual(equal, earlier, runsOf(args, 'equal'))) process.exitCode = 1;
    return;
  }
  const equalReport = option(args, '--report-equal');
  if (equalReport) {
    const [earlier, file] = args.slice(args.indexOf('--report-equal') + 2);
    return writeEqualReport(equalReport, earlier, file);
  }
  const report = option(args, '--report');
  if (report) return writeWholeReport(report, args[args.indexOf('--report') + 2]);
  playShard(args);
}

main(process.argv.slice(2));
