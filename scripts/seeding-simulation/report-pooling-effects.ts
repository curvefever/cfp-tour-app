import { difference, lateShare, type Estimate, type PlayedCell } from './pooling-cells';
import { COUNTS, levelsOf } from './pooling-jobs';
import type { RunMeasures } from './pooling-measures';
import { MODES, systemGroupOf, type SystemGroup } from './pooling-systems';
import type { PoolingKind } from './kinds';
import { LEVEL_NAME, MODE_NAME, played, signed, table, type Cells } from './report-pooling-format';
import type { PoolingLevel } from './score-model';

/**
 * What one choice changes: the paired difference between two systems that differ in that choice alone, averaged over
 * the awkward counts of a mode. A change is a finding only where both levels show it.
 */

/** A choice: the pairs of systems (with it, without it) it is measured on. */
interface Choice {
  name: string;
  pairs: Array<[string, string]>;
}

const rounds = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const oneMoreRound = (prefix: string, uncounted: 0 | 1, from: number, to: number) =>
  rounds(from, to - 1).map((count): [string, string] => [
    `${prefix}-r${count + 1}-u${uncounted}`,
    `${prefix}-r${count}-u${uncounted}`,
  ]);

const uncountedPairs = (prefix: string, from: number, to: number) =>
  rounds(from, to).map((count): [string, string] => [`${prefix}-r${count}-u1`, `${prefix}-r${count}-u0`]);

const ROOMS_CHOICES: Choice[] = [
  {
    name: '2 games a round instead of 1, same rounds (3)',
    pairs: [
      ['table-r3-u0-2g', 'table-r3-u0'],
      ['table-r3-u1-2g', 'table-r3-u1'],
    ],
  },
  { name: 'one more round, the first not counted (3 to 6)', pairs: oneMoreRound('table', 1, 3, 6) },
  { name: 'one more round, all counted (3 to 6)', pairs: oneMoreRound('table', 0, 3, 6) },
  { name: 'round 1 not counted, same rounds (3 to 6)', pairs: uncountedPairs('table', 3, 6) },
  {
    name: '2 rounds of 2 games instead of 4 of 1',
    pairs: [
      ['table-r2-u0-2g', 'table-r4-u0'],
      ['table-r2-u1-2g', 'table-r4-u1'],
    ],
  },
  {
    name: '3 rounds of 2 games instead of 6 of 1',
    pairs: [
      ['table-r3-u0-2g', 'table-r6-u0'],
      ['table-r3-u1-2g', 'table-r6-u1'],
    ],
  },
  {
    name: "rooms by standings every round (prototype) instead of today's draw (3 to 6, the first not counted)",
    pairs: rounds(3, 6).map((count): [string, string] => [
      `table-r${count}-u1-standings`,
      `table-r${count}-u1`,
    ]),
  },
  {
    name: "the last round by standings (prototype) instead of today's draw (4, the first not counted)",
    pairs: [['table-r4-u1-laststandings', 'table-r4-u1']],
  },
];

const GROUP_SHAPES = ['groups-4-single', 'groups-4-double', 'groups-5-single'];

/** A group stage against the Swiss of as many rounds, all counted. */
const groupsAgainstSwiss = (exit: string): Array<[string, string]> => [
  [`groups-4-single-${exit}`, 'swiss-r3-u0'],
  [`groups-5-single-${exit}`, 'swiss-r5-u0'],
  [`groups-4-double-${exit}`, 'swiss-r6-u0'],
];

const longerRounds = (suffix: string): Array<[string, string]> => [
  [`table-r4-u1-${suffix}`, 'table-r4-u1'],
  [`swiss-r5-u0-${suffix}`, 'swiss-r5-u0'],
  [`groups-4-single-fair-cut-${suffix}`, 'groups-4-single-fair-cut'],
];

const HEAD_CHOICES: Choice[] = [
  { name: 'one more Swiss round, all counted (3 to 7)', pairs: oneMoreRound('swiss', 0, 3, 7) },
  { name: 'one more table round, all counted (4 to 7)', pairs: oneMoreRound('table', 0, 4, 7) },
  { name: 'Swiss: round 1 not counted, same rounds (3 to 7)', pairs: uncountedPairs('swiss', 3, 7) },
  { name: 'table: round 1 not counted, same rounds (4 to 7)', pairs: uncountedPairs('table', 4, 7) },
  {
    name: 'Swiss instead of a table, same rounds, all counted (4 to 7)',
    pairs: rounds(4, 7).map((count): [string, string] => [`swiss-r${count}-u0`, `table-r${count}-u0`]),
  },
  {
    name: 'Swiss instead of a table, same rounds, the first not counted (4 to 7)',
    pairs: rounds(4, 7).map((count): [string, string] => [`swiss-r${count}-u1`, `table-r${count}-u1`]),
  },
  {
    name: 'groups (fair cut) instead of a Swiss of as many rounds (3, 5, 6)',
    pairs: groupsAgainstSwiss('fair-cut'),
  },
  {
    name: 'groups (even split) instead of a Swiss of as many rounds (3, 5, 6)',
    pairs: groupsAgainstSwiss('even-split'),
  },
  {
    name: 'groups: even split instead of fair cut',
    pairs: GROUP_SHAPES.map((shape): [string, string] => [`${shape}-even-split`, `${shape}-fair-cut`]),
  },
  { name: '2 games a round instead of 1, same rounds', pairs: longerRounds('2g') },
  { name: 'a Best of 3 a round instead of 1 game, same rounds', pairs: longerRounds('bo3') },
];

