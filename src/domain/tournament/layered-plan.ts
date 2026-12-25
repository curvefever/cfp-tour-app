import { appNumber as app, nearestText, typedNumber as yours, type PlanNumber } from './app-written-bracket';
import { expectedToPlay } from './bracket-entry-default';
import {
  everyoneInEven,
  HEAD_TO_HEAD_BRACKET_ROUNDS,
  HEAD_TO_HEAD_MIN_IN_BRACKET,
  HEAD_TO_HEAD_TOP_LEVELS,
  HEAD_TO_HEAD_WORDS,
  headToHeadShapes,
} from './layered-plan-head-to-head';
import {
  chooseShortSize,
  inWords,
  SHORT_WORDS,
  shortBrackets,
  shortFloor,
  shortRounds,
  shortSizeReason,
  type ShortBracket,
} from './layered-plan-short';
import {
  compareKeys,
  topKey,
  createBracketSearch,
  HEAD_TO_HEAD_KEY,
  headToHeadRooms,
  ROUNDS_AFTER_THE_BRACKET_ROUNDS,
  ROUNDS_OFF_INDEX,
  type Bracket,
  type BracketRound,
  type EntryLevel,
  type LevelName,
  type SemiOthers,
  type SearchSettings,
} from './layered-search';
import { GROUP_EXIT_ADVICE } from './group-exit';
import { seatInFullRooms, seatLevel, seatsNormally } from './layered-seating';
import type { RoomSize } from './types';

/**
 * The layered bracket's plan (`docs/rules.md`, "Layered bracket"): from the number of players, the room size and what the
 * organiser typed, how many are in the bracket, the levels, the rooms of every round and who stays, each number with
 * who set it and the reason, or a refusal in plain words. Pure: no generation, no transition, no sync code, and
 * nothing here names a game format. The shape of a bracket is fixed by rules (`layered-search.ts`); this file chooses
 * the number in the bracket and puts a plan together. In head to head (`headToHeadRooms`) the entry shapes, the size
 * rule, the floors and the words are their own (`layered-plan-head-to-head.ts`). A field under the usual floor gets a
 * short bracket (`layered-plan-short.ts`).
 */

/** The usual floor, unless rooms are full ones: under it in the bracket a layered bracket is a short one. */
export const LAYERED_MIN_IN_BRACKET = 18;
/** Up to this many in the bracket a plan has two levels; from one more, three. */
export const TWO_LEVEL_MAX_IN_BRACKET = 40;
/**
 * Bracket rounds (the rounds after the table, the last semi-final and the Final included) the app designs with, by the
 * number of levels. The organiser may type another number, from the fewest a bracket can have to the most it may.
 */
const ROUNDS_BY_LEVELS: Record<LevelCount, number> = { 2: 5, 3: 6 };

/**
 * The bracket rounds a bracket of `levelCount` levels is designed with for a room size: `ROUNDS_BY_LEVELS`, and one more
 * for full rooms of three, where a room keeps only 1 or 2 and the field comes down more slowly.
 */
const usualRounds = (levelCount: LevelCount, roomSize: RoomSize): number =>
  ROUNDS_BY_LEVELS[levelCount] + (roomSize.fullRooms === true && roomSize.ideal === 3 ? 1 : 0);

export const MIN_BRACKET_ROUNDS = 4;
export const MAX_BRACKET_ROUNDS = 8;

/** The bracket rounds a bracket may have (typed, or tried by "Games in all"), by the kind of rooms. */
export function bracketRoundsRange(roomSize: RoomSize): { from: number; to: number } {
  return headToHeadRooms(roomSize)
    ? HEAD_TO_HEAD_BRACKET_ROUNDS
    : { from: MIN_BRACKET_ROUNDS, to: MAX_BRACKET_ROUNDS };
}
/** How the size of the bracket widens before a room of a last-resort size is accepted. */
const WIDENINGS = 3;

export type LevelCount = 2 | 3;

/** The games of everything but the bracket rounds before the last semi-final: the length of the tournament is worked out from them. */
export interface LayeredGames {
  /** The games of every table round together. */
  table: number;
  /** The most games a room of an ordinary bracket round can need; 1 when absent. */
  bracket?: number;
  semis: number;
  final: number;
}

/** 4 table rounds, semi-finals and Final over two games each. */
export const USUAL_GAMES: LayeredGames = { table: 4, semis: 2, final: 2 };

/** The top `k` of each room typed for one level of one bracket round (0 is the first bracket round). */
export interface TypedTopCount {
  round: number;
  level: LevelName;
  top: number;
}

/** What the organiser typed: each is fixed, empty (absent) is the app's. */
export interface LayeredTyped {
  /** The number expected to play. */
  play?: number;
  inBracket?: number;
  /** The bracket rounds: the rounds after the table, the last semi-final and the Final included. */
  bracketRounds?: number;
  /** The top level: two equal rooms, 12, 14 or 16 players; with full rooms, one, two or as many full rooms as a room holds. */
  topLevel?: number;
  /** Two or three levels. */
  levels?: LevelCount;
  /** The top `k` of each room of a level in a round: each is taken as typed, and the app designs the rest around it. */
  topCounts?: TypedTopCount[];
  /** What the first semi-final's other half do: play on in the level below, or wait for the last semi-final. */
  semiOthers?: 'play-on' | 'wait';
}

export interface LayeredInput {
  registered: number;
  roomSize: RoomSize;
  /** The number of the first bracket round ("Round 5" after four table rounds), for the words of a refusal. */
  firstRound?: number;
  /** How games are counted, for the length shown; they are not an input to the plan. */
  games?: LayeredGames;
  typed?: LayeredTyped;
  /** The typed bracket rounds are a number "Games in all" is trying, not the organiser's: for the words of a reason. */
  roundsFromGames?: boolean;
  /** No pooling phase: everyone who plays is in the bracket (after the entry round), not the share a table sends on. */
  everyoneIn?: boolean;
  /** The units in the words of reasons and refusals ("teams"); "players" when absent. */
  unitPlural?: string;
  /** The game format's label ("2v2v2v2"), for the refusal of a field too small for full rooms. */
  formatLabel?: string;
  /**
   * The sizes the pooling exit can send (after a group stage, the totals its group exit allows), and the refusal in the
   * group exit's own words when no size the plan looks at is one of them. Absent: every size. `groups` is how many
   * groups there are, for the words when sizes can be sent but none of them makes a bracket.
   */
  sendable?: { accepts: (size: number) => boolean; refusal: string; groups?: number };
}

export type LayeredNumber = PlanNumber;

export interface LayeredPlan {
  registered: number;
  play: LayeredNumber;
  inBracket: LayeredNumber;
  /** Expected to play and not in the bracket. */
  outAtTable: number;
  bracketRounds: LayeredNumber;
  /** The games of the whole tournament (the table's and every bracket round's), for display only. */
  games: number;
  levelCount: LayeredNumber;
  topLevel: LayeredNumber;
  /** The players each level starts the bracket with, the Upper level first. */
  levels: EntryLevel[];
  /** The rounds before the last semi-final. */
  rounds: BracketRound[];
  /** What was typed for the top places of each room, each with whether this plan has that round and level: one that does not no longer applies. */
  topCounts: Array<TypedTopCount & { applies: boolean }>;
  /** What the first semi-final's other half do ("last-semi": it is in the last round, where they go to the last semi-final whatever is chosen), and who set it. */
  semiOthers: { value: SemiOthers; setBy: 'app' | 'organiser' };
  /** A short bracket (`layered-plan-short.ts`); absent otherwise. */
  short?: true;
  /** The first semi-final's players to the Final: the larger half of its full room (2 of 3, 2 of 4, 3 of 5). */
  firstSemiFinal: { toFinal: number };
  /** The last semi-final and the Final: a full room each, the smaller half of the semi-final to the Final, completing it. */
  lastSemiFinal: { players: number; toFinal: number };
  finalPlayers: number;
  /** Rooms of a last-resort size, and rooms where more than half do not stay, over the whole plan. */
  lastResortRooms: number;
  longShotRooms: number;
}

