import {
  difference,
  estimate,
  isPlayed,
  meanOf,
  sameEntrantsShare,
  sumOf,
  type PlayedCell,
} from './pooling-cells';
import { countsOf, levelsOf, REPRODUCTION, type PoolingJob, type Scenario } from './pooling-jobs';
import type { RunMeasures } from './pooling-measures';
import { MODES, REFERENCE, SYSTEMS, systemGroupOf, systemOf } from './pooling-systems';
import type { PoolingKind } from './kinds';
import {
  LEVEL_NAME,
  MODE_NAME,
  PHASE_NAME,
  SCENARIO_NAME,
  percent,
  played,
  roomsText,
  table,
  two,
  withError,
  type Cells,
} from './report-pooling-format';
import { loadSources, poolObservations, POOLS } from './real-rooms';
import { OWN_LEVEL } from './score-model';

/** The appendix: the built-in checks of the plan, from the saved cells. */

/** October's figures ("Room-size fairness simulation" and "FFA points tables with a cut near the top"): units kept. */
const OCTOBER: Record<string, Partial<Record<'top8' | 'top16' | 'top24', number>>> = {
  'ffa-37': { top8: 5.77, top16: 13.14, top24: 21.28 },
  'ffa-43': { top8: 5.64, top16: 12.79, top24: 20.65 },
  '2v2v2v2-25': { top16: 13.11 },
  '2v2v2v2-31': { top16: 12.29 },
  '2v2v2v2-37': { top16: 11.57 },
  '2v2v2v2-53': { top16: 10.46 },
};
const CUT_NAME = { top8: 'top 8', top16: 'top 16', top24: 'top 24' };
/** A gap above this that neither the points nor chance explains is a tool bug. */
const UNEXPLAINED = 0.3;
const MIN_REAL_ROOMS = 5;

const playedCells = (cells: Cells): PlayedCell[] => [...cells.values()].filter(isPlayed);

/** A cell in plain words. */
const cellName = (job: PoolingJob) =>
  `${MODE_NAME[job.mode]} ${job.count}, ${LEVEL_NAME[job.level]}, ${SCENARIO_NAME[job.scenario]}, ${systemOf(job.mode, job.system).name}`;

function verdict(gap: number, twoSe: number): string {
  if (Math.abs(gap) <= twoSe) return 'within 2 SE';
  return Math.abs(gap) <= UNEXPLAINED ? 'left: at most 0.3' : '**unexplained, over 0.3**';
}

function reproductionRows(cells: Cells, mode: PoolingKind, count: number): string[][] {
  const job = { mode, level: OWN_LEVEL[mode], count, system: REFERENCE[systemGroupOf(mode)] };
  const today = played(cells, { ...job, scenario: 'repro' });
  const october = played(cells, { ...job, scenario: 'october' });
  if (!today || !october) return [];
  return Object.entries(OCTOBER[`${mode}-${count}`]).map(([measure, figure]) => {
    const cut = measure as 'top8' | 'top16' | 'top24';
    const [ours, forced] = [today, october].map((cell) => estimate(cell.columns[cut]));
    return [
      `${MODE_NAME[mode]} ${count}`,
      CUT_NAME[cut],
      two(figure),
      withError(ours),
      two(ours.mean - figure),
      withError(forced),
      two(forced.mean - figure),
      verdict(forced.mean - figure, 2 * forced.se),
    ];
  });
}

function reproduction(cells: Cells): string {
  return [
    '### 1. October reproduced',
    "The reference system, own level, nobody absent: units of the true top kept in the first 8, 16 or 24; with today's points, and with October's forced on (a Custom table of 8 to 1 or 4 to 1, no `pointsVersion`). October's figures carry about the same error as these.",
    table(
      ['cell', 'cut', 'October', "today's points", 'gap', "October's points", 'gap', 'verdict'],
      REPRODUCTION.flatMap(([mode, count]) => reproductionRows(cells, mode, count)),
    ),
  ].join('\n\n');
}

function exitAgainstStandings(cells: Cells): string {
  const ordered = playedCells(cells).filter((cell) => cell.columns.groupBest[0] < 0);
  const runs = ordered.reduce((sum, cell) => sum + cell.runs, 0);
  const total = (measure: keyof RunMeasures) => ordered.reduce((sum, cell) => sum + sumOf(cell, measure), 0);
  return [
    '### 2. The engine’s exit against the standings (table and Swiss)',
    `Runs in which the entry is not tie-decided and the bracket entrants are not the first k of the pooling order: **${total('exitMismatch')}** of ${runs - total('tieDecided')} (${ordered.length} cells; ${total('tieDecided')} runs were tie-decided).`,
  ].join('\n\n');
}

