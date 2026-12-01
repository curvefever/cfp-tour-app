import { writeFileSync } from 'node:fs';
import { difference, estimate, lateShare, loadCells, meanOf, type PlayedCell } from './pooling-cells';
import {
  COUNTS,
  countsOf,
  levelsOf,
  REMOVAL_SYSTEMS,
  SENSITIVITY_COUNT,
  type PoolingJob,
  type Scenario,
} from './pooling-jobs';
import type { RunMeasures } from './pooling-measures';
import { MODES, REFERENCE, SYSTEMS, systemGroupOf, systemOf } from './pooling-systems';
import type { PoolingKind } from './kinds';
import { checksAppendix } from './report-pooling-checks';
import {
  LEVEL_NAME,
  MODE_NAME,
  percent,
  played,
  signed,
  table,
  two,
  type Cells,
} from './report-pooling-format';
import { OWN_LEVEL, type PoolingLevel } from './score-model';

/** The results file. The tables come from the saved cells; the summary's prose is written by hand in stage 3. */

type Field = Pick<PoolingJob, 'mode' | 'level' | 'count'>;

const systemsOf = (mode: PoolingKind) => SYSTEMS[systemGroupOf(mode)];

const referenceCell = (cells: Cells, field: Field, scenario: Scenario) =>
  played(cells, { ...field, scenario, system: REFERENCE[systemGroupOf(field.mode)] });

/** A count measure as "mean (difference to the reference)", or a dash where it does not apply. */
function against(cell: PlayedCell, reference: PlayedCell, measure: keyof RunMeasures): string {
  if (cell.columns[measure][0] < 0) return '–';
  const absolute = two(meanOf(cell, measure));
  const comparable = reference.columns[measure][0] >= 0 && cell !== reference;
  return comparable ? `${absolute} (${signed(difference(cell, reference, measure))})` : absolute;
}

/** A yes-or-no measure as a share of runs, with its difference to the reference in points of share. */
function shareAgainst(cell: PlayedCell, reference: PlayedCell, measure: keyof RunMeasures): string {
  if (cell.columns[measure][0] < 0) return '–';
  const absolute = percent(meanOf(cell, measure));
  if (cell === reference || reference.columns[measure][0] < 0) return absolute;
  const { mean, se } = difference(cell, reference, measure);
  return `${absolute} (${mean < 0 ? '' : '+'}${Math.round(100 * mean)} ± ${Math.round(200 * se)})`;
}

const bestColumn = (cell: PlayedCell, reference: PlayedCell) =>
  cell.columns.groupBest[0] >= 0
    ? `wins its group ${percent(meanOf(cell, 'groupBest'))}`
    : shareAgainst(cell, reference, 'bestTop2');

function lateColumn(cell: PlayedCell): string {
  const late = lateShare(cell);
  const all = meanOf(cell, 'kept') / meanOf(cell, 'k');
  return late === null ? '–' : `${percent(late)} (all ${percent(all)})`;
}

function systemRow(cell: PlayedCell, reference: PlayedCell): string[] {
  const system = systemOf(cell.job.mode, cell.job.system);
  return [
    `${system.name}${cell === reference ? ' **(reference)**' : ''}`,
    String(cell.shape.poolingRounds),
    two(meanOf(cell, 'games')),
    against(cell, reference, 'kept'),
    against(cell, reference, 'top8'),
    against(cell, reference, 'top16'),
    bestColumn(cell, reference),
    percent(meanOf(cell, 'tieDecided')),
    lateColumn(cell),
  ];
}

/** The played cells of a field's systems, fewest rounds first, then the best kept share. */
function rankedCells(cells: Cells, field: Field, scenario: Scenario): PlayedCell[] {
  return systemsOf(field.mode)
    .flatMap((system) => played(cells, { ...field, scenario, system: system.key }) ?? [])
    .sort(
      (first, second) =>
        first.shape.poolingRounds - second.shape.poolingRounds ||
        meanOf(second, 'kept') - meanOf(first, 'kept'),
    );
}

function fieldTable(cells: Cells, field: Field, scenario: Scenario = 'main'): string {
  const reference = referenceCell(cells, field, scenario);
  if (!reference) return '';
  const k = meanOf(reference, 'k');
  const rows = rankedCells(cells, field, scenario).map((cell) => systemRow(cell, reference));
  return [
    `#### ${MODE_NAME[field.mode]}, ${field.count}, ${LEVEL_NAME[field.level]}`,
    `The bracket takes ${two(k)}. A random ranking would keep ${percent(k / field.count)} of the true top k (k ÷ count), about ${two((k * k) / field.count)}.`,
    table(
      [
        'system',
        'rounds',
        'games per unit',
        `true top k that reach the bracket (of ${two(k)})`,
        'true top 8 in the first 8',
        'true top 16 in the first 16',
        'true best in the first 2',
        'entry decided by a tie',
        'late arrivals that reach it',
      ],
      rows,
    ),
  ].join('\n\n');
}

