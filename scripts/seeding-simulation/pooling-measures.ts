import {
  computeGroupStandings,
  computeQualificationStandings,
  selectGroupExit,
} from '../../src/domain/tournament/advancement';
import { activeGroupByes } from '../../src/domain/tournament/room-results';
import { rankingPoints } from '../../src/domain/tournament/standing-compare';
import type { TournamentStanding, TournamentState } from '../../src/domain/tournament/types';
import type { PoolingRun } from './pooling-run';

/** The measures of one run (decision 4 of the plan). A measure that does not apply reads -1. */

export interface RunMeasures {
  /** The units that reach the bracket: the engine's own entry. */
  k: number;
  /** Of the true top k, how many reach the bracket. */
  kept: number;
  /** Of the true top 8, 16 and 24, how many finish in the first 8, 16 and 24 of the pooling order. */
  top8: number;
  top16: number;
  top24: number;
  /** The true best finishes in the first 2 of the pooling order (1 or 0). */
  bestTop2: number;
  /** Group stage: the true best wins its group (1 or 0). */
  groupBest: number;
  /** Equal standings straddle the bracket entry (1 or 0). */
  tieDecided: number;
  /** The late arrivals among the true top k, and how many of them reach the bracket. */
  lateTop: number;
  lateReached: number;
  /** Who misses round 1 and who of them comes late, as one number: equal across systems at the same field and rate. */
  absentees: number;
  /** Games played per unit that plays. */
  games: number;
  /** Ties the engine asked about. */
  tiesAsked: number;
  /** The units that reach the bracket, as one number: equal across two systems when they are the same units. */
  entrants: number;
  /** Table and Swiss: the entrants are not the first k of the pooling order although no tie decided it (1 or 0). */
  exitMismatch: number;
  /** Two units' byes differ by more than 1 over the pooling phase (1 or 0). */
  byeBreach: number;
  /** Pairings beyond a pair's first meeting over the pooling phase. */
  repeats: number;
}

export const MEASURES: Array<keyof RunMeasures> = [
  'k',
  'kept',
  'top8',
  'top16',
  'top24',
  'bestTop2',
  'groupBest',
  'tieDecided',
  'lateTop',
  'lateReached',
  'absentees',
  'games',
  'tiesAsked',
  'entrants',
  'exitMismatch',
  'byeBreach',
  'repeats',
];

const flag = (value: boolean) => (value ? 1 : 0);
const level = (first: number, second: number) => Math.abs(first - second) < 1e-9;
const countIn = (units: string[], set: ReadonlySet<string>) => units.filter((unit) => set.has(unit)).length;

/** The units that play, truly best first: no-shows are no part of the true top. */
export function trueOrder(run: PoolingRun): string[] {
  return [...run.strengths]
    .filter(([unit]) => !run.absences.noShows.has(unit))
    .sort(([, first], [, second]) => second - first)
    .map(([unit]) => unit);
}

/** The units seated in the first bracket round, a bye included. */
export function bracketEntrants(run: PoolingRun): string[] {
  const round = run.poolingRounds;
  return [
    ...new Set([
      ...run.bracket.assignments[round].map((entry) => entry.name),
      ...(run.bracket.byes[round] ?? []),
    ]),
  ];
}

