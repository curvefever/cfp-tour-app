import { estimate } from './pooling-cells';
import {
  average,
  cellOf,
  gapOfEach,
  markdownTable,
  RESULTS,
  signed,
  type Cells,
  type Result,
} from './report-whole-data';
import { OPTIONS_PROSE } from './report-whole-prose';
import type { PlayedCell } from './whole-cells';
import { BRACKET_NAMES, BRACKETS, familyOf, type Bracket, type FamilyKey } from './whole-families';
import { mainLength, mainJobOf, type WholeJob } from './whole-jobs';
import type { Measure } from './whole-measures';

/** The four qualification options to the Final, each paired with 5 rounds and the first not counted. */

const OPTION_FIELDS: Array<[FamilyKey, number]> = [
  ['ffa', 37],
  ['rooms4', 31],
  ['rooms3', 31],
];

const OPTIONS = [
  { rounds: 4, uncounted: 1, name: '4 rounds, the first not counted (the app’s own)' },
  { rounds: 4, uncounted: 0, name: '4 rounds, all counted' },
  { rounds: 5, uncounted: 1, name: '5 rounds, the first not counted (the comparison’s)' },
  { rounds: 5, uncounted: 0, name: '5 rounds, all counted' },
];

type Option = (typeof OPTIONS)[number];

/** One level's cells of an option, one per bracket, each beside the comparison's own. */
function cellsAt(cells: Cells, key: FamilyKey, count: number, option: Option, brackets: Bracket[]) {
  const family = familyOf(key);
  return family.levels.map((level) =>
    brackets.map((bracket) => {
      const job: WholeJob = { set: 'main', family: key, count, level, bracket, length: mainLength(family) };
      const own = cellOf(cells, mainJobOf(job));
      const { rounds, uncounted } = option;
      const comparisons = rounds === job.length.rounds && uncounted === job.length.uncounted;
      const cell = comparisons
        ? own
        : cellOf(cells, { ...job, set: 'options', length: { rounds, uncounted } });
      return { cell, own };
    }),
  );
}

type Level = ReturnType<typeof cellsAt>[number];

/** A column run by run, averaged over the brackets: they share their pooling, so their errors are not independent. */
const overBrackets = (cells: PlayedCell[], measure: Measure) =>
  cells[0].columns[measure].map((_, run) => average(cells.map((cell) => cell.columns[measure][run])));

function resultFigure(levels: Level[], { measure, show }: Result): string {
  const value = average(
    levels.map((level) =>
      average(
        overBrackets(
          level.map((pair) => pair.cell),
          measure,
        ),
      ),
    ),
  );
  const each = levels.map((level) => {
    const after = overBrackets(
      level.map((pair) => pair.cell),
      measure,
    );
    const before = overBrackets(
      level.map((pair) => pair.own),
      measure,
    );
    return estimate(after.map((figure, run) => figure - before[run]));
  });
  const gap = gapOfEach(each);
  if (gap.mean === 0 && gap.se === 0) return show(value);
  const difference = `${signed(gap.mean, show)} ± ${show(2 * gap.se)}`;
  return `${show(value)} (${gap.real ? `**${difference}**` : difference})`;
}

/** The share of the late arrivals among the true top 16 who finish there, over the brackets and levels. */
function lateShareOf(levels: Level[]): number {
  return average(
    levels.map((level) => {
      const cells = level.map((pair) => pair.cell);
      const reached = overBrackets(cells, 'lateReached');
      const among = overBrackets(cells, 'lateTop');
      return average(reached) / average(among);
    }),
  );
}

const gamesOf = (levels: Level[]) =>
  average(levels.flatMap((level) => level.map(({ cell }) => average(cell.columns.finalistGames))));

function optionRow(cells: Cells, key: FamilyKey, count: number, option: Option, brackets: Bracket[]) {
  const levels = cellsAt(cells, key, count, option, brackets);
  return [
    option.name,
    ...RESULTS.map((result) =>
      key === 'ffa' && result.measure === 'inFinal' ? '–' : resultFigure(levels, result),
    ),
    `${(100 * lateShareOf(levels)).toFixed(0)}%`,
    gamesOf(levels).toFixed(1),
  ];
}

const HEADER = [
  'Field',
  'Qualification',
  ...RESULTS.map((result) => result.name),
  'Late arrivals of the true top 16 who end there',
  'Finalists’ games',
];

function table(cells: Cells, brackets: Bracket[]): string[] {
  const rows = OPTION_FIELDS.flatMap(([key, count]) =>
    OPTIONS.map((option) => [
      `${familyOf(key).name} at ${count}`,
      ...optionRow(cells, key, count, option, brackets),
    ]),
  );
  return markdownTable(HEADER, rows);
}

export function optionsSection(cells: Cells): string[] {
  return [
    '',
    '## The four qualification options, to the Final',
    '',
    'The four brackets and both levels averaged; in brackets the difference to 5 rounds with the first not counted,',
    '± 2 SE, bold where it is beyond 2 SE at both levels.',
    '',
    ...table(cells, BRACKETS),
    '',
    ...OPTIONS_PROSE,
  ];
}

export const optionsAppendix = (cells: Cells): string[] =>
  BRACKETS.flatMap((bracket) => [
    '',
    `### Qualification options, ${BRACKET_NAMES[bracket]} alone`,
    '',
    ...table(cells, [bracket]),
  ]);
