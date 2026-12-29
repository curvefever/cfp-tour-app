import type { Placed, Tournament } from './whole-run';

/** What one finished tournament says. The first three decide what is best; the rest is for information. */

export const MEASURES = [
  'top8',
  'top16',
  'inFinal',
  'finalistGames',
  'unitGames',
  'rounds',
  'win',
  'top3',
  'placesOff',
  'best3Below8',
  'lateTop',
  'lateReached',
  'underFive',
  'fewestGames',
  'repeats',
  'bestEarlyOut',
  'ties',
  'inBracket',
  'absentInBracket',
  'finalists',
] as const;

export type Measure = (typeof MEASURES)[number];
export type RunMeasures = Record<Measure, number>;

/** Units sharing a rank take the places from the first of theirs on: the groups best first. */
function levelGroups(placed: Placed[]): string[][] {
  const byRank = new Map<number, string[]>();
  for (const { name, rank } of placed) byRank.set(rank, [...(byRank.get(rank) ?? []), name]);
  return [...byRank].sort(([first], [second]) => first - second).map(([, names]) => names);
}

/**
 * Each unit's share of the first `size` places: 1 inside, 0 outside, and units level across the last place share the
 * places left (3 level units for 1 place: a third each).
 */
export function shareWithin(placed: Placed[], size: number): Map<string, number> {
  const shares = new Map<string, number>();
  let seen = 0;
  for (const names of levelGroups(placed)) {
    const taken = Math.min(names.length, Math.max(0, size - seen));
    for (const name of names) shares.set(name, taken / names.length);
    seen += names.length;
  }
  return shares;
}

/** Each unit's place, 1 the best; units sharing a rank take the middle of the shared places. */
function middlePlaces(placed: Placed[]): Map<string, number> {
  const places = new Map<string, number>();
  let seen = 0;
  for (const names of levelGroups(placed)) {
    for (const name of names) places.set(name, seen + (names.length + 1) / 2);
    seen += names.length;
  }
  return places;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const average = (values: number[]) => sum(values) / values.length;

export interface Standing {
  placed: Placed[];
  finalists: string[];
  /** The units that came, strongest first. */
  truth: string[];
  /** Those of them who missed round 1. */
  late: ReadonlySet<string>;
}

/** What the final places say, against the true order. */
export function placeMeasures({ placed, finalists, truth, late }: Standing) {
  const sizes = [1, 3, 8, 16] as const;
  const [first, three, eight, sixteen] = sizes.map((size) => shareWithin(placed, size));
  const inside = (shares: Map<string, number>, units: string[]) =>
    sum(units.map((unit) => shares.get(unit) as number));
  const places = middlePlaces(placed);
  const deserving = new Set(truth.slice(0, finalists.length));
  const lateTop = truth.slice(0, 16).filter((unit) => late.has(unit));
  return {
    top8: inside(eight, truth.slice(0, 8)),
    top16: inside(sixteen, truth.slice(0, 16)),
    top3: inside(three, truth.slice(0, 3)),
    win: inside(first, truth.slice(0, 1)),
    inFinal: finalists.filter((unit) => deserving.has(unit)).length / finalists.length,
    placesOff: average(
      truth.slice(0, 8).map((unit, place) => Math.abs((places.get(unit) as number) - place - 1)),
    ),
    best3Below8: 3 - inside(eight, truth.slice(0, 3)),
    lateTop: lateTop.length,
    lateReached: inside(sixteen, lateTop),
  };
}

/** Meetings of two units that had already met in an earlier bracket room. */
export function repeatMeetings(rooms: string[][]): number {
  const met = new Set<string>();
  let repeats = 0;
  for (const room of rooms) {
    const names = [...room].sort();
    names.forEach((first, index) => {
      for (const second of names.slice(index + 1)) {
        const pair = `${first}|${second}`;
        if (met.has(pair)) repeats += 1;
        met.add(pair);
      }
    });
  }
  return repeats;
}

export function measureTournament(run: Tournament): RunMeasures {
  const { units, strengths, absences, games, finalists } = run;
  const truth = units
    .filter((unit) => !absences.noShows.has(unit))
    .sort((first, second) => (strengths.get(second) as number) - (strengths.get(first) as number));
  const played = (unit: string) => games.get(unit) ?? 0;
  return {
    ...placeMeasures({ placed: run.placed, finalists, truth, late: absences.late }),
    finalistGames: average(finalists.map(played)),
    unitGames: average(truth.map(played)),
    rounds: run.rounds,
    underFive: truth.filter((unit) => played(unit) < 5).length / truth.length,
    fewestGames: Math.min(...truth.map(played)),
    repeats: repeatMeetings(run.bracketRooms),
    // Out before the last two rounds: it was last seated in an earlier one.
    bestEarlyOut: (run.lastSeated.get(truth[0]) as number) < run.rounds - 2 ? 1 : 0,
    ties: run.ties,
    inBracket: run.inBracket.size,
    absentInBracket: [...absences.noShows].filter((unit) => run.inBracket.has(unit)).length,
    finalists: finalists.length,
  };
}
