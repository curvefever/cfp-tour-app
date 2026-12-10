import { samePoints } from '../../src/domain/tournament/standing-compare';
import {
  everyPairMet,
  fidePlacedCount,
  orderGroup,
  roomShareOrder,
  VARIANTS,
  type GroupUnit,
  type Meeting,
  type Variant,
} from './swiss-h2h-variants';

/** The groups of units level on points of a finished Swiss, and each variant's order of them (D5). */

/** What a group needs of the reader: a unit's counted rounds, a real match carrying the opponent. */
export type ReadRounds = ReadonlyMap<
  string,
  ReadonlyArray<{ roundIndex: number; opponent: string | null; points: number }>
>;

/** Units level on points: who met whom, and each variant's order of them. */
export interface TiedGroup {
  members: string[];
  allMet: boolean;
  /** The units FIDE 6.3 places by head to head: 0 means room share orders the whole group. */
  f63Placed: number;
  /** Room share's order and each variant's, over the members. */
  orders: Record<'RS' | Variant, string[]>;
  meetings: Meeting[];
}

/** The meetings among `names`, one per pair, read from the smaller name's side with both units' points summed. */
export function meetingsAmong(reading: ReadRounds, names: readonly string[]): Meeting[] {
  const members = new Set(names);
  const byPair = new Map<string, Meeting>();
  for (const name of names) {
    for (const round of reading.get(name) ?? []) {
      const other = round.opponent;
      if (other === null || !members.has(other) || name > other) continue;
      const otherPoints =
        reading.get(other)?.find((entry) => entry.roundIndex === round.roundIndex)?.points ?? 0;
      const key = `${name}\n${other}`;
      const meeting = byPair.get(key) ?? { first: name, second: other, firstPoints: 0, secondPoints: 0 };
      meeting.firstPoints += round.points;
      meeting.secondPoints += otherPoints;
      byPair.set(key, meeting);
    }
  }
  return [...byPair.values()];
}

/** Runs of consecutive entries level on points, in an order already sorted by points. */
export function levelRunsOf<T>(items: readonly T[], pointsOf: (item: T) => number): T[][] {
  const runs: T[][] = [];
  for (const item of items) {
    const last = runs.at(-1);
    if (last && samePoints(pointsOf(last[0]), pointsOf(item))) last.push(item);
    else runs.push([item]);
  }
  return runs;
}

/** One group (units in the engine's order): its meetings, whether every pair met, and every variant's order. */
export function tiedGroupOf(units: GroupUnit[], reading: ReadRounds, win: number): TiedGroup {
  const members = units.map((unit) => unit.name);
  const meetings = meetingsAmong(reading, members);
  const input = { units, meetings, win };
  return {
    members,
    allMet: everyPairMet(members, meetings),
    f63Placed: fidePlacedCount(input),
    meetings,
    orders: {
      RS: roomShareOrder(units),
      ...(Object.fromEntries(VARIANTS.map((variant) => [variant, orderGroup(variant, input)])) as Record<
        Variant,
        string[]
      >),
    },
  };
}
