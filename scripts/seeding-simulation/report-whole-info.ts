import { markdownTable, type Cells } from './report-whole-data';
import { CRITERIA, familyCriteria, type FamilyCriterion } from './report-whole-info-measures';
import { INFO_PARAGRAPHS } from './report-whole-prose';
import { BRACKET_NAMES, BRACKETS, FAMILIES, type Family } from './whole-families';

/** "For information: where else they differ a lot": the words, then every criterion per family. */

function figure({ criterion, value, big, bigCounts }: FamilyCriterion): string {
  if (!big) return criterion.show(value);
  return `**${criterion.show(value)} ${big > 0 ? '▲' : '▼'}** (${bigCounts.join(', ')})`;
}

function familyTable(cells: Cells, family: Family): string[] {
  const found = familyCriteria(cells, family);
  const rows = CRITERIA.map((criterion) => [
    criterion.name,
    ...found.filter((entry) => entry.criterion === criterion).map(figure),
  ]);
  const header = ['', ...BRACKETS.map((bracket) => BRACKET_NAMES[bracket])];
  return ['', `### ${family.name}`, '', ...markdownTable(header, rows)];
}

export function infoSection(cells: Cells): string[] {
  return [
    '',
    '## For information: where else they differ a lot',
    '',
    ...INFO_PARAGRAPHS,
    '',
    'Each figure is the average over the family’s counts and levels. **Bold** with ▲ (higher) or ▼ (lower) marks a',
    'big difference to the layered bracket, with the registered counts that show it.',
    ...FAMILIES.flatMap((family) => familyTable(cells, family)),
  ];
}
