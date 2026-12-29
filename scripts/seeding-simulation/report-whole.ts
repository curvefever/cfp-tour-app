import { writeFileSync } from 'node:fs';
import { appendixSection } from './report-whole-appendix';
import { familyTable } from './report-whole-families';
import { infoSection } from './report-whole-info';
import { lengthSection } from './report-whole-length';
import { optionsSection } from './report-whole-options';
import { INTRO, TABLES_INTRO, TRUST, WHAT_TO_USE } from './report-whole-prose';
import { loadCells } from './whole-cells';
import { FAMILIES } from './whole-families';

/** The results report of a full run's saved cells. Its words are in `report-whole-prose.ts`. */

export function writeWholeReport(dir: string, file: string): void {
  const cells = loadCells(dir);
  const lines = [
    ...INTRO,
    '',
    '## What to use',
    '',
    ...WHAT_TO_USE,
    '',
    '## One table per family',
    '',
    ...TABLES_INTRO,
    ...FAMILIES.flatMap((family) => familyTable(cells, family)),
    ...lengthSection(cells),
    ...infoSection(cells),
    ...optionsSection(cells),
    '',
    '## How far to trust it',
    '',
    ...TRUST,
    ...appendixSection(cells),
  ];
  writeFileSync(file, `${lines.join('\n')}\n`);
  console.log(`written: ${file}`);
}
