import { nearestText, type PlanNumber } from './app-written-bracket';
import { expectedToPlay } from './bracket-entry-default';
import { bracketGames, USUAL_GAMES, type LayeredGames } from './layered-plan';
import { compareKeys, headToHeadRooms } from './layered-search';
import {
  FULL_ROOMS_LADDER_MAX_ROOMS,
  FULL_ROOMS_LADDER_MIN_ROOMS,
  fullRoomsLadderWords,
  fullRoomsLimitRefusal,
  inFullTeamRooms,
  planFullRoomsLadder,
} from './ladder-plan-full-rooms';
import {
  HEAD_TO_HEAD_LADDER_MAX_IN,
  HEAD_TO_HEAD_LADDER_MIN_IN,
  HEAD_TO_HEAD_LADDER_MIN_PLAY,
  HEAD_TO_HEAD_LADDER_WORDS,
  headToHeadLimitRefusal,
  planHeadToHeadLadder,
} from './ladder-plan-head-to-head';
import type { SetCutOutcome } from './ladder-plan-set-cuts';
import {
  afterTheLadder,
  COSTS_BEFORE_LENGTH,
  createLadderSearch,
  endingOf,
  type Ladder,
  type LadderEnding,
  type LadderRound,
} from './ladder-search';
import type { RoomSize } from './types';

/**
 * The ladder's plan (`docs/rules.md`, "Ladder"): from the number of players, the room size and what the organiser typed,
 * how many are in the ladder, the bracket rounds, and the rooms, moves and cut of every ladder round, each number with
 * who set it and the reason, or a refusal in plain words. Pure: no generation, no transition, no sync code, and nothing
 * here names a game format. `ladder-search.ts` finds the best ladder of one size; this file chooses the size and the
 * number of rounds. In head to head (`headToHeadRooms`) the size and the rounds are `ladder-plan-head-to-head.ts`'s, and
 * in full rooms of teams (`inFullTeamRooms`) `ladder-plan-full-rooms.ts`'s: both are ladders with set cuts.
 */

/** Fewer than this in the ladder has no ladder. */
export const LADDER_MIN_IN_LADDER = 18;
/** The two-room stage, Semi-Final B and the Final: the bracket rounds after the ladder rounds. */
export const ROUNDS_AFTER_THE_LADDER = 3;
export const LADDER_MIN_BRACKET_ROUNDS = ROUNDS_AFTER_THE_LADDER + 1;
export const LADDER_USUAL_BRACKET_ROUNDS = 6;
/** The most bracket rounds the app's own search uses after a table: the organiser-approved shapes. */
export const LADDER_RECOMMENDED_BRACKET_ROUNDS = 10;
/** The most bracket rounds a ladder may have: what may be typed, and the app's own search under no pooling phase (everyone in). */
export const LADDER_MAX_BRACKET_ROUNDS = 16;
/** How many sizes the range widens by, at each end, before a room of a last-resort size is accepted. */
const WIDENINGS = 3;

/** The number out of one ladder round, typed by the organiser (0 is the first ladder round). */
export interface TypedOutCount {
  round: number;
  out: number;
}

/** What the organiser typed: each is fixed, empty (absent) is the app's. */
export interface LadderTyped {
  /** The number expected to play. */
  play?: number;
  inLadder?: number;
  /** The rounds after the table: the ladder rounds, the two-room stage, Semi-Final B and the Final. */
  bracketRounds?: number;
  outCounts?: TypedOutCount[];
}

