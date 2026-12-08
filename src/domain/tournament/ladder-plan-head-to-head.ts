import type { PlanNumber } from './app-written-bracket';
import { expectedToPlay } from './bracket-entry-default';
import type { RoomMove } from './ladder-moves';
import type { LadderInput, LadderPlan, TypedOutCount } from './ladder-plan';
import { endingOf, NO_COST, type Ladder, type LadderRound } from './ladder-search';
import { bracketGames, USUAL_GAMES } from './layered-plan';

/**
 * The ladder's plan in head to head (rooms of two, `headToHeadRooms`): the ladder rounds, the size, the bracket rounds
 * and the words that differ from the plan of larger rooms (`docs/rules.md`, "Ladder", "Head to head"). A match's winner
 * moves up a room and its loser down a room; a ladder round sends out the losers of its two lowest matches, or nobody,
 * never one (that would leave a team without a match). Pure, and nothing here names a game format; `ladder-plan.ts`
 * reads it wherever the room size is head to head.
 */

/** The fewest in a head-to-head ladder: one ladder round of 3 matches, then the ending. */
export const HEAD_TO_HEAD_LADDER_MIN_IN = 6;
/** The most in a head-to-head ladder: 16 bracket rounds. */
export const HEAD_TO_HEAD_LADDER_MAX_IN = 30;
/** The fewest who play for a head-to-head ladder. */
export const HEAD_TO_HEAD_LADDER_MIN_PLAY = 8;
/** The two-room stage, Semi-Final B and the Final: the bracket rounds after the ladder rounds. */
const ROUNDS_AFTER = 3;
/** How many sizes the range widens by, at each end, while it holds no size. */
const WIDENINGS = 3;

/** The bracket rounds of a ladder of `size` with `noOut` rounds with nobody out. */
export const headToHeadBracketRounds = (size: number, noOut = 0): number => size / 2 + 1 + noOut;

/** The ladder rounds of `size` that send two out: from `size / 2` matches down to 3. */
const twosOf = (size: number): number => size / 2 - 2;

const unitsOf = (input: LadderInput): string => input.unitPlural ?? 'players';
const unitOf = (input: LadderInput): string => unitsOf(input).replace(/s$/, '');

/** The words of the head-to-head plan: the reasons of the app's numbers and the refusals of typed ones. */
export const HEAD_TO_HEAD_LADDER_WORDS = {
  fewest: (play: number) => `the fewest bracket rounds in 75-85% of the ${play} who play`,
  nearest: (play: number) => `the nearest to 75-85% of the ${play} who play`,
  capped: `${HEAD_TO_HEAD_LADDER_MAX_IN} at most: a ladder of ${HEAD_TO_HEAD_LADDER_MAX_IN} is ${headToHeadBracketRounds(HEAD_TO_HEAD_LADDER_MAX_IN)} bracket rounds, the most, so more go out at the table`,
  everyoneIn: 'everyone who plays goes on after the entry round',
  everyoneInOdd:
    'everyone who plays goes on after the entry round, but the last of it, so the ladder is even',
  bestOfEntry: `the best ${HEAD_TO_HEAD_LADDER_MAX_IN} of the entry round go on: ${headToHeadBracketRounds(HEAD_TO_HEAD_LADDER_MAX_IN)} bracket rounds at most`,
  roundsSize: (rounds: number) => `the largest ladder of ${rounds} bracket rounds`,
  rounds: (size: number, rounds: number, typedZeros: number) =>
    `a ladder of ${size} has ${rounds} bracket rounds in head to head: 2 go out each ladder round` +
    (typedZeros > 0 ? ` but the ${typedZeros === 1 ? 'one' : typedZeros} you typed 0 for` : ''),
  noOutFirst: (rounds: number, extra: number, fromGames: boolean) =>
    `${fromGames ? `${rounds} bracket rounds for your games in all` : `your ${rounds} bracket rounds`}: ` +
    `the first ${extra === 1 ? 'ladder round sends' : `${extra} ladder rounds send`} nobody out`,
  odd: (units: string) => `In head to head the ladder takes an even number of ${units}.`,
  tooMany: (units: string) =>
    `In head to head a ladder takes at most ${HEAD_TO_HEAD_LADDER_MAX_IN} ${units}: ${headToHeadBracketRounds(HEAD_TO_HEAD_LADDER_MAX_IN)} bracket rounds.`,
  tooSmall: (units: string) =>
    `A ladder for head to head takes at least ${HEAD_TO_HEAD_LADDER_MIN_IN} ${units}.`,
  outside: (size: number, play: number) =>
    `${size} in the ladder is outside what a ladder takes: from ${HEAD_TO_HEAD_LADDER_MIN_IN} up to the ${play} who play.`,
  roundsAtLeast: (size: number, units: string, rounds: number) =>
    `In head to head a ladder of ${size} ${units} has at least ${rounds} bracket rounds`,
  outOne: (unit: string) =>
    `In head to head a ladder round sends out 2 or nobody: one out would leave a ${unit} without a match.`,
  outMany: 'In head to head a ladder round sends out at most 2: the losers of its two lowest matches.',
  tooFew: (units: string) =>
    `A ladder for head to head needs at least ${HEAD_TO_HEAD_LADDER_MIN_PLAY} ${units} who play.`,
  registered: (least: number, units: string) =>
    `A ladder needs at least ${least} ${units} registered. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.`,
};

