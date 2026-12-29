import {
  onlyHere,
  unitOf,
  unitsOf,
  verdictOf,
  verdictWords,
  type Field,
  type Pairing,
  type Row,
  type Side,
} from './report-equal-data';
import { inAndOutText } from './report-exits';
import { average, markdownTable, resultsOf, valueOf, type Result } from './report-whole-data';
import { compared, criterionValue, type Criterion } from './report-whole-info-measures';
import type { Family } from './whole-families';

/** A field's two tables: the results that decide, and the criteria that are for information. */

export const COLUMN_WORDS: Record<string, (units: string) => string> = {
  top8: (units) => `Of the 8 strongest ${units}, how many finish in the top 8`,
  top16: (units) => `Of the 16 strongest ${units}, how many finish in the top 16`,
  inFinal: (units) => `Final places held by the ${units} that deserve them`,
};

function header(family: Family): string[] {
  const units = unitsOf(family);
  const results = resultsOf(family.key).flatMap(({ measure }) => [
    `${COLUMN_WORDS[measure](units)}: ladder`,
    `${COLUMN_WORDS[measure](units)}: layered bracket`,
  ]);
  const inBracket = units[0].toUpperCase() + units.slice(1);
  return [
    'Rounds in total',
    'Pooling rounds among them',
    `${inBracket} in the ladder’s bracket, and out at the pooling, of those expected to play`,
    `${inBracket} in the layered bracket, and out at the pooling, of those expected to play`,
    ...results,
    'Which bracket is ahead, and on what',
  ];
}

const sideInAndOut = ({ job, size }: Side) => inAndOutText(job.count, size);

/** Both brackets' figures of one result, the higher one bold where the difference is beyond chance. */
function figures(pairing: Pairing, family: Family, result: Result): string[] {
  const gap = verdictOf(pairing, family).gaps.find((each) => each.result === result);
  const sign = gap?.gap.real ?? 0;
  const show = (side: Side, wins: boolean) => {
    const figure = result.show(valueOf(side.cells, result.measure));
    return wins ? `**${figure}**` : figure;
  };
  return [show(pairing.ladder, sign === 1), show(pairing.layered, sign === -1)];
}

function cellsOfRow(field: Field, row: Pairing, words: string[]): string[] {
  const { family } = field;
  return [...words, ...resultsOf(family.key).flatMap((result) => figures(row, family, result))];
}

function todayRow(field: Field, today: Field['today'][number]): string[] {
  const { pooling, ladder, layered } = today;
  const words = [
    `today: ladder ${ladder.rounds}, layered bracket ${layered.rounds}`,
    `${pooling}`,
    sideInAndOut(ladder),
    sideInAndOut(layered),
  ];
  return [...cellsOfRow(field, today, words), verdictWords(verdictOf(today, field.family))];
}

function lengthRow(field: Field, row: Row): string[] {
  const { total, pooling, ladder, layered } = row;
  const short = layered.rounds < total ? `, its longest: ${layered.rounds} rounds in all` : '';
  const words = [`${total}`, `${pooling}`, sideInAndOut(ladder), `${sideInAndOut(layered)}${short}`];
  const chance = onlyHere(field, row) ? ' (at this length only: may be chance)' : '';
  return [...cellsOfRow(field, row, words), `${verdictWords(verdictOf(row, field.family))}${chance}`];
}

const byLength = (rows: Row[]) =>
  [...rows].sort((first, second) => first.total - second.total || first.pooling - second.pooling);

const pooledNote = (field: Field): string[] => {
  const few = field.rows.some(({ ladder, layered }) => Math.min(ladder.size, layered.size) < 16);
  if (!few) return [];
  return [
    '',
    `Where a bracket holds fewer than 16 ${unitsOf(field.family)}, the places below it, up to the 16th, come from the`,
    'pooling.',
  ];
};

export function mainTable(field: Field): string[] {
  const rows = [
    ...field.today.map((today) => todayRow(field, today)),
    ...byLength(field.rows).map((row) => lengthRow(field, row)),
  ];
  return ['', ...markdownTable(header(field.family), rows), ...pooledNote(field)];
}

const percent = (value: number) => `${(100 * value).toFixed(1)}%`;
const two = (value: number) => value.toFixed(2);
const one = (value: number) => value.toFixed(1);

export function infoCriteria(family: Family): Criterion[] {
  const unit = unitOf(family);
  const units = unitsOf(family);
  return [
    {
      name: `How often the strongest ${unit} wins (% of tournaments; higher is better)`,
      measure: 'win',
      show: percent,
    },
    {
      name: `Of the 3 strongest, how many finish in the top 3 (higher is better)`,
      measure: 'top3',
      show: two,
    },
    {
      name: 'How many places the 8 strongest finish from where they belong, on average (lower is better)',
      measure: 'placesOff',
      show: two,
    },
    {
      name: 'Of the 3 strongest, how many finish below 8th (lower is better)',
      measure: 'best3Below8',
      show: two,
    },
    {
      name: 'Of the late arrivals among the 16 strongest, how many finish in the top 16 (%; higher is better)',
      measure: 'late',
      show: percent,
    },
    {
      name: `${units[0].toUpperCase()}${units.slice(1)} that play fewer than 5 games (% of those who came; lower is better)`,
      measure: 'underFive',
      show: percent,
    },
    { name: `The fewest games a ${unit} plays (higher is better)`, measure: 'fewestGames', show: one },
    {
      name: `Pairs of ${units} that meet again in the bracket (lower is better)`,
      measure: 'repeats',
      show: one,
    },
    {
      name: `How often the strongest ${unit} is out before the last two rounds (%; lower is better)`,
      measure: 'bestEarlyOut',
      show: percent,
    },
    { name: 'Games a finalist plays in all', measure: 'finalistGames', show: one },
  ];
}

const valueAt = (side: Side, { measure }: Criterion) =>
  average(side.cells.map((cell) => criterionValue(cell, measure)));

function infoCell({ ladder, layered }: Pairing, criterion: Criterion): string {
  const text = `ladder ${criterion.show(valueAt(ladder, criterion))} / layered ${criterion.show(valueAt(layered, criterion))}`;
  return compared(ladder.cells, layered.cells, criterion.measure).big ? `**${text}**` : text;
}

/** One row per criterion, one column per total length, after one pooling. */
export function infoTable(field: Field, pooling: number): string[] {
  const rows = byLength(field.rows).filter((row) => row.pooling === pooling);
  const head = ['For information', ...rows.map(({ total }) => `${total} rounds in total`)];
  const takes = [
    'Rounds the layered bracket takes in all',
    ...rows.map(({ layered }) => `${layered.rounds}`),
  ];
  const criteria = infoCriteria(field.family).map((criterion) => [
    criterion.name,
    ...rows.map((row) => infoCell(row, criterion)),
  ]);
  const short = rows.some(({ total, layered }) => layered.rounds < total);
  return ['', ...markdownTable(head, short ? [takes, ...criteria] : criteria)];
}
