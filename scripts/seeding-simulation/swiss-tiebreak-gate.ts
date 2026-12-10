import { scoreModelFor } from './matched-model';
import { jobKey, type PoolingJob } from './pooling-jobs';
import { playPooling, type PoolingRun } from './pooling-run';
import { checkVariants } from './swiss-h2h-checks';
import { checkHandBuilt } from './swiss-tiebreak-checks';
import { playTiebreakCell, type TiebreakCell } from './swiss-tiebreak-cells';
import { tiebreakJobs } from './swiss-tiebreak-jobs';
import { INVARIANTS } from './swiss-tiebreak-measures';

/**
 * The gate before a long run (`--gate [runs]`): a tiny run of every cell, and what the comparison rests on.
 *   - the hand-built groups and the hand-built Swiss give the values worked out by hand (every variant);
 *   - every invariant is 0 in every cell, under both bye rules;
 *   - a cell under the walkover rule shares its runs' strengths and absences with its twin under today's rule: the
 *     units, their true strengths and who is absent are the same, so the two differ only by the bye rule;
 *   - a cell with no absentees (absent0) is the same under both rules: nobody takes a walkover win or an absent bye, so
 *     the two rules pick every bye alike (the whole run is equal, measures and counts included);
 *   - the walkover rooms and the rule's breaches are seen where they must be: the cells that have absentees contain
 *     walkover rooms (so `todayEngine` covers them), today's rule breaks the walkover rule somewhere, the walkover rule
 *     never does.
 */

const sorted = (set: ReadonlySet<string>) => [...set].sort().join(',');

function sameRunFields(first: PoolingRun, second: PoolingRun): boolean {
  const strengths = (run: PoolingRun) =>
    [...run.strengths]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([unit, value]) => `${unit}:${value}`)
      .join(',');
  const absences = (run: PoolingRun) =>
    [run.absences.roundOne, run.absences.late, run.absences.noShows].map(sorted).join('|');
  return strengths(first) === strengths(second) && absences(first) === absences(second);
}

const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

function twinOf(job: PoolingJob): PoolingJob {
  const { byeRule: _rule, ...today } = job;
  return today;
}

function cellFailures(job: PoolingJob, cell: TiebreakCell): string[] {
  return INVARIANTS.filter((name) => cell.invariants[name] > 0).map(
    (name) => `${jobKey(job)}: invariant ${name} ${cell.invariants[name]}`,
  );
}

/** Whether two cells of a pair hold the same columns and counts, run by run. */
const sameCell = (first: TiebreakCell, second: TiebreakCell) =>
  JSON.stringify([first.columns, first.counts, first.levelPairs]) ===
  JSON.stringify([second.columns, second.counts, second.levelPairs]);

export function runGate(runs: number): void {
  checkVariants();
  checkHandBuilt();
  const failures: string[] = [];
  const cells = new Map<string, TiebreakCell>();
  const started = Date.now();
  for (const job of tiebreakJobs()) {
    const cell = playTiebreakCell(job, runs);
    cells.set(jobKey(job), cell);
    failures.push(...cellFailures(job, cell));
  }
  const seen = { walkoverRooms: { today: 0, walkover: 0 }, breaches: { today: 0, walkover: 0 } };
  const models = new Map<string, ReturnType<typeof scoreModelFor>>();
  for (const job of tiebreakJobs().filter((candidate) => candidate.byeRule === 'walkover')) {
    const twin = twinOf(job);
    const [own, other] = [cells.get(jobKey(job)), cells.get(jobKey(twin))] as [TiebreakCell, TiebreakCell];
    seen.walkoverRooms.walkover += total(own.counts.walkoverRooms);
    seen.walkoverRooms.today += total(other.counts.walkoverRooms);
    seen.breaches.walkover += total(own.counts.ruleBreaches);
    seen.breaches.today += total(other.counts.ruleBreaches);
    if (total(own.counts.ruleBreaches) > 0)
      failures.push(`${jobKey(job)}: the walkover rule broke its own rule`);
    if (job.scenario === 'absent0' && !sameCell(own, other)) {
      failures.push(`${jobKey(job)}: with no absentees the two bye rules differ`);
    }
    const model = models.get(job.level) ?? scoreModelFor(job.mode, job.level, 'little');
    models.set(job.level, model);
    for (let run = 0; run < Math.min(runs, 8); run += 1) {
      if (!sameRunFields(playPooling(job, model, run), playPooling(twin, model, run))) {
        failures.push(`${jobKey(job)}: run ${run} has other strengths or absences than its twin`);
      }
    }
  }
  const absentees = [...cells].filter(([, cell]) => cell.job.scenario !== 'absent0');
  if (total(absentees.map(([, cell]) => total(cell.counts.walkoverRooms))) === 0) {
    failures.push('no walkover room in any cell with absentees: todayEngine would not cover them');
  }
  if (seen.breaches.today === 0)
    failures.push("today's rule never broke the walkover rule: the detector is untested");
  console.log(
    `Gate: ${cells.size} cells of ${runs} runs in ${((Date.now() - started) / 1000).toFixed(0)} s. Walkover rooms seen: ${seen.walkoverRooms.today} (today's rule), ${seen.walkoverRooms.walkover} (walkover rule). Rule breaches: ${seen.breaches.today} (today's rule), ${seen.breaches.walkover} (walkover rule).`,
  );
  if (failures.length) throw new Error(`gate failed:\n  ${failures.join('\n  ')}`);
  console.log(
    'Gate passed: every invariant 0, the twins share strengths and absences, absent0 twins are equal.',
  );
}
