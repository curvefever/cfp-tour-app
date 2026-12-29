import { writeFileSync } from 'node:fs';
import { isPlayed, loadCells, meanOf, type PlayedCell } from './whole-cells';
import { BRACKET_NAMES, BRACKETS, familyOf, type FamilyKey } from './whole-families';
import { jobKey, LENGTH_FIELDS, mainJobOf, type WholeJob } from './whole-jobs';
import type { Measure } from './whole-measures';

/** The tables of saved cells: a few fields side by side, and the length check beside what it lengthens. */

/** The fields the summary shows. */
const SHOWN: Array<[FamilyKey, number]> = [
  ['ffa', 37],
  ['rooms4', 37],
  ['rooms3', 37],
  ['solo', 23],
  ['solo', 37],
  ['teams', 23],
  ['teams', 37],
];

const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** A measure's mean over the cells of a family's levels. */
const over = (cells: PlayedCell[], measure: Measure) => average(cells.map((cell) => meanOf(cell, measure)));

const HEADER = [
  '| Bracket | Right top 8 | Right top 16 | Best in the Final | Finalists’ games | Rounds |',
  '|---|---|---|---|---|---|',
];

function row(name: string, cells: PlayedCell[], topSixteen: string | null): string {
  const figures = [
    over(cells, 'top8').toFixed(2),
    topSixteen ?? over(cells, 'top16').toFixed(2),
    `${(100 * over(cells, 'inFinal')).toFixed(0)}%`,
    over(cells, 'finalistGames').toFixed(1),
    over(cells, 'rounds').toFixed(1),
  ];
  return `| ${name} | ${figures.join(' | ')} |`;
}

function playedCells(cells: ReturnType<typeof loadCells>, jobs: WholeJob[]): PlayedCell[] {
  return jobs.map((job) => cells.get(jobKey(job))).filter(isPlayed);
}

const bracketJobs = (jobs: WholeJob[], family: FamilyKey, count: number, set: WholeJob['set']) =>
  jobs.filter((job) => job.set === set && job.family === family && job.count === count);

/** Whether the pooling alone decides the top 16: no bracket takes more than 16. */
function sixteenNote(count: number, byBracket: PlayedCell[][]): string | null {
  if (count < 23) return '–';
  return byBracket.every((cells) => over(cells, 'inBracket') <= 16) ? 'decided by the pooling' : null;
}

function fieldTable(cells: ReturnType<typeof loadCells>, jobs: WholeJob[], key: FamilyKey, count: number) {
  const main = bracketJobs(jobs, key, count, 'main');
  const byBracket = BRACKETS.map((bracket) =>
    playedCells(
      cells,
      main.filter((job) => job.bracket === bracket),
    ),
  );
  if (byBracket.some((found) => found.length === 0)) return [];
  const note = sixteenNote(count, byBracket);
  return [
    '',
    `### ${familyOf(key).name}, ${count} registered (${byBracket[0][0].runs} runs, ${byBracket[0].length} level(s) averaged)`,
    '',
    ...HEADER,
    ...BRACKETS.map((bracket, index) => row(BRACKET_NAMES[bracket], byBracket[index], note)),
  ];
}

const lengthName = (job: WholeJob) =>
  job.length.gamesTarget ? `Games in all ${job.length.gamesTarget}` : `${job.length.rounds} pooling rounds`;

/** Each length-check field: the four brackets as planned, then the lengthened ones. */
function lengthTables(cells: ReturnType<typeof loadCells>, jobs: WholeJob[]): string[] {
  return LENGTH_FIELDS.flatMap((field) => {
    const lengthened = bracketJobs(jobs, field.family, field.count, 'length').filter((job) =>
      cells.has(jobKey(job)),
    );
    if (lengthened.length === 0) return [];
    const planned = BRACKETS.map((bracket) => ({
      name: BRACKET_NAMES[bracket],
      found: playedCells(cells, [mainJobOf({ ...lengthened[0], bracket })]),
    }));
    const longer = lengthened.map((job) => ({
      name: `${BRACKET_NAMES[job.bracket]}, ${lengthName(job)}`,
      found: playedCells(cells, [job]),
    }));
    const rows = [...planned, ...longer].filter((entry) => entry.found.length > 0);
    return [
      '',
      `### ${familyOf(field.family).name}, ${field.count} registered, ${field.level}`,
      '',
      ...HEADER,
      ...rows.map((entry) => row(entry.name, entry.found, null)),
    ];
  });
}

export function writeWholeSummary(dir: string, file: string, jobs: WholeJob[]): void {
  const cells = loadCells(dir);
  const fields = SHOWN.flatMap(([key, count]) => fieldTable(cells, jobs, key, count));
  const lines = ['# Whole tournaments to the Final', '', '## As the app plans them', ...fields];
  const length = lengthTables(cells, jobs);
  if (length.length > 0) lines.push('', '## Length check', ...length);
  writeFileSync(file, `${lines.join('\n')}\n`);
  console.log(`written: ${file}`);
}