export type LayeredResult = { ok: true; plan: LayeredPlan } | { ok: false; message: string };

/** The games a bracket of `rounds` rounds before the last semi-final takes, the table's included. */
export function bracketGames(games: LayeredGames, rounds: number): number {
  const ordinary = games.bracket ?? 1;
  // The round of the first semi-final takes the longer of its own games and an ordinary round's.
  return games.table + (rounds - 1) * ordinary + Math.max(games.semis, ordinary) + games.semis + games.final;
}

/** The top levels there can be: two equal rooms, so an even number from two smallest rooms to two full ones. */
function topLevels(roomSize: RoomSize): number[] {
  const tops: number[] = [];
  for (let top = 2 * roomSize.ideal; top >= 2 * roomSize.min; top -= 1) if (top % 2 === 0) tops.push(top);
  return tops;
}

/** A top level of one full room is the first semi-final (Semi A) in the first bracket round. */
const oneRoomTop = (roomSize: RoomSize): number => roomSize.ideal;

/** With full rooms, a top level of as many full rooms as a room holds: their winners alone make the first semi-final (16 for rooms of four). */
const roomOfRoomsTop = (roomSize: RoomSize): number => roomSize.ideal * roomSize.ideal;

/**
 * With full rooms, the top levels there can be, one, two or as many full rooms as a room holds (3, 6, 9 for rooms of
 * three), and the number of rooms of the last in words ("three"), for the refusal and Setup's hint.
 */
export function fullRoomTopLevels(roomSize: RoomSize): { tops: number[]; mostRooms: string } {
  const one = oneRoomTop(roomSize);
  return { tops: [one, 2 * one, roomOfRoomsTop(roomSize)], mostRooms: inWords(roomSize.ideal) };
}

/** The level below the top starts with at least 3/4 of the top level's players: 16 needs 12, 14 needs 11, 12 needs 9. */
const belowTopIsBigEnough = (top: number, below: number): boolean => 4 * below >= 3 * top;

/**
 * The usual floor: under it in the bracket a layered bracket is a short one. With full rooms it is the smallest bracket
 * the usual bracket rounds seat with nothing typed, looked for from a top level of one full room over two full rooms
 * after a table (12 for rooms of four), or over two rooms one short with everyone in (10) (rooms of three: 12 after a
 * table and 11 with everyone in; rooms of five: 15 and 13); else `LAYERED_MIN_IN_BRACKET`, in head to head its own.
 */
export function usualMinInBracket(roomSize: RoomSize, everyoneIn: boolean): number {
  if (headToHeadRooms(roomSize)) return HEAD_TO_HEAD_MIN_IN_BRACKET;
  if (!roomSize.fullRooms) return LAYERED_MIN_IN_BRACKET;
  const id = `${roomSize.min}|${roomSize.max}|${roomSize.ideal}|${everyoneIn}`;
  const known = fullRoomsFloors.get(id);
  if (known !== undefined) return known;
  const floor = smallestSeatedBracket(roomSize, everyoneIn);
  fullRoomsFloors.set(id, floor);
  return floor;
}

/** `usualMinInBracket` with full rooms, by room size and phase: it searches, so it is worked out once. */
const fullRoomsFloors = new Map<string, number>();

/** How far above the smallest bracket there is the floor is looked for: past it the field seats at every size. */
const FLOOR_SEARCH_SPAN = 30;

/** The smallest size from the smallest bracket there is up that the usual bracket rounds seat with nothing typed. */
function smallestSeatedBracket(roomSize: RoomSize, everyoneIn: boolean): number {
  const from = roomSize.ideal + 2 * (everyoneIn ? roomSize.ideal - 1 : roomSize.ideal);
  const basis: Basis = {
    roomSize,
    games: USUAL_GAMES,
    everyoneIn,
    usualMin: from,
    extraRounds: 0,
    searches: new Map(),
  };
  for (let size = from; size < from + FLOOR_SEARCH_SPAN; size += 1) {
    if (bracketForSize(size, basis)) return size;
  }
  return from;
}

/** The fewest in the bracket: the smallest short bracket that seats. */
export const minInBracket = (roomSize: RoomSize, everyoneIn: boolean): number =>
  shortFloor(roomSize, everyoneIn, usualMinInBracket(roomSize, everyoneIn));

/** The fewest registered: the fewest whose expected to play reach `minInBracket` (15 for 14, 9 for 8). */
export function minRegistered(roomSize: RoomSize, everyoneIn: boolean): number {
  const floor = minInBracket(roomSize, everyoneIn);
  let registered = floor;
  while (expectedToPlay(registered) < floor) registered += 1;
  return registered;
}

const twoLevelShape = (size: number, top: number): EntryLevel[] => [
  { name: 'Upper', players: top },
  { name: 'Lower', players: size - top },
];

/**
 * The two-level entry shapes with full rooms, every one decided by the key: a top level of two full rooms when the
 * level below is big enough (3/4 of the top) and seats, else one full room (Semi-Final A in the first bracket round)
 * when its level below is big enough and seats; and as many full rooms as a room holds (`roomOfRoomsTop`: 9, 16, 25)
 * when the rest is at least as many and seats. A typed top level is taken as it is.
 */
function fullRoomShapes(
  size: number,
  roomSize: RoomSize,
  everyoneIn: boolean,
  typedTop?: number,
): EntryLevel[][] {
  const restSeats = (top: number) => seatInFullRooms(size - top, roomSize, everyoneIn) !== null;
  if (typedTop !== undefined) return restSeats(typedTop) ? [twoLevelShape(size, typedTop)] : [];
  const fits = (top: number) => belowTopIsBigEnough(top, size - top) && restSeats(top);
  const two = 2 * roomSize.ideal;
  const one = oneRoomTop(roomSize);
  const many = roomOfRoomsTop(roomSize);
  const shapes = fits(two) ? [twoLevelShape(size, two)] : fits(one) ? [twoLevelShape(size, one)] : [];
  if (size - many >= many && restSeats(many)) shapes.push(twoLevelShape(size, many));
  return shapes;
}

/**
 * The entry shapes for `size` in the bracket with `levelCount` levels, in the order they are tried. Unless the organiser
 * typed the top level, the level below the top must be big enough (3/4 of the top); when no top level of two rooms gives
 * that with the rest in normal rooms, the top level is one full room if its level below is big enough and seats in
 * normal rooms, else the smallest of two rooms (12).
 */
function entryShapes(size: number, basis: Basis, levelCount: LevelCount, typedTop?: number): EntryLevel[][] {
  const { roomSize } = basis;
  if (headToHeadRooms(roomSize)) return headToHeadShapes(size, levelCount, typedTop);
  const topMax = 2 * roomSize.ideal;
  if (levelCount === 3)
    return typedTop === oneRoomTop(roomSize) ? [] : threeLevelShapes(size, roomSize, typedTop);
  if (roomSize.fullRooms) return fullRoomShapes(size, roomSize, basis.everyoneIn, typedTop);
  const seats = (top: number) => size - top >= roomSize.min - 1 && seatLevel(size - top, roomSize) !== null;
  const shape = (top: number): EntryLevel[] => twoLevelShape(size, top);
  if (typedTop !== undefined) return seats(typedTop) ? [shape(typedTop)] : [];
  const seated = topLevels(roomSize).filter(seats);
  const bigEnough = seated.filter((top) => belowTopIsBigEnough(top, size - top));
  const cleanly = bigEnough.some((top) => seatsNormally(size - top, roomSize));
  const one = oneRoomTop(roomSize);
  if (!cleanly && belowTopIsBigEnough(one, size - one) && seatsNormally(size - one, roomSize)) {
    return [shape(one)];
  }
  const tops = bigEnough.length > 0 ? bigEnough : seated.filter((top) => top === 2 * roomSize.min);
  if (tops.includes(topMax) && size - topMax >= roomSize.min && seatsNormally(size - topMax, roomSize)) {
    return [shape(topMax)];
  }
  return tops.map((top) => shape(top));
}

