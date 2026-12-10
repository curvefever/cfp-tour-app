import { readFileSync, writeFileSync } from 'node:fs';
import { estimate, type Estimate } from './pooling-cells';
import { METHOD_LINES, VARIANT_LINES } from './report-swiss-review-prose';
import { differencesFrom, loadTiebreakCells, valuesOf, type TiebreakCell } from './swiss-tiebreak-cells';
import { COUNT_NAMES, INVARIANTS, type CountName, type TiebreakMeasure } from './swiss-tiebreak-measures';
import { prodRunTables, realTournamentTables } from './swiss-tiebreak-real';
import { CANDIDATES, type Candidate } from './swiss-tiebreaks';
import { VARIANTS } from './swiss-h2h-variants';
import { jobKey } from './pooling-jobs';

/**
 * The report of the Swiss tie-break review (D5), `--report <dir> <results.md> [--state <1795369383748.json>]
 * [--prod <1796907604309.json>] [--intro <summary.md>]`. The summary (plain words for the organiser) is written by
 * hand from these figures and put on top.
 */

const MODES = ['1v1', '2v2'] as const;
const COUNTS = [12, 17, 20, 23, 31];
const MEASURES: TiebreakMeasure[] = ['tieAccuracy', 'tieAccuracyHard', 'kept', 'top4', 'top8', 'rankError'];
const ACCURACY: TiebreakMeasure[] = ['tieAccuracyHard', 'tieAccuracy', 'kept', 'rankError'];
const OTHERS = CANDIDATES.filter((candidate) => candidate !== 'TODAY');

type Filter = (cell: TiebreakCell) => boolean;

const signed = (value: number, digits = 3) => `${value < 0 ? '−' : '+'}${Math.abs(value).toFixed(digits)}`;
const shownDiff = ({ mean, se }: Estimate) =>
  Number.isNaN(mean) ? '—' : `${signed(mean)} ± ${se.toFixed(3)}`;
const shownMean = ({ mean, se }: Estimate, digits = 3) =>
  Number.isNaN(mean) ? '—' : `${mean.toFixed(digits)} ± ${se.toFixed(digits)}`;
const percent = (part: number, whole: number) =>
  whole === 0 ? '—' : `${((100 * part) / whole).toFixed(1)}%`;
const header = (first: string, columns: string[]) => [
  `| ${first} | ${columns.join(' | ')} |`,
  `|---|${'---|'.repeat(columns.length)}`,
];

const where =
  (scenario: string, mode?: string, count?: number, byeRule?: 'walkover'): Filter =>
  (cell) =>
    cell.job.scenario === scenario &&
    (mode === undefined || cell.job.mode === mode) &&
    (count === undefined || cell.job.count === count) &&
    cell.job.byeRule === byeRule;

const sumCount = (cells: TiebreakCell[], name: CountName) =>
  cells.reduce((total, cell) => total + cell.counts[name].reduce((sum, value) => sum + value, 0), 0);
const runsOf = (cells: TiebreakCell[]) => cells.reduce((total, cell) => total + cell.runs, 0);
const countValues = (cells: TiebreakCell[], name: CountName) => cells.flatMap((cell) => cell.counts[name]);

class Pool {
  constructor(private cells: TiebreakCell[]) {}
  pick(filter: Filter): TiebreakCell[] {
    return this.cells.filter(filter);
  }
  diff(filter: Filter, candidate: Candidate, measure: TiebreakMeasure): Estimate {
    return estimate(this.pick(filter).flatMap((cell) => differencesFrom(cell, candidate, measure, 'TODAY')));
  }
  mean(filter: Filter, candidate: Candidate, measure: TiebreakMeasure): Estimate {
    return estimate(this.pick(filter).flatMap((cell) => valuesOf(cell, candidate, measure)));
  }
  perRun(filter: Filter, name: CountName): Estimate {
    return estimate(countValues(this.pick(filter), name));
  }
}

