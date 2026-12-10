import { readFileSync, writeFileSync } from 'node:fs';
import { estimate, type Estimate } from './pooling-cells';
import { CANDIDATE_LINES, INTRO, MEASURE_LINES } from './report-swiss-tiebreaks-prose';
import { differencesFrom, loadTiebreakCells, valuesOf, type TiebreakCell } from './swiss-tiebreak-cells';
import { SWISS_SYSTEMS } from './swiss-tiebreak-jobs';
import { INVARIANTS, type TiebreakMeasure } from './swiss-tiebreak-measures';
import { realTournamentTables } from './swiss-tiebreak-real';
import { CANDIDATES, type Candidate } from './swiss-tiebreaks';

/** The report of the Swiss tie-break study (`--report <dir> <results.md> [--state <state.json>]`). */

const MODES = ['1v1', '3v3'] as const;
const LEVELS = ['h2h-1v1', 'h2h-team'] as const;
const COUNTS = [12, 17, 23, 31, 37];
const OWN_LEVEL = { '1v1': 'h2h-1v1', '3v3': 'h2h-team' } as const;
const SUMMARY_MEASURES: TiebreakMeasure[] = ['tieAccuracy', 'kept', 'top4', 'top8', 'rankError'];
const OTHERS = CANDIDATES.filter((candidate) => candidate !== 'RS');
const roundsOf = (cell: TiebreakCell) => Number(/r(\d)/.exec(cell.job.system)?.[1]);

type Filter = (cell: TiebreakCell) => boolean;

const signed = (value: number) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(3)}`;
const shownDiff = ({ mean, se }: Estimate) =>
  Number.isNaN(mean) ? '—' : `${signed(mean)} ± ${se.toFixed(3)}`;
const shownMean = ({ mean, se }: Estimate) =>
  Number.isNaN(mean) ? '—' : `${mean.toFixed(3)} ± ${se.toFixed(3)}`;
const header = (first: string, columns: string[]) => [
  `| ${first} | ${columns.join(' | ')} |`,
  `|---|${'---|'.repeat(columns.length)}`,
];

class Pool {
  constructor(private cells: TiebreakCell[]) {}
  where(filter: Filter): TiebreakCell[] {
    return this.cells.filter(filter);
  }
  diff(filter: Filter, candidate: Candidate, measure: TiebreakMeasure): Estimate {
    return estimate(this.where(filter).flatMap((cell) => differencesFrom(cell, candidate, measure, 'RS')));
  }
  mean(filter: Filter, candidate: Candidate, measure: TiebreakMeasure): Estimate {
    return estimate(this.where(filter).flatMap((cell) => valuesOf(cell, candidate, measure)));
  }
}

const main =
  (mode: string, level?: string): Filter =>
  (cell) =>
    cell.job.scenario === 'main' &&
    cell.job.mode === mode &&
    (level === undefined || cell.job.level === level);

/** Better or worse than room share where both levels agree beyond 2 standard errors, else no finding. */
function verdict(pool: Pool, mode: string, candidate: Candidate, measure: TiebreakMeasure): string {
  const signs = LEVELS.map((level) => {
    const { mean, se } = pool.diff(main(mode, level), candidate, measure);
    return Math.abs(mean) > 2 * se ? Math.sign(measure === 'rankError' ? -mean : mean) : 0;
  });
  if (signs[0] !== 0 && signs[0] === signs[1]) return signs[0] > 0 ? '**better**' : '**worse**';
  return 'no finding';
}

function summaryTable(pool: Pool, measure: TiebreakMeasure): string[] {
  const columns = MODES.flatMap((mode) => [...LEVELS.map((level) => `${mode} ${level}`), `${mode} verdict`]);
  const reference = MODES.flatMap((mode) => [
    ...LEVELS.map((level) => shownMean(pool.mean(main(mode, level), 'RS', measure))),
    '',
  ]);
  const rows = OTHERS.map((candidate) => {
    const cells = MODES.flatMap((mode) => [
      ...LEVELS.map((level) => shownDiff(pool.diff(main(mode, level), candidate, measure))),
      verdict(pool, mode, candidate, measure),
    ]);
    return `| ${candidate} − RS | ${cells.join(' | ')} |`;
  });
  return [
    `#### ${measure}`,
    '',
    ...header('candidate', columns),
    `| RS (mean) | ${reference.join(' | ')} |`,
    ...rows,
    '',
  ];
}

function levelPairLines(pool: Pool): string[] {
  return MODES.map((mode) => {
    const cells = pool.where(main(mode));
    const pairs = cells.flatMap((cell) => cell.levelPairs);
    const share = pairs.filter((count) => count > 0).length / pairs.length;
    return `- ${mode}: ${(100 * share).toFixed(1)}% of runs have a pair level on points; ${estimate(pairs).mean.toFixed(1)} level pairs a run on average.`;
  });
}

function summary(pool: Pool): string[] {
  const cells = pool.where(main('1v1', 'h2h-1v1')).length;
  return [
    '## Summary: each candidate against room share',
    '',
    `Scenario \`main\`, pooled over the counts 12, 17, 23, 31, 37 and the Swiss of 3 to 7 rounds: each figure pools ${cells} cells (one mode, one level). Verdict: both levels agree beyond 2 SE.`,
    '',
    ...levelPairLines(pool),
    '',
    ...SUMMARY_MEASURES.flatMap((measure) => summaryTable(pool, measure)),
  ];
}

