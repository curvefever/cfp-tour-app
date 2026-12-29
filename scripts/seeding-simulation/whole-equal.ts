import { planLadderFor } from '../../src/domain/tournament/ladder-form';
import { planLayeredFor } from '../../src/domain/tournament/layered-form';
import type { PoolingLevel } from './score-model';
import { FAMILIES, setupOf, type Family, type FamilyKey, type Length } from './whole-families';
import { jobKey, mainLength, type WholeJob } from './whole-jobs';

/**
 * The ladder against the layered bracket at the same number of rounds in total (pooling rounds, bracket rounds and the
 * Final, one played after another): which tournaments are played, and what is typed in Setup to get each.
 */

export type EqualBracket = 'ladder' | 'layered';

/** Registered fields. Under these today's ladder is already about as short as the layered bracket. */
export const COUNTS: Partial<Record<FamilyKey, number[]>> = {
  ffa: [37, 43, 53],
  rooms4: [31, 37, 43],
  rooms3: [31, 37, 43],
  solo: [23, 31, 37],
  teams: [23, 31, 37],
};

const SHORTEST_TOTAL = 9;
const LONGEST_TOTAL = 14;
/** No bracket the app writes has fewer rounds. */
const FEWEST_BRACKET_ROUNDS = 3;
/** Where the number in the bracket has to be typed: as near this share of those expected to play as can be. */
const SHARE_IN_BRACKET = 0.8;
const SMALLEST_BRACKET = 4;

/** What the app's planner makes of a Setup form. */
interface Planned {
  bracketRounds: number;
  inBracket: number;
  play: number;
}

/** One tournament: its job, and what the planner says it plays. */
export interface Fitted {
  job: WholeJob;
  bracketRounds: number;
  inBracket: number;
}

export interface EqualRow {
  poolingRounds: number;
  /** Rounds in total the row stands for: the ladder's. */
  total: number;
  /** Today's ladder after the same pooling, in rounds in total. */
  today: number;
  ladder: Fitted;
  layered: Fitted;
  /** Below `total` where the layered bracket has no bracket that long and plays its longest one. */
  layeredTotal: number;
}

/** A field of one bracket after one pooling: what a bracket's length is fitted to. */
interface Field {
  family: Family;
  bracket: EqualBracket;
  count: number;
  level: PoolingLevel;
  pooling: Length;
}

function planOf({ family, bracket, count }: Field, length: Length): Planned | undefined {
  const form = setupOf(family, bracket, length);
  if (bracket === 'ladder') {
    const result = planLadderFor(form, count);
    if (!result.ok) return undefined;
    const { bracketRounds, inLadder, play } = result.plan;
    return { bracketRounds: bracketRounds.value, inBracket: inLadder.value, play: play.value };
  }
  const result = planLayeredFor(form, count);
  if (!result.ok) return undefined;
  const { bracketRounds, inBracket, play } = result.plan;
  return { bracketRounds: bracketRounds.value, inBracket: inBracket.value, play: play.value };
}

const nameOf = ({ family, bracket, count, pooling }: Field) =>
  `${family.key} ${count}, ${bracket} after ${pooling.rounds} pooling rounds`;

/** The bracket the app writes with nothing typed. */
function ownPlanOf(field: Field): Planned {
  const own = planOf(field, field.pooling);
  if (!own) throw new Error(`no plan of the app's own: ${nameOf(field)}`);
  return own;
}

/** The sizes of a bracket, the nearest to the wanted share of those expected to play first, the larger on a tie. */
function sizesByNearness(play: number): number[] {
  const wanted = SHARE_IN_BRACKET * play;
  return Array.from({ length: play - SMALLEST_BRACKET + 1 }, (_, index) => index + SMALLEST_BRACKET).sort(
    (first, second) => Math.abs(first - wanted) - Math.abs(second - wanted) || second - first,
  );
}

/**
 * The same rule for both brackets: the app's own plan if it has the wanted bracket rounds, else "Bracket rounds" typed,
 * else the number in the bracket typed too. Undefined when none of them has that many.
 */
function fit(field: Field, wanted: number): Fitted | undefined {
  const { family, bracket, count, level, pooling } = field;
  const rounds = { ...pooling, bracketRounds: wanted };
  const sized = sizesByNearness(ownPlanOf(field).play).map((inBracket) => ({ ...rounds, inBracket }));
  for (const length of [pooling, rounds, ...sized]) {
    const planned = planOf(field, length);
    if (planned?.bracketRounds !== wanted) continue;
    const job: WholeJob = { set: 'equal', family: family.key, count, level, bracket, length };
    return { job, bracketRounds: wanted, inBracket: planned.inBracket };
  }
  return undefined;
}

/** The longest bracket of at most the wanted rounds. */
function fitAtMost(field: Field, wanted: number): Fitted {
  for (let rounds = wanted; rounds >= FEWEST_BRACKET_ROUNDS; rounds -= 1) {
    const fitted = fit(field, rounds);
    if (fitted) return fitted;
  }
  throw new Error(`no bracket of ${wanted} rounds or fewer: ${nameOf(field)}`);
}

/** Every total from the shortest to today's ladder's own, and never over the longest. */
function rowsAfter(family: Family, count: number, level: PoolingLevel, pooling: Length): EqualRow[] {
  const ladderField: Field = { family, bracket: 'ladder', count, level, pooling };
  const layeredField: Field = { ...ladderField, bracket: 'layered' };
  const today = pooling.rounds + ownPlanOf(ladderField).bracketRounds;
  const rows: EqualRow[] = [];
  for (let total = SHORTEST_TOTAL; total <= Math.min(LONGEST_TOTAL, today); total += 1) {
    const wanted = total - pooling.rounds;
    const ladder = fit(ladderField, wanted);
    if (!ladder) throw new Error(`no ladder of ${total} rounds in total: ${nameOf(ladderField)}`);
    const layered = fitAtMost(layeredField, wanted);
    const layeredTotal = pooling.rounds + layered.bracketRounds;
    rows.push({ poolingRounds: pooling.rounds, total, today, ladder, layered, layeredTotal });
  }
  return rows;
}

/** Head to head always a Swiss of 5 rounds; elsewhere a qualification table of 4 or of 5, the first not counted. */
const poolingsOf = (family: Family): Length[] =>
  family.margin ? [mainLength(family)] : [{ ...mainLength(family), rounds: 4 }, mainLength(family)];

export function equalRows(family: Family, count: number, level: PoolingLevel): EqualRow[] {
  return poolingsOf(family).flatMap((pooling) => rowsAfter(family, count, level, pooling));
}

/** Every tournament of every row once, both levels, by key: several rows can stand on the same one. */
export function equalTournaments(): Map<string, Fitted> {
  const rows = FAMILIES.flatMap((family) =>
    family.levels.flatMap((level) =>
      (COUNTS[family.key] ?? []).flatMap((count) => equalRows(family, count, level)),
    ),
  );
  const fitted = rows.flatMap(({ ladder, layered }) => [ladder, layered]);
  return new Map(fitted.map((one) => [jobKey(one.job), one]));
}

export const equalJobs = (): WholeJob[] => [...equalTournaments().values()].map(({ job }) => job);