/** Better or worse than today's rule where both modes agree beyond 2 standard errors, else no finding. */
function verdict(pool: Pool, scenario: string, candidate: Candidate, measure: TiebreakMeasure): string {
  const signs = MODES.map((mode) => {
    const { mean, se } = pool.diff(where(scenario, mode), candidate, measure);
    return Number.isNaN(mean) || Math.abs(mean) <= 2 * se
      ? 0
      : Math.sign(measure === 'rankError' ? -mean : mean);
  });
  if (signs[0] !== 0 && signs[0] === signs[1]) return signs[0] > 0 ? '**better**' : '**worse**';
  return 'no finding';
}

/** Part 2.1: how often ties of 3 or more happen, and how often every pair of them met. */
function howOften(pool: Pool): string[] {
  const rows = MODES.flatMap((mode) =>
    COUNTS.map((count) => {
      const cells = pool.pick(where('main', mode, count));
      const per = (name: CountName) => shownMean(estimate(countValues(cells, name)), 2);
      const withBig = countValues(cells, 'bigUnmet').filter((value, index) => {
        return value > 0 || countValues(cells, 'bigMet')[index] > 0;
      }).length;
      return `| ${mode} ${count} | ${runsOf(cells)} | ${per('pairs')} | ${per('trios')} | ${per('quads')} | ${per('bigMet')} | ${per('bigUnmet')} | ${percent(withBig, runsOf(cells))} |`;
    }),
  );
  return [
    "### How often (scenario `main`, today's bye rule, Swiss of 4 and 5 rounds pooled)",
    '',
    'Per run, the groups of units level on points among those who played, by size, and of the groups of 3 or more the ones in which every pair met and the ones in which not.',
    '',
    ...header('cell', [
      'runs',
      'groups of 2',
      'of 3',
      'of 4+',
      '3+, every pair met',
      '3+, not all met',
      'runs with a 3+ group',
    ]),
    ...rows,
    '',
  ];
}

/** Part 2.1b: how often each variant decides anything in a group of 3 or more. */
function decides(pool: Pool, scenario: string): string[] {
  const rows = MODES.flatMap((mode) => {
    const cells = pool.pick(where(scenario, mode));
    const met = sumCount(cells, 'bigMet');
    const unmet = sumCount(cells, 'bigUnmet');
    return VARIANTS.map((variant) => {
      const differs = (base: 'rs' | 'td', side: 'met' | 'unmet') =>
        sumCount(cells, `${base}:${variant}:${side}` as CountName);
      const placed =
        variant === 'F63' ? ` (placed nobody in ${percent(sumCount(cells, 'f63None'), unmet)})` : '';
      return `| ${mode} | ${variant} | ${percent(differs('rs', 'unmet'), unmet)}${placed} | ${percent(differs('td', 'unmet'), unmet)} | ${percent(differs('rs', 'met'), met)} | ${percent(differs('td', 'met'), met)} |`;
    });
  });
  return [
    `### Where a variant changes the order of a group of 3 or more (scenario \`${scenario}\`, today's bye rule)`,
    '',
    "Share of the groups of 3 or more whose order differs from room share's, and from today's rule. Not all met: today's rule is room share, so the two columns are the same.",
    '',
    ...header('mode', [
      'variant',
      'not all met: unlike room share',
      'unlike today',
      'every pair met: unlike room share',
      'unlike today',
    ]),
    ...rows,
    '',
  ];
}

/** Part 2.2: each candidate against today's rule, one measure, per mode with its verdict. */
function accuracyTable(pool: Pool, scenario: string, measure: TiebreakMeasure): string[] {
  const reference = MODES.map((mode) => shownMean(pool.mean(where(scenario, mode), 'TODAY', measure)));
  const rows = OTHERS.map((candidate) => {
    const cells = MODES.map((mode) => shownDiff(pool.diff(where(scenario, mode), candidate, measure)));
    return `| ${candidate} − TODAY | ${cells.join(' | ')} | ${verdict(pool, scenario, candidate, measure)} |`;
  });
  return [
    `#### ${measure}`,
    '',
    ...header('candidate', [...MODES, 'verdict']),
    `| TODAY (mean) | ${reference.join(' | ')} | |`,
    ...rows,
    '',
  ];
}