/** Per mode, a candidate's difference from room share in one measure, by a split (rounds or counts), both levels pooled. */
function splitTable(
  pool: Pool,
  measure: TiebreakMeasure,
  split: { name: string; keys: number[]; of: (cell: TiebreakCell) => number },
): string[] {
  return MODES.flatMap((mode) => {
    const filter = (key: number) => (cell: TiebreakCell) => main(mode)(cell) && split.of(cell) === key;
    const count = pool.where(filter(split.keys[0])).length;
    const rows = OTHERS.map(
      (candidate) =>
        `| ${candidate} − RS | ${split.keys.map((key) => shownDiff(pool.diff(filter(key), candidate, measure))).join(' | ')} |`,
    );
    return [
      `#### ${mode}, ${measure} (${count} cells a column: both levels × the other split)`,
      '',
      ...header(
        'candidate',
        split.keys.map((key) => `${split.name} ${key}`),
      ),
      ...rows,
      '',
    ];
  });
}

const ROUNDS_SPLIT = { name: 'rounds', keys: SWISS_SYSTEMS.map((_, index) => index + 3), of: roundsOf };
const COUNTS_SPLIT = { name: 'count', keys: COUNTS, of: (cell: TiebreakCell) => cell.job.count };

function ownLevelTable(pool: Pool): string[] {
  const columns = MODES.flatMap((mode) => ROUNDS_SPLIT.keys.map((rounds) => `${mode} r${rounds}`));
  const rows = CANDIDATES.map((candidate) => {
    const cells = MODES.flatMap((mode) =>
      ROUNDS_SPLIT.keys.map((rounds) => {
        const { mean } = pool.mean(
          (cell) => main(mode)(cell) && roundsOf(cell) === rounds,
          candidate,
          'ownLevel',
        );
        return Number.isNaN(mean) ? '—' : `${(100 * mean).toFixed(1)}%`;
      }),
    );
    return `| ${candidate} | ${cells.join(' | ')} |`;
  });
  return [
    "## How often a candidate's own key leaves a level pair level",
    '',
    'Of the pairs level on points, the share whose candidate value is equal too (then room share decides). Scenario `main`, both levels and all counts pooled (10 cells a column).',
    '',
    ...header('candidate', columns),
    ...rows,
    '',
  ];
}

function sensitivity(pool: Pool): string[] {
  const at =
    (mode: (typeof MODES)[number], scenario: string): Filter =>
    (cell) =>
      cell.job.mode === mode &&
      cell.job.count === 23 &&
      cell.job.level === OWN_LEVEL[mode] &&
      cell.job.scenario === scenario;
  const columns = MODES.flatMap((mode) => [`${mode} main`, `${mode} absent0`]);
  const table = (measure: TiebreakMeasure) => [
    `#### ${measure}`,
    '',
    ...header('candidate', columns),
    ...OTHERS.map((candidate) => {
      const cells = MODES.flatMap((mode) =>
        ['main', 'absent0'].map((scenario) => shownDiff(pool.diff(at(mode, scenario), candidate, measure))),
      );
      return `| ${candidate} − RS | ${cells.join(' | ')} |`;
    }),
    '',
  ];
  return [
    '## Sensitivity: no absentees (`absent0`) beside `main`',
    '',
    'Count 23, each mode at its own level (1v1 `h2h-1v1`, 3v3 `h2h-team`), the 5 Swiss lengths pooled: 5 cells a column. Without absentees there are no walkovers, so only byes are unplayed rounds.',
    '',
    ...table('tieAccuracy'),
    ...table('kept'),
  ];
}

function runSize(cells: TiebreakCell[]): string[] {
  const runs = cells.reduce((sum, cell) => sum + cell.runs, 0);
  const hours = cells.reduce((sum, cell) => sum + cell.seconds, 0) / 3600;
  const breaches = INVARIANTS.map(
    (name) => `${name} ${cells.reduce((sum, cell) => sum + cell.invariants[name], 0)}`,
  );
  return [
    '## Invariants, size and time',
    '',
    `- Invariant breaches over all cells: ${breaches.join(', ')}.`,
    `- ${cells.length} cells, ${runs} runs (${Math.min(...cells.map((cell) => cell.runs))} to ${Math.max(...cells.map((cell) => cell.runs))} a cell); ${hours.toFixed(2)} hours of process time.`,
    '',
  ];
}

function realSection(statePath: string | undefined): string[] {
  if (!statePath)
    return ['## The real tournament', '', 'Not included: run `--report` with `--state <state.json>`.', ''];
  const { lines, failures } = realTournamentTables(JSON.parse(readFileSync(statePath, 'utf8')) as unknown);
  const status = failures.length
    ? `The audit's findings that fail: ${failures.join('; ')}.`
    : "The audit's findings with the agreed point all hold (`--check`).";
  return ['## The real tournament (1795369383748)', '', status, '', ...lines];
}

export function writeTiebreakReport(dir: string, out: string, statePath?: string): void {
  const cells = [...loadTiebreakCells(dir).values()];
  const pool = new Pool(cells);
  const lines = [
    ...INTRO,
    ...CANDIDATE_LINES,
    ...MEASURE_LINES,
    ...summary(pool),
    '## By Swiss length (rounds 3 to 7)',
    '',
    ...splitTable(pool, 'tieAccuracy', ROUNDS_SPLIT),
    ...splitTable(pool, 'kept', ROUNDS_SPLIT),
    '## By count (12, 17, 23, 31, 37)',
    '',
    'Odd counts have a bye every round, so the unplayed-round handling shows there.',
    '',
    ...splitTable(pool, 'tieAccuracy', COUNTS_SPLIT),
    ...splitTable(pool, 'kept', COUNTS_SPLIT),
    ...ownLevelTable(pool),
    ...sensitivity(pool),
    ...realSection(statePath),
    ...runSize(cells),
  ];
  writeFileSync(out, `${lines.join('\n')}\n`);
  console.log(`${out}: ${cells.length} cells`);
}
