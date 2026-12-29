import {
  onlyHere,
  poolingsIn,
  RESULT_WORDS,
  unitsOf,
  verdictOf,
  verdictWords,
  type Field,
  type Pairing,
  type Row,
  type Side,
} from './report-equal-data';
import { outText, shareOut, shareText, takesFew } from './report-exits';
import { infoCriteria } from './report-equal-tables';
import { average, markdownTable, resultsOf, signed, valueOf, type Result } from './report-whole-data';
import { criterionValue, type Criterion } from './report-whole-info-measures';
import type { Family } from './whole-families';

/** The tables that sum the fields up: who is ahead at each length, at what cost, and the ladder cut short. */

const rangeOf = (values: number[], start: number, end: number) =>
  Array.from({ length: end - start + 1 }, (_, index) => start + index).filter((each) =>
    values.includes(each),
  );

function shortVerdict(field: Field, row: Row): string {
  const { ahead, ladderOn, layeredOn } = verdictOf(row, field.family);
  const on = (results: Result[]) => results.map(({ measure }) => RESULT_WORDS[measure].slice(4)).join(', ');
  const chance = onlyHere(field, row) ? '; may be chance' : '';
  const short = row.layered.rounds < row.total ? ' †' : '';
  const few = takesFew(row.ladder.job.count, row.ladder.size) ? ' ‡' : '';
  const marks = `${short}${few}`;
  if (ahead === 'level') return `level${marks}`;
  if (ahead === 'ladder') return `ladder (${on(ladderOn)}${chance})${marks}`;
  if (ahead === 'layered') return `layered (${on(layeredOn)}${chance})${marks}`;
  return `no pick (ladder ${on(ladderOn)}; layered ${on(layeredOn)}${chance})${marks}`;
}

/** One line per mode, count and pooling, with a column per total length. */
export function lengthGrid(fields: Field[], cell: (field: Field, row: Row) => string): string[] {
  const totals = rangeOf(
    fields.flatMap(({ rows }) => rows.map(({ total }) => total)),
    1,
    99,
  );
  const header = [
    'Mode',
    'Registered',
    'Pooling rounds',
    ...totals.map((total) => `${total} rounds in total`),
  ];
  const lines = fields.flatMap((field) =>
    poolingsIn(field.rows).map((pooling) => [
      field.family.name,
      `${field.count}`,
      `${pooling}`,
      ...totals.map((total) => {
        const row = field.rows.find((each) => each.pooling === pooling && each.total === total);
        return row ? cell(field, row) : '–';
      }),
    ]),
  );
  return ['', ...markdownTable(header, lines)];
}

/** Who is ahead at every total length. */
export const overviewTable = (fields: Field[]) => lengthGrid(fields, shortVerdict);

const COSTS = ['Pairs of', 'Games a finalist', 'play fewer than 5 games', 'fewest games'];

const costCriteria = (family: Family) =>
  COSTS.map((words) => infoCriteria(family).find(({ name }) => name.includes(words)) as Criterion);

const valueAt = (side: Side, { measure }: Criterion) =>
  average(side.cells.map((cell) => criterionValue(cell, measure)));

type Value = (side: Side) => number;

/** Both brackets' average over the rows, and the smallest and largest difference. */
function costCell(rows: Row[], value: Value, show: (value: number) => string): string {
  const ladder = rows.map((row) => value(row.ladder));
  const layered = rows.map((row) => value(row.layered));
  const gaps = ladder.map((each, index) => each - layered[index]);
  const gap = (each: number) => signed(each, show);
  const both = `ladder ${show(average(ladder))} / layered ${show(average(layered))}`;
  return `${both} (${gap(Math.min(...gaps))} to ${gap(Math.max(...gaps))})`;
}

export const aheadRows = (field: Field, bracket: 'ladder' | 'layered', pooling: number) =>
  field.rows.filter(
    (row) =>
      row.pooling === pooling && verdictOf(row, field.family).ahead === bracket && !onlyHere(field, row),
  );

