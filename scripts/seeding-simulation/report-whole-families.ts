import {
  gapOf,
  mainOf,
  markdownTable,
  pooledSixteen,
  resultsOf,
  signed,
  valueOf,
  type Cells,
  type Result,
} from './report-whole-data';
import { BRACKET_NAMES, BRACKETS, REFERENCE_BRACKET, type Bracket, type Family } from './whole-families';

/** One table per family: each count's four brackets, with their differences to the layered bracket. */

const COSTS = ['Finalists’ games', 'Games each that plays', 'Rounds'];

/** A result's figure and, for another bracket than the layered one, its difference to it; bold when real. */
function resultFigure(cells: Cells, family: Family, count: number, bracket: Bracket, result: Result): string {
  if (result.measure === 'top16') {
    if (count < 23) return '–';
    if (pooledSixteen(cells, family.key, count)) return 'decided by the pooling';
  }
  const own = mainOf(cells, family.key, count, bracket);
  const value = result.show(valueOf(own, result.measure));
  if (bracket === REFERENCE_BRACKET) return value;
  const reference = mainOf(cells, family.key, count, REFERENCE_BRACKET);
  const gap = gapOf(own, reference, result.measure);
  const difference = `${signed(gap.mean, result.show)} ± ${result.show(2 * gap.se)}`;
  return `${value} (${gap.real ? `**${difference}**` : difference})`;
}

function tableRow(cells: Cells, family: Family, count: number, bracket: Bracket): string[] {
  const own = mainOf(cells, family.key, count, bracket);
  return [
    String(count),
    BRACKET_NAMES[bracket],
    ...resultsOf(family.key).map((result) => resultFigure(cells, family, count, bracket, result)),
    valueOf(own, 'finalistGames').toFixed(1),
    valueOf(own, 'unitGames').toFixed(1),
    valueOf(own, 'rounds').toFixed(1),
  ];
}

export function familyTable(cells: Cells, family: Family): string[] {
  const header = ['Registered', 'Bracket', ...resultsOf(family.key).map((result) => result.name), ...COSTS];
  const rows = family.counts.flatMap((count) =>
    BRACKETS.map((bracket) => tableRow(cells, family, count, bracket)),
  );
  return ['', `### ${family.name}`, '', ...markdownTable(header, rows)];
}
