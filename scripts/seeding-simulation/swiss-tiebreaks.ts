import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { matchResultSettings, matchResultsWalkover } from '../../src/domain/tournament/match-results';
import { presentUnitCount, roomUnitCount } from '../../src/domain/tournament/room-results';
import { rankingPoints, samePoints } from '../../src/domain/tournament/standing-compare';
import type { TournamentStanding, TournamentState } from '../../src/domain/tournament/types';
import { VARIANTS, type GroupUnit, type Variant } from './swiss-h2h-variants';
import { levelRunsOf, tiedGroupOf, type TiedGroup } from './swiss-tied-groups';

/**
 * The Swiss tie-break candidates (E2, "The Swiss tie-break compared", and D5, "The Swiss tie-break review"): one reader
 * of a finished Swiss, then each candidate. A scalar candidate is a key after points: points, the key, room share, the
 * engine's order. A head-to-head variant orders each group of units level on points (`swiss-h2h-variants.ts`).
 *   RS room share alone; TODAY, F63, SWEEP, PAIR the head-to-head variants, TODAY being the engine's own rule;
 *   BH, BH-C1, BH-M, SB, OMW the opponent-strength keys of E2, kept as reference columns.
 */

export const SCALARS = ['RS', 'BH', 'BH-C1', 'BH-M', 'SB', 'OMW'] as const;
export type Scalar = (typeof SCALARS)[number];
export const CANDIDATES = ['RS', ...VARIANTS, 'BH', 'BH-C1', 'BH-M', 'SB', 'OMW'] as const;
export type Candidate = Scalar | Variant;
export const isVariant = (candidate: Candidate): candidate is Variant =>
  (VARIANTS as readonly string[]).includes(candidate);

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
  /** The scalar candidates' keys; a variant orders a group, it has no key. */
  values: Record<Scalar, number>;
}

export interface TiebreakResult {
  /** The playing units in the engine's order, with their values. */
  units: UnitValues[];
  orders: Record<Candidate, string[]>;
  /** The groups of playing units level on points, best group first. */
  groups: TiedGroup[];
  /** M: the most a unit can take in each counted round (the Win points × the round's games). */
  most: Map<number, number>;
}

/** The counted Swiss rounds of a state, by index. */
export const countedSwissRounds = (state: TournamentState): number[] =>
  state.rounds.flatMap((round, index) => (round.isSwiss && !round.excludeFromStandings ? [index] : []));

const pointsOf = (standing: TournamentStanding) => rankingPoints(standing) ?? 0;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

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

function valuesOf(context: Context, standing: TournamentStanding): Record<Scalar, number> {
  const entries = opponentEntries(context, standing.name);
  return {
    RS: standing.roomShare ?? 0,
    BH: sum(entries),
    'BH-C1': cutOne(entries),
    'BH-M': medianBuchholz(entries),
    SB: sonnebornBerger(context, standing.name),
    OMW: opponentsMatchWin(context, standing.name),
  };
}

const compareKeys = (first: number, second: number) => (Math.abs(first - second) < 1e-9 ? 0 : second - first);

/** Points, then the key, then room share; the sort is stable, so the units still level keep the engine's order. */
function orderBy(units: UnitValues[], candidate: Scalar): string[] {
  return [...units]
    .sort((first, second) =>
      samePoints(first.points, second.points)
        ? compareKeys(first.values[candidate], second.values[candidate]) ||
          compareKeys(first.values.RS, second.values.RS)
        : second.points - first.points,
    )
    .map((unit) => unit.name);
}

/** The most a unit can take from one meeting: the largest round's Win points. */
const winOf = (most: Map<number, number>) => Math.max(0, ...most.values());

/**
 * Every ranked unit's group (the engine reads head to head over all ranked units level on points, a unit that never
 * played included): each variant's order of the whole standings, a group at a time.
 */
function variantOrders(context: Context, ordered: TournamentStanding[], playing: (name: string) => boolean) {
  const share = new Map(ordered.map((standing) => [standing.name, standing.roomShare ?? 0]));
  const win = winOf(context.most);
  const runs = levelRunsOf(
    ordered.map((standing) => standing.name),
    (name) => context.points.get(name) ?? 0,
  );
  const unitsOf = (names: string[]): GroupUnit[] =>
    names.map((name) => ({ name, roomShare: share.get(name) ?? 0 }));
  const groups: TiedGroup[] = [];
  const orders = Object.fromEntries(VARIANTS.map((variant) => [variant, [] as string[]])) as Record<
    Variant,
    string[]
  >;
  for (const run of runs) {
    const whole = run.length > 1 ? tiedGroupOf(unitsOf(run), context.reading, win) : null;
    for (const variant of VARIANTS) {
      orders[variant].push(...(whole ? whole.orders[variant] : run).filter(playing));
    }
    const present = run.filter(playing);
    if (present.length < 2) continue;
    groups.push(
      present.length === run.length && whole ? whole : tiedGroupOf(unitsOf(present), context.reading, win),
    );
  }
  return { orders, groups };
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
  const isPlaying = (name: string) => !playing || playing.has(name);
  const units = ordered
    .filter((standing) => isPlaying(standing.name))
    .map((standing) => ({
      name: standing.name,
      points: pointsOf(standing),
      rounds: roundsOf(context, standing.name),
      values: valuesOf(context, standing),
    }));
  const { orders: variants, groups } = variantOrders(context, ordered, isPlaying);
  const orders = Object.fromEntries(
    CANDIDATES.map((candidate) => [
      candidate,
      (VARIANTS as readonly string[]).includes(candidate)
        ? variants[candidate as Variant]
        : orderBy(units, candidate as Scalar),
    ]),
  ) as Record<Candidate, string[]>;
  return { units, orders, groups, most: context.most };
}

/** The candidates on a finished Swiss as the engine ranks it (`orderedQualificationTable`, its tie cards decided). */
export function swissTiebreaks(state: TournamentState, playing?: ReadonlySet<string>): TiebreakResult {
  return tiebreaksOf(state, orderedQualificationTable(state).ordered, playing);
}