const REPEATED: Array<[keyof RunMeasures, string]> = [
  ['kept', 'true top k kept'],
  ['top8', 'true top 8'],
  ['top16', 'true top 16'],
];

/** One measure of the repeat runs: how many cells differ by chance only, and how the differences in standard errors spread. */
function repeatRow(
  pairs: Array<{ again: PlayedCell; first: PlayedCell }>,
  [measure, name]: [keyof RunMeasures, string],
) {
  const found = pairs
    .filter(({ first }) => first.columns[measure][0] >= 0)
    .map(({ again, first }) => difference(again, first, measure));
  const inside = found.filter(({ mean, se }) => Math.abs(mean) <= 2 * se).length;
  const scores = found.map(({ mean, se }) => (se === 0 ? 0 : mean / se));
  const spread = estimate(scores);
  return [
    name,
    `${inside} of ${found.length} (${percent(inside / Math.max(1, found.length))})`,
    two(spread.mean),
    two(spread.se * Math.sqrt(scores.length)),
    two(Math.max(0, ...found.map(({ mean }) => Math.abs(mean)))),
  ];
}

function standardErrors(cells: Cells): string {
  const pairs = playedCells(cells)
    .filter((cell) => cell.job.scenario === 'streams')
    .flatMap((again) => {
      const first = played(cells, { ...again.job, scenario: 'main' });
      return first ? [{ again, first }] : [];
    });
  return [
    '### 3. The reference against itself with other streams',
    'Same strengths; other engine, score-model and tie streams. By chance alone, 95% of the cells differ by no more than 2 standard errors, and the differences in standard errors have a mean near 0 and a standard deviation near 1.',
    table(
      [
        'measure',
        'cells within ± 2 SE',
        'mean, in SE',
        'standard deviation, in SE',
        'largest difference, in units',
      ],
      REPEATED.map((measure) => repeatRow(pairs, measure)),
    ),
  ].join('\n\n');
}

function byes(cells: Cells): string {
  const odd = playedCells(cells).filter(
    (cell) => systemGroupOf(cell.job.mode) === 'head-to-head' && cell.job.count % 2 === 1,
  );
  const groups = new Map<string, { breaches: number; runs: number }>();
  for (const cell of odd) {
    const key = `${SCENARIO_NAME[cell.job.scenario]} | ${PHASE_NAME[systemOf(cell.job.mode, cell.job.system).phase]}`;
    const found = groups.get(key) ?? { breaches: 0, runs: 0 };
    groups.set(key, {
      breaches: found.breaches + sumOf(cell, 'byeBreach'),
      runs: found.runs + cell.runs,
    });
  }
  return [
    '### 5. Byes (head to head, odd counts)',
    'Runs in which two units that play differ by more than one bye over the pooling phase.',
    table(
      ['scenario', 'pooling', 'runs with a breach', 'runs'],
      [...groups]
        .sort()
        .map(([key, found]) => [...key.split(' | '), String(found.breaches), String(found.runs)]),
    ),
  ].join('\n\n');
}

function absenteesPerRound(cells: Cells): string {
  const rows = MODES.flatMap((mode) =>
    countsOf(mode).flatMap((count) =>
      (['main', 'absent0', 'absent20'] as Scenario[]).flatMap((scenario) => {
        const job = { mode, level: OWN_LEVEL[mode], count, scenario, system: REFERENCE[systemGroupOf(mode)] };
        const cell = played(cells, job);
        if (!cell) return [];
        const perRound = cell.totals.absentPerRound.map((absent) => two(absent / cell.runs)).join(', ');
        return [[MODE_NAME[mode], String(count), SCENARIO_NAME[scenario], perRound]];
      }),
    ),
  );
  return table(
    ['mode', 'count', 'scenario', 'absent units, pooling round by round (reference system)'],
    rows,
  );
}

function sizeShares(sizes: Record<string, number>): string {
  const total = Object.values(sizes).reduce((sum, rooms) => sum + rooms, 0);
  return Object.entries(sizes)
    .sort(([first], [second]) => Number(second) - Number(first))
    .map(([size, rooms]) => `${size}: ${((100 * rooms) / total).toFixed(rooms / total < 0.01 ? 2 : 0)}%`)
    .join(', ');
}

