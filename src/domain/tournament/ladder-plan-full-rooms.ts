import { nearestText, type PlanNumber } from './app-written-bracket';
import { closestToTarget } from './bracket-entry-default';
import type { RoomMove } from './ladder-moves';
import type { LadderInput } from './ladder-plan';
import {
  appNumber,
  askedRounds,
  butTypedZeros,
  leastRegisteredFor,
  planSetCutLadder,
  unitsOf,
  type SetCutFailure,
  type SetCutLadder,
  type SetCutOutcome,
} from './ladder-plan-set-cuts';
import type { LadderRound } from './ladder-search';
import { headToHeadRooms } from './layered-search';
import { splitEvenly } from './room-size-policy';
import type { RoomSize } from './types';

/**
 * The ladder's plan in full rooms of three to five teams (`docs/rules.md`, "Ladder"): who moves where, the size, the
 * bracket rounds and the words. A room's winner goes up two rooms and nobody falls more than one. A ladder round sends
 * out one room's worth, all from the two lowest rooms, or nobody; a field that does not divide into full rooms sends out
 * what is over in its first round. What it shares with the head-to-head ladder is `ladder-plan-set-cuts.ts`. Pure, and
 * nothing here names a game format; `ladder-plan.ts` reads it wherever `inFullTeamRooms` holds.
 */

/** Rooms that are filled and hold more than two: what this ladder is written for. */
export const inFullTeamRooms = (roomSize: RoomSize): boolean =>
  roomSize.fullRooms === true && !headToHeadRooms(roomSize);

/** The fewest rooms in the ladder: one ladder round, then the two-room stage. */
export const FULL_ROOMS_LADDER_MIN_ROOMS = 3;
/** The most rooms: 16 bracket rounds. */
export const FULL_ROOMS_LADDER_MAX_ROOMS = 15;

/** For each place of a full room, the best first, how many rooms down its team goes (negative: up). */
const MOVES: Record<number, readonly number[]> = {
  3: [-2, 1, 1],
  4: [-2, 0, 1, 1],
  5: [-2, -1, 1, 1, 1],
};

/** The words of the plan for rooms of `full` teams: the reasons of the app's numbers and the refusals of typed ones. */
export function fullRoomsLadderWords(full: number) {
  const ladder = `A ladder of rooms of ${full}`;
  return {
    nearest: (play: number) => `the full rooms nearest 80% of the ${play} who play`,
    capped: (size: number, rounds: number) =>
      `${size} at most: a ladder of ${size} is ${rounds} bracket rounds, as many as the app's own takes, so more go out at the table`,
    everyoneIn: 'everyone who plays goes on after the entry round',
    bestOfEntry: (size: number, rounds: number) =>
      `the best ${size} of the entry round go on: ${rounds} bracket rounds at most`,
    roundsSize: (rounds: number) => `the largest ladder of ${rounds} bracket rounds`,
    rounds: (size: number, rounds: number, typedZeros: number) => {
      const over = size % full;
      const cuts = over
        ? `${over} ${over === 1 ? 'goes' : 'go'} out in the first ladder round and ${full} in each one after`
        : `${full} go out each ladder round`;
      return `a ladder of ${size} has ${rounds} bracket rounds in rooms of ${full}: ${cuts}${butTypedZeros(typedZeros)}`;
    },
    noOutFirst: (rounds: number, extra: number, fromGames: boolean, size: number) => {
      const uneven = size % full > 0;
      const after = uneven ? ' after the first' : '';
      const one = uneven ? `the ladder round${after} sends` : 'the first ladder round sends';
      const several = uneven
        ? `the ${extra} ladder rounds${after} send`
        : `the first ${extra} ladder rounds send`;
      return `${askedRounds(rounds, fromGames)}: ${extra === 1 ? one : several} nobody out`;
    },
    takesFullRooms: (size: number, units: string, nearest: string) =>
      `${ladder} takes full rooms: not ${size} ${units} in it; ${nearest} can.`,
    roundsAtLeast: (size: number, units: string, rounds: number) =>
      `${ladder} with ${size} ${units} has at least ${rounds} bracket rounds`,
    outOther: (out: number, units: string) =>
      `${ladder} sends out ${full} ${units} or nobody in a round: ${out} would leave a room short.`,
    tooFew: (least: number, units: string) =>
      `A ladder needs at least ${least} ${units} who play. For a smaller field use the layered bracket.`,
    registered: (least: number, units: string) =>
      `A ladder needs at least ${least} ${units} registered. For a smaller field use the layered bracket.`,
  };
}

