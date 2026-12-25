import { closestToTarget } from './bracket-entry-default';
import {
  createBracketSearch,
  headToHeadRooms,
  ROUNDS_AFTER_THE_BRACKET_ROUNDS,
  type Bracket,
  type SearchSettings,
} from './layered-search';
import { HEAD_TO_HEAD_WORDS } from './layered-plan-head-to-head';
import type { RoomSize } from './types';

/**
 * The short layered bracket (`docs/rules.md`, "Layered bracket", "The short bracket"): the top level is one full room,
 * Semi-Final A in the first bracket round, and everyone else in the bracket is the Lower level. It is planned only for a
 * field under the usual floor of the layered bracket (`layered-plan.ts` passes it as `under`), or for a number in the
 * bracket that small. Here: the sizes that seat, the size the app chooses and the words. Pure.
 */

/** The search then takes brackets of 3 or 4 bracket rounds, the longer first when all else is equal. */
const SHORT_BRACKET_ROUNDS = 4;

/** What a short bracket is searched with: the typed top places and first semi-final's others, and the phase. */
export type ShortSettings = Pick<SearchSettings, 'roomSize' | 'everyoneIn' | 'fixedTop' | 'semiOthers'>;

export interface ShortBracket {
  size: number;
  bracket: Bracket;
}

/** The smallest a short bracket can be: a full room on top of the smallest room. */
const smallestShape = (roomSize: RoomSize): number => roomSize.ideal + roomSize.min;

/**
 * The short bracket of a size, or null when that size does not seat: under `under` only, and with no room of a
 * last-resort size, except the Lower level's rooms one short when everyone is in and rooms are full ones.
 */
export function shortBrackets(settings: ShortSettings, under: number): (size: number) => Bracket | null {
  const { roomSize, everyoneIn } = settings;
  const search = createBracketSearch({ ...settings, wantRounds: SHORT_BRACKET_ROUNDS });
  const oneShortAllowed = roomSize.fullRooms === true && everyoneIn === true;
  return (size) => {
    if (size < smallestShape(roomSize) || size >= under) return null;
    const found = search([
      { name: 'Upper', players: roomSize.ideal },
      { name: 'Lower', players: size - roomSize.ideal },
    ]);
    return found && (found.key[0] === 0 || oneShortAllowed) ? found : null;
  };
}

/** `shortFloor` by room size and phase: it searches, so it is worked out once. */
const shortFloors = new Map<string, number>();

/** The smallest size that seats with nothing typed; `under` when no short bracket does. */
export function shortFloor(roomSize: RoomSize, everyoneIn: boolean, under: number): number {
  const id = `${roomSize.min}|${roomSize.max}|${roomSize.ideal}|${everyoneIn}|${under}`;
  const known = shortFloors.get(id);
  if (known !== undefined) return known;
  const bracketOf = shortBrackets({ roomSize, everyoneIn }, under);
  let floor = smallestShape(roomSize);
  while (floor < under && !bracketOf(floor)) floor += 1;
  shortFloors.set(id, Math.min(floor, under));
  return Math.min(floor, under);
}

/**
 * The size the app chooses of those `bracketOf` seats, none above `most` (those who play). After a pooling phase, of
 * those from 70% of them up, the nearest to 80%, the larger on a tie; with everyone in, the largest.
 */
export function chooseShortSize(
  bracketOf: (size: number) => Bracket | null,
  most: number,
  everyoneIn: boolean,
): ShortBracket | null {
  const seated = new Map<number, Bracket>();
  for (let size = everyoneIn ? 1 : Math.ceil((7 * most) / 10); size <= most; size += 1) {
    const bracket = bracketOf(size);
    if (bracket) seated.set(size, bracket);
  }
  const sizes = [...seated.keys()];
  const size = everyoneIn ? sizes.at(-1) : closestToTarget(sizes, most);
  return size === undefined ? null : { size, bracket: seated.get(size) as Bracket };
}

export const shortRounds = (bracket: Bracket): number =>
  bracket.rounds.length + ROUNDS_AFTER_THE_BRACKET_ROUNDS;

const NUMBER_WORDS: Record<number, string> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };
/** A small number in words ("four"), else in figures. */
export const inWords = (value: number): string => NUMBER_WORDS[value] ?? `${value}`;

/** "a short bracket of two rooms": the rooms of the first bracket round, Semi-Final A included. */
function shortBracketWords(bracket: Bracket, roomSize: RoomSize): string {
  const rooms = 1 + bracket.rounds[0].levels[0].rooms.length;
  return `a short bracket of ${inWords(rooms)} ${headToHeadRooms(roomSize) ? 'matches' : 'rooms'}`;
}

/** Why the app put this number in a short bracket. `play` is the number who play. */
export function shortSizeReason(
  { size, bracket }: ShortBracket,
  play: number,
  roomSize: RoomSize,
  everyoneIn: boolean,
): string {
  const words = shortBracketWords(bracket, roomSize);
  if (everyoneIn) {
    const goes = 'everyone who plays goes on after the entry round';
    if (size === play) return `${goes}: ${words}`;
    return headToHeadRooms(roomSize)
      ? `${HEAD_TO_HEAD_WORDS.everyoneInOdd}: ${words}`
      : `${goes}, but the last of it, which does not seat: ${words}`;
  }
  const what = headToHeadRooms(roomSize) ? 'even size' : roomSize.fullRooms ? 'full rooms' : 'size';
  return `the ${what} nearest 80% of the ${play} who play: ${words}`;
}

export const SHORT_WORDS = {
  levels: 'two levels: a short bracket has one room on top and the rest below',
  topLevel: (top: number) => `${top} in one room, which is Semi-Final A: a short bracket has one room on top`,
  rounds: (rounds: number) => `${rounds} bracket rounds: as many as this short bracket takes`,
  topLevelRefusal: (top: number, unit: string) =>
    `A short bracket has one room on top: the top level is ${top} ${unit}.`,
  levelsRefusal: 'A short bracket has two levels.',
  roundsRefusal: (size: number, rounds: number, typed: number) =>
    `A short bracket of ${size} in the bracket has ${rounds} bracket rounds (Semi-Final B and the Final included), not ${typed}: clear Bracket rounds or type ${rounds}.`,
};
