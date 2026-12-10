import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { cellPath } from './pooling-cells';
import { jobKey } from './pooling-jobs';
import {
  differenceFrom,
  loadTiebreakCells,
  meanOf,
  playTiebreakCell,
  type TiebreakCell,
} from './swiss-tiebreak-cells';
import { writeReviewReport } from './report-swiss-review';
import { runChecks } from './swiss-tiebreak-checks';
import { runGate } from './swiss-tiebreak-gate';
import { prodRunTables } from './swiss-tiebreak-real';
import { tiebreakJobs } from './swiss-tiebreak-jobs';
import { INVARIANTS } from './swiss-tiebreak-measures';
import { CANDIDATES } from './swiss-tiebreaks';

/**
 * The Swiss tie-break study (E2, "The Swiss tie-break compared"). Report only: nothing in `src/` changes.
 *   the checks (a hand-built Swiss, then the real tournament's tables from its stored state, never committed):
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --check <state.json>
 *   the gate (a tiny run of every cell, its invariants and twin checks): --gate [runs], 40 by default
 *   the tied groups of the prod test run, as stored (D5, Part 1): --prod <state.json>
 *   the trial (100 runs a cell), one shard, each cell saved as <dir>/<key>.json:
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --trial --out <dir>
 *   the full run (saved cells are skipped):
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --out <dir> [--shard 0/7] [--only 1v1-23] [--runs 3000]
 *   the time per cell and the projected full time of saved cells:
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --timing <dir>
 *   the invariant counts of saved cells, and tie accuracy per candidate in the cells named by --only:
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --summary <dir> [--only 1v1-23-h2h-1v1-main]
 *   the report (with the real tournament's tables when --state is given):
 *     pnpm exec tsx scripts/seeding-simulation/run-swiss-tiebreaks.ts --report <dir> <results.md> [--state <state.json>]
 * Not part of `pnpm test`.
 */

const FULL_RUNS = 3000;
const TRIAL_RUNS = 100;
const SHARDS = 7;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

function playShard(args: string[]): void {
  const runs = Number(option(args, '--runs') ?? (args.includes('--trial') ? TRIAL_RUNS : FULL_RUNS));
  const out = option(args, '--out');
  if (!out) throw new Error('--out <dir> is required');
  const [shard, shards] = (option(args, '--shard') ?? '0/1').split('/').map(Number);
  const only = option(args, '--only');
  mkdirSync(out, { recursive: true });
  const jobs = tiebreakJobs()
    .filter((job) => !only || jobKey(job).startsWith(only))
    .filter((_, index) => index % shards === shard);
  for (const job of jobs) {
    const path = cellPath(out, job);
    if (existsSync(path)) continue;
    const cell = playTiebreakCell(job, runs);
    writeFileSync(path, JSON.stringify(cell));
    const breaches = INVARIANTS.filter((name) => cell.invariants[name] > 0).map(
      (name) => `${name} ${cell.invariants[name]}`,
    );
    console.log(
      `${jobKey(job)}: ${cell.runs} runs in ${cell.seconds} s${breaches.length ? `; ${breaches.join(', ')}` : ''}`,
    );
  }
}

/** Hours a full run would take, from what each saved cell took a run. */
function printTiming(dir: string): void {
  const cells = [...loadTiebreakCells(dir).values()];
  const groups = new Map<string, number[]>();
  for (const cell of cells) {
    const key = `${cell.job.mode} ${cell.job.scenario}`;
    groups.set(key, [...(groups.get(key) ?? []), cell.seconds / cell.runs]);
  }
  console.log(
    '| mode and scenario | cells | ms a run (mean, slowest cell) | hours at 3000 runs, one process |',
  );
  console.log('|---|---|---|---|');
  let total = 0;
  for (const [key, perRun] of groups) {
    const hours = (perRun.reduce((sum, value) => sum + value, 0) * FULL_RUNS) / 3600;
    total += hours;
    const mean = (1000 * hours * 3600) / FULL_RUNS / perRun.length;
    console.log(
      `| ${key} | ${perRun.length} | ${mean.toFixed(1)}, ${(1000 * Math.max(...perRun)).toFixed(1)} | ${hours.toFixed(2)} |`,
    );
  }
  console.log(
    `${cells.length} cells; ${total.toFixed(2)} hours in one process, ${((60 * total) / SHARDS).toFixed(0)} minutes on ${SHARDS} shards`,
  );
}

const shown = ({ mean, se }: { mean: number; se: number }) => `${mean.toFixed(3)} ± ${se.toFixed(3)}`;

function printLook(cell: TiebreakCell): void {
  const tied = cell.levelPairs.filter((pairs) => pairs > 0).length;
  console.log(`\n${jobKey(cell.job)}: ${cell.runs} runs, ${tied} with a level pair\n`);
  console.log(
    '| candidate | tie accuracy | − TODAY | own key leaves level | kept − TODAY | rank error − TODAY |',
  );
  console.log('|---|---|---|---|---|---|');
  for (const candidate of CANDIDATES) {
    const row = [
      shown(meanOf(cell, candidate, 'tieAccuracy')),
      shown(differenceFrom(cell, candidate, 'tieAccuracy', 'TODAY')),
      shown(meanOf(cell, candidate, 'ownLevel')),
      shown(differenceFrom(cell, candidate, 'kept', 'TODAY')),
      shown(differenceFrom(cell, candidate, 'rankError', 'TODAY')),
    ];
    console.log(`| ${candidate} | ${row.join(' | ')} |`);
  }
}

function printSummary(dir: string, only: string | undefined): void {
  const cells = [...loadTiebreakCells(dir).values()];
  const runs = cells.reduce((sum, cell) => sum + cell.runs, 0);
  console.log(`${cells.length} cells, ${runs} runs. Invariant breaches over all cells:`);
  for (const name of INVARIANTS) {
    const total = cells.reduce((sum, cell) => sum + cell.invariants[name], 0);
    const where = cells.filter((cell) => cell.invariants[name] > 0).map((cell) => jobKey(cell.job));
    console.log(`  ${name}: ${total}${where.length ? ` (${where.join(', ')})` : ''}`);
  }
  if (only) cells.filter((cell) => jobKey(cell.job).startsWith(only)).forEach(printLook);
}

function main(args: string[]): void {
  const gate = args.indexOf('--gate');
  if (gate !== -1) return runGate(Number(args[gate + 1]) || 40);
  const report = option(args, '--report');
  if (report) {
    const out = args[args.indexOf('--report') + 2];
    return writeReviewReport(report, out, {
      state: option(args, '--state'),
      prod: option(args, '--prod'),
      intro: option(args, '--intro'),
    });
  }
  const prod = option(args, '--prod');
  if (prod) return console.log(prodRunTables(JSON.parse(readFileSync(prod, 'utf8')) as unknown).join('\n'));
  const check = option(args, '--check');
  if (check) return runChecks(check);
  const timing = option(args, '--timing');
  if (timing) return printTiming(timing);
  const summary = option(args, '--summary');
  if (summary) return printSummary(summary, option(args, '--only'));
  playShard(args);
}

main(process.argv.slice(2));