/** One match of a round of `matches`, `room` from 0 (the top): its winner up a room, its loser down one, or out. */
function matchMove(room: number, matches: number, out: number): RoomMove {
  const match = { size: 2, up: 1, stay: 0, down: 1, out: 0 };
  if (room === 0) return { ...match, up: 0, stay: 1 };
  if (out === 2 && room >= matches - 2) return { ...match, down: 0, out: 1 };
  if (room === matches - 1) return { ...match, down: 0, stay: 1 };
  return match;
}

function ladderRound(matches: number, out: number): LadderRound {
  const rooms = Array.from({ length: matches }, (_, room) => matchMove(room, matches, out));
  return { rooms, out, lastResortRooms: 0, overHalf: false };
}

/**
 * The ladder of an even `size` from 6 to 30, where `outs` is each ladder round's number out, 2 or 0, with `size / 2 - 2`
 * twos: a round that sends two out has one match fewer after it; in one that sends nobody out the lowest match's loser
 * stays in the lowest room.
 */
export function headToHeadLadder(size: number, outs: readonly number[]): Ladder {
  let matches = size / 2;
  const rounds = outs.map((out) => {
    const round = ladderRound(matches, out);
    if (out === 2) matches -= 1;
    return round;
  });
  return { rounds, cost: NO_COST };
}

/** The fewest registered: the fewest whose expected to play reach 8. */
function leastRegistered(): number {
  let registered = HEAD_TO_HEAD_LADDER_MIN_PLAY;
  while (expectedToPlay(registered) < HEAD_TO_HEAD_LADDER_MIN_PLAY) registered += 1;
  return registered;
}

function typedSizeRefusal(size: number, play: number, input: LadderInput): string | null {
  if (size % 2 !== 0) return HEAD_TO_HEAD_LADDER_WORDS.odd(unitsOf(input));
  if (size > HEAD_TO_HEAD_LADDER_MAX_IN) return HEAD_TO_HEAD_LADDER_WORDS.tooMany(unitsOf(input));
  if (size < HEAD_TO_HEAD_LADDER_MIN_IN) return HEAD_TO_HEAD_LADDER_WORDS.tooSmall(unitsOf(input));
  return size > play ? HEAD_TO_HEAD_LADDER_WORDS.outside(size, play) : null;
}

/** Too few registered or who play, or a typed number no head-to-head ladder can take whatever else is typed. */
export function headToHeadLimitRefusal(input: LadderInput, play: number): string | null {
  const typed = input.typed ?? {};
  const least = leastRegistered();
  if (typed.play === undefined && input.registered < least) {
    return HEAD_TO_HEAD_LADDER_WORDS.registered(least, unitsOf(input));
  }
  if (play < HEAD_TO_HEAD_LADDER_MIN_PLAY) return HEAD_TO_HEAD_LADDER_WORDS.tooFew(unitsOf(input));
  const sizeRefusal = typed.inLadder === undefined ? null : typedSizeRefusal(typed.inLadder, play, input);
  if (sizeRefusal) return sizeRefusal;
  for (const { out } of typed.outCounts ?? []) {
    if (out === 1) return HEAD_TO_HEAD_LADDER_WORDS.outOne(unitOf(input));
    if (out > 2) return HEAD_TO_HEAD_LADDER_WORDS.outMany;
  }
  return null;
}