function lengthsAhead(rows: Row[], all: Row[]): string {
  const shorter = rows.filter((row) => row.layered.rounds < row.total).length;
  const note = shorter ? ` (${shorter} against a shorter layered bracket)` : '';
  return `${rows.length} of ${all.length}${note}`;
}

function costLine(family: Family, own: Field[], bracket: 'ladder' | 'layered', pooling: number): string[][] {
  const rows = own.flatMap((field) => aheadRows(field, bracket, pooling));
  if (!rows.length) return [];
  const all = own.flatMap((field) => field.rows).filter((row) => row.pooling === pooling);
  const name = bracket === 'ladder' ? 'the ladder' : 'the layered bracket';
  const size = costCell(
    rows,
    (side) => side.size,
    (value) => value.toFixed(0),
  );
  const out = costCell(rows, ({ job, size }) => shareOut(job.count, size), shareText);
  const costs = costCriteria(family).map((criterion) =>
    costCell(rows, (side) => valueAt(side, criterion), criterion.show),
  );
  return [[family.name, name, `${pooling}`, lengthsAhead(rows, all), size, out, ...costs]];
}

/** What the bracket that is ahead takes for it, per mode and pooling, over the lengths where it is ahead. */
export function costTable(families: Family[], fields: Field[]): string[] {
  const header = [
    'Mode',
    'Bracket that is ahead',
    'Pooling rounds',
    'At how many of the lengths played it is ahead, all counts together',
    'Players or teams in the bracket',
    'Share of those expected to play who go out at the pooling',
    'Pairs that meet again in the bracket',
    'Games a finalist plays in all',
    'Share playing fewer than 5 games',
    'Fewest games anyone plays',
  ];
  const lines = families.flatMap((family) => {
    const own = fields.filter((field) => field.family === family);
    const poolings = poolingsIn(own.flatMap((field) => field.rows));
    return (['ladder', 'layered'] as const).flatMap((bracket) =>
      poolings.flatMap((pooling) => costLine(family, own, bracket, pooling)),
    );
  });
  return ['', ...markdownTable(header, lines)];
}

const CUT_TO = 12;

type Ladder = Pairing & { total: number };

/** Today's ladder after one pooling, and every shorter one, each against today's layered bracket. */
export function cutLadders(field: Field, pooling: number): Ladder[] {
  const today = field.today.find((each) => each.pooling === pooling) as Field['today'][number];
  const shorter = field.rows
    .filter((row) => row.pooling === pooling && row.total < today.ladder.rounds)
    .map(({ ladder, total }) => ({ total, ladder, layered: today.layered }));
  return [...shorter, { total: today.ladder.rounds, ladder: today.ladder, layered: today.layered }];
}

/** The shortest of the ladders from which every longer one, today's too, is still ahead of today's layered bracket. */
function shortestAhead(field: Field, ladders: Ladder[]): Ladder | undefined {
  const behind = ladders.map((each) => verdictOf(each, field.family).ahead !== 'ladder').lastIndexOf(true);
  return ladders[behind + 1];
}

const sideOut = ({ job, size }: Side) => outText(job.count, size);

function cutRow(field: Field, label: string[], pairing: Pairing, words: string): string[] {
  const results = resultsOf('solo').map((result) => {
    const shown = resultsOf(field.family.key).includes(result);
    const figure = (side: Side) => result.show(valueOf(side.cells, result.measure));
    return shown ? `${figure(pairing.ladder)} / ${figure(pairing.layered)}` : 'as the top 8';
  });
  const out = `${sideOut(pairing.ladder)} / ${sideOut(pairing.layered)}`;
  return [...label, words, out, ...results, verdictWords(verdictOf(pairing, field.family))];
}

