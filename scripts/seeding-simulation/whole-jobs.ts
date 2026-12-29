import {
  BRACKETS,
  FAMILIES,
  familyOf,
  PAIRS_CHECK,
  type Bracket,
  type Family,
  type FamilyKey,
  type Length,
} from './whole-families';
import type { PoolingLevel } from './score-model';

/** The cells of the whole-tournament comparison: family × count × level × bracket × length. */

/**
 * `check`: 2v2 on its own. `length`: a shorter bracket made longer. `options`: the other qualification options.
 * `equal`: the ladder against the layered bracket at the same number of rounds.
 */
export type JobSet = 'main' | 'check' | 'length' | 'options' | 'equal';

export const FULL_RUNS: Record<JobSet, number> = {
  main: 1000,
  check: 1000,
  length: 500,
  options: 1000,
  equal: 1000,
};
export const TRIAL_RUNS = 60;

export interface WholeJob {
  set: JobSet;
  family: FamilyKey;
  count: number;
  level: PoolingLevel;
  bracket: Bracket;
  length: Length;
}

const POOLING_ROUNDS = 5;

/** The comparison's pooling: 5 rounds, the first not counted for rooms of three or more, all counted head to head. */
export const mainLength = (family: Family): Length => ({
  rounds: POOLING_ROUNDS,
  uncounted: family.margin ? 0 : 1,
});

export function jobKey(job: WholeJob): string {
  const { rounds, uncounted, gamesTarget, bracketRounds, inBracket } = job.length;
  const typed = [
    gamesTarget ? `-g${gamesTarget}` : '',
    bracketRounds ? `-b${bracketRounds}` : '',
    inBracket ? `-s${inBracket}` : '',
  ].join('');
  const length = `r${rounds}u${uncounted}${typed}`;
  return `${job.set}-${job.family}-${job.count}-${job.level}-${job.bracket}-${length}`;
}

/** The main cell a job's runs are paired with: the same field and bracket at the comparison's own length. */
export function mainJobOf(job: WholeJob): WholeJob {
  const set = job.family === PAIRS_CHECK.key ? 'check' : 'main';
  return { ...job, set, length: mainLength(familyOf(job.family)) };
}

function fieldJobs(set: JobSet, families: Family[]): WholeJob[] {
  return families.flatMap((family) =>
    family.levels.flatMap((level) =>
      family.counts.flatMap((count) =>
        BRACKETS.map((bracket): WholeJob => ({
          set,
          family: family.key,
          count,
          level,
          bracket,
          length: mainLength(family),
        })),
      ),
    ),
  );
}

export const mainJobs = (): WholeJob[] => fieldJobs('main', FAMILIES);
export const checkJobs = (): WholeJob[] => fieldJobs('check', [PAIRS_CHECK]);

export const OPTION_FIELDS: Array<[FamilyKey, number]> = [
  ['ffa', 37],
  ['rooms4', 31],
  ['rooms3', 31],
];

/** The three qualification options that are not the comparison's own 5 rounds with the first not counted. */
const OPTIONS: Length[] = [
  { rounds: 4, uncounted: 1 },
  { rounds: 4, uncounted: 0 },
  { rounds: 5, uncounted: 0 },
];

export function optionJobs(): WholeJob[] {
  return OPTION_FIELDS.flatMap(([key, count]) =>
    familyOf(key).levels.flatMap((level) =>
      OPTIONS.flatMap((length) =>
        BRACKETS.map((bracket): WholeJob => ({ set: 'options', family: key, count, level, bracket, length })),
      ),
    ),
  );
}

export interface LengthField {
  family: FamilyKey;
  count: number;
  /** The family's own level. */
  level: PoolingLevel;
  /** Games a finalist plays in all, per bracket, from the trial's main cells. */
  finalistGames: Record<Bracket, number>;
}

const games = (single: number, double: number, layered: number, ladder: number) => ({
  single,
  double,
  layered,
  ladder,
});

/** Written from the trial (60 runs a cell). */
export const LENGTH_FIELDS: LengthField[] = [
  { family: 'ffa', count: 37, level: 'ffa-like', finalistGames: games(11.94, 15.17, 10.93, 12.44) },
  { family: 'ffa', count: 53, level: 'ffa-like', finalistGames: games(13.96, 15.2, 10.96, 15.45) },
  { family: 'rooms4', count: 31, level: 'team-like', finalistGames: games(12.97, 12.81, 10.97, 13.47) },
  { family: 'rooms4', count: 43, level: 'team-like', finalistGames: games(14.94, 12.94, 11.95, 15.45) },
  { family: 'rooms3', count: 31, level: 'team-like', finalistGames: games(13.93, 12.04, 11.48, 14.27) },
  { family: 'rooms3', count: 43, level: 'team-like', finalistGames: games(14.94, 12.54, 10.97, 16.29) },
  { family: 'solo', count: 23, level: 'h2h-1v1', finalistGames: games(10.82, 12.59, 11.85, 15.24) },
  { family: 'solo', count: 37, level: 'h2h-1v1', finalistGames: games(11.89, 12.96, 11.88, 20.34) },
  { family: 'teams', count: 23, level: 'h2h-team', finalistGames: games(10.81, 12.72, 11.86, 15.34) },
  { family: 'teams', count: 37, level: 'h2h-team', finalistGames: games(11.74, 13.18, 11.84, 20.29) },
];

/** The games a finalist plays in the longest of a field's four brackets, rounded. */
export const lengthTarget = (field: LengthField): number =>
  Math.round(Math.max(...Object.values(field.finalistGames)));

/** At most this many pooling rounds are added. */
const MOST_ADDED_ROUNDS = 4;

/** The ways a shorter bracket is made longer: more pooling rounds, and for two brackets a typed "Games in all". */
function lengtheningsOf(field: LengthField, bracket: Bracket): Length[] {
  const family = familyOf(field.family);
  const target = lengthTarget(field);
  const gap = Math.round(target - field.finalistGames[bracket]);
  if (gap < 1) return [];
  const base = mainLength(family);
  const moreRounds = { ...base, rounds: base.rounds + Math.min(gap, MOST_ADDED_ROUNDS) };
  const takesTarget = bracket === 'layered' || bracket === 'ladder';
  return takesTarget ? [moreRounds, { ...base, gamesTarget: target }] : [moreRounds];
}

export function lengthJobs(): WholeJob[] {
  return LENGTH_FIELDS.flatMap((field) =>
    BRACKETS.flatMap((bracket) =>
      lengtheningsOf(field, bracket).map((length): WholeJob => ({
        set: 'length',
        family: field.family,
        count: field.count,
        level: field.level,
        bracket,
        length,
      })),
    ),
  );
}
