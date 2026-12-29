import { average, cellOf, markdownTable, signed, type Cells, type Result } from './report-whole-data';
import { LENGTH_CLOSING, LENGTH_INTRO } from './report-whole-prose';
import { lengthCellsOf, lengthVerdicts, type Kind, type Verdict } from './report-whole-verdicts';
import { BRACKET_NAMES, BRACKETS, familyOf, type Bracket } from './whole-families';
import { LENGTH_FIELDS, lengthTarget, mainJobOf, type LengthField, type WholeJob } from './whole-jobs';

/** "Would a comparison at equal length change this?": the verdict per pair, and every figure behind it. */

const fieldName = ({ family, count }: LengthField) => `${familyOf(family).name} at ${count}`;

const KIND_NAMES: Record<Kind, string> = {
  level: 'no difference to explain',
  'not-length': 'not about length',
  worth: 'worth comparing at equal length',
  skip: 'longer play doesn’t explain it: skip',
  unchecked: 'no longer version was run',
};

const shortResult: Record<string, string> = { top8: 'top 8', top16: 'top 16', inFinal: 'Final' };

/** A pair's verdicts of one kind, as "field (who is ahead: results)". */
function entries(verdicts: Verdict[]): string {
  const grouped = new Map<string, string[]>();
  for (const { field, winner, result } of verdicts) {
    const key = `${fieldName(field)}, ${BRACKET_NAMES[winner].replace('the ', '')} ahead`;
    grouped.set(key, [...(grouped.get(key) ?? []), shortResult[result.measure]]);
  }
  return [...grouped].map(([key, results]) => `${key} (${results.join(', ')})`).join('; ') || '–';
}

const samePair = (verdict: Verdict, first: Bracket, second: Bracket) =>
  [verdict.winner, verdict.loser].includes(first) && [verdict.winner, verdict.loser].includes(second);

function pairTable(verdicts: Verdict[]): string[] {
  const pairs = BRACKETS.flatMap((first, index) =>
    BRACKETS.slice(index + 1).map((second): [Bracket, Bracket] => [first, second]),
  );
  const rows = pairs.map(([first, second]) => {
    const own = verdicts.filter((verdict) => samePair(verdict, first, second));
    const of = (kind: Kind) => own.filter((verdict) => verdict.kind === kind);
    return [
      `${BRACKET_NAMES[first]} and ${BRACKET_NAMES[second]}`,
      entries(of('worth')),
      entries(of('skip')),
      String(of('not-length').length),
      String(of('level').length),
    ];
  });
  const header = [
    'Pair',
    'Worth comparing at equal length',
    'Longer play doesn’t explain it: skip',
    'Not about length',
    'No difference',
  ];
  return markdownTable(header, rows);
}

/** Whether even the loser's lengthened cell leaves its finalists a game or more short of the winner's. */
const stillShort = ({ winnerGames, longer }: Verdict) =>
  longer !== undefined && winnerGames - longer.games >= 1;

function countLine(verdicts: Verdict[]): string {
  const of = (kind: Kind) => verdicts.filter((verdict) => verdict.kind === kind);
  const skipped = of('skip');
  const unchecked = of('unchecked').length;
  return (
    `Of ${verdicts.length} comparisons: ${of('level').length} show no difference to explain, ` +
    `${of('not-length').length} are not about length (the side ahead plays less than one game more), ` +
    `${of('worth').length} are worth comparing at equal length and ${skipped.length} can be skipped` +
    `${unchecked ? ` (${unchecked} had no longer version)` : ''}. In ${skipped.filter(stillShort).length} of the ` +
    `skipped ones, the longer version still has its finalists play at least a game less than the side ahead.`
  );
}

export function lengthSection(cells: Cells): string[] {
  const verdicts = lengthVerdicts(cells);
  return [
    '',
    '## Would a comparison at equal length change this?',
    '',
    ...LENGTH_INTRO,
    '',
    countLine(verdicts),
    '',
    ...pairTable(verdicts),
    '',
    ...LENGTH_CLOSING,
  ];
}

const lengthened = ({ length }: WholeJob) =>
  length.gamesTarget ? `“Games in all” ${length.gamesTarget}` : `${length.rounds} pooling rounds`;

const figure = (result: Result, { mean, se }: { mean: number; se: number }) =>
  `${signed(mean, result.show)} ± ${result.show(2 * se)}`;

function detailRow(verdict: Verdict): string[] {
  const { field, result, winner, loser, longer } = verdict;
  const about = verdict.kind === 'worth' || verdict.kind === 'skip';
  return [
    fieldName(field),
    shortResult[result.measure],
    BRACKET_NAMES[winner],
    BRACKET_NAMES[loser],
    figure(result, verdict.gap),
    `${verdict.winnerGames.toFixed(1)} / ${verdict.loserGames.toFixed(1)}`,
    about && longer ? `${lengthened(longer.job)}, ${longer.games.toFixed(1)} games` : '–',
    about && longer ? `${figure(result, longer.left)} (${(100 * longer.closed).toFixed(0)}% closed)` : '–',
    KIND_NAMES[verdict.kind],
  ];
}

/** Every longer version run, with the games its finalists reach. */
function reachedRows(cells: Cells, field: LengthField): string[][] {
  return BRACKETS.flatMap((bracket) => {
    const planned = cellOf(cells, mainJobOf({ ...lengthCellsOf(cells, field, 'layered')[0].job, bracket }));
    return lengthCellsOf(cells, field, bracket).map((cell) => [
      fieldName(field),
      String(lengthTarget(field)),
      BRACKET_NAMES[bracket],
      average(planned.columns.finalistGames).toFixed(1),
      lengthened(cell.job),
      average(cell.columns.finalistGames).toFixed(1),
    ]);
  });
}

export function lengthAppendix(cells: Cells): string[] {
  const verdicts = lengthVerdicts(cells).filter((verdict) => verdict.kind !== 'level');
  const header = [
    'Field',
    'Result',
    'Ahead',
    'Behind',
    'Gap ± 2 SE',
    'Finalists’ games',
    'The one behind, lengthened',
    'Gap left',
    'Verdict',
  ];
  return [
    '',
    '### Length check: the longer versions',
    '',
    ...markdownTable(
      ['Field', 'Target', 'Bracket', 'Games as planned', 'Lengthened by', 'Games reached'],
      LENGTH_FIELDS.flatMap((field) => reachedRows(cells, field)),
    ),
    '',
    '### Length check: every gap beyond 2 SE',
    '',
    ...markdownTable(header, verdicts.map(detailRow)),
  ];
}
