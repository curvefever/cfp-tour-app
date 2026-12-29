import { outText } from './report-exits';
import {
  gapOf,
  mainOf,
  markdownTable,
  pooledSixteen,
  resultsOf,
  RESULTS,
  signed,
  valueOf,
  type Cells,
  type Gap,
  type Result,
} from './report-whole-data';
import {
  BRACKET_NAMES,
  BRACKETS,
  FAMILIES,
  REFERENCE_BRACKET,
  type Bracket,
  type Family,
} from './whole-families';

/** One table per family: each count's four brackets, with their differences to the layered bracket. */

const COSTS = ['Finalists’ games', 'Games each that plays', 'Rounds'];

/** What a field's top 16 cell says where the result says nothing there. */
function noSixteen(cells: Cells, family: Family, count: number): string | undefined {
  if (count < 23) return '–';
  return pooledSixteen(cells, family.key, count) ? 'decided by the pooling' : undefined;
}

function differenceText({ mean, se, real }: Gap, result: Result): string {
  const text = `${signed(mean, result.show)} ± ${result.show(2 * se)}`;
  return real ? `**${text}**` : text;
}

/** A result's figure and, for another bracket than the layered one, its difference to it; bold when real. */
function resultFigure(cells: Cells, family: Family, count: number, bracket: Bracket, result: Result): string {
  const unshown = result.measure === 'top16' && noSixteen(cells, family, count);
  if (unshown) return unshown;
  const own = mainOf(cells, family.key, count, bracket);
  const value = result.show(valueOf(own, result.measure));
  if (bracket === REFERENCE_BRACKET) return value;
  const reference = mainOf(cells, family.key, count, REFERENCE_BRACKET);
  return `${value} (${differenceText(gapOf(own, reference, result.measure), result)})`;
}

function tableRow(cells: Cells, family: Family, count: number, bracket: Bracket): string[] {
  const own = mainOf(cells, family.key, count, bracket);
  return [
    String(count),
    BRACKET_NAMES[bracket],
    outText(count, own[0].columns.inBracket[0]),
    ...resultsOf(family.key).map((result) => resultFigure(cells, family, count, bracket, result)),
    valueOf(own, 'finalistGames').toFixed(1),
    valueOf(own, 'unitGames').toFixed(1),
    valueOf(own, 'rounds').toFixed(1),
  ];
}

export function familyTable(cells: Cells, family: Family): string[] {
  const results = resultsOf(family.key).map((result) => result.name);
  const header = ['Registered', 'Bracket', 'Out at the pooling', ...results, ...COSTS];
  const rows = family.counts.flatMap((count) =>
    BRACKETS.map((bracket) => tableRow(cells, family, count, bracket)),
  );
  return ['', `### ${family.name}`, '', ...markdownTable(header, rows)];
}

function againstDoubleFigure(cells: Cells, family: Family, count: number, result: Result): string {
  if (!resultsOf(family.key).includes(result)) return '–';
  const unshown = result.measure === 'top16' && noSixteen(cells, family, count);
  if (unshown) return unshown;
  const ladder = mainOf(cells, family.key, count, 'ladder');
  const double = mainOf(cells, family.key, count, 'double');
  return differenceText(gapOf(ladder, double, result.measure), result);
}

/** The pair the family tables don't show: each of them compares with the layered bracket. */
export function ladderAgainstDouble(cells: Cells): string[] {
  const rows = FAMILIES.flatMap((family) =>
    family.counts.map((count) => [
      family.name,
      String(count),
      ...RESULTS.map((result) => againstDoubleFigure(cells, family, count, result)),
    ]),
  );
  return [
    '',
    '### The ladder minus double elimination',
    '',
    'Run by run on the same field, ± 2 SE, **bold** where it is beyond 2 SE at both levels (head to head has one).',
    'A plus is in the ladder’s favour.',
    '',
    ...markdownTable(['Family', 'Registered', ...RESULTS.map((result) => result.name)], rows),
  ];
}