/**
 * Every split of the rest into a Middle and a Lower level that both seat in normal rooms, the Middle level in at least
 * two rooms, the smaller Middle level first. The top level is two full rooms; the Middle level starts with at least 3/4 of
 * it, and when no split gives that the top level is the smallest there is. A typed top level is taken as it is.
 */
function threeLevelShapes(size: number, roomSize: RoomSize, typedTop?: number): EntryLevel[][] {
  const shapesFor = (top: number, checkMiddle: boolean): EntryLevel[][] => {
    const shapes: EntryLevel[][] = [];
    const rest = size - top;
    for (let middle = roomSize.min; middle <= rest - roomSize.min; middle += 1) {
      const rooms = seatLevel(middle, roomSize)?.rooms.length ?? 0;
      if (rooms < 2 || !seatsNormally(middle, roomSize) || !seatsNormally(rest - middle, roomSize)) continue;
      if (checkMiddle && !belowTopIsBigEnough(top, middle)) continue;
      shapes.push([
        { name: 'Upper', players: top },
        { name: 'Middle', players: middle },
        { name: 'Lower', players: rest - middle },
      ]);
    }
    return shapes;
  };
  if (typedTop !== undefined) return shapesFor(typedTop, false);
  const full = shapesFor(2 * roomSize.ideal, true);
  return full.length > 0 ? full : shapesFor(2 * roomSize.min, true);
}

/** What a plan is made from: the room size, how games are counted and what the organiser typed. */
interface Basis {
  roomSize: RoomSize;
  games: LayeredGames;
  typed?: LayeredTyped;
  /** See `LayeredInput.roundsFromGames`. */
  roundsFromGames?: boolean;
  /** See `LayeredInput.everyoneIn`. */
  everyoneIn: boolean;
  /** The usual floor (`usualMinInBracket`): the fewest in a bracket that is not a short one. */
  usualMin: number;
  /** Bracket rounds more than the usual: one when the usual number cannot seat the share of those who play, more when everyone plays on and rooms lose more than half. */
  extraRounds: number;
  /** The search of each number of levels, made when first asked for: a plan asks it for many sizes and shapes. */
  searches: Map<LevelCount, (entry: EntryLevel[]) => Bracket | null>;
  /** See `LayeredInput.sendable`. */
  sendable?: LayeredInput['sendable'];
}

/** The bracket rounds a bracket with `levelCount` levels is designed with: what the organiser typed, else the usual (one more when asked for). */
const wantedRounds = (basis: Basis, levelCount: LevelCount): number =>
  basis.typed?.bracketRounds ?? usualRounds(levelCount, basis.roomSize) + basis.extraRounds;

const searchSettings = (basis: Basis, levelCount: LevelCount): SearchSettings => ({
  roomSize: basis.roomSize,
  wantRounds: wantedRounds(basis, levelCount),
  fixedTop: new Map(
    (basis.typed?.topCounts ?? []).map((entry) => [topKey(entry.round, entry.level), entry.top]),
  ),
  semiOthers: basis.typed?.semiOthers,
  everyoneIn: basis.everyoneIn,
  exactRounds: basis.typed?.bracketRounds,
});

function searchFor(basis: Basis, levelCount: LevelCount): (entry: EntryLevel[]) => Bracket | null {
  const known = basis.searches.get(levelCount);
  if (known) return known;
  const made = createBracketSearch(searchSettings(basis, levelCount));
  basis.searches.set(levelCount, made);
  return made;
}

/** The best bracket for `size` in the bracket with `levelCount` levels: the first of the best over its entry shapes. */
function bracketAt(size: number, levelCount: LevelCount, basis: Basis): Bracket | null {
  const search = searchFor(basis, levelCount);
  let best: Bracket | null = null;
  for (const entry of entryShapes(size, basis, levelCount, basis.typed?.topLevel)) {
    const found = search(entry);
    if (found && (!best || compareKeys(found.key, best.key) < 0)) best = found;
  }
  return best;
}

/**
 * The levels a bracket of `size` in the bracket is designed with when the organiser typed none. Full rooms always take
 * two: three never seat in full rooms.
 */
const usualLevels = (size: number, roomSize: RoomSize): LevelCount =>
  roomSize.fullRooms || size <= TWO_LEVEL_MAX_IN_BRACKET ? 2 : 3;

/**
 * The bracket for `size`: the levels the organiser typed, else two up to 40 in the bracket and three from 41 (two when
 * no three-level bracket exists).
 */
function bracketForSize(size: number, basis: Basis): Bracket | null {
  // The one filter of the sizes the pooling exit can send: every size the plan tries comes through here.
  if (!sendableSize(size, basis)) return null;
  const typedLevels = basis.typed?.levels;
  if (typedLevels) return bracketAt(size, typedLevels, basis);
  if (usualLevels(size, basis.roomSize) === 2) return bracketAt(size, 2, basis);
  return bracketAt(size, 3, basis) ?? bracketAt(size, 2, basis);
}

/**
 * What the size of the bracket is chosen by: a last-resort room is worst, then a top level under two full rooms (with
 * full rooms, two full rooms and as many as a room holds count alike), then the bracket's own comparison.
 */
function sizeKey(bracket: Bracket, roomSize: RoomSize): number[] {
  if (headToHeadRooms(roomSize)) return bracket.key;
  const top = bracket.entry[0].players;
  const topIsFull =
    top === 2 * roomSize.ideal || (roomSize.fullRooms === true && top === roomOfRoomsTop(roomSize));
  return [bracket.key[0], topIsFull ? 0 : 1, ...bracket.key.slice(1)];
}

interface Chosen {
  size: number;
  bracket: Bracket;
  widened: number;
  /** The size is under 75% of those who play and was used because its bracket is clearly cleaner. */
  underShare: boolean;
}

/** Clearly cleaner: fewer rooms of a last-resort size, or fewer rooms where more than half do not stay. Seats missing alone are not enough. */
function clearlyCleaner(candidate: Bracket, other: Bracket): boolean {
  const [candidateResort, candidateLong] = candidate.key;
  const [otherResort, otherLong] = other.key;
  return candidateResort < otherResort || (candidateResort === otherResort && candidateLong < otherLong);
}

/**
 * The size of the bracket the app chooses: every number from 75% to 85% of the players who play (rounded inward, never
 * more than those who play or the roster, never under the floor), the best bracket of the sizes that give one, the larger size when two
 * are equal. A size from 70% to just under 75% is used only when its best bracket is clearly cleaner than the best of
 * the main range. When no size has a bracket without a last-resort room the range widens by one size at each end, up
 * to three times, before a last-resort room is accepted. With full rooms there is no 70% range, and the main range
 * itself widens at both ends.
 */
