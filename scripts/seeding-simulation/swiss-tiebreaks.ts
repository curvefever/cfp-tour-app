import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { matchResultSettings, matchResultsWalkover } from '../../src/domain/tournament/match-results';
import { presentUnitCount, roomUnitCount } from '../../src/domain/tournament/room-results';
import { rankingPoints, samePoints } from '../../src/domain/tournament/standing-compare';
import type { TournamentStanding, TournamentState } from '../../src/domain/tournament/types';

/**
 * The Swiss tie-break candidates (E2, "The Swiss tie-break compared"): one reader of a finished Swiss, then each
 * candidate as a key after points. Every order is points, then the candidate, then room share, then the engine's order.
 */

export const CANDIDATES = ['RS', 'BH', 'BH-C1', 'BH-M', 'SB', 'OMW', 'H2H'] as const;
export type Candidate = (typeof CANDIDATES)[number];

/** One counted Swiss round of a unit: a real match (its opponent) or an unplayed round (no opponent). */
export interface SwissRound {
  roundIndex: number;
  opponent: string | null;
  /** The points the unit took that round: from its standing's round entry, 0 when it has none. */
  points: number;
}

export interface UnitValues {
  name: string;
  points: number;
  rounds: SwissRound[];
  values: Record<Candidate, number>;
}

export interface TiebreakResult {
  /** The playing units in the engine's order, with their values. */
  units: UnitValues[];
  orders: Record<Candidate, string[]>;
  /** M: the most a unit can take in each counted round (the Win points × the round's games). */
  most: Map<number, number>;
}

/** The counted Swiss rounds of a state, by index. */
export const countedSwissRounds = (state: TournamentState): number[] =>
  state.rounds.flatMap((round, index) => (round.isSwiss && !round.excludeFromStandings ? [index] : []));

const pointsOf = (standing: TournamentStanding) => rankingPoints(standing) ?? 0;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const pairKey = (first: string, second: string) =>
  first < second ? `${first}|${second}` : `${second}|${first}`;

/** The opponent of a unit in a round: only when its room held two units, both present, and the opponent is ranked. */
function realOpponent(
  state: TournamentState,
  roundIndex: number,
  unit: string,
  ranked: ReadonlySet<string>,
): string | null {
  const seats = state.assignments[roundIndex] ?? [];
  const room = seats.find((entry) => entry.name === unit)?.room ?? null;
  if (room === null || roomUnitCount(state, roundIndex, room) !== 2) return null;
  if (presentUnitCount(state, roundIndex, room) !== 2) return null;
  const opponent = seats.find((entry) => entry.room === room && entry.name !== unit)?.name;
  return opponent !== undefined && ranked.has(opponent) ? opponent : null;
}

/** The one reader of the Swiss: per ranked unit, per counted round, a real match or an unplayed round. */
export function readSwiss(
  state: TournamentState,
  standings: TournamentStanding[],
): Map<string, SwissRound[]> {
  const ranked = new Set(standings.map((standing) => standing.name));
  const counted = countedSwissRounds(state);
  return new Map(
    standings.map((standing) => [
      standing.name,
      counted.map((roundIndex) => ({
        roundIndex,
        opponent: realOpponent(state, roundIndex, standing.name, ranked),
        points: standing.rounds?.find((round) => round.roundIndex === roundIndex)?.points ?? 0,
      })),
    ]),
  );
}

function mostPerRound(state: TournamentState): Map<number, number> {
  const settings = matchResultSettings(state);
  if (!settings) throw new Error('the Swiss tie-break study reads a Swiss scored by match results');
  return new Map(
    countedSwissRounds(state).map((index) => [
      index,
      matchResultsWalkover(state, index, settings, 'W').points,
    ]),
  );
}

interface Context {
  reading: Map<string, SwissRound[]>;
  points: Map<string, number>;
  most: Map<number, number>;
}

const roundsOf = (context: Context, unit: string) => context.reading.get(unit) ?? [];
const realRounds = (context: Context, unit: string) =>
  roundsOf(context, unit).filter((round) => round.opponent !== null);

/** Per counted round, the opponent's final points: the real opponent's, or the unit's own for an unplayed round. */
const opponentEntries = (context: Context, unit: string) =>
  roundsOf(context, unit).map((round) => context.points.get(round.opponent ?? unit) ?? 0);

function cutOne(entries: number[]): number {
  return entries.length === 0 ? 0 : sum(entries) - Math.min(...entries);
}

function medianBuchholz(entries: number[]): number {
  return entries.length < 3 ? sum(entries) : sum(entries) - Math.min(...entries) - Math.max(...entries);
}