function hashOf(units: string[]): number {
  let hash = 2166136261;
  for (const char of [...units].sort().join('|')) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function topShare(truth: string[], order: string[], size: number, applies: boolean): number {
  return applies ? countIn(truth.slice(0, size), new Set(order.slice(0, size))) : -1;
}

type PoolingMeasures = Pick<
  RunMeasures,
  'top8' | 'top16' | 'top24' | 'bestTop2' | 'groupBest' | 'tieDecided' | 'exitMismatch'
>;

/** A table or a Swiss has one pooling order: the units it sends on are its first k unless a tie decided. */
function tableMeasures(run: PoolingRun, truth: string[], entrants: string[]): PoolingMeasures {
  const standings = computeQualificationStandings(run.pooling);
  const order = standings.map((entry) => entry.name);
  const k = entrants.length;
  const count = run.strengths.size;
  const [last, next] = [standings[k - 1], standings[k]];
  const tie = next !== undefined && level(last.totalFP ?? 0, next.totalFP ?? 0);
  const firstK = new Set(order.slice(0, k));
  return {
    top8: topShare(truth, order, 8, count >= 16),
    top16: topShare(truth, order, 16, count >= 31 || run.everyCut),
    top24: topShare(truth, order, 24, count >= 31),
    bestTop2: flag(order.slice(0, 2).includes(truth[0])),
    groupBest: -1,
    tieDecided: flag(tie),
    exitMismatch: flag(!tie && entrants.some((unit) => !firstK.has(unit))),
  };
}

/**
 * Whether a unit that goes through and one that does not are level on points per match: inside a group, or between the
 * last place shared between the groups and another group's first unit out.
 */
function groupExitIsLevel(state: TournamentState, tables: TournamentStanding[][]): boolean {
  const selection = selectGroupExit(state, computeGroupStandings(state));
  const through = new Set(selection.advancing);
  const points = (entry: TournamentStanding) => rankingPoints(entry) ?? 0;
  const firstOut = tables.map((table) => table.find((entry) => !through.has(entry.name)));
  const inside = tables.some((table, group) => {
    const out = firstOut[group];
    return out !== undefined && table.some((e) => through.has(e.name) && level(points(e), points(out)));
  });
  const shared = tables.flat().filter((entry) => selection.chance.includes(entry.name));
  const lowest = Math.min(...shared.map(points));
  return (
    inside || firstOut.some((out) => out !== undefined && shared.length > 0 && level(points(out), lowest))
  );
}

function groupMeasures(run: PoolingRun, truth: string[]): PoolingMeasures {
  const standings = computeGroupStandings(run.pooling);
  const tables = run.pooling.groups.map((group) => standings[group.label]);
  const own = tables.find((table) => table.some((entry) => entry.name === truth[0]));
  return {
    top8: -1,
    top16: -1,
    top24: -1,
    bestTop2: -1,
    groupBest: flag(own?.[0].name === truth[0]),
    tieDecided: flag(groupExitIsLevel(run.pooling, tables)),
    exitMismatch: 0,
  };
}

/** The byes of each unit that plays over the pooling phase; an idle group (its round robin over) is not on a bye. */
function byeCounts(run: PoolingRun): Map<string, number> {
  const counts = new Map<string, number>(
    [...run.strengths.keys()].filter((unit) => !run.absences.noShows.has(unit)).map((unit) => [unit, 0]),
  );
  for (let index = 0; index < run.poolingRounds; index += 1) {
    const round = run.bracket.rounds[index];
    const byes = round.isGroupStage ? activeGroupByes(run.bracket, round) : (run.bracket.byes[index] ?? []);
    for (const unit of byes) {
      const before = counts.get(unit);
      if (before !== undefined) counts.set(unit, before + 1);
    }
  }
  return counts;
}

/** Whether two units' byes differ by more than 1: across the field, or in a group stage inside a group. */
function breaksByeRule(run: PoolingRun): boolean {
  const counts = byeCounts(run);
  const fields = run.bracket.groups.length
    ? run.bracket.groups.map((group) => group.members)
    : [[...counts.keys()]];
  return fields.some((units) => {
    const own = units.flatMap((unit) => counts.get(unit) ?? []);
    return own.length > 0 && Math.max(...own) - Math.min(...own) > 1;
  });
}

function repeatPairings(run: PoolingRun): number {
  const met = new Map<string, number>();
  for (let round = 0; round < run.poolingRounds; round += 1) {
    const rooms = new Map<number, string[]>();
    for (const { name, room } of run.bracket.assignments[round]) {
      if (room === null) continue;
      const names = rooms.get(room) ?? [];
      for (const other of names) {
        const key = name < other ? `${name}|${other}` : `${other}|${name}`;
        met.set(key, (met.get(key) ?? 0) + 1);
      }
      rooms.set(room, [...names, name]);
    }
  }
  return [...met.values()].reduce((sum, times) => sum + times - 1, 0);
}

export function measureRun(run: PoolingRun): RunMeasures {
  const truth = trueOrder(run);
  const entrants = bracketEntrants(run);
  const through = new Set(entrants);
  const k = entrants.length;
  const lateTop = truth.slice(0, k).filter((unit) => run.absences.late.has(unit));
  const grouped = run.pooling.rounds[0]?.isGroupStage === true;
  return {
    k,
    kept: countIn(truth.slice(0, k), through),
    ...(grouped ? groupMeasures(run, truth) : tableMeasures(run, truth, entrants)),
    lateTop: lateTop.length,
    lateReached: countIn(lateTop, through),
    absentees: hashOf([...run.absences.roundOne, ...[...run.absences.late].map((unit) => `late ${unit}`)]),
    games: run.unitGames / truth.length,
    tiesAsked: run.tiesDecided,
    entrants: hashOf(entrants),
    byeBreach: flag(breaksByeRule(run)),
    repeats: repeatPairings(run),
  };
}