export interface LadderInput {
  registered: number;
  roomSize: RoomSize;
  /** The number of the first ladder round ("Round 5" after four table rounds), for the words of a refusal. */
  firstRound?: number;
  /** How games are counted, for the length shown; they are not an input to the plan. */
  games?: LayeredGames;
  typed?: LadderTyped;
  /** The typed bracket rounds are a number "Games in all" is trying, not the organiser's: for the words of a reason. */
  roundsFromGames?: boolean;
  /** No pooling phase: everyone who plays is in the ladder (after the entry round), and the app's own search may go past the recommended rounds. */
  everyoneIn?: boolean;
  /** The units in the words of reasons and refusals ("teams"); "players" when absent. */
  unitPlural?: string;
  /**
   * The sizes the pooling exit can send (after a group stage, the totals its group exit allows), and the refusal in the
   * group exit's own words when no size the plan looks at is one of them. Absent: every size. Read in head to head.
   */
  sendable?: { accepts: (size: number) => boolean; refusal: string; groups?: number };
}

export interface LadderPlan {
  registered: number;
  play: PlanNumber;
  inLadder: PlanNumber;
  /** Expected to play and not in the ladder. */
  outAtTable: number;
  bracketRounds: PlanNumber;
  /** The games of the whole tournament (the table's and every bracket round's), for display only. */
  games: number;
  /** The ladder rounds, before the two-room stage. */
  rounds: LadderRound[];
  ending: LadderEnding;
  /** What was typed for the number out of a ladder round, each with whether this plan has that round: one that does not no longer applies. */
  outCounts: Array<TypedOutCount & { applies: boolean }>;
  /** Over the whole ladder: rooms of a last-resort size, and rounds whose bottom room loses more than half. */
  lastResortRooms: number;
  overHalfRounds: number;
}

export type LadderResult = { ok: true; plan: LadderPlan } | { ok: false; message: string };

const app = (value: number, reason: string): PlanNumber => ({ value, setBy: 'app', reason });
const yours = (value: number): PlanNumber => ({ value, setBy: 'organiser', reason: '' });
const counted = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

/** What a plan is made from. */
interface Basis {
  roomSize: RoomSize;
  play: number;
  typed: LadderTyped;
  /** See `LadderInput.roundsFromGames`. */
  roundsFromGames?: boolean;
  /** See `LadderInput.everyoneIn`. */
  everyoneIn: boolean;
  search: (players: number, rounds: number) => Ladder | null;
}

interface Sized {
  size: number;
  ladder: Ladder;
}

/** 75% of those who play, rounded up, and 85%, rounded down. */
const shareOf = (play: number) => ({ from: Math.ceil((3 * play) / 4), to: Math.floor((17 * play) / 20) });

/**
 * The ladder rounds `size` plays when `bracketRounds` are wanted: as many as wanted, or fewer so that no round has to
 * send out a single player.
 */
const ladderRoundsFor = (size: number, bracketRounds: number, roomSize: RoomSize): number =>
  Math.min(bracketRounds - ROUNDS_AFTER_THE_LADDER, Math.floor((size - afterTheLadder(roomSize)) / 2));

function ladderOfSize(size: number, bracketRounds: number, basis: Basis): Sized | null {
  const rounds = ladderRoundsFor(size, bracketRounds, basis.roomSize);
  const ladder = rounds < 1 ? null : basis.search(size, rounds);
  return ladder && { size, ladder };
}

/** What the size is chosen by: the ladder's first costs, then the ladder rounds short of those wanted, then the rest. */
function sizeKey(ladder: Ladder, bracketRounds: number): number[] {
  const short = bracketRounds - ROUNDS_AFTER_THE_LADDER - ladder.rounds.length;
  return [...ladder.cost.slice(0, COSTS_BEFORE_LENGTH), short, ...ladder.cost.slice(COSTS_BEFORE_LENGTH)];
}

/** The best of the sizes, the larger of two that are equal. */
function bestSize(sizes: number[], bracketRounds: number, basis: Basis): Sized | null {
  let best: (Sized & { key: number[] }) | null = null;
  for (const size of sizes) {
    const found = ladderOfSize(size, bracketRounds, basis);
    if (!found) continue;
    const key = sizeKey(found.ladder, bracketRounds);
    if (!best || compareKeys(key, best.key) <= 0) best = { ...found, key };
  }
  return best;
}