function addSizes(into: Record<string, number>, sizes: Record<string, number>): void {
  for (const [size, rooms] of Object.entries(sizes)) into[size] = (into[size] ?? 0) + rooms;
}

/** The rooms of a mode's cells by units present, and which of those sizes the score model has too few real rooms of. */
function presentSizes(cells: Cells): string {
  const rows = MODES.map((mode) => {
    const own = playedCells(cells).filter((cell) => cell.job.mode === mode);
    const roundOne: Record<string, number> = {};
    const every: Record<string, number> = {};
    for (const cell of own) {
      if (cell.job.scenario === 'main') addSizes(roundOne, cell.totals.roundOneSizes);
      addSizes(every, cell.totals.roundOneSizes);
      addSizes(every, cell.totals.laterSizes);
    }
    const pool = poolObservations(loadSources(), POOLS[mode]);
    const real = (size: number) => pool.filter((room) => room.units.length === size).length;
    const thin = Object.keys(every)
      .map(Number)
      .filter((size) => size >= 2 && real(size) < MIN_REAL_ROOMS)
      .sort((a, b) => b - a)
      .map((size) => `${size} (${real(size)} real rooms, ${every[size]} simulated)`);
    return [
      MODE_NAME[mode],
      sizeShares(roundOne),
      thin.join('; ') || 'none',
      String((every['1'] ?? 0) + (every['0'] ?? 0)),
    ];
  });
  return table(
    [
      'mode',
      'round 1 rooms by units present (10% scenario)',
      'sizes with under 5 real rooms: read from the nearest size with enough, at the same share beaten',
      'rooms with 1 or 0 present (not played)',
    ],
    rows,
  );
}

function absenteeSpread(cells: Cells): string {
  const groups = new Map<string, { breaches: number; rounds: number }>();
  for (const cell of playedCells(cells)) {
    const system = systemOf(cell.job.mode, cell.job.system);
    if (system.phase === 'group-stage') continue;
    const draw = system.draw === 'app' ? "today's draw" : 'prototype draws';
    const key = `${systemGroupOf(cell.job.mode)} | ${draw}`;
    const found = groups.get(key) ?? { breaches: 0, rounds: 0 };
    groups.set(key, {
      breaches: found.breaches + cell.totals.spreadBreaches,
      rounds: found.rounds + cell.runs * (cell.shape.poolingRounds - 1),
    });
  }
  return table(
    ['rooms', 'draw', 'drawn rounds that break the rule', 'drawn rounds'],
    [...groups]
      .sort()
      .map(([key, found]) => [...key.split(' | '), String(found.breaches), String(found.rounds)]),
  );
}

/**
 * The cells in which some run's absentees are not those of the reference system at the same field and rate. Nothing for
 * saved runs that don't record who was absent.
 */
function sameAbsentees(cells: Cells): string[] {
  if (playedCells(cells).some((cell) => !cell.columns.absentees)) return [];
  const compared = playedCells(cells).flatMap((cell) => {
    const { job } = cell;
    const scenario = job.scenario === 'streams' || job.scenario === 'removed' ? 'main' : job.scenario;
    const reference = played(cells, { ...job, scenario, system: REFERENCE[systemGroupOf(job.mode)] });
    return reference && reference !== cell ? [{ cell, reference }] : [];
  });
  const differing = compared.filter(({ cell, reference }) => {
    const runs = Math.min(cell.runs, reference.runs);
    return cell.columns.absentees.slice(0, runs).some((who, run) => who !== reference.columns.absentees[run]);
  });
  const head = `Cells in which some run’s round-1 absentees or late arrivals are not those of the reference system at the same field and rate: **${differing.length}** of ${compared.length}.`;
  return [[head, ...differing.slice(0, 20).map(({ cell }) => `- ${cellName(cell.job)}`)].join('\n')];
}

function absentees(cells: Cells): string {
  const playedZeros = playedCells(cells).reduce((sum, cell) => sum + cell.totals.playedZeros, 0);
  return [
    '### 6. Absentees as the engine sees them',
    'Every round is checked as it is played: the units the engine reads as absent from each room are exactly the ones meant (a run stops otherwise).',
    ...sameAbsentees(cells),
    absenteesPerRound(cells),
    presentSizes(cells),
    'From round 2, rooms of 3 or more: no room takes a second likely absentee while another has none. Rooms of 2: at most one likely absentee is left alone (a group stage places nobody).',
    absenteeSpread(cells),
    `Units that played and scored 0, answered "played": **${playedZeros}**.`,
  ].join('\n\n');
}