/** One team of a ladder round: its place in its room (0 the top room), and the room its move names (`value`). */
interface Seat {
  place: number;
  room: number;
  value: number;
}

/** The place of a full room that a place in a room one short reads. */
const placeInFull = (place: number, size: number, full: number): number =>
  size === full ? place : Math.round((place * (full - 1)) / (size - 1));

/** The teams of the rooms in the order they take the next round's seats: on a tie the better place, then the higher room. */
const lineOf = (sizes: number[], full: number): Seat[] =>
  sizes
    .flatMap((size, room) =>
      Array.from({ length: size }, (_, place) => ({
        place,
        room,
        value: room + MOVES[full][placeInFull(place, size, full)],
      })),
    )
    .sort((a, b) => a.value - b.value || a.place - b.place || a.room - b.room);

/** Where a place goes: a room of the next round (0 the top), or out. */
export type Destination = number | 'out';

/**
 * Where each place of each room goes, from the rooms of `sizes` to those of `next`: the end of the line goes out, the
 * rest fill the next round's rooms from the top.
 */
export function fullRoomsDestinations(sizes: number[], next: number[], full: number): Destination[][] {
  const roomsOfSeats = next.flatMap((size, room) => Array.from({ length: size }, () => room));
  const destinations = sizes.map((size) => Array.from({ length: size }, (): Destination => 'out'));
  lineOf(sizes, full).forEach((seat, index) => {
    destinations[seat.room][seat.place] = roomsOfSeats[index] ?? 'out';
  });
  return destinations;
}

/** A room's counts by how many rooms down its teams go. */
function roomMove(room: number, destinations: Destination[]): RoomMove {
  const going = (step: number) =>
    destinations.filter((each) => each !== 'out' && each - room === step).length;
  const out = destinations.filter((each) => each === 'out').length;
  const move = { size: destinations.length, up: going(-1), stay: going(0), down: going(1), out };
  const upTwo = going(-2);
  return upTwo > 0 ? { ...move, upTwo } : move;
}

/**
 * The ladder rounds of `size` in rooms of `full`, where `outs` is each round's number out, down to two full rooms; only
 * the first round of a field that does not divide into full rooms has short ones.
 */
export function fullRoomsLadderRounds(size: number, outs: readonly number[], full: number): LadderRound[] {
  const roomsOf = (players: number) => splitEvenly(players, Math.ceil(players / full));
  let players = size;
  return outs.map((out) => {
    const rooms = fullRoomsDestinations(roomsOf(players), roomsOf(players - out), full).map((each, room) =>
      roomMove(room, each),
    );
    players -= out;
    return { rooms, out, lastResortRooms: 0, overHalf: false };
  });
}

/** Everyone who plays, else the best of the entry round that `most` takes. */
function everyoneInSize(input: LadderInput, play: number, bracketRounds: number): PlanNumber | null {
  const full = input.roomSize.ideal;
  const words = fullRoomsLadderWords(full);
  const most = (bracketRounds - 1) * full;
  const size = Math.min(play, most);
  if (size < FULL_ROOMS_LADDER_MIN_ROOMS * full) return null;
  if (size === play) return appNumber(size, words.everyoneIn);
  return appNumber(size, words.bestOfEntry(size, input.typed?.bracketRounds ?? bracketRounds));
}

/**
 * After a pooling phase: the count of full rooms nearest 80% of those who play, the larger on a tie, that
 * `bracketRounds` take, with at least one team out at the table.
 */
