import { distributeRooms, splitAdvancement } from './room-distribution';
import type { RoomSize } from './types';

/**
 * The shared-Final double elimination in full rooms of teams: a search over every way to play winners and losers rounds
 * in rooms of the full size or one short, for the plan that cuts no harder than half a room, then has the fewest short
 * rooms, then the fewest rounds, then the most even cuts.
 */

/** A dropped unit must play its first losers-bracket round within this many winners-bracket rounds. */
export const MAX_WB_ROUNDS_BEFORE_LB = 2;

/** A second losers round in a row takes no new drops. */
const MAX_LOSERS_ROUNDS_IN_A_ROW = 2;
const MAX_KEPT_SHARE = 0.8;
/** The share kept that an even cut is measured against. */
const EVEN_KEPT_SHARE = 0.6;
/** Added to a round's unevenness when its rooms can't all send the same number. */
const UNEVEN_SEND_COST = 0.05;
const TOLERANCE = 1e-9;

export interface SharedBracketRound {
  rooms: number[];
  byeCount: number;
  players: number;
  advTotal: number;
  advPerRoom: number;
  luckyCount: number;
}

export type SharedWinnersRound = SharedBracketRound & { dropCount: number };
export type SharedLosersRound = SharedBracketRound & { afterWbIndex: number };

/** Both brackets of a shared Final, and the losers round that takes each winners round's drops. */
export interface SharedBracketPlan {
  winners: SharedWinnersRound[];
  losers: SharedLosersRound[];
  losersDestinationByWinnersRound: Array<number | null>;
}

interface FullRoomsInput {
  roomSize: RoomSize;
  finalSize: number;
  lbQualifiers: number;
}

/** One round of a plan: `from` units play it and `to` go on. */
interface Cut {
  bracket: 'winners' | 'losers';
  from: number;
  to: number;
}

/** Where a plan stands after a round. */
interface Stand {
  winners: number;
  /** In the losers bracket, the waiting drops not counted. */
  losers: number;
  /** Dropped from the winners bracket, with no losers round played yet. */
  waiting: number;
  /** The winners rounds the waiting drops have waited. */
  waited: number;
  losersRoundsInARow: number;
}

/** Compared in this order: how far cuts go below half a room, rooms one short, rounds, unevenness. */
type Cost = readonly number[];

interface Path {
  cost: Cost;
  cuts: Cut[];
}

interface Search {
  roomSize: RoomSize;
  winnersPlaces: number;
  lbQualifiers: number;
  memo: Map<string, Path | null>;
  /** `seatsOf` by count: every cut of the search asks for it. */
  seats: Map<number, number[] | null>;
}

/** The rooms of `count` units, or null when they can't all be full or one short. */
function seatsOf({ roomSize, seats }: Search, count: number): number[] | null {
  const known = seats.get(count);
  if (known !== undefined) return known;
  const rooms = distributeRooms(count, roomSize);
  const fits = rooms.every((size) => size >= roomSize.min && size <= roomSize.max);
  const seated = rooms.length > 0 && fits ? rooms : null;
  seats.set(count, seated);
  return seated;
}

/** The share of a room that half a room, rounded down, is. */
const halfRoomShare = ({ roomSize }: Search) => Math.floor(roomSize.max / 2) / roomSize.max;

function keepsAllowedShare(search: Search, from: number, to: number): boolean {
  return to >= from * halfRoomShare(search) - TOLERANCE && to <= from * MAX_KEPT_SHARE + TOLERANCE;
}

/** The counts from `least` to below `from`, fewest first. */
const countsBelow = (from: number, least: number) =>
  Array.from({ length: Math.max(0, from - least) }, (_, offset) => least + offset);

/** What a winners round may keep: full rooms' worth, or from the last one its places in the Final. */
function winnersKeeps(search: Search, from: number): number[] {
  const { winnersPlaces, roomSize } = search;
  return countsBelow(from, winnersPlaces).filter(
    (to) => to === winnersPlaces || (to % roomSize.max === 0 && keepsAllowedShare(search, from, to)),
  );
}

function losersKeeps(search: Search, from: number): number[] {
  const { lbQualifiers } = search;
  return countsBelow(from, lbQualifiers).filter(
    (to) => to === lbQualifiers || keepsAllowedShare(search, from, to),
  );
}

function roundCost(search: Search, rooms: number[], { from, to }: Cut): Cost {
  const belowHalf = Math.log((halfRoomShare(search) * from) / to);
  const short = rooms.filter((size) => size < search.roomSize.max).length;
  const unevenSend = to % rooms.length ? UNEVEN_SEND_COST : 0;
  const unevenness = Math.log(to / from / EVEN_KEPT_SHARE) ** 2 + unevenSend;
  return [belowHalf < TOLERANCE ? 0 : belowHalf, short, 1, unevenness];
}