const modeTables = (cells: Cells, mode: PoolingKind) =>
  levelsOf(mode)
    .flatMap((level) => countsOf(mode).map((count) => fieldTable(cells, { mode, level, count })))
    .filter(Boolean)
    .join('\n\n');

/** For each number of pooling rounds, the system that keeps most of the true top k, at each awkward count. */
function roundsLine(cells: Cells, mode: PoolingKind, level: PoolingLevel): string {
  const counts = COUNTS[mode].awkward;
  const ranked = counts.map((count) => rankedCells(cells, { mode, level, count }, 'main'));
  const rounds = [...new Set(ranked.flat().map((cell) => cell.shape.poolingRounds))].sort((a, b) => a - b);
  const rows = rounds.map((length) => [
    String(length),
    ...ranked.map((list) => {
      const best = list.find((cell) => cell.shape.poolingRounds === length);
      if (!best) return '–';
      const share = meanOf(best, 'kept') / meanOf(best, 'k');
      return `${percent(share)}: ${systemOf(mode, best.job.system).name}`;
    }),
  ]);
  return [
    `#### ${MODE_NAME[mode]}, ${LEVEL_NAME[level]}`,
    table(['pooling rounds', ...counts.map(String)], rows),
  ].join('\n\n');
}

function sensitivityTable(cells: Cells, mode: PoolingKind): string {
  const field = { mode, level: OWN_LEVEL[mode], count: SENSITIVITY_COUNT[mode] };
  const scenarios: Scenario[] = ['absent0', 'main', 'absent20'];
  const rows = systemsOf(mode).map((system) => [
    system.name,
    ...scenarios.map((scenario) => {
      const cell = played(cells, { ...field, scenario, system: system.key });
      const reference = referenceCell(cells, field, scenario);
      return cell && reference ? against(cell, reference, 'kept') : '–';
    }),
  ]);
  return [
    `#### ${MODE_NAME[mode]}, ${field.count}`,
    table(['system', 'nobody absent', '10% miss round 1', '20% miss round 1'], rows),
  ].join('\n\n');
}

function removalTable(cells: Cells, mode: PoolingKind): string {
  const rows = countsOf(mode).flatMap((count) =>
    REMOVAL_SYSTEMS.map((system) => {
      const job = { mode, level: OWN_LEVEL[mode], count, system };
      const stays = played(cells, { ...job, scenario: 'main' });
      const removed = played(cells, { ...job, scenario: 'removed' });
      if (!stays || !removed) return [];
      const k = estimate(removed.columns.k).mean;
      return [
        String(count),
        systemOf(mode, system).name,
        `${two(meanOf(stays, 'kept'))} of ${two(meanOf(stays, 'k'))}`,
        `${two(meanOf(removed, 'kept'))} of ${two(k)}`,
        signed(difference(removed, stays, 'kept')),
        signed(difference(removed, stays, 'top8')),
      ];
    }),
  );
  return [
    `#### ${MODE_NAME[mode]}`,
    table(
      ['count', 'system', 'no-shows stay', 'no-shows removed', 'difference, bracket', 'difference, top 8'],
      rows.filter((row) => row.length > 0),
    ),
  ].join('\n\n');
}

function reportText(cells: Cells): string {
  return [
    '# Which pooling system ranks best: results',
    '## Summary\n\n_To be written in stage 3._',
    '## Accuracy against pooling rounds (awkward counts)',
    ...MODES.flatMap((mode) => levelsOf(mode).map((level) => roundsLine(cells, mode, level))),
    '## Every system, by mode and count',
    'A figure in brackets is the paired difference to the reference ± 2 standard errors (the same strengths and absentees, run by run).',
    ...MODES.map((mode) => modeTables(cells, mode)),
    '## Absence scenarios (true top k that reach the bracket)',
    ...MODES.map((mode) => sensitivityTable(cells, mode)),
    '## No-shows removed before round 2',
    ...(['ffa', '2v2v2v2'] as const).map((mode) => removalTable(cells, mode)),
    checksAppendix(cells),
  ].join('\n\n');
}

export function writePoolingReport(dir: string, target: string): void {
  if (!target) throw new Error('--report <dir> <results.md>');
  writeFileSync(target, `${reportText(loadCells(dir))}\n`);
  console.log(`wrote ${target}`);
}
