import { isPlayed, type CellResult, type Estimate, type PlayedCell } from './pooling-cells';
import { jobKey, type PoolingJob, type Scenario } from './pooling-jobs';
import type { PoolingPhaseKey } from '../../src/domain/tournament/types';
import type { PoolingKind } from './kinds';
import type { PoolingLevel } from './score-model';

/** The small pieces the report's tables and checks share. */

export const MODE_NAME: Record<PoolingKind, string> = {
  ffa: 'FFA',
  '2v2v2v2': '2v2v2v2',
  '1v1': '1v1',
  '2v2': '2v2',
  '3v3': '3v3',
};

export const LEVEL_NAME: Record<PoolingLevel, string> = {
  'ffa-like': 'FFA-like predictability',
  'team-like': 'team-like predictability',
  'h2h-1v1': '1v1 predictability',
  'h2h-team': 'head-to-head team predictability',
};

export const SCENARIO_NAME: Record<Scenario, string> = {
  main: '10% miss round 1',
  absent0: 'nobody absent',
  absent20: '20% miss round 1',
  removed: '10%, the no-shows removed before round 2',
  streams: 'the reference again, other random streams',
  repro: "October's setting, today's points",
  october: "October's setting and points",
};

export const PHASE_NAME: Record<PoolingPhaseKey, string> = {
  'qual-table': 'qualification table',
  swiss: 'Swiss',
  'group-stage': 'group stage',
  none: 'no pooling',
};

export type Cells = Map<string, CellResult>;

export function played(cells: Cells, job: PoolingJob): PlayedCell | undefined {
  const cell = cells.get(jobKey(job));
  return isPlayed(cell) ? cell : undefined;
}

export const two = (value: number) => value.toFixed(2);
export const percent = (value: number) => `${Math.round(100 * value)}%`;

/** A mean, with 2 standard errors. */
export const withError = ({ mean, se }: Estimate) => `${two(mean)} ± ${two(2 * se)}`;

/** A paired difference, signed, with 2 standard errors. */
export const signed = ({ mean, se }: Estimate) => `${mean < 0 ? '' : '+'}${two(mean)} ± ${two(2 * se)}`;

export const table = (header: string[], rows: string[][]): string =>
  [header, header.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

/** A round's rooms in short: "6 × 7, 1 × 8". */
export function roomsText(rooms: number[]): string {
  const counts = new Map<number, number>();
  for (const size of rooms) counts.set(size, (counts.get(size) ?? 0) + 1);
  return [...counts]
    .sort(([first], [second]) => second - first)
    .map(([size, count]) => `${count} × ${size}`)
    .join(', ');
}
