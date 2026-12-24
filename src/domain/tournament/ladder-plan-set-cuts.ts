import type { PlanNumber } from './app-written-bracket';
import { expectedToPlay } from './bracket-entry-default';
import type { LadderInput, LadderPlan, TypedOutCount } from './ladder-plan';
import { endingOf, type LadderRound } from './ladder-search';
import { bracketGames, USUAL_GAMES } from './layered-plan';

/**
 * What the ladders with set cuts share: head to head (`ladder-plan-head-to-head.ts`) and rooms of three or more teams
 * (`ladder-plan-full-rooms.ts`). A ladder round sends out one full room's worth or nobody (the first round of a field
 * that does not divide into full rooms sends out what is over), so the cuts of a size are known and only the rounds with
 * nobody out are placed. Pure, and nothing here names a game format.
 */

/** The two-room stage, Semi-Final B and the Final: the bracket rounds after the ladder rounds. */
const ROUNDS_AFTER = 3;

/** Why no plan: a refusal in plain words, the fewest bracket rounds a typed size needs, or nothing (the caller explains). */
export type SetCutFailure = { ok: false; message?: string; roundsAtLeast?: number };
export type SetCutOutcome = { ok: true; plan: LadderPlan } | SetCutFailure;

/** What one kind of set-cut ladder says for itself. */
export interface SetCutLadder {
  /** The units of a full room. */
  perRoom: number;
  /** The most in the ladder: 16 bracket rounds. */
  mostIn: number;
  words: {
    rounds: (size: number, rounds: number, typedZeros: number) => string;
    noOutFirst: (rounds: number, extra: number, fromGames: boolean, size: number) => string;
  };
  /** The app's size when nothing about the bracket rounds is typed, or null when there is none. */
  appSize: (input: LadderInput, play: number) => PlanNumber | null;
  /** The app's size for typed bracket rounds, `typedZeros` of them with nobody out. */
  sizeOfRounds: (
    input: LadderInput,
    play: number,
    rounds: number,
    typedZeros: number,
  ) => PlanNumber | SetCutFailure;
  /** The ladder rounds of `size`, where `outs` is each one's number out. */
  roundsOf: (size: number, outs: readonly number[]) => LadderRound[];
}

export const appNumber = (value: number, reason: string): PlanNumber => ({ value, setBy: 'app', reason });
const yours = (value: number): PlanNumber => ({ value, setBy: 'organiser', reason: '' });

export const unitsOf = (input: LadderInput): string => input.unitPlural ?? 'players';
export const unitOf = (input: LadderInput): string => unitsOf(input).replace(/s$/, '');

/** The words of the bracket rounds that were asked for, by typing them or by "Games in all". */
export const askedRounds = (rounds: number, fromGames: boolean): string =>
  fromGames ? `${rounds} bracket rounds for your games in all` : `your ${rounds} bracket rounds`;

/** What the typed 0s leave out of "so many go out each ladder round". */
export const butTypedZeros = (typedZeros: number): string =>
  typedZeros > 0 ? ` but the ${typedZeros === 1 ? 'one' : typedZeros} you typed 0 for` : '';

/** The fewest registered whose expected to play reach `play`. */
export function leastRegisteredFor(play: number): number {
  let registered = play;
  while (expectedToPlay(registered) < play) registered += 1;
  return registered;
}

/** The bracket rounds of a ladder of `size` with `noOut` rounds with nobody out. */
export const setCutBracketRounds = (size: number, perRoom: number, noOut = 0): number =>
  Math.ceil(size / perRoom) + 1 + noOut;

/** The numbers out of the ladder rounds of `size` that send somebody out, down to two full rooms. */
function cutsOf(size: number, perRoom: number): number[] {
  const over = size % perRoom;
  const full = Array.from({ length: Math.floor(size / perRoom) - 2 }, () => perRoom);
  return over > 0 ? [over, ...full] : full;
}

const typedOuts = (input: LadderInput): TypedOutCount[] =>
  [...(input.typed?.outCounts ?? [])].sort((first, second) => first.round - second.round);

/** Whether a typed number out is in a ladder of `length` rounds: a 0 never in the last, which brings it to the ending. */
const placed = (entry: TypedOutCount, length: number): boolean =>
  entry.round < (entry.out === 0 ? length - 1 : length);

/** The ladder rounds of `size` with the typed 0s: each one in a round the ladder has adds that round. */
function lengthWithTypedZeros(ladder: SetCutLadder, size: number, input: LadderInput): number {
  let length = cutsOf(size, ladder.perRoom).length;
  for (const entry of typedOuts(input)) if (entry.out === 0 && entry.round < length) length += 1;
  return length;
}