const app = (value: number, reason: string): PlanNumber => ({ value, setBy: 'app', reason });
const yours = (value: number): PlanNumber => ({ value, setBy: 'organiser', reason: '' });

const acceptsOf =
  (input: LadderInput) =>
  (size: number): boolean =>
    size % 2 === 0 && (input.sendable?.accepts(size) ?? true);

/** Everyone who plays, one fewer on an odd number, at most 30. */
function everyoneInSize(play: number): PlanNumber {
  const even = play - (play % 2);
  if (even > HEAD_TO_HEAD_LADDER_MAX_IN) {
    return app(HEAD_TO_HEAD_LADDER_MAX_IN, HEAD_TO_HEAD_LADDER_WORDS.bestOfEntry);
  }
  return app(
    even,
    even < play ? HEAD_TO_HEAD_LADDER_WORDS.everyoneInOdd : HEAD_TO_HEAD_LADDER_WORDS.everyoneIn,
  );
}

/** The largest size up to 30 the pooling exit can send, when every size in the range is larger. */
function cappedSize(accepts: (size: number) => boolean): PlanNumber | null {
  for (let size = HEAD_TO_HEAD_LADDER_MAX_IN; size >= HEAD_TO_HEAD_LADDER_MIN_IN; size -= 1) {
    if (accepts(size)) return app(size, HEAD_TO_HEAD_LADDER_WORDS.capped);
  }
  return null;
}

/**
 * The app's size after a pooling phase: the fewest bracket rounds in 75-85% of those who play, so the smallest even size
 * the pooling exit can send there; widened one at each end, up to three times, while the range holds none, never under
 * 70% of those who play nor above those who play less one. Above 30 the largest that is not.
 */
function sizeAfterPooling(play: number, input: LadderInput): PlanNumber | null {
  const accepts = acceptsOf(input);
  const least = Math.max(HEAD_TO_HEAD_LADDER_MIN_IN, Math.ceil((7 * play) / 10));
  for (let widened = 0; widened <= WIDENINGS; widened += 1) {
    const from = Math.max(least, Math.ceil((3 * play) / 4) - widened);
    const to = Math.min(play - 1, Math.floor((17 * play) / 20) + widened);
    const sizes = Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index).filter(
      accepts,
    );
    if (sizes.length === 0) continue;
    const size = sizes.find((each) => each <= HEAD_TO_HEAD_LADDER_MAX_IN);
    if (size !== undefined) {
      return app(
        size,
        widened === 0 ? HEAD_TO_HEAD_LADDER_WORDS.fewest(play) : HEAD_TO_HEAD_LADDER_WORDS.nearest(play),
      );
    }
    const capped = cappedSize(accepts);
    if (capped) return capped;
  }
  return null;
}

const appSize = (input: LadderInput, play: number): PlanNumber | null =>
  input.everyoneIn ? everyoneInSize(play) : sizeAfterPooling(play, input);

/** Why no plan: a refusal in plain words, the fewest bracket rounds a typed size needs, or nothing (the caller explains). */
export type HeadToHeadFailure = { ok: false; message?: string; roundsAtLeast?: number };
export type HeadToHeadOutcome = { ok: true; plan: LadderPlan } | HeadToHeadFailure;

/** The size and the ladder rounds. */
interface Shape {
  inLadder: PlanNumber;
  length: number;
}

const typedOuts = (input: LadderInput): TypedOutCount[] =>
  [...(input.typed?.outCounts ?? [])].sort((first, second) => first.round - second.round);

/** Whether a typed number out is in a ladder of `length` rounds: a 0 never in the last, which brings it to the ending. */
const placed = (entry: TypedOutCount, length: number): boolean =>
  entry.round < (entry.out === 0 ? length - 1 : length);

/** The ladder rounds of `size` with the typed 0s: each one in a round the ladder has adds that round. */
function lengthWithTypedZeros(size: number, input: LadderInput): number {
  let length = twosOf(size);
  for (const entry of typedOuts(input)) if (entry.out === 0 && entry.round < length) length += 1;
  return length;
}

const typedZerosIn = (length: number, input: LadderInput): number =>
  typedOuts(input).filter((entry) => entry.out === 0 && placed(entry, length)).length;

