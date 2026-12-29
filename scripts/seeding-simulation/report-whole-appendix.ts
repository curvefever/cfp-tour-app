import { average, mainOf, markdownTable, valueOf, type Cells } from './report-whole-data';
import { ladderAgainstDouble } from './report-whole-families';
import { lengthAppendix } from './report-whole-length';
import { optionsAppendix } from './report-whole-options';
import { METHOD } from './report-whole-prose';
import { isPlayed } from './whole-cells';
import { BRACKET_NAMES, BRACKETS, FAMILIES, type Family } from './whole-families';

/** The appendix: method, the measures kept for it, room shapes, refusals and the longer tables. */

/** The count whose room shapes are listed: each family has it. */
const SHAPE_COUNT = 37;

function keptRows(cells: Cells, family: Family): string[][] {
  return BRACKETS.map((bracket) => {
    const perCount = family.counts.map((count) => mainOf(cells, family.key, count, bracket));
    const over = (measure: 'ties' | 'absentInBracket') =>
      average(perCount.map((own) => valueOf(own, measure))).toFixed(3);
    const inBracket = perCount.map((own) => valueOf(own, 'inBracket').toFixed(0)).join(', ');
    return [family.name, BRACKET_NAMES[bracket], inBracket, over('ties'), over('absentInBracket')];
  });
}

const roundShape = ({ rooms, games }: { rooms: number[]; games: number }) =>
  `${rooms.length ? rooms.join('+') : 'Final'}${games > 1 ? ` ×${games}` : ''}`;

/** Alike rounds in a row are written once, with how many there are. */
function shapeText(rounds: Array<{ rooms: number[]; games: number }>): string {
  const runs: Array<{ text: string; count: number }> = [];
  for (const text of rounds.map(roundShape)) {
    const last = runs.at(-1);
    if (last?.text === text) last.count += 1;
    else runs.push({ text, count: 1 });
  }
  return runs.map(({ text, count }) => (count > 1 ? `${text} (${count} rounds)` : text)).join(' · ');
}

function shapeRows(cells: Cells, family: Family): string[][] {
  return BRACKETS.map((bracket) => {
    const [cell] = mainOf(cells, family.key, SHAPE_COUNT, bracket);
    return [family.name, BRACKET_NAMES[bracket], shapeText(cell.shape.bracket)];
  });
}

function refusals(cells: Cells): string {
  const refused = [...cells.values()].filter((cell) => !isPlayed(cell)).length;
  return refused ? `${refused} cells were refused by the engine.` : 'None: the engine generated every cell.';
}

export function appendixSection(cells: Cells): string[] {
  return [
    '',
    '## Appendix',
    '',
    '### Method',
    '',
    ...METHOD,
    ...ladderAgainstDouble(cells),
    '',
    '### Refusals',
    '',
    refusals(cells),
    '',
    '### Measures kept for the appendix',
    '',
    ...markdownTable(
      [
        'Family',
        'Bracket',
        'In the bracket, per count (smallest first)',
        'Ties decided, a tournament',
        'Absentees seated in the bracket, a tournament',
      ],
      FAMILIES.flatMap((family) => keptRows(cells, family)),
    ),
    '',
    `### Room shapes at ${SHAPE_COUNT} registered (first run, the family’s first level)`,
    '',
    'Each bracket round’s room sizes in the engine’s order; ×n is a round of n games. In the layered bracket and the',
    'ladder several of these rounds are played at once.',
    '',
    ...markdownTable(
      ['Family', 'Bracket', 'Rounds'],
      FAMILIES.flatMap((family) => shapeRows(cells, family)),
    ),
    ...lengthAppendix(cells),
    ...optionsAppendix(cells),
  ];
}
