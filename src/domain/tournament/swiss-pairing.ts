import { hasPlayedAnyMatch } from './absences';
import { computeQualificationStandings, walkoverNames } from './advancement';
import { rankingPoints, samePoints } from './standing-compare';
import { lateJoinersOf } from './late-joiners';
import { levelRuns } from './level-runs';
import { meetingCounts, roomPairKey } from './room-history';
import { isAbsentBye } from './room-results';
import { countsWalkoverAsBye } from './rule-versions';
import { closestPairing, type Pair, type PairingSearch } from './swiss-closest-pairing';
import type { RoomSize, RoundAssignment, TournamentState } from './types';

/** The most steps the absentees' rematch-free search may take. */
const MAX_SEARCH_STEPS = 100_000;

/** The units to pair, best first, and what each is worth in the standings (null: nothing played yet). */
interface RankedField {
  ranked: string[];
  joiners: string[];
  points: Map<string, number | null>;
}

/**
 * The units in standings order (those missing from the standings after them); the late joiners without a level apart.
 * A unit that came back (`unit-return.ts`) is a late joiner of the round, but has a level when it has played and its
 * standings points are not null (a warm-up that counts for nothing leaves them null; a counted round it was absent
 * from gives 0): its own standings points.
 */
function rankedField(state: TournamentState, activeNames: string[], throughRoundIndex: number): RankedField {
  const all = computeQualificationStandings(state);
  const pointsOf = (name: string) => {
    const entry = all.find((standing) => standing.name === name);
    return entry ? rankingPoints(entry) : null;
  };
  const hasLevel = (name: string) => hasPlayedAnyMatch(state, name) && pointsOf(name) !== null;
  const joiners = lateJoinersOf(state, throughRoundIndex).filter(
    (name) => activeNames.includes(name) && !hasLevel(name),
  );
  const standings = all.filter((entry) => activeNames.includes(entry.name) && !joiners.includes(entry.name));
  const ranked = standings.map((entry) => entry.name);
  for (const name of activeNames) {
    if (!ranked.includes(name) && !joiners.includes(name)) ranked.push(name);
  }
  const points = new Map(standings.map((entry) => [entry.name, rankingPoints(entry)]));
  return { ranked, joiners, points };
}

/**
 * Per unit, the free wins of the Swiss rounds through `throughRoundIndex`: a bye it was present for (a bye taken while
 * likely absent earns nothing and is not one) and a walkover win (a room of two whose other unit was absent or removed
 * while it was present; a room both missed gives nobody one). Counted and uncounted rounds alike.
 */
export function freeWinCounts(state: TournamentState, throughRoundIndex: number): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  state.rounds.forEach((round, roundIndex) => {
    if (!round.isSwiss || roundIndex > throughRoundIndex) return;
    for (const name of state.byes[roundIndex] ?? []) {
      if (!isAbsentBye(state, roundIndex, name)) add(name);
    }
    for (const name of walkoverNames(state, roundIndex, round).lone) add(name);
  });
  return counts;
}

/** What the bye counts: the byes each unit was given (`poolingByeCounts`), and from `pointsVersion` 7 its free wins, a walkover win counting as a bye. */
function byeCountsOf(state: TournamentState, throughRoundIndex: number): Record<string, number> {
  return countsWalkoverAsBye(state) ? freeWinCounts(state, throughRoundIndex) : state.poolingByeCounts;
}

/** The bye of an odd field: of the units with the fewest byes so far (from `pointsVersion` 7, free wins), the lowest ranked. A late joiner takes it only when nobody else is left. */
function pickBye(field: RankedField, byeCounts: Record<string, number>): string {
  const eligible = field.ranked.length ? field.ranked : field.joiners;
  const fewest = Math.min(...eligible.map((name) => byeCounts[name] ?? 0));
  return eligible.filter((name) => (byeCounts[name] ?? 0) === fewest).at(-1) as string;
}

/** The units of equal standing points, best group first; each group in standings order. */
function scoreGroups(field: RankedField): string[][] {
  const pointsOf = (name: string) => field.points.get(name) ?? null;
  return levelRuns(field.ranked, (name, first) => samePoints(pointsOf(name), pointsOf(first))).map((run) =>
    field.ranked.slice(run.first, run.last + 1),
  );
}

/** The late joiners go to the end of the score group that holds the middle rank, so each meets a middle-ranked unit. */
function withJoiners(groups: string[][], joiners: string[]): string[][] {
  if (!joiners.length) return groups;
  if (!groups.length) return [joiners];
  const total = groups.reduce((sum, group) => sum + group.length, 0);
  const middle = Math.floor(total / 2);
  let before = 0;
  return groups.map((group) => {
    const holdsMiddle = middle >= before && middle < before + group.length;
    before += group.length;
    return holdsMiddle ? [...group, ...joiners] : group;
  });
}