/** The sizes from 75% to 85% of those who play, widened by `widened` at each end: never under 18, and always one player out at the table. Everyone in: the number who play. */
function sizesWithin(play: number, widened: number, everyoneIn: boolean): number[] {
  if (everyoneIn) return [play];
  const share = shareOf(play);
  const from = Math.max(LADDER_MIN_IN_LADDER, share.from - widened);
  const to = Math.min(play - 1, share.to + widened);
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => from + index);
}

/**
 * The ladder for a number of bracket rounds: of the typed size, else of the best size in the range, which widens while
 * no size has a ladder or the best one has a room of a last-resort size.
 */
function planAt(bracketRounds: number, basis: Basis): Sized | null {
  const typedSize = basis.typed.inLadder;
  if (typedSize !== undefined) return ladderOfSize(typedSize, bracketRounds, basis);
  let best: Sized | null = null;
  for (let widened = 0; widened <= (basis.everyoneIn ? 0 : WIDENINGS); widened += 1) {
    best = bestSize(sizesWithin(basis.play, widened, basis.everyoneIn), bracketRounds, basis);
    if (best && best.ladder.cost[0] === 0) return best;
  }
  return best;
}

const overHalfRounds = (ladder: Ladder): number => ladder.rounds.filter((round) => round.overHalf).length;

interface Rounded {
  sized: Sized | null;
  /** Fewer bracket rounds than this ladder's also made a ladder, with more rounds that cut over half. */
  fewerHadALadder: boolean;
}

/**
 * The bracket rounds and the ladder: the typed number, else the usual one, with one more while there is no ladder or a
 * bottom room loses more than half. A further round is kept when there was no ladder or it has fewer such rounds. The
 * search stops at the recommended rounds, and under no pooling phase (everyone in) at the most a ladder may have.
 */
function chooseBracketRounds(basis: Basis): Rounded {
  const typed = basis.typed.bracketRounds;
  if (typed !== undefined) return { sized: planAt(typed, basis), fewerHadALadder: false };
  let rounds = LADDER_USUAL_BRACKET_ROUNDS;
  let sized = planAt(rounds, basis);
  let fewerHadALadder = false;
  const ceiling = basis.everyoneIn ? LADDER_MAX_BRACKET_ROUNDS : LADDER_RECOMMENDED_BRACKET_ROUNDS;
  while (rounds < ceiling && (!sized || overHalfRounds(sized.ladder) > 0)) {
    const more = planAt(rounds + 1, basis);
    if (sized && !(more && overHalfRounds(more.ladder) < overHalfRounds(sized.ladder))) break;
    fewerHadALadder = sized !== null;
    sized = more;
    rounds += 1;
  }
  return { sized, fewerHadALadder };
}

function bracketRoundsNumber(sized: Sized, fewerHadALadder: boolean, basis: Basis): PlanNumber {
  const ladderRounds = sized.ladder.rounds.length;
  const value = ladderRounds + ROUNDS_AFTER_THE_LADDER;
  const typed = basis.typed.bracketRounds;
  if (typed !== undefined) {
    return typed === value
      ? yours(value)
      : {
          value,
          setBy: 'organiser',
          reason: `you asked for ${typed} bracket rounds; this ladder takes ${value}`,
        };
  }
  if (value === LADDER_USUAL_BRACKET_ROUNDS)
    return app(value, `the usual ${LADDER_USUAL_BRACKET_ROUNDS} bracket rounds`);
  if (value < LADDER_USUAL_BRACKET_ROUNDS) {
    return app(
      value,
      `${value} bracket rounds, fewer than the usual ${LADDER_USUAL_BRACKET_ROUNDS}: ${sized.size} in the ladder are enough for only ${counted(ladderRounds, 'ladder round')} with two or more out`,
    );
  }
  if (basis.everyoneIn && value > LADDER_RECOMMENDED_BRACKET_ROUNDS) {
    const long = `${value} bracket rounds, more than the ${LADDER_RECOMMENDED_BRACKET_ROUNDS} recommended, so that everyone who plays is in the ladder`;
    const over = overHalfRounds(sized.ladder);
    return app(
      value,
      over === 0
        ? `${long} with no bottom room losing more than half`
        : `${long} with as few bottom rooms losing more than half as it can make: ${counted(over, 'round')} still do`,
    );
  }
  const need = `${sized.size} in the ladder need ${value} bracket rounds`;
  if (overHalfRounds(sized.ladder) === 0)
    return app(value, `${need} so that no bottom room loses more than half`);
  return app(
    value,
    fewerHadALadder
      ? `${need} so that fewer bottom rooms lose more than half`
      : `${need}: fewer cannot bring them down to ${afterTheLadder(basis.roomSize)}`,
  );
}

