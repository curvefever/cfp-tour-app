import type { PoolingKind } from './kinds';
import { COUNTS, levelsOf, SENSITIVITY_COUNT, type PoolingJob } from './pooling-jobs';
import { OWN_LEVEL } from './score-model';

/**
 * The cells of the Swiss tie-break study (E2): head to head, both levels, the five awkward counts, a Swiss of 3 to 7
 * rounds every round counted, scenario `main`; and `absent0` at each mode's sensitivity count and own level.
 * 100 + 10 = 110 cells, each an A1 `PoolingJob`, so `playPooling` plays it and seeds every stream from its fields.
 */

const MODES: PoolingKind[] = ['1v1', '3v3'];
export const SWISS_SYSTEMS = [3, 4, 5, 6, 7].map((rounds) => `swiss-r${rounds}-u0`);

function gridJobs(): PoolingJob[] {
  return MODES.flatMap((mode) =>
    levelsOf(mode).flatMap((level) =>
      COUNTS[mode].awkward.flatMap((count) =>
        SWISS_SYSTEMS.map((system): PoolingJob => ({ mode, level, count, system, scenario: 'main' })),
      ),
    ),
  );
}

function sensitivityJobs(): PoolingJob[] {
  return MODES.flatMap((mode) =>
    SWISS_SYSTEMS.map((system): PoolingJob => ({
      mode,
      level: OWN_LEVEL[mode],
      count: SENSITIVITY_COUNT[mode],
      system,
      scenario: 'absent0',
    })),
  );
}

export const tiebreakJobs = (): PoolingJob[] => [...gridJobs(), ...sensitivityJobs()];