/** What the plain rule pairs: every unit's partner, and the score group it is paired in (a floater counts to the group it floats into). */
interface PlainPairing {
  order: string[];
  position: Map<string, number>;
  partner: Map<string, string>;
  groupOf: Map<string, number>;
}

/** Each group pairs its top half against its bottom half; an odd group sends its lowest unit down, to be paired first in the next group. */
function plainPairing(groups: string[][]): PlainPairing {
  const partner = new Map<string, string>();
  const groupOf = new Map<string, number>();
  let floater: string[] = [];
  for (const [index, group] of groups.entries()) {
    const members = [...floater, ...group];
    floater = members.length % 2 !== 0 && index < groups.length - 1 ? [members.pop() as string] : [];
    const half = members.length / 2;
    for (const [position, name] of members.entries()) {
      groupOf.set(name, index);
      partner.set(name, members[position < half ? position + half : position - half]);
    }
  }
  const order = groups.flat();
  return { order, position: new Map(order.map((name, index) => [name, index])), partner, groupOf };
}

/**
 * The opponents to try for the highest unpaired unit, in order: its partner of the plain pairing, then the rest of its
 * group by nearness to that partner (the lower ranked first when two are as near), then the groups below in order.
 */
function opponentPreference(unit: string, others: string[], plain: PlainPairing): string[] {
  const { position } = plain;
  const anchor = position.get(plain.partner.get(unit) as string) as number;
  const group = plain.groupOf.get(unit);
  const sameGroup = others.filter((name) => plain.groupOf.get(name) === group);
  const below = others.filter((name) => plain.groupOf.get(name) !== group);
  const distance = (name: string) => Math.abs((position.get(name) as number) - anchor);
  sameGroup.sort((first, second) => {
    if (first === plain.partner.get(unit)) return -1;
    if (second === plain.partner.get(unit)) return 1;
    return (
      distance(first) - distance(second) || (position.get(second) as number) - (position.get(first) as number)
    );
  });
  return [...sameGroup, ...below];
}

/** The points each unit is paired on: its own, or for a late joiner (or a unit with none yet) those of the score group it is placed in; none at all counts 0. */
function pairingPoints(groups: string[][], points: ReadonlyMap<string, number | null>): Map<string, number> {
  return new Map(
    groups.flatMap((group) => {
      const level = points.get(group[0]) ?? 0;
      return group.map((name): [string, number] => [name, points.get(name) ?? level]);
    }),
  );
}

/** The units of the field that are likely absent, in standings order. */
function absenteesOf(field: RankedField, likelyAbsent: ReadonlySet<string>): string[] {
  return field.ranked.filter((name) => likelyAbsent.has(name));
}

/** The pairs of `absentees` in standings order (1st v 2nd, 3rd v 4th), no pair that has met while one can be avoided: the first unit tries the next ones in order. */
function absenteePairs(absentees: string[], met: Set<string>): Pair[] {
  const pairs: Pair[] = [];
  let steps = 0;
  const search = (remaining: string[]): boolean => {
    if (!remaining.length) return true;
    steps += 1;
    if (steps > MAX_SEARCH_STEPS) return false;
    const [unit, ...others] = remaining;
    for (const opponent of others) {
      if (met.has(roomPairKey(unit, opponent))) continue;
      pairs.push([unit, opponent]);
      if (search(others.filter((name) => name !== opponent))) return true;
      pairs.pop();
    }
    return false;
  };
  if (search(absentees)) return pairs;
  // Every pairing has a rematch: the plain order, 1st v 2nd, 3rd v 4th.
  return absentees.flatMap((name, index): Pair[] => (index % 2 === 0 ? [[name, absentees[index + 1]]] : []));
}

/** The field without `names`. */
function without(field: RankedField, names: ReadonlySet<string>): RankedField {
  return {
    ...field,
    ranked: field.ranked.filter((name) => !names.has(name)),
    joiners: field.joiners.filter((name) => !names.has(name)),
  };
}

/** What `swissPair` is given: the units to draw, the round they are drawn after, the room shape and the state. */
export interface SwissPairOptions {
  activeNames: string[];
  throughRoundIndex: number;
  roomSize: RoomSize;
  state: TournamentState;
  /** The likely absentees to pair together; empty when the round or the version rules it out. */
  likelyAbsent?: ReadonlySet<string>;
}

/** The round's draw before it is seated: the bye, the likely absentees paired together, and the search over the present units. */
interface SwissDraw {
  byeName: string | null;
  absentBye: boolean;
  poolingByeCounts: Record<string, number>;
  absenteePairs: Pair[];
  search: PairingSearch;
}