function chooseSize(play: number, registered: number, basis: Basis): Chosen | null {
  const share70 = Math.ceil((7 * play) / 10);
  const share75 = Math.ceil((3 * play) / 4);
  const share85 = Math.floor((17 * play) / 20);
  const bestOf = (from: number, to: number, widened: number, underShare: boolean): Chosen | null => {
    let top: (Chosen & { key: number[] }) | null = null;
    const most = Math.min(to, play, registered);
    for (let size = Math.max(basis.usualMin, from); size <= most; size += 1) {
      const bracket = bracketForSize(size, basis);
      if (!bracket) continue;
      const key = sizeKey(bracket, basis.roomSize);
      if (!top || compareKeys(key, top.key) <= 0) top = { size, bracket, widened, underShare, key };
    }
    return top;
  };
  let found: Chosen | null = null;
  for (let widened = 0; widened <= WIDENINGS; widened += 1) {
    // With full rooms there is no 70% range: the main range widens at both ends instead.
    const full = basis.roomSize.fullRooms === true;
    const main = bestOf(share75 - (full ? widened : 0), share85 + widened, widened, false);
    const under = full ? null : bestOf(share70 - widened, share75 - 1, widened, true);
    found = under && (!main || clearlyCleaner(under.bracket, main.bracket)) ? under : main;
    if (found && found.bracket.key[0] === 0) return found;
  }
  return found;
}

/**
 * A bracket designed with more rounds than the usual: for a share of those who play, the size the usual number gave
 * (null when it gave none, with full rooms); for a typed size with full rooms, that size; for everyone in, only that it
 * is longer, and whether it is so that everyone seats in full rooms.
 */
type ExtraRound = { usualSize: number | null } | { typedSize: number } | { everyone: true; seats?: true };

type Sized = { chosen: Chosen; basis: Basis; extra?: ExtraRound };

/** With full rooms and no typed rounds, what does not seat at the usual bracket rounds is tried longer. */
const triesLonger = (basis: Basis): boolean =>
  basis.roomSize.fullRooms === true &&
  !headToHeadRooms(basis.roomSize) &&
  basis.typed?.bracketRounds === undefined;

/** The basis with one bracket round more at a time, while a bracket may have that many. */
function longerBases(basis: Basis): Basis[] {
  const usual = usualRounds(basis.typed?.levels ?? 2, basis.roomSize);
  return Array.from({ length: Math.max(0, MAX_BRACKET_ROUNDS - usual) }, (_, index) => ({
    ...basis,
    extraRounds: index + 1,
    searches: new Map(),
  }));
}

/**
 * With full rooms, the size when the usual number of bracket rounds gives none: the size of the first longer bracket
 * that is from 75% to 85% of those who play (no widening) with no room of a last-resort size.
 */
function fullRoomsLonger(play: number, registered: number, basis: Basis): Sized | null {
  if (!triesLonger(basis)) return null;
  for (const longer of longerBases(basis)) {
    const more = chooseSize(play, registered, longer);
    if (more && more.widened === 0 && more.bracket.key[0] === 0) {
      return { chosen: more, basis: longer, extra: { usualSize: null } };
    }
  }
  return null;
}

/**
 * The size of the bracket, with one more bracket round than usual when the usual number cannot seat the share: the size
 * it gives is under 75% of those who play (with full rooms, also when it gives none). The longer bracket is used when it
 * gives a size from 75% to 85% with no more rooms of a last-resort size and no more rooms where more than half do not
 * stay. A typed number of rounds turns this off.
 */
function chooseSizeAndRounds(play: number, registered: number, basis: Basis): Sized | null {
  if (headToHeadRooms(basis.roomSize)) {
    const chosen = chooseHeadToHeadSize(play, registered, basis);
    return chosen && { chosen, basis };
  }
  const usual = chooseSize(play, registered, basis);
  if (!usual) return fullRoomsLonger(play, registered, basis);
  const share75 = Math.ceil((3 * play) / 4);
  if (basis.typed?.bracketRounds !== undefined || usual.size >= share75) return { chosen: usual, basis };
  const longer: Basis = { ...basis, extraRounds: 1, searches: new Map() };
  const more = chooseSize(play, registered, longer);
  const fits =
    more &&
    more.size >= share75 &&
    more.size <= Math.floor((17 * play) / 20) &&
    more.bracket.key[0] <= usual.bracket.key[0] &&
    more.bracket.key[1] <= usual.bracket.key[1];
  return fits ? { chosen: more, basis: longer, extra: { usualSize: usual.size } } : { chosen: usual, basis };
}

const sendableSize = (size: number, basis: Basis): boolean => basis.sendable?.accepts(size) ?? true;
const hasBestLosers = (bracket: Bracket): boolean => bracket.key[HEAD_TO_HEAD_KEY.bestLosers] > 0;
const hasRest = (bracket: Bracket): boolean => bracket.key[HEAD_TO_HEAD_KEY.rests] > 0;

/** The brackets head to head looks for before it takes best losers, the first kind first: clean without a rest, then clean. */
const CLEAN_KINDS: Array<(bracket: Bracket) => boolean> = [
  (bracket) => !hasBestLosers(bracket) && !hasRest(bracket),
  (bracket) => !hasBestLosers(bracket),
];

/**
 * The size in head to head: clean first. The best bracket with no best loser and no rest from 75% to 85% of those who
 * play, widened one each way up to three times but never under 70% (nor above those who play); with none, the same
 * again with a rest allowed; with none, the best of 75-85% with best losers. Sizes compare by the bracket's key, then
 * the larger size wins. Only sizes the pooling exit can send count.
 */
function chooseHeadToHeadSize(play: number, registered: number, basis: Basis): Chosen | null {
  const share70 = Math.ceil((7 * play) / 10);
  const share75 = Math.ceil((3 * play) / 4);
  const share85 = Math.floor((17 * play) / 20);
  const bestOf = (
    from: number,
    to: number,
    accepts: (bracket: Bracket) => boolean,
    widened: number,
  ): Chosen | null => {
    let top: Chosen | null = null;
    const most = Math.min(to, play, registered);
    for (let size = Math.max(basis.usualMin, from); size <= most; size += 1) {
      const bracket = bracketForSize(size, basis);
      if (!bracket || !accepts(bracket)) continue;
      // On an equal key the larger size wins (three levels at 27 registered: 18 and 20 tie, 20 is taken).
      if (!top || compareKeys(bracket.key, top.bracket.key) <= 0) {
        top = { size, bracket, widened, underShare: false };
      }
    }
    return top;
  };
  for (const clean of CLEAN_KINDS) {
    for (let widened = 0; widened <= WIDENINGS; widened += 1) {
      const found = bestOf(Math.max(share70, share75 - widened), share85 + widened, clean, widened);
      if (found) return found;
    }
  }
  return bestOf(share75, share85, () => true, 0);
}

/** Why everyone who plays is in the bracket when there is no pooling phase. */
const EVERYONE_IN_REASON = 'everyone who plays goes on after the entry round';

/**
 * The bracket when everyone who plays is in it (no pooling phase): the whole number who play, with the usual bracket
 * rounds, then one more round at a time (up to the most a bracket may have) while that lowers the rooms where more than
 * half do not stay and adds no room of a last-resort size. A typed number of rounds turns this off.
 */
function chooseEveryoneIn(play: number, basis: Basis): Sized | null {
  if (play < basis.usualMin) return null;
  if (headToHeadRooms(basis.roomSize)) {
    const size = everyoneInEven(play);
    const bracket = bracketForSize(size, basis);
    return bracket && { chosen: { size, bracket, widened: 0, underShare: false }, basis };
  }
  if (basis.roomSize.fullRooms && basis.typed?.bracketRounds === undefined) {
    return everyoneInFullRooms(play, basis);
  }
  let current = bracketForSize(play, basis);
  if (!current) return null;
  let best = { chosen: { size: play, bracket: current, widened: 0, underShare: false }, basis } as {
    chosen: Chosen;
    basis: Basis;
    extra?: ExtraRound;
  };
  if (basis.typed?.bracketRounds !== undefined) return best;
  for (let extraRounds = 1; ; extraRounds += 1) {
    const longer: Basis = { ...basis, extraRounds, searches: new Map() };
    const bracket = bracketForSize(play, longer);
    const lowers =
      bracket !== null &&
      bracket.rounds.length + ROUNDS_AFTER_THE_BRACKET_ROUNDS <= MAX_BRACKET_ROUNDS &&
      bracket.key[0] <= current.key[0] &&
      bracket.key[1] < current.key[1];
    if (!bracket || !lowers) return best;
    current = bracket;
    best = {
      chosen: { size: play, bracket, widened: 0, underShare: false },
      basis: longer,
      extra: { everyone: true },
    };
  }
}