function accuracy(pool: Pool, scenario: string, title: string): string[] {
  const cells = MODES.map((mode) => pool.pick(where(scenario, mode)).length);
  return [
    `### ${title}`,
    '',
    `Scenario \`${scenario}\`, today's bye rule, the counts and the Swiss of 4 and 5 rounds pooled: ${cells[0]} cells a mode. Verdict: both modes agree beyond 2 standard errors. A run with no pair of the kind has no value and is skipped.`,
    '',
    ...MEASURES.flatMap((measure) => accuracyTable(pool, scenario, measure)),
  ];
}

/** The split of one measure by count: each variant against today's rule, per mode. */
function byCount(pool: Pool, measure: TiebreakMeasure): string[] {
  return MODES.flatMap((mode) => [
    `#### ${mode}, ${measure}, by count (main, today's bye rule, both Swiss lengths)`,
    '',
    ...header('candidate', COUNTS.map(String)),
    ...VARIANTS.filter((variant) => variant !== 'TODAY').map(
      (variant) =>
        `| ${variant} − TODAY | ${COUNTS.map((count) => shownDiff(pool.diff(where('main', mode, count), variant, measure))).join(' | ')} |`,
    ),
    '',
  ]);
}

/** Part 2.3: the walkover-then-bye count and what the walkover rule changes. */
function walkoverBye(pool: Pool): string[] {
  const scenarios = ['main', 'absent20'];
  const rows = scenarios.flatMap((scenario) =>
    MODES.flatMap((mode) =>
      COUNTS.map((count) => {
        const own = where(scenario, mode, count);
        const rule = where(scenario, mode, count, 'walkover');
        const cell = (filter: Filter, name: CountName) => shownMean(pool.perRun(filter, name), 3);
        return `| ${scenario} ${mode} ${count} | ${cell(own, 'walkoverRooms')} | ${cell(own, 'walkoverThenBye')} | ${cell(own, 'walkoverThenByePoints')} | ${cell(rule, 'walkoverThenBye')} |`;
      }),
    ),
  );
  return [
    '### How often a unit takes a walkover win and later a present bye',
    '',
    "Per run, Swiss of 4 and 5 rounds pooled. Under today's rule the bye goes to the lowest unit with the fewest byes, so a unit that already won a room by walkover can get a bye too; the points are what those byes gave it (a bye is a Tie Win, 2). Under the walkover rule the count is 0 apart from forced cases.",
    '',
    ...header('cell', [
      'walkover rooms',
      "walkover then bye (today's rule)",
      'points those byes gave',
      'walkover then bye (walkover rule)',
    ]),
    ...rows,
    '',
  ];
}

/** What the walkover rule changes in the table: the paired difference of TODAY's measures, rule against today's rule. */
function ruleEffect(pool: Pool): string[] {
  const scenarios = ['main', 'absent20'];
  const rows = scenarios.flatMap((scenario) =>
    MODES.map((mode) => {
      const cells = pool.pick(where(scenario, mode, undefined, 'walkover'));
      const columns = ACCURACY.map((measure) => {
        const diffs = cells.flatMap((cell) => {
          const twin = pool
            .pick(
              (other) =>
                other.job.byeRule === undefined &&
                jobKey(other.job) === jobKey(cell.job).replace('-walkover', ''),
            )
            .at(0);
          if (!twin) return [];
          const [own, other] = [cell.columns.TODAY[measure], twin.columns.TODAY[measure]];
          return own.flatMap((value, run) => (value < 0 || other[run] < 0 ? [] : [value - other[run]]));
        });
        return shownDiff(estimate(diffs));
      });
      return `| ${scenario} ${mode} | ${columns.join(' | ')} |`;
    }),
  );
  return [
    '### What the walkover rule changes in the table',
    '',
    "TODAY's order on the same runs (the same strengths and absentees), walkover rule − today's bye rule, paired by run. Runs diverge from the first bye that goes to another unit, so this is a difference in outcomes, not in the tie-break.",
    '',
    ...header('cell', ACCURACY),
    ...rows,
    '',
  ];
}