/** The bye of the round and the likely absentees that pair together, in standings order. */
function byeAndAbsentees(field: RankedField, options: SwissPairOptions) {
  const absentees = absenteesOf(field, options.likelyAbsent ?? new Set<string>());
  const oddField = (field.ranked.length + field.joiners.length) % 2 !== 0;
  let byeName: string | null = null;
  if (oddField && absentees.length % 2 !== 0) byeName = absentees[absentees.length - 1];
  else if (oddField) {
    const counts = byeCountsOf(options.state, options.throughRoundIndex);
    byeName = pickBye(without(field, new Set(absentees)), counts);
  }
  // The absentees that pair together: all but the bye-taker, and in an even field with an odd number, all but the last.
  const waiting = absentees.filter((name) => name !== byeName);
  const together = waiting.slice(0, waiting.length - (waiting.length % 2));
  return { byeName, absentBye: byeName !== null && absentees.includes(byeName), together };
}

function swissDraw(options: SwissPairOptions): SwissDraw {
  const { activeNames, throughRoundIndex, roomSize, state } = options;
  if (roomSize.ideal !== 2) {
    throw new Error(
      `swissPair requires a head-to-head room shape (roomSize.ideal === 2) — got ${roomSize.ideal}.`,
    );
  }
  const field = rankedField(state, activeNames, throughRoundIndex);
  const meetings = meetingCounts(state, throughRoundIndex, (roundIndex) =>
    Boolean(state.rounds[roundIndex]?.isSwiss),
  );
  const { byeName, absentBye, together } = byeAndAbsentees(field, options);
  const poolingByeCounts = { ...state.poolingByeCounts };
  if (byeName) poolingByeCounts[byeName] = (poolingByeCounts[byeName] ?? 0) + 1;
  const presentField = without(field, new Set([...together, ...(byeName ? [byeName] : [])]));

  const groups = withJoiners(scoreGroups(presentField), presentField.joiners);
  const plain = plainPairing(groups);
  const search = closestPairing({
    order: plain.order,
    preference: (unit, others) => opponentPreference(unit, others, plain),
    points: pairingPoints(groups, field.points),
    meetings,
  });
  const pairedAbsentees = absenteePairs(together, new Set(meetings.keys()));
  return { byeName, absentBye, poolingByeCounts, absenteePairs: pairedAbsentees, search };
}

/** The search behind a Swiss round's draw of the present units: its pairs and whether it stopped at the step cap. */
export function swissPairingSearch(options: SwissPairOptions): PairingSearch {
  return swissDraw(options).search;
}

/**
 * The draw of an adaptive Swiss round (head-to-head rooms of two). An odd field gives the bye first (the lowest ranked
 * unit with the fewest byes, from `pointsVersion` 7 the fewest free wins: a walkover win counts as a bye). The rest
 * are grouped by standing points, best group first. No pair meets twice while a
 * pairing without a rematch exists, and of those pairings the one with the closest points is drawn: the lowest sum of
 * the squared points gaps of its pairs (a late joiner counts the points of the score group it is placed in). Of equally
 * close pairings the one nearest the plain rule wins: each group pairs its top half against its bottom half, and an odd
 * group sends its lowest unit down to the next. When every pairing has a rematch, the fewest pairs that have met, then
 * the fewest earlier meetings over them (no third meeting while a second will do), then the closest points. Meetings
 * are counted in Swiss rounds only. Rooms are numbered in pairing order, the bye comes last without a room.
 *
 * With `likelyAbsent` (`absenceVersion` 4, a round after the tournament's first) the likely absentees are kept apart
 * from the present units: with an odd field and an odd number of them the last takes the bye (flagged `absentBye`),
 * the others pair among themselves in standings order (a leftover one in an even field joins the normal pairing), the
 * present units are paired as above over the field without them, and the absentee rooms come after the present ones.
 */
export function swissPair(options: SwissPairOptions): {
  seeded: RoundAssignment[];
  byeName: string | null;
  poolingByeCounts: Record<string, number>;
} {
  const { byeName, absentBye, poolingByeCounts, absenteePairs: absentPairs, search } = swissDraw(options);
  const allPairs = [...search.pairs, ...absentPairs];
  const seeded: RoundAssignment[] = allPairs.flatMap(([first, second], index) => [
    { name: first, room: index + 1, isLucky: false },
    { name: second, room: index + 1, isLucky: false },
  ]);
  if (byeName)
    seeded.push({
      name: byeName,
      room: null,
      isLucky: false,
      ...(absentBye ? { absentBye: true as const } : {}),
    });
  return { seeded, byeName, poolingByeCounts };
}