function cutRows(field: Field, pooling: number): string[][] {
  const ladders = cutLadders(field, pooling);
  const today = ladders[ladders.length - 1];
  const cut = ladders.filter(({ total }) => total <= CUT_TO).pop() as Ladder;
  const shortest = shortestAhead(field, ladders);
  const label = [`${field.family.name}, ${field.count} registered`, `${pooling}`];
  const layered = `against the layered bracket’s ${today.layered.rounds}`;
  const mark = (each: Ladder) => {
    if (each !== shortest) return '';
    return each === today ? ': no shorter one played is still ahead' : ': the shortest still ahead';
  };
  const row = (each: Ladder, words: string) => cutRow(field, label, each, `${words} ${layered}${mark(each)}`);
  const already = today.total <= CUT_TO ? ', already 12 or fewer,' : ',';
  const rows = [row(today, `today’s ${today.total} rounds${already}`)];
  if (cut !== today) rows.push(row(cut, `cut to ${cut.total} rounds,`));
  if (shortest && shortest !== today && shortest !== cut) {
    rows.push(row(shortest, `cut to ${shortest.total} rounds,`));
  }
  return rows;
}

export function cutTable(fields: Field[]): string[] {
  const header = [
    'Mode and count',
    'Pooling rounds',
    'The ladder shown (rounds in total) against today’s layered bracket',
    'Out at the pooling, of those expected to play: that ladder / today’s layered bracket',
    'Of the 8 strongest, how many finish in the top 8: that ladder / today’s layered bracket',
    'Of the 16 strongest, how many finish in the top 16: that ladder / today’s layered bracket',
    'Final places held by those who deserve them: that ladder / today’s layered bracket',
    'Which is ahead, and on what',
  ];
  const lines = fields.flatMap((field) => poolingsIn(field.rows).flatMap((p) => cutRows(field, p)));
  return ['', ...markdownTable(header, lines)];
}

/** How many results a share is clearly ahead on, then its figures: what "the better share" is picked by. */
const better = (family: Family, four: Side, five: Side) => {
  const { ladderOn, layeredOn, gaps } = verdictOf({ ladder: four, layered: five }, family);
  const sum = gaps.reduce(
    (total, { result, gap }) => total + gap.mean * (result.measure === 'inFinal' ? 8 : 1),
    0,
  );
  const lead = ladderOn.length - layeredOn.length || sum;
  const names = (results: Result[]) => results.map(({ measure }) => RESULT_WORDS[measure]).join(' and ');
  const words = [
    ladderOn.length ? `4 pooling rounds, on ${names(ladderOn)}` : '',
    layeredOn.length ? `5 pooling rounds, on ${names(layeredOn)}` : '',
  ].filter(Boolean);
  return { side: lead > 0 ? four : five, words: words.join('; ') || 'no clear difference' };
};

export interface ShareChoice {
  field: Field;
  total: number;
  ladder: ReturnType<typeof better>;
  layered: ReturnType<typeof better>;
  four: Row;
  five: Row;
}

export function shareChoices(field: Field): ShareChoice[] {
  return field.rows
    .filter((row) => row.pooling === 4)
    .flatMap((four) => {
      const five = field.rows.find((row) => row.pooling === 5 && row.total === four.total);
      if (!five) return [];
      const ladder = better(field.family, four.ladder, five.ladder);
      const layered = better(field.family, four.layered, five.layered);
      return [{ field, total: four.total, ladder, layered, four, five }];
    });
}

export function shareTable(family: Family, fields: Field[]): string[] {
  const header = [
    'Registered',
    'Rounds in total',
    'The ladder does better with',
    'The layered bracket does better with',
    'Ahead with 5 pooling rounds for both',
    'Ahead with 4 pooling rounds for both',
    'Ahead when each bracket gets the number of pooling rounds that suits it better',
  ];
  const lines = fields
    .filter((field) => field.family === family)
    .flatMap(shareChoices)
    .map(({ field, total, ladder, layered, four, five }) => [
      `${field.count} ${unitsOf(family)}`,
      `${total}`,
      ladder.words,
      layered.words,
      verdictWords(verdictOf(five, family)),
      verdictWords(verdictOf(four, family)),
      verdictWords(verdictOf({ ladder: ladder.side, layered: layered.side }, family)),
    ]);
  return ['', ...markdownTable(header, lines)];
}
