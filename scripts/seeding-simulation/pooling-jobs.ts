import type { PoolingKind } from './kinds';
import { MODES, REFERENCE, SYSTEMS, systemGroupOf } from './pooling-systems';
import { OWN_LEVEL, type PoolingLevel } from './score-model';

/** The cells of the comparison: mode × level × count × system × scenario. */

/**
 * `main`: 10% miss round 1. `absent0` and `absent20`: the sensitivity. `removed`: 10%, the no-shows removed before
 * round 2 is drawn. `streams`: the reference again with other engine, model and tie streams (the SE check).
 * `repro` and `october`: no absentees, as in October, with today's points and with October's forced on.
 */
export type Scenario = 'main' | 'absent0' | 'absent20' | 'removed' | 'streams' | 'repro' | 'october';

export const ABSENT_RATE: Record<Scenario, number> = {
  main: 0.1,
  absent0: 0,
  absent20: 0.2,
  removed: 0.1,
  streams: 0.1,
  repro: 0,
  october: 0,
};

export interface PoolingJob {
  mode: PoolingKind;
  level: PoolingLevel;
  count: number;
  system: string;
  scenario: Scenario;
  /** D5: the bye goes by free wins (`swiss-walkover-bye.ts`) instead of byes only; every other cell has today's rule. */
  byeRule?: 'walkover';
}

export const COUNTS: Record<PoolingKind, { awkward: number[]; controls: number[] }> = {
  ffa: { awkward: [31, 37, 43, 53], controls: [32, 40, 48] },
  '2v2v2v2': { awkward: [17, 25, 31, 37, 43, 53], controls: [16, 24, 32] },
  '1v1': { awkward: [12, 17, 23, 31, 37], controls: [] },
  '2v2': { awkward: [12, 17, 20, 23, 31], controls: [] },
  '3v3': { awkward: [12, 17, 23, 31, 37], controls: [] },
};

export const countsOf = (mode: PoolingKind): number[] => [...COUNTS[mode].awkward, ...COUNTS[mode].controls];

export const levelsOf = (mode: PoolingKind): PoolingLevel[] =>
  systemGroupOf(mode) === 'rooms' ? ['ffa-like', 'team-like'] : ['h2h-1v1', 'h2h-team'];

/** The count of each mode the absence sensitivity runs at, every system, at the mode's own level. */
export const SENSITIVITY_COUNT: Record<PoolingKind, number> = {
  ffa: 37,
  '2v2v2v2': 31,
  '1v1': 23,
  '2v2': 20,
  '3v3': 23,
};

/** The systems the removal variant runs: the reference, and 4 rounds with round 1 counted. */
export const REMOVAL_SYSTEMS = ['table-r4-u1', 'table-r4-u0'];

/** The cells of October's figures (the reference system at its own level). */
export const REPRODUCTION: Array<[PoolingKind, number]> = [
  ['ffa', 37],
  ['ffa', 43],
  ['2v2v2v2', 25],
  ['2v2v2v2', 31],
  ['2v2v2v2', 37],
  ['2v2v2v2', 53],
];

export const jobKey = (job: PoolingJob): string =>
  `${job.mode}-${job.count}-${job.level}-${job.scenario}-${job.system}${job.byeRule ? '-walkover' : ''}`;

/** The reference cell a job's runs are paired with: same mode, level, count and scenario; `streams` pairs with `main`. */
export function referenceOf(job: PoolingJob): PoolingJob {
  const scenario = job.scenario === 'streams' ? 'main' : job.scenario;
  return { ...job, scenario, system: REFERENCE[systemGroupOf(job.mode)] };
}

function gridJobs(): PoolingJob[] {
  return MODES.flatMap((mode) =>
    levelsOf(mode).flatMap((level) =>
      countsOf(mode).flatMap((count) =>
        SYSTEMS[systemGroupOf(mode)].map((system): PoolingJob => ({
          mode,
          level,
          count,
          system: system.key,
          scenario: 'main',
        })),
      ),
    ),
  );
}

function sensitivityJobs(): PoolingJob[] {
  return MODES.flatMap((mode) =>
    (['absent0', 'absent20'] as const).flatMap((scenario) =>
      SYSTEMS[systemGroupOf(mode)].map((system) => ({
        mode,
        level: OWN_LEVEL[mode],
        count: SENSITIVITY_COUNT[mode],
        system: system.key,
        scenario,
      })),
    ),
  );
}

function removalJobs(): PoolingJob[] {
  return (['ffa', '2v2v2v2'] as const).flatMap((mode) =>
    countsOf(mode).flatMap((count) =>
      REMOVAL_SYSTEMS.map((system): PoolingJob => ({
        mode,
        level: OWN_LEVEL[mode],
        count,
        system,
        scenario: 'removed',
      })),
    ),
  );
}

function checkJobs(): PoolingJob[] {
  const streams = MODES.flatMap((mode) =>
    levelsOf(mode).flatMap((level) =>
      countsOf(mode).map((count): PoolingJob => ({
        mode,
        level,
        count,
        system: REFERENCE[systemGroupOf(mode)],
        scenario: 'streams',
      })),
    ),
  );
  const reproduction = REPRODUCTION.flatMap(([mode, count]) =>
    (['repro', 'october'] as const).map((scenario) => ({
      mode,
      level: OWN_LEVEL[mode],
      count,
      system: REFERENCE[systemGroupOf(mode)],
      scenario,
    })),
  );
  return [...streams, ...reproduction];
}

export const allJobs = (): PoolingJob[] => [
  ...gridJobs(),
  ...sensitivityJobs(),
  ...removalJobs(),
  ...checkJobs(),
];