/**
 * Everyone in with full rooms: every number of bracket rounds from one fewer than the usual to the most a bracket may
 * have, the best by the bracket's comparison, its rounds off counted from the usual number.
 */
function everyoneInFullRooms(play: number, basis: Basis): Sized | null {
  const usual = wantedRounds(basis, usualLevels(play, basis.roomSize));
  let best: (Sized & { key: number[] }) | null = null;
  for (let extraRounds = 0; usual + extraRounds <= MAX_BRACKET_ROUNDS; extraRounds += 1) {
    const longer: Basis = { ...basis, extraRounds, searches: new Map() };
    const bracket = bracketForSize(play, longer);
    if (!bracket) continue;
    const rounds = bracket.rounds.length + ROUNDS_AFTER_THE_BRACKET_ROUNDS;
    const key = bracket.key.map((value, index) =>
      index === ROUNDS_OFF_INDEX ? Math.abs(rounds - usual) : value,
    );
    if (best && compareKeys(key, best.key) >= 0) continue;
    const chosen = { size: play, bracket, widened: 0, underShare: false };
    best = {
      chosen,
      basis: longer,
      key,
      extra: rounds > usual ? { everyone: true, seats: true } : undefined,
    };
  }
  return best && { chosen: best.chosen, basis: best.basis, extra: best.extra };
}

function topLevelNumber(bracket: Bracket, roomSize: RoomSize, typed: boolean): LayeredNumber {
  const value = bracket.entry[0].players;
  if (typed) return yours(value);
  if (headToHeadRooms(roomSize)) return app(value, HEAD_TO_HEAD_WORDS.topLevel(value));
  const full = 2 * roomSize.ideal;
  if (value === full) return app(value, `two full rooms of ${roomSize.ideal}`);
  if (roomSize.fullRooms && value === roomOfRoomsTop(roomSize)) {
    return app(
      value,
      `${inWords(roomSize.ideal)} full rooms of ${roomSize.ideal}: this bracket seats better than with two`,
    );
  }
  if (value === oneRoomTop(roomSize)) {
    return app(
      value,
      `${value} in one room, which is Semi-Final A: with two rooms on top the level below would be under 3/4 of the top level or need rooms of a last-resort size`,
    );
  }
  const below = bracket.entry.reduce((total, level) => total + level.players, 0) - full;
  const why = belowTopIsBigEnough(full, below)
    ? `with ${full} on top the rest of the bracket does not seat in rooms of ${roomSize.min} to ${roomSize.max}`
    : `with ${full} on top the level below would have ${below}, under 3/4 of ${full}`;
  return app(value, `${value} in two equal rooms: ${why}`);
}

const levelWords = (levels: LevelCount): string => (levels === 2 ? 'two' : 'three');

function bracketRoundsNumber(
  bracket: Bracket,
  typed: number | undefined,
  levelCount: LevelCount,
  extra: ExtraRound | undefined,
  play: number,
  roomSize: RoomSize,
): LayeredNumber {
  const value = bracket.rounds.length + ROUNDS_AFTER_THE_BRACKET_ROUNDS;
  if (typed === undefined && headToHeadRooms(roomSize)) return app(value, HEAD_TO_HEAD_WORDS.rounds(value));
  if (typed === undefined) {
    const usual = usualRounds(levelCount, roomSize);
    if (extra && 'everyone' in extra) {
      const why = extra.seats ? 'everyone who plays seats in full rooms' : 'no room loses more than half';
      return app(
        value,
        `${value} bracket rounds, more than the usual ${usual} for ${levelWords(levelCount)} levels, so that ${why}`,
      );
    }
    if (extra) {
      const held =
        'typedSize' in extra
          ? `with ${usual}, ${extra.typedSize} in the bracket does not seat in full rooms`
          : extra.usualSize === null
            ? `with ${usual}, no number from 75% to 85% of the ${play} who play seats in full rooms`
            : `with ${usual}, only ${extra.usualSize} of the ${play} who play would be in the bracket (under 75%)`;
      return app(
        value,
        value > usual
          ? `${value} bracket rounds, ${inWords(value - usual)} more than the usual ${usual} for ${levelWords(levelCount)} levels: ${held}`
          : `${value} bracket rounds, the usual ${usual} for ${levelWords(levelCount)} levels, one fewer than the ${usual + 1} the app tried: ${held}`,
      );
    }
    const words = levelWords(levelCount);
    return app(
      value,
      value === usual
        ? `the usual ${usual} bracket rounds for ${words} levels`
        : `${value} bracket rounds, one fewer than the usual ${usual} for ${words} levels, because that seats better`,
    );
  }
  return typed === value
    ? yours(value)
    : {
        value,
        setBy: 'organiser',
        reason: `you asked for ${typed} bracket rounds; this bracket takes ${value}`,
      };
}

function inBracketReason(chosen: Chosen, play: number, roomSize: RoomSize): string {
  if (headToHeadRooms(roomSize)) {
    return hasBestLosers(chosen.bracket)
      ? HEAD_TO_HEAD_WORDS.bestFit(play)
      : HEAD_TO_HEAD_WORDS.cleanSize(play);
  }
  if (chosen.underShare) {
    return `${chosen.size} is under 75% of the ${play} who play; it is used because its bracket is clearly cleaner: fewer rooms of a last-resort size or fewer rooms where more than half do not stay`;
  }
  const share = `between 75% and 85% of the ${play} who play`;
  return chosen.widened === 0
    ? `the best fit ${share}`
    : `the best fit ${share}, looked at ${chosen.widened} ${chosen.widened === 1 ? 'size' : 'sizes'} wider each way because none seats in ${roomSize.fullRooms ? 'full' : 'normal'} rooms`;
}

/**
 * How many levels, and why. A two-level bracket above 40 in the bracket is a fallback: the reason names the cause, the
 * bracket rounds the organiser asked for when three levels need more, else that no three-level bracket seats the size.
 */
function levelCountNumber(bracket: Bracket, size: number, basis: Basis): LayeredNumber {
  const count = bracket.entry.length;
  if (basis.typed?.levels) return yours(count);
  if (headToHeadRooms(basis.roomSize)) return app(2, HEAD_TO_HEAD_WORDS.levels);
  if (basis.roomSize.fullRooms) {
    // Rooms of three can halve down in three levels too; two levels always rank at least as well.
    return bracketAt(size, 3, basis)
      ? app(2, 'two levels: three never give a better bracket in full rooms')
      : app(2, 'two levels: three never seat in full rooms');
  }
  if (count === 3) return app(3, `three levels from ${TWO_LEVEL_MAX_IN_BRACKET + 1} in the bracket`);
  if (size <= TWO_LEVEL_MAX_IN_BRACKET) {
    return app(2, `two levels up to ${TWO_LEVEL_MAX_IN_BRACKET} in the bracket`);
  }
  const asked = basis.typed?.bracketRounds;
  const threeLevelRounds = usualRounds(3, basis.roomSize);
  if (asked === undefined || asked >= threeLevelRounds) {
    return app(2, `two levels: no three-level bracket seats ${size} in the bracket`);
  }
  const why = basis.roundsFromGames ? `your games in all allow ${asked}` : `you asked for ${asked}`;
  return app(2, `two levels: three levels need at least ${threeLevelRounds} bracket rounds, and ${why}`);
}