function sizeAfterPooling(input: LadderInput, play: number, bracketRounds: number): PlanNumber | null {
  const full = input.roomSize.ideal;
  const words = fullRoomsLadderWords(full);
  const counts = Array.from(
    { length: Math.floor((play - 1) / full) },
    (_, index) => (index + 1) * full,
  ).filter((count) => count >= FULL_ROOMS_LADDER_MIN_ROOMS * full);
  const size = closestToTarget(
    counts.filter((count) => count <= (bracketRounds - 1) * full),
    play,
  );
  if (size === undefined) return null;
  if (size === closestToTarget(counts, play)) return appNumber(size, words.nearest(play));
  const typed = input.typed?.bracketRounds;
  return appNumber(size, typed === undefined ? words.capped(size, bracketRounds) : words.roundsSize(typed));
}

/** The app's size for a ladder of at most `bracketRounds` bracket rounds, or null when there is none. */
const sizeWithin = (input: LadderInput, play: number, bracketRounds: number): PlanNumber | null =>
  input.everyoneIn
    ? everyoneInSize(input, play, bracketRounds)
    : sizeAfterPooling(input, play, bracketRounds);

/** This ladder for the room size, `ownMostRounds` being the most bracket rounds of the app's own. */
function fullRoomsLadder(full: number, ownMostRounds: number): SetCutLadder {
  return {
    perRoom: full,
    mostIn: FULL_ROOMS_LADDER_MAX_ROOMS * full,
    words: fullRoomsLadderWords(full),
    appSize: (input, play) => sizeWithin(input, play, ownMostRounds),
    // The typed number is the limit in place of the app's own; a typed 0 takes a round of it.
    sizeOfRounds: (input, play, rounds, typedZeros): PlanNumber | SetCutFailure =>
      sizeWithin(input, play, rounds - typedZeros) ?? { ok: false },
    roundsOf: (size, outs) => fullRoomsLadderRounds(size, outs, full),
  };
}

/** A typed size that is no count of full rooms this ladder takes, nor, with no pooling phase, everyone who plays. */
function typedSizeRefusal(input: LadderInput, play: number): string | null {
  const size = input.typed?.inLadder;
  if (size === undefined) return null;
  const full = input.roomSize.ideal;
  const least = FULL_ROOMS_LADDER_MIN_ROOMS * full;
  const most = Math.min(play, FULL_ROOMS_LADDER_MAX_ROOMS * full);
  const works = (count: number) =>
    count >= least && count <= most && (count % full === 0 || (input.everyoneIn === true && count === play));
  if (works(size)) return null;
  return fullRoomsLadderWords(full).takesFullRooms(
    size,
    unitsOf(input),
    nearestText(works, size, least, most),
  );
}

/** A typed number out that no round can send. The first may send what is over of an uneven field: the plan checks it. */
function typedOutRefusal(input: LadderInput): string | null {
  const full = input.roomSize.ideal;
  const wrong = input.typed?.outCounts?.find(
    ({ round, out }) => out > full || (round > 0 && out > 0 && out < full),
  );
  return wrong ? fullRoomsLadderWords(full).outOther(wrong.out, unitsOf(input)) : null;
}

/** Too few registered or who play, or a typed number no ladder of full rooms can take whatever else is typed. */
export function fullRoomsLimitRefusal(input: LadderInput, play: number): string | null {
  const typed = input.typed ?? {};
  const full = input.roomSize.ideal;
  const words = fullRoomsLadderWords(full);
  // After a pooling phase the app keeps a team out at the table; a typed size may be everyone who plays.
  const outAtTable = !input.everyoneIn && typed.inLadder === undefined;
  const fewest = FULL_ROOMS_LADDER_MIN_ROOMS * full + Number(outAtTable);
  const registered = leastRegisteredFor(fewest);
  if (typed.play === undefined && input.registered < registered) {
    return words.registered(registered, unitsOf(input));
  }
  if (play < fewest) return words.tooFew(fewest, unitsOf(input));
  return typedSizeRefusal(input, play) ?? typedOutRefusal(input);
}

/** The plan in full rooms of teams, or why there is none. The limits (`fullRoomsLimitRefusal`) are checked first. */
export function planFullRoomsLadder(
  input: LadderInput,
  play: PlanNumber,
  ownMostRounds: number,
): SetCutOutcome {
  return planSetCutLadder(fullRoomsLadder(input.roomSize.ideal, ownMostRounds), input, play);
}