/** Why everyone who plays is in the ladder when there is no pooling phase. */
const EVERYONE_IN_REASON = 'everyone who plays goes on after the entry round';

/** Why the app chose this size. A typed cut or number of rounds is named when it is among what took the size out of the range. */
function inLadderReason(size: number, basis: Basis): string {
  const { play, typed } = basis;
  if (basis.everyoneIn) return EVERYONE_IN_REASON;
  const share = shareOf(play);
  if (share.to < LADDER_MIN_IN_LADDER) {
    return `${size}: a ladder needs at least ${LADDER_MIN_IN_LADDER}, more than 85% of the ${play} who play`;
  }
  const fit = `the best fit between 75% and 85% of the ${play} who play`;
  const widened = Math.max(0, share.from - size, size - share.to);
  if (widened === 0) return fit;
  const typedRounds = typed.bracketRounds !== undefined && !basis.roundsFromGames;
  const shaped = typedRounds || (typed.outCounts ?? []).length > 0;
  return `${fit}, looked at ${counted(widened, 'size')} wider each way because no size in that range makes a ladder in normal rooms${shaped ? ' with the numbers you typed' : ''}`;
}

function planOf(
  input: LadderInput,
  basis: Basis,
  play: PlanNumber,
  found: Rounded & { sized: Sized },
): LadderPlan {
  const { sized } = found;
  const { rounds } = sized.ladder;
  const typedSize = basis.typed.inLadder;
  return {
    registered: input.registered,
    play,
    inLadder: typedSize === undefined ? app(sized.size, inLadderReason(sized.size, basis)) : yours(typedSize),
    outAtTable: play.value - sized.size,
    bracketRounds: bracketRoundsNumber(sized, found.fewerHadALadder, basis),
    // The two-room stage is the round of the first semi-final, as `bracketGames` counts it.
    games: bracketGames(input.games ?? USUAL_GAMES, rounds.length + 1),
    rounds,
    ending: endingOf(basis.roomSize),
    outCounts: (basis.typed.outCounts ?? []).map((entry) => ({
      ...entry,
      applies: entry.round < rounds.length,
    })),
    lastResortRooms: rounds.reduce((total, round) => total + round.lastResortRooms, 0),
    overHalfRounds: overHalfRounds(sized.ladder),
  };
}

/** A ladder whose rounds each send out a set number or nobody: what it says for itself to this file. */
interface SetCutKind {
  limitRefusal: (input: LadderInput, play: number) => string | null;
  plan: (input: LadderInput, play: PlanNumber) => SetCutOutcome;
  roundsAtLeast: (size: number, units: string, rounds: number) => string;
  leastInLadder: number;
  leastPlay: number;
  mostIn: number;
}

const HEAD_TO_HEAD_KIND: SetCutKind = {
  limitRefusal: headToHeadLimitRefusal,
  plan: planHeadToHeadLadder,
  roundsAtLeast: HEAD_TO_HEAD_LADDER_WORDS.roundsAtLeast,
  leastInLadder: HEAD_TO_HEAD_LADDER_MIN_IN,
  leastPlay: HEAD_TO_HEAD_LADDER_MIN_PLAY,
  mostIn: HEAD_TO_HEAD_LADDER_MAX_IN,
};

