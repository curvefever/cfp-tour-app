import type { PoolingKind } from './kinds';
import type { PoolingJob, Scenario } from './pooling-jobs';
import { OWN_LEVEL } from './score-model';

/**
 * The cells of the Swiss tie-break review (D5): head to head 1v1 and 2v2 at each kind's own level, the counts 12, 17,
 * 20, 23 and 31, a Swiss of 4 or 5 rounds (all counted, two games a round scored as one match), and the scenarios
 * `main` (10% miss round 1, half come back), `absent0` (nobody misses, at 20) and `absent20` (the sensitivity, where
 * walkovers happen in the middle of the tournament). 20 + 4 + 20 = 44 cells, each under both bye rules: 88 jobs,
 * each a pooling job, so `playPooling` plays it and seeds every stream from its fields (the bye rule is not one).
 */

const MODES: PoolingKind[] = ['1v1', '2v2'];
const COUNTS = [12, 17, 20, 23, 31];
export const SWISS_SYSTEMS = [4, 5].map((rounds) => `swiss-r${rounds}-u0-2gm`);
const ABSENT0_COUNT = 20;

function cellsOf(scenario: Scenario, counts: number[]): PoolingJob[] {
  return MODES.flatMap((mode) =>
    counts.flatMap((count) =>
      SWISS_SYSTEMS.map((system): PoolingJob => ({
        mode,
        level: OWN_LEVEL[mode as '1v1' | '2v2'],
        count,
        system,
        scenario,
      })),
    ),
  );
}

/** The jobs of both bye rules, today's rule first. */
export const tiebreakJobs = (): PoolingJob[] => {
  const cells = [
    ...cellsOf('main', COUNTS),
    ...cellsOf('absent0', [ABSENT0_COUNT]),
    ...cellsOf('absent20', COUNTS),
  ];
  return [...cells, ...cells.map((job): PoolingJob => ({ ...job, byeRule: 'walkover' }))];
};