/** What the first semi-final's other half do in this bracket, and whether the organiser typed it. */
function semiOthersOf(bracket: Bracket, typed: 'play-on' | 'wait' | undefined): LayeredPlan['semiOthers'] {
  const others = bracket.rounds.find((round) => round.firstSemiFinal)?.firstSemiFinal?.others ?? 'wait';
  return { value: others, setBy: typed ? 'organiser' : 'app' };
}

/** The numbers of a plan that are worded by the kind of bracket, and the mark of a short one. */
type ShapeNumbers = Pick<LayeredPlan, 'bracketRounds' | 'levelCount' | 'topLevel' | 'short'>;

function usualNumbers(
  basis: Basis,
  play: number,
  size: number,
  bracket: Bracket,
  extra?: ExtraRound,
): ShapeNumbers {
  const { roomSize, typed } = basis;
  const levelCount = bracket.entry.length as LevelCount;
  return {
    bracketRounds: bracketRoundsNumber(bracket, typed?.bracketRounds, levelCount, extra, play, roomSize),
    levelCount: levelCountNumber(bracket, size, basis),
    topLevel: topLevelNumber(bracket, roomSize, typed?.topLevel !== undefined),
  };
}

function shortNumbers(basis: Basis, bracket: Bracket): ShapeNumbers {
  const { typed, roomSize } = basis;
  const rounds = shortRounds(bracket);
  const top = roomSize.ideal;
  return {
    short: true,
    bracketRounds: typed?.bracketRounds ? yours(rounds) : app(rounds, SHORT_WORDS.rounds(rounds)),
    levelCount: typed?.levels ? yours(2) : app(2, SHORT_WORDS.levels),
    topLevel: typed?.topLevel ? yours(top) : app(top, SHORT_WORDS.topLevel(top)),
  };
}

function planOf(
  input: LayeredInput,
  basis: Basis,
  play: LayeredNumber,
  inBracket: LayeredNumber,
  bracket: Bracket,
  numbers: ShapeNumbers,
): LayeredPlan {
  const { roomSize } = input;
  const levelRounds = bracket.rounds.flatMap((round) => round.levels);
  return {
    registered: input.registered,
    play,
    inBracket,
    outAtTable: play.value - inBracket.value,
    ...numbers,
    games: bracketGames(basis.games, bracket.rounds.length),
    levels: bracket.entry,
    rounds: bracket.rounds,
    topCounts: (basis.typed?.topCounts ?? []).map((entry) => ({
      ...entry,
      applies: bracket.rounds[entry.round]?.levels.some((level) => level.level === entry.level) === true,
    })),
    semiOthers: semiOthersOf(bracket, basis.typed?.semiOthers),
    firstSemiFinal: { toFinal: Math.ceil(roomSize.ideal / 2) },
    lastSemiFinal: { players: roomSize.ideal, toFinal: Math.floor(roomSize.ideal / 2) },
    finalPlayers: roomSize.ideal,
    lastResortRooms: levelRounds.reduce((total, level) => total + level.lastResortRooms, 0),
    longShotRooms: levelRounds.reduce((total, level) => total + level.longShotRooms, 0),
  };
}

/** Why a typed top level cannot be used, or null: two equal rooms or one full room; with full rooms, one, two or as many full rooms as a room holds. */
function topLevelRefusal(top: number, roomSize: RoomSize, unit: string): string | null {
  if (headToHeadRooms(roomSize)) {
    return HEAD_TO_HEAD_TOP_LEVELS.includes(top) ? null : HEAD_TO_HEAD_WORDS.topLevelRefusal(unit);
  }
  const one = oneRoomTop(roomSize);
  if (roomSize.fullRooms) {
    const { tops, mostRooms } = fullRoomTopLevels(roomSize);
    return tops.includes(top)
      ? null
      : `The top level is one, two or ${mostRooms} full rooms: ${tops.join(', ')} ${unit}.`;
  }
  if (top === one || topLevels(roomSize).includes(top)) return null;
  return `The top level is two equal rooms: ${topLevels(roomSize).reverse().join(', ')} ${unit}, or one full room: ${one}.`;
}

const typedRefusal = (input: LayeredInput, play: number, least: number, short: boolean): string | null => {
  const { typed, registered, roomSize } = input;
  if (play > registered) return `${play} are expected to play, but only ${registered} are registered.`;
  const size = typed?.inBracket;
  if (size !== undefined && (size < least || size > registered)) {
    return `${size} in the bracket is outside what a layered bracket takes: from ${least} up to the ${registered} registered.`;
  }
  if (short) return shortTypedRefusal(typed, roomSize, unitsOf(input)) ?? headToHeadRefusalOf(input);
  const top = typed?.topLevel;
  const topRefusal = top === undefined ? null : topLevelRefusal(top, roomSize, unitsOf(input));
  if (topRefusal) return topRefusal;
  const rounds = typed?.bracketRounds;
  const range = bracketRoundsRange(roomSize);
  if (rounds !== undefined && (rounds < range.from || rounds > range.to)) {
    return headToHeadRooms(roomSize)
      ? HEAD_TO_HEAD_WORDS.roundsRefusal
      : `A bracket has from ${MIN_BRACKET_ROUNDS} to ${MAX_BRACKET_ROUNDS} bracket rounds (the last semi-final and the Final included).`;
  }
  return headToHeadRefusalOf(input);
};

const headToHeadRefusalOf = (input: LayeredInput): string | null =>
  headToHeadRooms(input.roomSize) ? headToHeadTypedRefusal(input) : null;

/** What a short bracket refuses of the typed numbers: any top level but one full room, and a third level. */
function shortTypedRefusal(typed: LayeredTyped | undefined, roomSize: RoomSize, unit: string): string | null {
  if (typed?.topLevel !== undefined && typed.topLevel !== roomSize.ideal) {
    return SHORT_WORDS.topLevelRefusal(roomSize.ideal, unit);
  }
  return typed?.levels === 3 ? SHORT_WORDS.levelsRefusal : null;
}

/** What head to head refuses of the typed numbers: an odd number in the bracket, and any top places of a room. */
function headToHeadTypedRefusal(input: LayeredInput): string | null {
  const size = input.typed?.inBracket;
  if (size !== undefined && size % 2 !== 0) return HEAD_TO_HEAD_WORDS.oddRefusal(unitsOf(input));
  if ((input.typed?.topCounts ?? []).length > 0) return HEAD_TO_HEAD_WORDS.topCountsRefusal;
  return null;
}

const levelsWords = (levels: LevelCount | undefined): string =>
  levels === undefined ? '' : ` with ${levels === 2 ? 'two' : 'three'} levels`;

/** What to try instead of a number in the bracket no bracket seats: the nearest numbers that do have one. */
function neighbours(size: number, registered: number, basis: Basis): string {
  const nearest = nearestSeated(size, registered, basis);
  return nearest
    ? `${nearest} in the bracket can be seated; or try another number of bracket rounds.`
    : 'Try another number of bracket rounds.';
}

/** The nearest numbers in the bracket below and above `size` that seat, short brackets included, or ''. */
function nearestSeated(size: number, registered: number, basis: Basis): string {
  const seats = (value: number) =>
    sendableSize(value, basis) &&
    (value < basis.usualMin ? shortSeats(value, basis) : usualSeats(value, basis));
  return nearestText(seats, size, minInBracket(basis.roomSize, basis.everyoneIn), registered);
}