function fullRoomsKind(full: number): SetCutKind {
  return {
    limitRefusal: fullRoomsLimitRefusal,
    plan: (input, play) => planFullRoomsLadder(input, play, LADDER_RECOMMENDED_BRACKET_ROUNDS),
    roundsAtLeast: fullRoomsLadderWords(full).roundsAtLeast,
    leastInLadder: FULL_ROOMS_LADDER_MIN_ROOMS * full,
    leastPlay: FULL_ROOMS_LADDER_MIN_ROOMS * full,
    mostIn: FULL_ROOMS_LADDER_MAX_ROOMS * full,
  };
}

/** The set-cut ladder of the room size, or null for the one that is searched for. */
function setCutKindOf(roomSize: RoomSize): SetCutKind | null {
  if (headToHeadRooms(roomSize)) return HEAD_TO_HEAD_KIND;
  return inFullTeamRooms(roomSize) ? fullRoomsKind(roomSize.ideal) : null;
}

const ALTERNATIVES = 'Use the layered bracket or Kings Valley instead.';
/** Kings Valley does not play head to head. */
const HEAD_TO_HEAD_ALTERNATIVES = 'Use the layered bracket instead.';

const alternativesOf = (roomSize: RoomSize): string =>
  headToHeadRooms(roomSize) ? HEAD_TO_HEAD_ALTERNATIVES : ALTERNATIVES;

function roundsRefusal(rounds: number | undefined): string | null {
  if (rounds === undefined || (rounds >= LADDER_MIN_BRACKET_ROUNDS && rounds <= LADDER_MAX_BRACKET_ROUNDS))
    return null;
  return `A ladder has from ${LADDER_MIN_BRACKET_ROUNDS} to ${LADDER_MAX_BRACKET_ROUNDS} bracket rounds (the two-room stage, Semi-Final B and the Final included).`;
}

/** A typed number outside what it may be, or a field too small for a ladder. */
function limitRefusal(input: LadderInput, play: number): string | null {
  const { registered, typed = {} } = input;
  if (play > registered) return `${play} are expected to play, but only ${registered} are registered.`;
  const setCut = setCutKindOf(input.roomSize);
  if (setCut) return setCut.limitRefusal(input, play) ?? roundsRefusal(typed.bracketRounds);
  const size = typed.inLadder;
  // The app keeps at least one player out at the table; a typed number in the ladder may be everyone who plays.
  const outAtTable = !input.everyoneIn;
  if (play < LADDER_MIN_IN_LADDER || (outAtTable && size === undefined && play === LADDER_MIN_IN_LADDER)) {
    const field =
      typed.play === undefined
        ? `${registered} registered expect ${play} to play`
        : `${play} are expected to play`;
    const needs = outAtTable ? ' and a player out at the table' : '';
    return `A ladder needs at least ${LADDER_MIN_IN_LADDER} in it${needs}: ${field}. ${ALTERNATIVES}`;
  }
  if (size !== undefined && (size < LADDER_MIN_IN_LADDER || size > play)) {
    return `${size} in the ladder is outside what a ladder takes: from ${LADDER_MIN_IN_LADDER} up to the ${play} who play.`;
  }
  return roundsRefusal(typed.bracketRounds);
}

/** One typed number, as a refusal tries it: taken out, and with other numbers in its place. */
interface TypedNumber {
  value: number;
  lowest: number;
  highest: number;
  without: LadderTyped;
  with: (value: number) => LadderTyped;
  /** Whether a plan made without this number has what it is typed for (the round of a number out). */
  concerns: (plan: LadderPlan) => boolean;
  /** Whether a plan made with `value` here takes it as typed. */
  takes: (plan: LadderPlan, value: number) => boolean;
  refusal: (nearest: string) => string;
}

