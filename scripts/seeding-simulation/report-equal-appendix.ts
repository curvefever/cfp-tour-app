import { isOwn, poolingsIn, unitsOf, type Field, type Pairing, type Side } from './report-equal-data';
import { cutLadders, shareChoices } from './report-equal-summaries';
import { COLUMN_WORDS, infoTable } from './report-equal-tables';
import { METHOD } from './report-equal-prose';
import { gapOf, markdownTable, resultsOf, signed, type Result } from './report-whole-data';
import type { Family } from './whole-families';

/** Every difference with its error, what was typed, the room shapes and the figures with 4 pooling rounds. */

function gapText(one: Side, other: Side, result: Result) {
  const { mean, se, real } = gapOf(one.cells, other.cells, result.measure);
  const percent = result.measure === 'inFinal';
  const show = (value: number) => (percent ? `${(100 * value).toFixed(1)}%` : value.toFixed(2));
  return { text: `${signed(mean, show)} ± ${show(2 * se)}`, real };
}

function difference(one: Side, other: Side, result: Result): string {
  const { text, real } = gapText(one, other, result);
  return real ? `**${text}**` : text;
}

/** The difference over both levels of predictability, then each level's on its own. */
function byLevel(one: Side, other: Side, result: Result): string {
  const both = difference(one, other, result);
  if (one.cells.length < 2) return both;
  const at = (side: Side, level: number) => ({ ...side, cells: [side.cells[level]] });
  const each = one.cells.map((_, level) => gapText(at(one, level), at(other, level), result).text);
  return `${both} (${each.join(', ')})`;
}

const resultHeads = (family: Family, what: string) =>
  resultsOf(family.key).map(
    ({ measure }) => `${COLUMN_WORDS[measure](unitsOf(family))}: difference, ${what}`,
  );

const differences = (family: Family, one: Side, other: Side) =>
  resultsOf(family.key).map((result) => difference(one, other, result));

const gapRow = (family: Family, words: string[], { ladder, layered }: Pairing) => [
  ...words,
  ...differences(family, ladder, layered),
];

const shorterMark = ({ total, layered }: Field['rows'][number]) => (layered.rounds < total ? ' †' : '');

function differenceTable(family: Family, fields: Field[]): string[] {
  const results = resultHeads(family, 'ladder minus layered bracket');
  const header = ['Registered', 'Rounds in total', 'Pooling rounds', ...results];
  const lines = fields.flatMap((field) => [
    ...field.today.map((today) =>
      gapRow(
        family,
        [
          `${field.count}`,
          `today: ladder ${today.ladder.rounds}, layered bracket ${today.layered.rounds}`,
          `${today.pooling}`,
        ],
        today,
      ),
    ),
    ...field.rows.map((row) =>
      gapRow(family, [`${field.count}`, `${row.total}${shorterMark(row)}`, `${row.pooling}`], row),
    ),
  ]);
  return [
    '',
    `### ${family.name}: the ladder minus the layered bracket`,
    '',
    ...markdownTable(header, lines),
  ];
}

/** Each layered bracket a typed number gives after one pooling, once. */
function typedBrackets(field: Field, pooling: number): Side[] {
  const typed = field.rows
    .filter((row) => row.pooling === pooling && !isOwn(row.layered))
    .map(({ layered }) => [`${layered.size} ${layered.rounds}`, layered] as const);
  return [...new Map(typed).values()];
}

function typedRows(family: Family, field: Field): string[][] {
  return field.today.flatMap(({ pooling, layered: own }) =>
    typedBrackets(field, pooling).map((typed) => [
      `${field.count}`,
      `${pooling}`,
      `${typed.size}`,
      `${typed.rounds}`,
      `${own.size}`,
      `${own.rounds}`,
      ...resultsOf(family.key).map((result) => byLevel(typed, own, result)),
    ]),
  );
}

function typedDifferences(family: Family, fields: Field[]): string[] {
  const units = unitsOf(family);
  const header = [
    'Registered',
    'Pooling rounds',
    `Typed layered bracket: ${units} in it`,
    'Typed layered bracket: rounds in total',
    `The app’s own layered bracket: ${units} in it`,
    'The app’s own layered bracket: rounds in total',
    ...resultHeads(family, 'typed layered bracket minus the app’s own'),
  ];
  const lines = fields.flatMap((field) => typedRows(family, field));
  return [
    '',
    `### ${family.name}: each typed layered bracket minus the app’s own, after the same pooling`,
    '',
    ...markdownTable(header, lines),
  ];
}

function cutDifferences(family: Family, fields: Field[]): string[] {
  const results = resultHeads(family, 'ladder minus layered bracket');
  const header = ['Registered', 'Pooling rounds', 'Ladder’s rounds in total', ...results];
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
  const results = resultHeads(family, '4 pooling rounds minus 5');
  const header = ['Registered', 'Rounds in total', 'Bracket', ...results];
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
    'both levels of predictability (head to head has one level). † marks a length where the layered bracket has no',
    'bracket that long and plays a shorter one.',
    ...families.flatMap((family) => differenceTable(family, of(family))),
    '',
    'In the next tables the figures in brackets are each level of predictability on its own: FFA-like first, then',
    'team-like.',
    ...families.flatMap((family) => typedDifferences(family, of(family))),
    ...families.flatMap((family) => cutDifferences(family, of(family))),
    ...rooms.flatMap((family) => shareDifferences(family, of(family))),
    '',
    '## What was typed in Setup',
    ...families.flatMap((family) => typedTable(family, of(family))),
    '',
    '## Room shapes at 37 registered',
    '',
    'Each round as its rooms, the players or teams in each room joined with “+”, the rounds in order. The last is the',
    'Final.',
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
