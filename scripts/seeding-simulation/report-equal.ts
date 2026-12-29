import { writeFileSync } from 'node:fs';
import { appendix } from './report-equal-appendix';
import { equalFamilies, fieldsOf, unitsOf, type Field } from './report-equal-data';
import { exitsTable, exitsWarning } from './report-equal-exits';
import {
  BETTER_OR_LONGER,
  FIELD_NOTES,
  INTRO,
  PER_FIELD,
  SHARES,
  TRUST,
  WHAT_TO_USE,
} from './report-equal-prose';
import { costTable, cutTable, overviewTable, shareTable } from './report-equal-summaries';
import { infoTable, mainTable } from './report-equal-tables';
import { FEW_IN_BRACKET } from './report-exits';
import { loadCells } from './whole-cells';
import type { Family } from './whole-families';

/** The report of the ladder against the layered bracket at equal length. Its words are in `report-equal-prose.ts`. */

function fieldSection(field: Field): string[] {
  const { family, count } = field;
  const pooled = family.margin ? '' : ' (with 5 pooling rounds; the figures with 4 are in the appendix)';
  return [
    '',
    `### ${family.name}, ${count} ${unitsOf(family)} registered`,
    ...mainTable(field),
    ...(family.key === 'ffa'
      ? ['', 'The Final has 8 places here, so “Final places deserved” is the top 8 again and has no column.']
      : []),
    '',
    `**For information**, the same field${pooled}; bold where the two differ a lot.`,
    ...infoTable(field, 5),
    ...(FIELD_NOTES[`${family.key}-${count}`] ?? []).flatMap((line) => ['', line]),
  ];
}

const sharesSection = (families: Family[], fields: Field[]) =>
  families
    .filter((family) => !family.margin)
    .flatMap((family) => ['', `### ${family.name}`, ...shareTable(family, fields)]);

export function writeEqualReport(dir: string, earlierDir: string, file: string): void {
  const cells = loadCells(dir);
  const earlier = loadCells(earlierDir);
  const families = equalFamilies();
  const fields = families.flatMap((family) => fieldsOf(cells, earlier, family));
  const lines = [
    ...INTRO,
    '',
    '## What to use, by length',
    '',
    ...exitsWarning(fields),
    '',
    ...WHAT_TO_USE,
    '',
    '### Who is ahead at each length',
    '',
    'Each cell names the bracket that is ahead of the other at that number of rounds in total, and on which of the three',
    'results (top 8, top 16, Final). “Level” means no difference beyond chance. “–” means that length was not played.',
    '† marks a length where the layered bracket has no bracket that long and plays a shorter one.',
    `‡ marks a length where the ladder takes under ${FEW_IN_BRACKET}% of those expected to play into the bracket.`,
    ...overviewTable(fields),
    '',
    '### Who goes out at the pooling',
    '',
    'The same lengths. Each cell says for each bracket how many of those expected to play are not in the bracket, so go',
    'out at the pooling. “–” means that length was not played. At a † length above, the layered bracket’s figure is the',
    'shorter bracket’s.',
    ...exitsTable(fields),
    '',
    '### What the bracket that is ahead costs',
    '',
    'Averages over the lengths where that bracket is ahead, for both brackets; in brackets the smallest and largest',
    'difference, the ladder minus the layered bracket. A layered bracket that has no bracket that long plays fewer',
    'rounds than the ladder. Those lengths are averaged in too, and the count of lengths says how many they are.',
    'Leads marked “may be chance” in the grid above are left out of the averages and of the count.',
    ...costTable(families, fields),
    '',
    '## Better, or only longer?',
    '',
    ...BETTER_OR_LONGER,
    ...cutTable(fields),
    '',
    '## Per mode and count',
    '',
    ...PER_FIELD,
    ...fields.flatMap(fieldSection),
    '',
    '## 4 or 5 qualification rounds at the same total?',
    '',
    ...SHARES,
    ...sharesSection(families, fields),
    '',
    '## How far to trust it',
    '',
    ...TRUST,
    ...appendix(families, fields),
  ];
  writeFileSync(file, `${lines.join('\n')}\n`);
  console.log(`written: ${file}`);
}