const NO_OTHER = 'no other number works there either, so change another number you typed.';

/** "No ladder takes 4 bracket rounds; 6 can.", or why no other value is named. */
const refusalWords = (cannot: string, nearest: string): string =>
  nearest ? `${cannot}; ${nearest} can.` : `${cannot}: ${NO_OTHER}`;

function typedOutCount(input: LadderInput, entry: TypedOutCount): TypedNumber {
  const typed = input.typed ?? {};
  const others = (typed.outCounts ?? []).filter((other) => other.round !== entry.round);
  const name = `Round ${(input.firstRound ?? 1) + entry.round}`;
  const hasTheRound = (plan: LadderPlan) => plan.rounds.length > entry.round;
  return {
    value: entry.out,
    // In a ladder with set cuts a round may send nobody out.
    lowest: setCutKindOf(input.roomSize) ? 0 : 1,
    highest: input.roomSize.max,
    without: { ...typed, outCounts: others },
    with: (out) => ({ ...typed, outCounts: [...others, { round: entry.round, out }] }),
    concerns: hasTheRound,
    takes: hasTheRound,
    refusal: (nearest) => refusalWords(`${entry.out} out cannot be used in ${name}`, nearest),
  };
}

/** A typed number of one value, or none when it is not typed. */
function typedField(
  typed: LadderTyped,
  key: 'inLadder' | 'bracketRounds' | 'play',
  limits: { lowest: number; highest: number },
  cannot: (value: number) => string,
  takes: TypedNumber['takes'] = () => true,
): TypedNumber[] {
  const value = typed[key];
  if (value === undefined) return [];
  return [
    {
      value,
      ...limits,
      without: { ...typed, [key]: undefined },
      with: (other) => ({ ...typed, [key]: other }),
      concerns: () => true,
      takes,
      refusal: (nearest) => refusalWords(cannot(value), nearest),
    },
  ];
}

const ROUNDS_LIMITS = { lowest: LADDER_MIN_BRACKET_ROUNDS, highest: LADDER_MAX_BRACKET_ROUNDS };
const takesRounds: TypedNumber['takes'] = (plan, value) => plan.bracketRounds.value === value;

/** The typed numbers of one value each, in the order a refusal looks for the cause. */
function typedValues(input: LadderInput): TypedNumber[] {
  const typed = input.typed ?? {};
  const setCut = setCutKindOf(input.roomSize);
  const least = {
    inLadder: setCut?.leastInLadder ?? LADDER_MIN_IN_LADDER,
    play: setCut?.leastPlay ?? LADDER_MIN_IN_LADDER,
  };
  const play = typed.play ?? expectedToPlay(input.registered);
  const mostIn = setCut ? Math.min(setCut.mostIn, play) : play;
  return [
    ...typedField(
      typed,
      'inLadder',
      { lowest: least.inLadder, highest: mostIn },
      (value) => `No ladder takes ${value} in the ladder`,
    ),
    ...typedField(
      typed,
      'bracketRounds',
      ROUNDS_LIMITS,
      (value) => `No ladder takes ${value} bracket rounds here`,
      takesRounds,
    ),
    ...typedField(
      typed,
      'play',
      { lowest: least.play, highest: input.registered },
      (value) => `No ladder fits ${value} who play`,
    ),
  ];
}

/** Why a typed number is the cause, naming the nearest values of its field that work, or null when it is not. */
function causeRefusal(input: LadderInput, field: TypedNumber): string | null {
  const planWith = (typed: LadderTyped) => planWithin({ ...input, typed }, false);
  const without = planWith(field.without);
  if (!without.ok || !field.concerns(without.plan)) return null;
  const nearest = nearestText(
    (value) => {
      const made = planWith(field.with(value));
      return made.ok && field.takes(made.plan, value);
    },
    field.value,
    field.lowest,
    field.highest,
  );
  return field.refusal(nearest);
}