/** Whether a short bracket of this size takes everything typed. */
function shortSeats(size: number, basis: Basis): boolean {
  const { typed, roomSize } = basis;
  const bracket = shortTypedRefusal(typed, roomSize, '') === null ? shortBracketsOf(basis)(size) : null;
  return bracket !== null && (typed?.bracketRounds ?? shortRounds(bracket)) === shortRounds(bracket);
}

/**
 * Whether a bracket from the usual floor up of this size takes everything typed (a short one takes less). A typed top
 * level needs no check: it was refused already, or a short size is being refused, where it is one full room.
 */
function usualSeats(size: number, basis: Basis): boolean {
  const bracketRounds = basis.typed?.bracketRounds;
  const range = bracketRoundsRange(basis.roomSize);
  if (bracketRounds !== undefined && (bracketRounds < range.from || bracketRounds > range.to)) return false;
  return typedSizeBracket(size, basis) !== null;
}

/**
 * The short brackets of what was typed, by size. "Bracket rounds" takes no part in the search: it must be the number
 * the bracket found has (`shortRounds`), else it is refused.
 */
const shortBracketsOf = (basis: Basis) => {
  const { exactRounds: _exactRounds, ...settings } = searchSettings(basis, 2);
  return shortBrackets(settings, basis.usualMin);
};

/** Why the short bracket has none for this typed size: the nearest numbers that do have one. */
function shortSizeRefusal(size: number, registered: number, basis: Basis): string {
  const nearest = nearestSeated(size, registered, basis);
  const ways = nearest ? ` ${nearest} in the bracket can be seated.` : '';
  return `No layered bracket seats ${size} in the bracket.${ways}`;
}

function roundsWords(size: number, basis: Basis): string {
  if (headToHeadRooms(basis.roomSize)) {
    const typed = basis.typed?.bracketRounds;
    const { from, to } = HEAD_TO_HEAD_BRACKET_ROUNDS;
    return typed === undefined ? `${from} to ${to} bracket rounds` : `${typed} bracket rounds`;
  }
  const rounds = wantedRounds(basis, basis.typed?.levels ?? usualLevels(size, basis.roomSize));
  return triesLonger(basis)
    ? `${rounds - 1} to ${MAX_BRACKET_ROUNDS} bracket rounds`
    : `${rounds - 1} or ${rounds} bracket rounds`;
}

/** The bracket for a typed size: at the usual rounds, else (`triesLonger`) with as few more as seat it. */
function typedSizeBracket(
  size: number,
  basis: Basis,
): { bracket: Bracket; basis: Basis; extra?: ExtraRound } | null {
  const bracket = bracketForSize(size, basis);
  if (bracket || !triesLonger(basis)) return bracket && { bracket, basis };
  for (const longer of longerBases(basis)) {
    const more = bracketForSize(size, longer);
    if (more) return { bracket: more, basis: longer, extra: { typedSize: size } };
  }
  return null;
}

const roundNameOf = (first: number, entry: TypedTopCount): string =>
  `Round ${first + entry.round} - ${entry.level}`;

/**
 * Why a top number the organiser typed for each room cannot be used, naming the nearest numbers that can, or null when
 * it is not the cause. Each of `entries` is tried alone: taken out, the plan is made again; where its round and level
 * exist in that plan and its number does not seat, the numbers around it that do are named. `together` adds the words
 * for typed numbers that each work alone and not with the others.
 */
function topCountRefusal(input: LayeredInput, entries: TypedTopCount[], together: boolean): string | null {
  const counts = input.typed?.topCounts ?? [];
  const first = input.firstRound ?? 1;
  const planWith = (topCounts: TypedTopCount[]) =>
    planWithin({ ...input, typed: { ...input.typed, topCounts } }, false);
  const applies = (result: LayeredResult, entry: TypedTopCount): boolean =>
    result.ok &&
    result.plan.rounds[entry.round]?.levels.some((level) => level.level === entry.level) === true;
  for (const entry of entries) {
    const others = counts.filter((other) => other.round !== entry.round || other.level !== entry.level);
    if (!applies(planWith(others), entry)) continue;
    const works = (top: number) =>
      applies(planWith([...others, { round: entry.round, level: entry.level, top }]), entry);
    const nearest = nearestText(works, entry.top, 1, input.roomSize.max);
    const where = roundNameOf(first, entry);
    return nearest
      ? `The top ${entry.top} of each room cannot be used in ${where}; ${nearest} can.`
      : `The top ${entry.top} of each room cannot be used in ${where}: no other number seats there either, so change another number you typed.`;
  }
  return together && planWith([]).ok
    ? 'The top places you typed for each room cannot be used together. Clear one of them.'
    : null;
}

/**
 * A plan, unless a typed number for the top places of each room that the app's own plan has could not be kept in this
 * one: then that number is refused, with the numbers that can be used. One for a round or level this plan does not have
 * only no longer applies, and stays in the plan marked so.
 */
function settled(input: LayeredInput, plan: LayeredPlan, diagnose: boolean): LayeredResult {
  const unused = plan.topCounts.filter((entry) => !entry.applies);
  const refusal = diagnose && unused.length > 0 ? topCountRefusal(input, unused, false) : null;
  return refusal ? { ok: false, message: refusal } : { ok: true, plan };
}

/** The plan for a field, or why there is none. */
export function planLayered(input: LayeredInput): LayeredResult {
  return planWithin(input, true);
}

const unitsOf = (input: LayeredInput): string => input.unitPlural ?? 'players';

/** The way out for a field under the floor. */
const smallerField = (roomSize: RoomSize): string =>
  `For a smaller field use a ${headToHeadRooms(roomSize) ? 'double' : 'single'} elimination, or build the bracket by hand with the Custom bracket.`;

/** Too few registered. It is checked only when the number expected to play is the app's. */
function registeredRefusal(input: LayeredInput, everyoneIn: boolean): string | null {
  const { registered, roomSize, typed } = input;
  const least = minRegistered(roomSize, everyoneIn);
  if (registered >= least || typed?.play !== undefined) return null;
  return `A layered bracket needs at least ${least} ${unitsOf(input)} registered. ${smallerField(roomSize)}`;
}

/**
 * Too few who play for the smallest bracket there is. Without full rooms, a number in the bracket typed from the usual
 * floor up is still planned.
 */
function tooFewRefusal(input: LayeredInput, play: number, everyoneIn: boolean): string | null {
  const { roomSize, typed } = input;
  if (play >= minInBracket(roomSize, everyoneIn)) return null;
  const usualSize =
    typed?.inBracket !== undefined && typed.inBracket >= usualMinInBracket(roomSize, everyoneIn);
  if (usualSize && !roomSize.fullRooms) return null;
  return `${tooFewWords(input, everyoneIn)} ${smallerField(roomSize)}`;
}

function tooFewWords(input: LayeredInput, everyoneIn: boolean): string {
  const { roomSize, formatLabel } = input;
  const units = unitsOf(input);
  if (headToHeadRooms(roomSize)) return HEAD_TO_HEAD_WORDS.tooFew(minInBracket(roomSize, everyoneIn), units);
  if (!roomSize.fullRooms) {
    return `A layered bracket needs at least ${minInBracket(roomSize, everyoneIn)} ${units} who play.`;
  }
  const table = minInBracket(roomSize, false);
  const none = minInBracket(roomSize, true);
  const which = everyoneIn
    ? `${none} ${units} who play with no pooling phase, or ${table} after a qualification table`
    : `${table} ${units} who play after a qualification table, or ${none} with no pooling phase`;
  const least = table === none ? `${table} ${units} who play` : which;
  return `A layered bracket${formatLabel ? ` for ${formatLabel}` : ''} needs at least ${least}, so that its rooms are full.`;
}