/** One table per mode at its own level, a row per system and a column per count. */
function bySystemAndCount(cells: Cells, value: (cell: PlayedCell, reference: PlayedCell) => string): string {
  return MODES.map((mode) => {
    const counts = countsOf(mode);
    const at = (count: number, system: string) =>
      played(cells, { mode, level: OWN_LEVEL[mode], count, system, scenario: 'main' });
    const rows = SYSTEMS[systemGroupOf(mode)].map((system) => [
      system.name,
      ...counts.map((count) => {
        const cell = at(count, system.key);
        const reference = at(count, REFERENCE[systemGroupOf(mode)]);
        return cell && reference ? value(cell, reference) : '–';
      }),
    ]);
    return [`#### ${MODE_NAME[mode]}`, table(['system', ...counts.map(String)], rows)].join('\n\n');
  }).join('\n\n');
}

function shapes(cells: Cells): string {
  const rows = MODES.flatMap((mode) =>
    countsOf(mode).flatMap((count) => {
      const system = REFERENCE[systemGroupOf(mode)];
      const cell = played(cells, { mode, level: OWN_LEVEL[mode], count, system, scenario: 'main' });
      if (!cell) return [];
      const k = two(meanOf(cell, 'k'));
      return [
        [MODE_NAME[mode], String(count), k, roomsText(cell.shape.rounds[0]), roomsText(cell.shape.bracket)],
      ];
    }),
  );
  return table(['mode', 'count', 'k', 'a pooling round (reference)', 'first bracket round'], rows);
}

/** The systems whose bracket takes another number of units than the reference's at the same field. */
function otherEntries(cells: Cells): string {
  const found = playedCells(cells).flatMap((cell) => {
    const reference = played(cells, {
      ...cell.job,
      system: REFERENCE[systemGroupOf(cell.job.mode)],
      scenario: cell.job.scenario === 'streams' ? 'main' : cell.job.scenario,
    });
    return reference && Math.abs(meanOf(cell, 'k') - meanOf(reference, 'k')) > 1e-9
      ? [`${cellName(cell.job)}: ${two(meanOf(cell, 'k'))} against ${two(meanOf(reference, 'k'))}`]
      : [];
  });
  const head = `Cells whose k differs from the reference’s: **${found.length}**.`;
  return [head, ...found.slice(0, 40).map((line) => `- ${line}`)].join('\n');
}

function sameEntrants(cells: Cells): string {
  return [
    '### 7. The same entrants, and the shapes',
    shapes(cells),
    otherEntries(cells),
    'The share of runs in which a system sends the same units to the bracket as the reference (own level, 10%).',
    bySystemAndCount(cells, (cell, reference) => percent(sameEntrantsShare(cell, reference))),
  ].join('\n\n');
}

function repeats(cells: Cells): string {
  return [
    '### 8. Repeat pairings',
    'Pairings beyond a pair’s first meeting over the pooling phase, per run (own level, 10%).',
    bySystemAndCount(cells, (cell) => meanOf(cell, 'repeats').toFixed(1)),
  ].join('\n\n');
}

function tiesAsked(cells: Cells): string {
  return [
    '### Ties the engine asked about',
    'Per run (own level, 10%), each decided by a random order through the engine’s own tie decision.',
    bySystemAndCount(cells, (cell) => two(meanOf(cell, 'tiesAsked'))),
  ].join('\n\n');
}

function refusals(cells: Cells): string {
  const refused = [...cells.values()].flatMap((cell) =>
    'refused' in cell ? [`- ${cellName(cell.job)}: ${cell.refused}`] : [],
  );
  return ['### Cells the engine refuses', refused.join('\n') || 'None.'].join('\n\n');
}

function floor(): string {
  return [
    '### 4. The floor',
    'Beside each table above: the share of the true top k a random ranking would keep (k ÷ count), so a figure can be read against chance.',
    `Levels run: ${MODES.map(
      (mode) =>
        `${MODE_NAME[mode]} at ${levelsOf(mode)
          .map((level) => LEVEL_NAME[level])
          .join(' and ')}`,
    ).join('; ')}.`,
  ].join('\n\n');
}

export function checksAppendix(cells: Cells): string {
  return [
    '## Appendix: built-in checks',
    reproduction(cells),
    exitAgainstStandings(cells),
    standardErrors(cells),
    floor(),
    byes(cells),
    absentees(cells),
    sameEntrants(cells),
    repeats(cells),
    tiesAsked(cells),
    refusals(cells),
  ].join('\n\n');
}