function noLadderRefusal(input: LadderInput, play: number): string {
  const counts = input.typed?.outCounts ?? [];
  const fields = [...counts.map((entry) => typedOutCount(input, entry)), ...typedValues(input)];
  for (const field of fields) {
    const refusal = causeRefusal(input, field);
    if (refusal) return refusal;
  }
  return fields.length > 1
    ? 'The numbers you typed cannot be used together. Clear one of them.'
    : `No ladder brings ${play} who play down to ${afterTheLadder(input.roomSize)} in ${input.everyoneIn ? LADDER_MAX_BRACKET_ROUNDS : LADDER_RECOMMENDED_BRACKET_ROUNDS} bracket rounds. ${alternativesOf(input.roomSize)}`;
}

/**
 * In a ladder with set cuts, typed bracket rounds fewer than the typed size needs: refused in the words of the size, with
 * the nearest numbers of bracket rounds that work.
 */
function roundsAtLeastRefusal(input: LadderInput, kind: SetCutKind, need: number): string | null {
  const typed = input.typed ?? {};
  const units = input.unitPlural ?? 'players';
  const cannot = () => kind.roundsAtLeast(typed.inLadder ?? 0, units, need);
  const [field] = typedField(typed, 'bracketRounds', ROUNDS_LIMITS, cannot, takesRounds);
  return field ? causeRefusal(input, field) : null;
}

function planSetCut(input: LadderInput, kind: SetCutKind, play: PlanNumber, diagnose: boolean): LadderResult {
  const made = kind.plan(input, play);
  if (made.ok) return settled(input, made.plan, diagnose);
  if (made.message) return { ok: false, message: made.message };
  if (!diagnose) return { ok: false, message: '' };
  const atLeast =
    made.roundsAtLeast === undefined ? null : roundsAtLeastRefusal(input, kind, made.roundsAtLeast);
  return { ok: false, message: atLeast ?? noLadderRefusal(input, play.value) };
}

/**
 * A plan, unless a typed number out of a round that the app's own plan has is left out of this one: then that number is
 * refused. One for a round no plan has only no longer applies, and stays in the plan marked so.
 */
function settled(input: LadderInput, plan: LadderPlan, diagnose: boolean): LadderResult {
  for (const entry of plan.outCounts.filter((count) => !count.applies)) {
    const field = typedOutCount(input, entry);
    const without = planWithin({ ...input, typed: field.without }, false);
    if (without.ok && field.concerns(without.plan)) {
      return { ok: false, message: diagnose ? (causeRefusal(input, field) ?? '') : '' };
    }
  }
  return { ok: true, plan };
}

/** The plan for a field, or why there is none. */
export function planLadder(input: LadderInput): LadderResult {
  return planWithin(input, true);
}

/** `diagnose` is off while a refusal is being explained: asking why a number cannot be used must not ask again. */
function planWithin(input: LadderInput, diagnose: boolean): LadderResult {
  const typed = input.typed ?? {};
  const play =
    typed.play !== undefined
      ? yours(typed.play)
      : app(expectedToPlay(input.registered), `9 in 10 of the ${input.registered} registered`);
  const limit = limitRefusal(input, play.value);
  if (limit) return { ok: false, message: limit };
  const setCut = setCutKindOf(input.roomSize);
  if (setCut) return planSetCut(input, setCut, play, diagnose);

  const basis: Basis = {
    roomSize: input.roomSize,
    play: play.value,
    typed,
    roundsFromGames: input.roundsFromGames,
    everyoneIn: input.everyoneIn === true,
    search: createLadderSearch(
      input.roomSize,
      new Map((typed.outCounts ?? []).map((entry) => [entry.round, entry.out])),
    ),
  };
  const { sized, fewerHadALadder } = chooseBracketRounds(basis);
  if (!sized) {
    return { ok: false, message: diagnose ? noLadderRefusal(input, play.value) : '' };
  }
  return settled(input, planOf(input, basis, play, { sized, fewerHadALadder }), diagnose);
}
