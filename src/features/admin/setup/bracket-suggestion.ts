import { appRoomSize } from '../../../domain/tournament/app-plan-form';
import type { AppWrittenLogic } from '../../../domain/tournament/app-written-bracket';
import { getGameFormat, isHeadToHeadRoom, unitLabelPluralLower } from '../../../domain/tournament/formats';
import { planLadderFor } from '../../../domain/tournament/ladder-form';
import { planLayeredFor } from '../../../domain/tournament/layered-form';
import { appFinalWins } from '../../../domain/tournament/finals-wins';
import { sameMatchFormat } from '../../../domain/tournament/match-format';
import { roundsBeforeBracket } from '../../../domain/tournament/pooling-rounds';
import { matchFormatConfig, stageFormat } from '../../../domain/tournament/round-match-formats';
import { newTournamentSetup } from '../../../domain/tournament/state-defaults';
import type { PersistedSetup } from '../../../domain/tournament/types';

/**
 * Which of the two brackets the app writes it suggests for a form and a head count: the ladder where it ranked clearly
 * best in the simulations, takes enough of those expected to play and fits the rounds; else the layered bracket. Pure.
 */

/** The most rounds in all that are suggested: pooling and Final included, each round played one after another. */
const MAX_ROUNDS_IN_ALL = 12;
/** The share of those expected to play that a ladder has to take to be suggested, in whole percent. */
const MIN_LADDER_PERCENT = 70;

/** By registered head count, the rounds in all from which the ladder is suggested. */
export type LadderLengths = ReadonlyArray<readonly [registered: number, roundsInAll: number]>;

const NEVER = Infinity;

/**
 * Where the ladder ranked the strongest clearly better than the layered bracket in the simulations: "Which bracket ranks
 * best" and "The ladder against the layered bracket at equal length" in `HANDOFF_LOG.md`.
 */
const LADDER_FROM = {
  ffaTable: [
    [23, NEVER],
    [31, 10],
    [37, 9],
    [43, 9],
    [53, 9],
  ],
  roomsOfFourTable: [
    [17, NEVER],
    [25, NEVER],
    [31, 11],
    [37, 11],
    [43, 12],
  ],
  roomsOfThreeTable: [
    [17, NEVER],
    [25, NEVER],
    [31, 13],
    [37, 13],
    [43, 12],
  ],
  headToHeadSwiss: [
    [12, NEVER],
    [17, NEVER],
    [23, 12],
    [31, 17],
    [37, 19],
  ],
} satisfies Record<string, LadderLengths>;

/** The simulated line for the form's room size and pooling phase, or null where nothing was simulated. */
function lengthsOf(form: PersistedSetup): LadderLengths | null {
  const format = getGameFormat(form.gameFormat);
  if (!format) return null;
  const room = appRoomSize(format);
  if (isHeadToHeadRoom(room)) return form.poolingPhase === 'swiss' ? LADDER_FROM.headToHeadSwiss : null;
  if (form.poolingPhase !== 'qual-table') return null;
  // Rooms that need not be full are free-for-all rooms.
  if (!room.fullRooms) return LADDER_FROM.ffaTable;
  if (room.ideal === 3) return LADDER_FROM.roomsOfThreeTable;
  return room.ideal === 4 ? LADDER_FROM.roomsOfFourTable : null;
}

/**
 * The longer of the lengths of the simulated head counts on either side, so that a doubt goes to the layered bracket;
 * beyond the simulated counts, the nearest one's.
 */
export function ladderFrom(lengths: LadderLengths, count: number): number {
  const below = [...lengths].reverse().find(([registered]) => registered <= count) ?? lengths[0];
  const above = lengths.find(([registered]) => registered >= count) ?? lengths[lengths.length - 1];
  return Math.max(below[1], above[1]);
}

/** Compared as the rounded percentage, so 30 of 43 (69.8%) is 70%. */
export const takesEnough = (inBracket: number, play: number): boolean =>
  Math.round((100 * inBracket) / play) >= MIN_LADDER_PERCENT;

/**
 * The rounds in all of a plan: those before the bracket, for the form it is planned with, and the bracket's own. The
 * VERSIONS panel shows this number, and the suggestion is judged by it.
 */
export const roundsInAllOf = (form: PersistedSetup, count: number, bracketRounds: number): number =>
  roundsBeforeBracket(form, count) + bracketRounds;

interface Figures {
  inBracket: number;
  play: number;
  roundsInAll: number;
}

/** "Bracket rounds" of one bracket, as typed into the form to get a shorter plan. */
export interface RoundsToType {
  field: 'layeredRounds' | 'ladderRounds';
  value: string;
}

/** A plan of one bracket that could be suggested. */
type Candidate = Figures & { typed?: RoundsToType };

const ROUNDS_FIELDS: Record<AppWrittenLogic, RoundsToType['field']> = {
  layered: 'layeredRounds',
  ladder: 'ladderRounds',
};

function figuresOf(logic: AppWrittenLogic, form: PersistedSetup, count: number): Figures | null {
  if (logic === 'ladder') {
    const planned = planLadderFor(form, count);
    if (!planned.ok) return null;
    const { inLadder, play, bracketRounds } = planned.plan;
    const roundsInAll = roundsInAllOf(form, count, bracketRounds.value);
    return { inBracket: inLadder.value, play: play.value, roundsInAll };
  }
  const planned = planLayeredFor(form, count);
  if (!planned.ok) return null;
  const { inBracket, play, bracketRounds } = planned.plan;
  const roundsInAll = roundsInAllOf(form, count, bracketRounds.value);
  return { inBracket: inBracket.value, play: play.value, roundsInAll };
}