/** Per counted round, the opponent's points × the share of M the unit took. */
function sonnebornBerger(context: Context, unit: string): number {
  const entries = opponentEntries(context, unit);
  return sum(
    roundsOf(context, unit).map(
      (round, index) => (entries[index] * round.points) / (context.most.get(round.roundIndex) ?? 1),
    ),
  );
}

/** A unit's match-win share: the points of its real matches over the most it could take in them, at least 1/3. */
function matchWinShare(context: Context, unit: string): number {
  const real = realRounds(context, unit);
  const most = sum(real.map((round) => context.most.get(round.roundIndex) ?? 0));
  return most === 0 ? 1 / 3 : Math.max(1 / 3, sum(real.map((round) => round.points)) / most);
}

function opponentsMatchWin(context: Context, unit: string): number {
  const shares = realRounds(context, unit).map((round) => matchWinShare(context, round.opponent as string));
  return shares.length === 0 ? 1 / 3 : sum(shares) / shares.length;
}

/** The points each unit of a level group took from real matches against the others, when every pair met; else null. */
function headToHead(context: Context, group: string[]): Map<string, number> | null {
  const members = new Set(group);
  const met = new Set<string>();
  const taken = new Map(group.map((unit) => [unit, 0]));
  for (const unit of group) {
    for (const round of realRounds(context, unit)) {
      if (!members.has(round.opponent as string)) continue;
      met.add(pairKey(unit, round.opponent as string));
      taken.set(unit, (taken.get(unit) ?? 0) + round.points);
    }
  }
  return met.size === (group.length * (group.length - 1)) / 2 ? taken : null;
}

/** Runs of units level on points, in an order already sorted by points. */
function levelGroups(units: string[], points: Map<string, number>): string[][] {
  const groups: string[][] = [];
  for (const unit of units) {
    const last = groups.at(-1);
    if (last && samePoints(points.get(last[0]) ?? 0, points.get(unit) ?? 0)) last.push(unit);
    else groups.push([unit]);
  }
  return groups;
}

/** Each unit's head-to-head key: its points against its level group, or 0 where head to head does nothing. */
function headToHeadKeys(context: Context, units: string[]): Map<string, number> {
  const keys = new Map<string, number>();
  for (const group of levelGroups(units, context.points)) {
    const taken = group.length > 1 ? headToHead(context, group) : null;
    for (const unit of group) keys.set(unit, taken?.get(unit) ?? 0);
  }
  return keys;
}

function valuesOf(context: Context, standing: TournamentStanding, h2h: number): Record<Candidate, number> {
  const entries = opponentEntries(context, standing.name);
  return {
    RS: standing.roomShare ?? 0,
    BH: sum(entries),
    'BH-C1': cutOne(entries),
    'BH-M': medianBuchholz(entries),
    SB: sonnebornBerger(context, standing.name),
    OMW: opponentsMatchWin(context, standing.name),
    H2H: h2h,
  };
}

const compareKeys = (first: number, second: number) => (Math.abs(first - second) < 1e-9 ? 0 : second - first);

/** Points, then the candidate; the sort is stable, so the units still level keep the engine's order. */
function orderBy(units: UnitValues[], candidate: Candidate): string[] {
  return [...units]
    .sort((first, second) =>
      samePoints(first.points, second.points)
        ? compareKeys(first.values[candidate], second.values[candidate])
        : second.points - first.points,
    )
    .map((unit) => unit.name);
}

/**
 * Every candidate's order of the playing units, from the engine's order of the standings (`ordered`: best first, its
 * tie decisions applied). Opponents are read among every ranked unit; the orders hold the playing units only.
 */
export function tiebreaksOf(
  state: TournamentState,
  ordered: TournamentStanding[],
  playing?: ReadonlySet<string>,
): TiebreakResult {
  const context: Context = {
    reading: readSwiss(state, ordered),
    points: new Map(ordered.map((standing) => [standing.name, pointsOf(standing)])),
    most: mostPerRound(state),
  };
  const own = ordered.filter((standing) => !playing || playing.has(standing.name));
  const h2h = headToHeadKeys(
    context,
    own.map((standing) => standing.name),
  );
  const units = own.map((standing) => ({
    name: standing.name,
    points: pointsOf(standing),
    rounds: roundsOf(context, standing.name),
    values: valuesOf(context, standing, h2h.get(standing.name) ?? 0),
  }));
  const orders = Object.fromEntries(
    CANDIDATES.map((candidate) => [candidate, orderBy(units, candidate)]),
  ) as Record<Candidate, string[]>;
  return { units, orders, most: context.most };
}

/** The candidates on a finished Swiss as the engine ranks it (`orderedQualificationTable`, its tie cards decided). */
export function swissTiebreaks(state: TournamentState, playing?: ReadonlySet<string>): TiebreakResult {
  return tiebreaksOf(state, orderedQualificationTable(state).ordered, playing);
}