/** The cheaper of two plans; on a tie the first. */
function cheaperOf(first: Path | null, second: Path | null): Path | null {
  if (!first || !second) return first ?? second;
  const differs = second.cost.findIndex((value, index) => Math.abs(value - first.cost[index]) > TOLERANCE);
  return differs !== -1 && second.cost[differs] < first.cost[differs] ? second : first;
}

/** The cheapest plan that plays one of `cuts` next, each leading to the stand `after` gives. */
function bestNextRound(search: Search, cuts: Cut[], after: (cut: Cut) => Stand): Path | null {
  let best: Path | null = null;
  for (const cut of cuts) {
    const rooms = seatsOf(search, cut.from);
    const rest = rooms && bestRest(search, after(cut));
    if (!rooms || !rest) continue;
    const step = roundCost(search, rooms, cut);
    const cost = rest.cost.map((value, index) => value + step[index]);
    best = cheaperOf(best, { cost, cuts: [cut, ...rest.cuts] });
  }
  return best;
}

function bestWinnersRound(search: Search, stand: Stand): Path | null {
  const from = stand.winners;
  const cuts = winnersKeeps(search, from).map((to): Cut => ({ bracket: 'winners', from, to }));
  return bestNextRound(search, cuts, ({ to }) => ({
    winners: to,
    losers: stand.losers,
    waiting: stand.waiting + from - to,
    waited: stand.waited + 1,
    losersRoundsInARow: 0,
  }));
}

/** A losers round takes the units still in the losers bracket and every drop waiting. */
function bestLosersRound(search: Search, stand: Stand): Path | null {
  const from = stand.losers + stand.waiting;
  const cuts = losersKeeps(search, from).map((to): Cut => ({ bracket: 'losers', from, to }));
  return bestNextRound(search, cuts, ({ to }) => ({
    winners: stand.winners,
    losers: to,
    waiting: 0,
    waited: 0,
    losersRoundsInARow: stand.losersRoundsInARow + 1,
  }));
}

/**
 * What can follow a stand depends on its losers and waiting drops only together: a losers round takes both, and `waited`,
 * 0 exactly when no drop waits, tells whether any does.
 */
const standId = ({ winners, losers, waiting, waited, losersRoundsInARow }: Stand) =>
  [winners, losers + waiting, waited, losersRoundsInARow].join(',');

/** The cheapest way to play out from `stand`, or null when there is none. */
function bestRest(search: Search, stand: Stand): Path | null {
  const id = standId(stand);
  const known = search.memo.get(id);
  if (known !== undefined) return known;
  const winnersDone = stand.winners === search.winnersPlaces;
  const done = winnersDone && stand.waiting === 0 && stand.losers === search.lbQualifiers;
  let best: Path | null = done ? { cost: [0, 0, 0, 0], cuts: [] } : null;
  const dropsMayWait = stand.waiting === 0 || stand.waited < MAX_WB_ROUNDS_BEFORE_LB;
  if (!done && !winnersDone && dropsMayWait) best = bestWinnersRound(search, stand);
  if (!done && stand.losersRoundsInARow < MAX_LOSERS_ROUNDS_IN_A_ROW) {
    best = cheaperOf(best, bestLosersRound(search, stand));
  }
  search.memo.set(id, best);
  return best;
}

function planFromCuts(search: Search, cuts: Cut[]): SharedBracketPlan {
  const plan: SharedBracketPlan = { winners: [], losers: [], losersDestinationByWinnersRound: [] };
  const { winners, losers, losersDestinationByWinnersRound: destinations } = plan;
  for (const { bracket, from, to } of cuts) {
    const rooms = seatsOf(search, from) ?? [];
    const split = splitAdvancement(to, 0, rooms.length);
    const round = { rooms, byeCount: 0, players: from, advTotal: to, ...split };
    if (bracket === 'winners') {
      winners.push({ ...round, dropCount: from - to });
      destinations.push(null);
    } else {
      destinations.forEach((destination, index) => {
        destinations[index] = destination ?? losers.length;
      });
      losers.push({ ...round, afterWbIndex: winners.length - 1 });
    }
  }
  return plan;
}

/**
 * The plan for `seedTotal` units, or null when rooms of the full size or one short hold none (11 units, or 12 with 4 LB
 * qualifiers, in rooms of five).
 */
export function planSharedFinalInFullRooms(
  seedTotal: number,
  { roomSize, finalSize, lbQualifiers }: FullRoomsInput,
): SharedBracketPlan | null {
  const search: Search = {
    roomSize,
    winnersPlaces: finalSize - lbQualifiers,
    lbQualifiers,
    memo: new Map(),
    seats: new Map(),
  };
  const start = { winners: seedTotal, losers: 0, waiting: 0, waited: 0, losersRoundsInARow: 0 };
  const best = bestWinnersRound(search, start);
  return best && planFromCuts(search, best.cuts);
}