function runSize(cells: TiebreakCell[]): string[] {
  const runs = runsOf(cells);
  const hours = cells.reduce((sum, cell) => sum + cell.seconds, 0) / 3600;
  const breaches = INVARIANTS.map(
    (name) => `${name} ${cells.reduce((sum, cell) => sum + cell.invariants[name], 0)}`,
  );
  return [
    '## Invariants, size and time',
    '',
    `- Invariant breaches over all cells: ${breaches.join(', ')}.`,
    `- ${cells.length} cells, ${runs} runs (${Math.min(...cells.map((cell) => cell.runs))} to ${Math.max(...cells.map((cell) => cell.runs))} a cell); ${hours.toFixed(2)} hours of process time.`,
    `- Counts kept per run: ${COUNT_NAMES.length} (${COUNT_NAMES.slice(0, 6).join(', ')}, …).`,
    '',
  ];
}

function realSection(statePath?: string, prodPath?: string): string[] {
  const prod = prodPath
    ? [
        '### Tournament 1796907604309 (the prod test run: 2v2, a Swiss of 4)',
        '',
        ...prodRunTables(JSON.parse(readFileSync(prodPath, 'utf8')) as unknown),
      ]
    : ['Tournament 1796907604309 not included: run `--report` with `--prod <state.json>`.', ''];
  const first = statePath
    ? (() => {
        const { lines, failures } = realTournamentTables(
          JSON.parse(readFileSync(statePath, 'utf8')) as unknown,
        );
        const status = failures.length
          ? `The audit's findings that fail: ${failures.join('; ')}.`
          : "The audit's findings with the agreed point all hold.";
        return [
          '### Tournament 1795369383748 (the first real Swiss, 3v3 Save your Buddy, 6 rounds)',
          '',
          status,
          '',
          ...lines,
        ];
      })()
    : ['Tournament 1795369383748 not included: run `--report` with `--state <state.json>`.', ''];
  return ['## Part 1: the real runs', '', ...prod, '', ...first];
}

export function writeReviewReport(
  dir: string,
  out: string,
  options: { state?: string; prod?: string; intro?: string },
): void {
  const cells = [...loadTiebreakCells(dir).values()];
  const pool = new Pool(cells);
  const summary = options.intro ? readFileSync(options.intro, 'utf8').trimEnd().split('\n') : [];
  const lines = [
    '# The Swiss tie-break review (simulation, report only)',
    '',
    ...summary,
    '',
    ...realSection(options.state, options.prod),
    '## Part 2: how often, and which is right (simulation)',
    '',
    ...METHOD_LINES,
    ...VARIANT_LINES,
    '## How often',
    '',
    ...howOften(pool),
    ...decides(pool, 'main'),
    ...decides(pool, 'absent20'),
    "## Accuracy against today's rule",
    '',
    ...accuracy(pool, 'main', 'Scenario main'),
    ...accuracy(pool, 'absent20', 'Scenario absent20 (a fifth of the field is absent every round)'),
    ...accuracy(pool, 'absent0', 'Scenario absent0 (nobody is absent; count 20 only)'),
    '### By count',
    '',
    ...byCount(pool, 'tieAccuracyHard'),
    ...byCount(pool, 'kept'),
    '## The walkover win counts as a bye',
    '',
    ...walkoverBye(pool),
    ...ruleEffect(pool),
    ...runSize(cells),
  ];
  writeFileSync(out, `${lines.join('\n')}\n`);
  console.log(`${out}: ${cells.length} cells`);
}
