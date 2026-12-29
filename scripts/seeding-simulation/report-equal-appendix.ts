import { poolingsIn, unitsOf, type Field, type Pairing, type Side } from './report-equal-data';
import { cutLadders, shareChoices } from './report-equal-summaries';
import { infoTable } from './report-equal-tables';
import { METHOD } from './report-equal-prose';
import { gapOf, markdownTable, resultsOf, signed, type Result } from './report-whole-data';
import type { Family } from './whole-families';

/** Every difference with its error, what was typed, the room shapes and the figures with 4 pooling rounds. */

function difference(one: Side, other: Side, result: Result): string {
  const { mean, se, real } = gapOf(one.cells, other.cells, result.measure);
  const percent = result.measure === 'inFinal';
  const show = (value: number) => (percent ? `${(100 * value).toFixed(1)}%` : value.toFixed(2));
  const text = `${signed(mean, show)} ± ${show(2 * se)}`;
  return real ? `**${text}**` : text;
}

const RESULT_HEADS: Record<string, string> = {
  top8: 'Right top 8',
  top16: 'Right top 16',
  inFinal: 'Final places deserved',
};

const resultHeads = (family: Family) => resultsOf(family.key).map(({ measure }) => RESULT_HEADS[measure]);

const differences = (family: Family, one: Side, other: Side) =>
  resultsOf(family.key).map((result) => difference(one, other, result));

const gapRow = (family: Family, words: string[], { ladder, layered }: Pairing) => [
  ...words,
  ...differences(family, ladder, layered),
];

function differenceTable(family: Family, fields: Field[]): string[] {
  const header = ['Registered', 'Rounds in total', 'Pooling rounds', ...resultHeads(family)];
  const lines = fields.flatMap((field) => [
    ...field.today.map((today) =>
      gapRow(
        family,
        [`${field.count}`, `today: ${today.ladder.rounds} / ${today.layered.rounds}`, `${today.pooling}`],
        today,
      ),
    ),
    ...field.rows.map((row) => gapRow(family, [`${field.count}`, `${row.total}`, `${row.pooling}`], row)),
  ]);
  return [
    '',
    `### ${family.name}: the ladder minus the layered bracket`,
    '',
    ...markdownTable(header, lines),
  ];
}

function cutDifferences(family: Family, fields: Field[]): string[] {
  const header = ['Registered', 'Pooling rounds', 'Ladder’s rounds in total', ...resultHeads(family)];
  const lines = fields.flatMap((field) =>
    poolingsIn(field.rows).flatMap((pooling) =>
      cutLadders(field, pooling).map((each) =>
        gapRow(family, [`${field.count}`, `${pooling}`, `${each.total}`], each),
      ),
    ),
  );
  return [
    '',
    `### ${family.name}: the ladder at each length minus today’s layered bracket`,
    '',
    ...markdownTable(header, lines),
  ];
}

function shareDifferences(family: Family, fields: Field[]): string[] {
  const header = ['Registered', 'Rounds in total', 'Bracket', ...resultHeads(family)];
  const lines = fields
    .flatMap(shareChoices)
    .flatMap(({ field, total, four, five }) =>
      (['ladder', 'layered'] as const).map((bracket) => [
        `${field.count}`,
        `${total}`,
        bracket === 'ladder' ? 'the ladder' : 'the layered bracket',
        ...differences(family, four[bracket], five[bracket]),
      ]),
    );
  return [
    '',
    `### ${family.name}: 4 pooling rounds minus 5, at the same total`,
    '',
    ...markdownTable(header, lines),
  ];
}

function typedWords({ job, size }: Side): string {
  const { bracketRounds, inBracket } = job.length;
  if (!bracketRounds && !inBracket) return `nothing (the app’s own plan, ${size} in it)`;
  const number = inBracket ? `, number in the bracket ${inBracket}` : ` (${size} in it)`;
  return `Bracket rounds ${bracketRounds}${number}`;
}

function typedTable(family: Family, fields: Field[]): string[] {
  const header = [
    'Registered',
    'Rounds in total',
    'Pooling rounds',
    'Typed for the ladder',
    'Typed for the layered bracket',
  ];
  const lines = fields.flatMap((field) =>
    field.rows.map((row) => [
      `${field.count}`,
      `${row.total}`,
      `${row.pooling}`,
      typedWords(row.ladder),
      typedWords(row.layered),
    ]),
  );
  return ['', `### ${family.name}`, '', ...markdownTable(header, lines)];
}

/** A bracket's rounds in the first run, each as its rooms: "4+4+4" is three rooms of four. */
const shapeWords = ({ cells }: Side) =>
  cells[0].shape.bracket
    .map(({ rooms, games }) => `${rooms.join('+')}${games > 1 ? ` (${games} games)` : ''}`)
    .join(' · ');

function shapeTable(fields: Field[]): string[] {
  const header = [
    'Mode',
    'Rounds in total',
    'Pooling rounds',
    'Ladder, round by round',
    'Layered bracket, round by round',
  ];
  const lines = fields
    .filter((field) => field.count === 37)
    .flatMap((field) =>
      field.rows.map((row) => [
        field.family.name,
        `${row.total}`,
        `${row.pooling}`,
        shapeWords(row.ladder),
        shapeWords(row.layered),
      ]),
    );
  return ['', ...markdownTable(header, lines)];
}

/** For rooms of three or more: the information table after 4 pooling rounds. */
function fourRoundInfo(fields: Field[]): string[] {
  return fields
    .filter((field) => poolingsIn(field.rows).includes(4))
    .flatMap((field) => [
      '',
      `### ${field.family.name}, ${field.count} ${unitsOf(field.family)} registered, 4 pooling rounds`,
      ...infoTable(field, 4),
    ]);
}

export function appendix(families: Family[], fields: Field[]): string[] {
  const of = (family: Family) => fields.filter((field) => field.family === family);
  const rooms = families.filter((family) => !family.margin);
  return [
    '',
    '## Appendix',
    '',
    '## Every difference ± 2 standard errors',
    '',
    'Run by run on the same field, the first bracket minus the second, **bold** where it is beyond 2 standard errors at',
    'both levels of predictability (head to head has one level).',
    ...families.flatMap((family) => differenceTable(family, of(family))),
    ...families.flatMap((family) => cutDifferences(family, of(family))),
    ...rooms.flatMap((family) => shareDifferences(family, of(family))),
    '',
    '## What was typed in Setup',
    ...families.flatMap((family) => typedTable(family, of(family))),
    '',
    '## Room shapes at 37 registered',
    '',
    'Each round as its rooms, the units in each room joined with “+”, the rounds in order. The last is the Final.',
    ...shapeTable(fields),
    '',
    '## For information with 4 pooling rounds',
    ...fourRoundInfo(fields),
    '',
    '## Method',
    '',
    ...METHOD,
  ];
}