/**
 * The bracket's own plan when it fits the rounds, or when the organiser chose the length ("Games in all" or "Bracket
 * rounds"); else the plan with "Bracket rounds" typed to fit them, if there is one. No size is searched for.
 */
function candidateOf(
  logic: AppWrittenLogic,
  form: PersistedSetup,
  count: number,
  own: Figures,
): Candidate | null {
  const field = ROUNDS_FIELDS[logic];
  const lengthTyped = form.gamesTarget.trim() !== '' || form[field].trim() !== '';
  if (lengthTyped || own.roundsInAll <= MAX_ROUNDS_IN_ALL) return own;
  const value = `${MAX_ROUNDS_IN_ALL - roundsBeforeBracket(form, count)}`;
  const shorter = figuresOf(logic, { ...form, [field]: value }, count);
  return shorter && { ...shorter, typed: { field, value } };
}

/** The fields whose typed numbers the ladder's plan reads. */
const LADDER_NUMBERS = [
  'ladderExpected',
  'ladderInLadder',
  'ladderRounds',
  'ladderOutCounts',
  'gamesTarget',
] as const;

/**
 * Why the layered bracket is suggested rather than the ladder. With numbers typed for the ladder, what it cannot do may
 * be their doing, so the sentence says it is about them.
 */
function whyNotTheLadder(form: PersistedSetup, own: Figures | null, ladder: Candidate | null): string {
  const typed = LADDER_NUMBERS.some((field) => form[field].trim() !== '');
  const where = typed ? 'with the numbers typed in' : 'for this field';
  if (!own) return typed ? `The app plans no ladder ${where}.` : 'The app has no ladder for this field.';
  if (!ladder) return `The app plans no ladder of ${MAX_ROUNDS_IN_ALL} rounds or fewer in all ${where}.`;
  const length = `a ladder of ${ladder.roundsInAll} rounds in all`;
  if (!takesEnough(ladder.inBracket, ladder.play)) {
    const subject = typed ? `With the numbers typed in, ${length}` : `A${length.slice(1)}`;
    const units = unitLabelPluralLower(form.gameFormat);
    return `${subject} takes only ${ladder.inBracket} of the ${ladder.play} ${units} expected to play.`;
  }
  return `In simulations ${length} did not rank clearly better.`;
}

export interface Suggestion {
  logic: AppWrittenLogic;
  /** What to type to get the suggested plan, when the bracket's own plan is not it. */
  typed?: RoundsToType;
  reason: string;
}

function layeredSuggestion(layered: Candidate, whyNot: string): Suggestion {
  const long =
    layered.roundsInAll > MAX_ROUNDS_IN_ALL
      ? ` The layered bracket takes ${layered.roundsInAll} rounds in all.`
      : '';
  return { logic: 'layered', typed: layered.typed, reason: `${whyNot}${long}` };
}

/** The stages of a suggested bracket's tournament: no losers rounds in either. */
const SIMULATED_STAGES = ['pooling', 'bracket', 'semis', 'finals'] as const;

const UNSIMULATED_FORMATS_NOTE =
  'The simulations played one game a round and three in the Final, not these match formats.';

/**
 * Whether the tournament of this form, generated with `logic`, plays match formats that were not simulated. The
 * simulations played those of a new tournament's Setup: no Best of, no round of its own format, no uneven wins.
 */
function playsUnsimulatedFormats(form: PersistedSetup, logic: AppWrittenLogic): boolean {
  const played = matchFormatConfig(form, logic);
  const simulated = matchFormatConfig(newTournamentSetup(), logic);
  const format = getGameFormat(form.gameFormat);
  const finalWins = format && appFinalWins(form, appRoomSize(format));
  return (
    SIMULATED_STAGES.some(
      (stage) => !sameMatchFormat(stageFormat(stage, played), stageFormat(stage, simulated)),
    ) ||
    played.matchOverrides !== undefined ||
    (finalWins?.ok === true && finalWins.wins !== null)
  );
}

/** The bracket for the form and the head count, with why: `suggestedBracket` without its note on the match formats. */
function bracketFor(form: PersistedSetup, count: number): Suggestion | null {
  const lengths = lengthsOf(form);
  const layeredOwn = lengths && figuresOf('layered', form, count);
  if (!lengths || !layeredOwn) return null;
  const ladderOwn = figuresOf('ladder', form, count);
  const ladder = ladderOwn && candidateOf('ladder', form, count, ladderOwn);
  if (
    ladder &&
    takesEnough(ladder.inBracket, ladder.play) &&
    ladder.roundsInAll >= ladderFrom(lengths, count)
  ) {
    const reason = 'In simulations the ladder ranked the strongest best at this length.';
    return { logic: 'ladder', typed: ladder.typed, reason };
  }
  const layered = candidateOf('layered', form, count, layeredOwn) ?? layeredOwn;
  return layeredSuggestion(layered, whyNotTheLadder(form, ladderOwn, ladder));
}

/**
 * The suggestion for the form and the head count, or null: where nothing was simulated, and where the layered bracket is
 * refused. `form.gamesTarget` must be readable or empty. With match formats that were not simulated the reason says so.
 */
export function suggestedBracket(form: PersistedSetup, count: number): Suggestion | null {
  const suggestion = bracketFor(form, count);
  if (!suggestion || !playsUnsimulatedFormats(form, suggestion.logic)) return suggestion;
  return { ...suggestion, reason: `${suggestion.reason} ${UNSIMULATED_FORMATS_NOTE}` };
}