const typedZerosIn = (length: number, input: LadderInput): number =>
  typedOuts(input).filter((entry) => entry.out === 0 && placed(entry, length)).length;

/** The size and the ladder rounds. */
interface Shape {
  inLadder: PlanNumber;
  length: number;
}

/** The shape when the bracket rounds are typed: the typed size when they are enough for it, else the app's for them. */
function shapeOfRounds(
  ladder: SetCutLadder,
  rounds: number,
  input: LadderInput,
  play: number,
): Shape | SetCutFailure {
  const length = rounds - ROUNDS_AFTER;
  const zeros = typedZerosIn(length, input);
  const typedSize = input.typed?.inLadder;
  if (typedSize !== undefined) {
    const need = setCutBracketRounds(typedSize, ladder.perRoom, zeros);
    return rounds < need ? { ok: false, roundsAtLeast: need } : { inLadder: yours(typedSize), length };
  }
  const size = ladder.sizeOfRounds(input, play, rounds, zeros);
  return 'ok' in size ? size : { inLadder: size, length };
}

function shapeOf(ladder: SetCutLadder, input: LadderInput, play: number): Shape | SetCutFailure {
  const typed = input.typed ?? {};
  if (typed.inLadder !== undefined && input.sendable?.accepts(typed.inLadder) === false) {
    return { ok: false, message: input.sendable.refusal };
  }
  if (typed.bracketRounds !== undefined) return shapeOfRounds(ladder, typed.bracketRounds, input, play);
  const inLadder = typed.inLadder !== undefined ? yours(typed.inLadder) : ladder.appSize(input, play);
  if (!inLadder) return { ok: false, message: input.sendable?.refusal };
  return { inLadder, length: lengthWithTypedZeros(ladder, inLadder.value, input) };
}

/**
 * Each ladder round's number out: the typed ones in their rounds, then the other rounds with nobody out first among the
 * rest (after an uneven first round), the last round always sending somebody out. Null when the typed numbers leave no
 * such ladder.
 */
function outsOf(ladder: SetCutLadder, size: number, length: number, input: LadderInput): number[] | null {
  const cuts = cutsOf(size, ladder.perRoom);
  const uneven = size % ladder.perRoom > 0;
  const typed: Array<number | undefined> = Array.from({ length }, () => undefined);
  for (const entry of typedOuts(input)) if (placed(entry, length)) typed[entry.round] = entry.out;
  let zerosLeft = length - cuts.length - typed.filter((out) => out === 0).length;
  let sent = 0;
  const outs = typed.map((given, round) => {
    const nobody = zerosLeft > 0 && round >= Number(uneven) && round < length - 1;
    const out = given ?? (nobody ? 0 : (cuts[sent] ?? ladder.perRoom));
    if (given === undefined && nobody) zerosLeft -= 1;
    if (out > 0) sent += 1;
    return out;
  });
  const cut = outs.filter((out) => out > 0);
  const fits = cut.length === cuts.length && cut.every((out, index) => out === cuts[index]);
  return fits && outs[length - 1] > 0 && (!uneven || outs[0] === cuts[0]) ? outs : null;
}

function bracketRoundsNumber(
  ladder: SetCutLadder,
  input: LadderInput,
  size: number,
  length: number,
): PlanNumber {
  const value = length + ROUNDS_AFTER;
  const zeros = typedZerosIn(length, input);
  if (input.typed?.bracketRounds === undefined) {
    return appNumber(value, ladder.words.rounds(size, value, zeros));
  }
  const extra = value - setCutBracketRounds(size, ladder.perRoom, zeros);
  if (extra === 0) return yours(value);
  const reason = ladder.words.noOutFirst(value, extra, input.roundsFromGames === true, size);
  return { value, setBy: 'organiser', reason };
}

/** The plan of a set-cut ladder, or why there is none. The kind's limits are checked first, by the caller. */
export function planSetCutLadder(ladder: SetCutLadder, input: LadderInput, play: PlanNumber): SetCutOutcome {
  const shape = shapeOf(ladder, input, play.value);
  if ('ok' in shape) return shape;
  const size = shape.inLadder.value;
  const outs = outsOf(ladder, size, shape.length, input);
  const bracketRounds = bracketRoundsNumber(ladder, input, size, shape.length);
  if (!outs || bracketRounds.value > setCutBracketRounds(ladder.mostIn, ladder.perRoom)) return { ok: false };
  const rounds = ladder.roundsOf(size, outs);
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