/**
 * The pooling exit's refusal when it is the cause of no plan. It is the cause when no size from 70% of those who play up
 * to all of them is one it can send (its own words), and when sizes can be sent but none makes a bracket although the
 * same input plans without the exit's limit (the groups cannot share any size that does).
 */
function sendableRefusal(input: LayeredInput, play: number): string | null {
  const { sendable } = input;
  if (!sendable) return null;
  let canSend = false;
  for (let size = Math.ceil((7 * play) / 10); size <= play; size += 1) canSend ||= sendable.accepts(size);
  if (!canSend) return sendable.refusal;
  if (sendable.groups === undefined || !planWithin({ ...input, sendable: undefined }, false).ok) return null;
  return `With ${sendable.groups} groups each sending the same number of ${unitsOf(input)}, no layered bracket fits the ${play} who play: ${GROUP_EXIT_ADVICE}`;
}

/**
 * Why no size seats. With full rooms and everyone in, every number of bracket rounds up to the most was tried, so the
 * way out is a qualification table (rooms of five at 16 and 22 to 24 who play); else another number of rounds.
 */
function noPlanRefusal(input: LayeredInput, play: number, basis: Basis): string {
  const units = `${play} ${unitsOf(input)}`;
  const triedEveryLength =
    basis.everyoneIn && basis.roomSize.fullRooms === true && !headToHeadRooms(basis.roomSize);
  if (triedEveryLength && input.typed?.bracketRounds === undefined) {
    return `No layered bracket fits ${units} with no pooling phase. Pick a qualification table as the pooling phase, or build the bracket by hand with the Custom bracket.`;
  }
  return `No layered bracket fits ${units}${levelsWords(input.typed?.levels)} in ${roundsWords(Math.ceil((3 * play) / 4), basis)}. Try another number of bracket rounds, or build the bracket by hand with the Custom bracket.`;
}

/** Those who play: the typed number, else 9 in 10 of those registered. */
const playNumber = ({ registered, typed }: LayeredInput): LayeredNumber =>
  typed?.play !== undefined
    ? yours(typed.play)
    : app(expectedToPlay(registered), `9 in 10 of the ${registered} registered`);

/** Whether the plan is a short bracket: the number in the bracket typed, else those who play, is under the usual floor. */
export function isShortBracket(input: LayeredInput): boolean {
  const size = input.typed?.inBracket ?? playNumber(input).value;
  return size < usualMinInBracket(input.roomSize, input.everyoneIn === true);
}

/** The refusal a typed number for the top places of each room causes, when one does and it is asked for. */
const typedTopRefusal = (input: LayeredInput, diagnose: boolean): string | null =>
  diagnose ? topCountRefusal(input, input.typed?.topCounts ?? [], true) : null;

/** The short bracket of a typed number in the bracket, or of the number the app chooses. */
function shortChoice(basis: Basis, play: number, registered: number): ShortBracket | null {
  const short = shortBracketsOf(basis);
  const size = basis.typed?.inBracket;
  if (size !== undefined) {
    const bracket = short(size);
    return bracket && { size, bracket };
  }
  const sent = (value: number) => (sendableSize(value, basis) ? short(value) : null);
  return chooseShortSize(sent, Math.min(play, registered), basis.everyoneIn);
}

function shortPlan(input: LayeredInput, basis: Basis, play: LayeredNumber, diagnose: boolean): LayeredResult {
  const typedSize = input.typed?.inBracket;
  const choice = shortChoice(basis, play.value, input.registered);
  if (!choice) {
    const message =
      typedTopRefusal(input, diagnose) ??
      (typedSize !== undefined
        ? shortSizeRefusal(typedSize, input.registered, basis)
        : (sendableRefusal(input, play.value) ?? noPlanRefusal(input, play.value, basis)));
    return { ok: false, message };
  }
  const { size, bracket } = choice;
  const rounds = input.typed?.bracketRounds;
  if (rounds !== undefined && rounds !== shortRounds(bracket)) {
    return { ok: false, message: SHORT_WORDS.roundsRefusal(size, shortRounds(bracket), rounds) };
  }
  const inBracket =
    typedSize !== undefined
      ? yours(size)
      : app(size, shortSizeReason(choice, play.value, input.roomSize, basis.everyoneIn));
  return settled(
    input,
    planOf(input, basis, play, inBracket, bracket, shortNumbers(basis, bracket)),
    diagnose,
  );
}

/** The plan of the number in the bracket the organiser typed, from the usual floor up. */
function typedSizePlan(
  input: LayeredInput,
  basis: Basis,
  play: LayeredNumber,
  size: number,
  diagnose: boolean,
): LayeredResult {
  const found = typedSizeBracket(size, basis);
  if (!found) {
    const message =
      typedTopRefusal(input, diagnose) ??
      `No layered bracket seats ${size} in the bracket${levelsWords(basis.typed?.levels)} in ${roundsWords(size, basis)}. ${neighbours(size, input.registered, basis)}`;
    return { ok: false, message };
  }
  const numbers = usualNumbers(found.basis, play.value, size, found.bracket, found.extra);
  return settled(input, planOf(input, found.basis, play, yours(size), found.bracket, numbers), diagnose);
}

/** The plan of the number in the bracket the app chooses, from the usual floor up. */
function chosenSizePlan(
  input: LayeredInput,
  basis: Basis,
  play: LayeredNumber,
  diagnose: boolean,
): LayeredResult {
  const sized = basis.everyoneIn
    ? chooseEveryoneIn(play.value, basis)
    : chooseSizeAndRounds(play.value, input.registered, basis);
  if (!sized) {
    return {
      ok: false,
      message:
        typedTopRefusal(input, diagnose) ??
        sendableRefusal(input, play.value) ??
        noPlanRefusal(input, play.value, basis),
    };
  }
  const { chosen, extra } = sized;
  const inBracket = basis.everyoneIn
    ? app(chosen.size, chosen.size < play.value ? HEAD_TO_HEAD_WORDS.everyoneInOdd : EVERYONE_IN_REASON)
    : app(chosen.size, inBracketReason(chosen, play.value, sized.basis.roomSize));
  const numbers = usualNumbers(sized.basis, play.value, chosen.size, chosen.bracket, extra);
  return settled(input, planOf(input, sized.basis, play, inBracket, chosen.bracket, numbers), diagnose);
}

/** `diagnose` is off while a refusal is being explained: asking why a number cannot be used must not ask again. */
function planWithin(input: LayeredInput, diagnose: boolean): LayeredResult {
  const { roomSize, typed } = input;
  const everyoneIn = input.everyoneIn === true;
  const tooFew = registeredRefusal(input, everyoneIn);
  if (tooFew) return { ok: false, message: tooFew };
  const play = playNumber(input);
  const short = isShortBracket(input);
  const refusal =
    tooFewRefusal(input, play.value, everyoneIn) ??
    typedRefusal(input, play.value, minInBracket(roomSize, everyoneIn), short);
  if (refusal) return { ok: false, message: refusal };

  const basis: Basis = {
    roomSize,
    games: input.games ?? USUAL_GAMES,
    typed,
    roundsFromGames: input.roundsFromGames,
    everyoneIn,
    usualMin: usualMinInBracket(roomSize, everyoneIn),
    extraRounds: 0,
    searches: new Map(),
    sendable: input.sendable,
  };
  if (typed?.inBracket !== undefined && !sendableSize(typed.inBracket, basis)) {
    return { ok: false, message: input.sendable?.refusal ?? '' };
  }
  if (short) return shortPlan(input, basis, play, diagnose);
  if (typed?.inBracket !== undefined) return typedSizePlan(input, basis, play, typed.inBracket, diagnose);
  return chosenSizePlan(input, basis, play, diagnose);
}