const CHOICES: Record<SystemGroup, Choice[]> = { rooms: ROOMS_CHOICES, 'head-to-head': HEAD_CHOICES };

/** A measure's paired difference between two cells; null where it does not apply to one of them. */
type Compare = (first: PlayedCell, second: PlayedCell) => Estimate | null;

const ofColumn =
  (measure: keyof RunMeasures): Compare =>
  (first, second) =>
    first.columns[measure][0] < 0 || second.columns[measure][0] < 0
      ? null
      : difference(first, second, measure);

/** The late arrivals' share is each system's own: the difference of the two, with the error of two separate figures. */
const ofLateShares: Compare = (first, second) => {
  const [mine, theirs] = [lateShare(first), lateShare(second)];
  return mine && theirs ? { mean: mine.mean - theirs.mean, se: Math.hypot(mine.se, theirs.se) } : null;
};

const MEASURED: Array<{ compare: Compare; name: string; scale: number }> = [
  { compare: ofColumn('kept'), name: 'true top k that reach the bracket', scale: 1 },
  { compare: ofColumn('top8'), name: 'true top 8 in the first 8', scale: 1 },
  { compare: ofColumn('bestTop2'), name: 'true best in the first 2 (points of share)', scale: 100 },
  { compare: ofLateShares, name: 'late arrivals that reach the bracket (points of share)', scale: 100 },
];

/** The mean of paired differences over every pair and awkward count that has both; null when none has the measure. */
function changeOf(
  cells: Cells,
  field: { mode: PoolingKind; level: PoolingLevel },
  choice: Choice,
  compare: Compare,
): Estimate | null {
  const found = COUNTS[field.mode].awkward.flatMap((count) =>
    choice.pairs.flatMap(([withIt, without]) => {
      const job = { ...field, count, scenario: 'main' as const };
      const first = played(cells, { ...job, system: withIt });
      const second = played(cells, { ...job, system: without });
      const change = first && second ? compare(first, second) : null;
      return change ? [change] : [];
    }),
  );
  if (found.length === 0) return null;
  const mean = found.reduce((sum, entry) => sum + entry.mean, 0) / found.length;
  // Counts are independent; pairs of one count share runs, so this error is a little optimistic.
  const se = Math.sqrt(found.reduce((sum, entry) => sum + entry.se ** 2, 0)) / found.length;
  return { mean, se };
}

const clear = ({ mean, se }: Estimate) => Math.abs(mean) > 2 * se;

function verdict(first: Estimate, second: Estimate): string {
  if (clear(first) && clear(second)) {
    return Math.sign(first.mean) === Math.sign(second.mean)
      ? first.mean > 0
        ? 'better at both'
        : 'worse at both'
      : '**the levels disagree**';
  }
  return !clear(first) && !clear(second) ? 'no clear change at either' : 'clear at one level only';
}

function effectsTable(cells: Cells, mode: PoolingKind): string {
  const levels = levelsOf(mode);
  const rows = CHOICES[systemGroupOf(mode)].flatMap((choice) =>
    MEASURED.flatMap(({ compare, name, scale }) => {
      const found = levels.map((level) => changeOf(cells, { mode, level }, choice, compare));
      if (found.some((entry) => entry === null)) return [];
      const [first, second] = (found as Estimate[]).map(({ mean, se }) => ({
        mean: mean * scale,
        se: se * scale,
      }));
      return [[choice.name, name, signed(first), signed(second), verdict(first, second)]];
    }),
  );
  return [
    `#### ${MODE_NAME[mode]}`,
    table(['choice', 'measure', LEVEL_NAME[levels[0]], LEVEL_NAME[levels[1]], 'verdict'], rows),
  ].join('\n\n');
}

export function effectsSection(cells: Cells): string {
  return [
    '## What each choice changes',
    'The paired difference between two systems that differ in that choice alone, in units of the true top, averaged over the mode’s awkward counts (and over the lengths named), ± 2 standard errors. “Better” and “worse” read: with the choice, against without it. The late arrivals row is the difference of the two systems’ own shares.',
    ...MODES.map((mode) => effectsTable(cells, mode)),
  ].join('\n\n');
}