/** The shape when the bracket rounds are typed: the size kept when they are enough, else the largest they take. */
function shapeOfRounds(rounds: number, input: LadderInput, play: number): Shape | HeadToHeadFailure {
  const length = rounds - ROUNDS_AFTER;
  const zeros = typedZerosIn(length, input);
  const typedSize = input.typed?.inLadder;
  if (typedSize !== undefined) {
    const need = headToHeadBracketRounds(typedSize, zeros);
    return rounds < need ? { ok: false, roundsAtLeast: need } : { inLadder: yours(typedSize), length };
  }
  const own = appSize(input, play);
  if (!own) return { ok: false, message: input.sendable?.refusal };
  if (rounds >= headToHeadBracketRounds(own.value, zeros)) return { inLadder: own, length };
  const size = 2 * (rounds - 1 - zeros);
  if (size < HEAD_TO_HEAD_LADDER_MIN_IN || !acceptsOf(input)(size)) return { ok: false };
  return { inLadder: app(size, HEAD_TO_HEAD_LADDER_WORDS.roundsSize(rounds)), length };
}

function shapeOf(input: LadderInput, play: number): Shape | HeadToHeadFailure {
  const typed = input.typed ?? {};
  if (typed.inLadder !== undefined && !acceptsOf(input)(typed.inLadder)) {
    return { ok: false, message: input.sendable?.refusal };
  }
  if (typed.bracketRounds !== undefined) return shapeOfRounds(typed.bracketRounds, input, play);
  const inLadder = typed.inLadder !== undefined ? yours(typed.inLadder) : appSize(input, play);
  if (!inLadder) return { ok: false, message: input.sendable?.refusal };
  return { inLadder, length: lengthWithTypedZeros(inLadder.value, input) };
}

/**
 * Each ladder round's number out: the typed ones in their rounds, then the other rounds with nobody out first among the
 * rest, the last round always sending two out. Null when the typed numbers leave no such ladder.
 */
function outsOf(size: number, length: number, input: LadderInput): number[] | null {
  const outs: Array<number | undefined> = Array.from({ length }, () => undefined);
  for (const entry of typedOuts(input)) if (placed(entry, length)) outs[entry.round] = entry.out;
  let zerosLeft = length - twosOf(size) - outs.filter((out) => out === 0).length;
  const filled = outs.map((out, round) => {
    if (out !== undefined) return out;
    if (zerosLeft > 0 && round < length - 1) {
      zerosLeft -= 1;
      return 0;
    }
    return 2;
  });
  const twos = filled.filter((out) => out === 2).length;
  return twos === twosOf(size) && filled[length - 1] === 2 ? filled : null;
}

function bracketRoundsNumber(input: LadderInput, size: number, length: number): PlanNumber {
  const value = length + ROUNDS_AFTER;
  const zeros = typedZerosIn(length, input);
  if (input.typed?.bracketRounds === undefined) {
    return app(value, HEAD_TO_HEAD_LADDER_WORDS.rounds(size, value, zeros));
  }
  const extra = value - headToHeadBracketRounds(size, zeros);
  if (extra === 0) return yours(value);
  const reason = HEAD_TO_HEAD_LADDER_WORDS.noOutFirst(value, extra, input.roundsFromGames === true);
  return { value, setBy: 'organiser', reason };
}

/** The plan in head to head, or why there is none. The limits (`headToHeadLimitRefusal`) are checked first. */
export function planHeadToHeadLadder(input: LadderInput, play: PlanNumber): HeadToHeadOutcome {
  const shape = shapeOf(input, play.value);
  if ('ok' in shape) return shape;
  const size = shape.inLadder.value;
  const outs = outsOf(size, shape.length, input);
  const bracketRounds = bracketRoundsNumber(input, size, shape.length);
  if (!outs || bracketRounds.value > headToHeadBracketRounds(HEAD_TO_HEAD_LADDER_MAX_IN))
    return { ok: false };
  const { rounds } = headToHeadLadder(size, outs);
  const plan: LadderPlan = {
    registered: input.registered,
    play,
    inLadder: shape.inLadder,
    outAtTable: play.value - size,
    bracketRounds,
    games: bracketGames(input.games ?? USUAL_GAMES, rounds.length + 1),
    rounds,
    ending: endingOf(input.roomSize),
    outCounts: (input.typed?.outCounts ?? []).map((entry) => ({
      ...entry,
      applies: placed(entry, rounds.length),
    })),
    lastResortRooms: 0,
    overHalfRounds: 0,
  };
  return { ok: true, plan };
}
