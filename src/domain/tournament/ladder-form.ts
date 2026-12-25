import {
  appGateRefusal,
  appRoomSize,
  gamesTargetOf,
  groupExitSendable,
  keepingPlans,
  parseTypedLines,
  planToGames,
  poolingSourceOf,
  readTypedNumbers,
  roundFormatToken,
  typedWholeNumber,
  type AppGate,
  type TypedLine,
} from './app-plan-form';
import { formHasEntryRound } from './entry-round';
import { appFinalWins, finalWinsOf, type AppFinalWinsFields } from './finals-wins';
import { deriveRoomSize, getGameFormat, isHeadToHeadRoom, unitLabelPluralLower } from './formats';
import { ladderGraphText } from './ladder-graph';
import {
  LADDER_MAX_BRACKET_ROUNDS,
  LADDER_MIN_BRACKET_ROUNDS,
  planLadder,
  type LadderInput,
  type LadderPlan,
  type LadderResult,
  type LadderTyped,
} from './ladder-plan';
import { inFullTeamRooms } from './ladder-plan-full-rooms';
import { layeredGamesOf } from './layered-form';
import { roundsBeforeBracket } from './pooling-rounds';
import type { GameFormatKey, PersistedSetup, PoolingPhaseKey, RoomSize } from './types';

/**
 * What the Setup form and a head count make of a ladder: the gate (which game formats and which pooling phases it is
 * written for), the plan, and the graph text the Custom bracket engine plays. The two lists are the only place that says
 * where it is offered: widening it means adding entries.
 */

/**
 * The game formats a ladder is written for: free-for-all rooms, head to head (rooms of two, one match each) and rooms of
 * three or more teams.
 */
export const LADDER_FORMATS: readonly GameFormatKey[] = [
  'ffa-individual',
  'individual-1v1',
  'team-2v2',
  'team-3v3',
  'team-4v4',
  'team-5v5',
  'team-2v2v2',
  'team-3v3v3',
  'team-2v2v2v2',
  'team-2v2v2v2v2',
];

/**
 * The pooling phases a ladder can follow: a qualification table, which ranks the players for its first rooms, and no
 * pooling phase, whose warm-up and entry round are such a table (`entry-round.ts`); a Swiss and a group stage, which
 * are head to head only, so only head to head follows them.
 */
export const LADDER_POOLING_PHASES: readonly PoolingPhaseKey[] = [
  'qual-table',
  'none',
  'swiss',
  'group-stage',
];

/** What to pick instead: Kings Valley where it plays the format (never head to head), and the others. */
function alternatives(gameFormat: GameFormatKey): string {
  const format = getGameFormat(gameFormat);
  const kingsValley = format && !isHeadToHeadRoom(deriveRoomSize(format)) ? 'Kings Valley, ' : '';
  return `pick ${kingsValley}the upper and lower bracket, single elimination or the Custom bracket (built by hand) instead`;
}

const GATE: AppGate = {
  name: 'A ladder',
  formats: LADDER_FORMATS,
  phases: LADDER_POOLING_PHASES,
  alternatives,
};

export type LadderForm = Pick<
  PersistedSetup,
  | 'gameFormat'
  | 'poolingPhase'
  | 'scheduleLogic'
  | 'poolingDefaultsVersion'
  | 'qualRoundsOverride'
  | 'swissRoundsOverride'
  | 'groupSize'
  | 'groupExit'
  | 'roundRobinMode'
  | 'nonCountingRounds'
  | 'poolingGames'
  | 'poolingBestOf'
  | 'bracketGames'
  | 'bracketBestOf'
  | 'semisGames'
  | 'semisBestOf'
  | 'finalsGames'
  | 'finalsBestOf'
  | 'losersGames'
  | 'losersBestOf'
  | 'matchOverrides'
  | 'ladderExpected'
  | 'ladderInLadder'
  | 'ladderRounds'
  | 'ladderOutCounts'
  | 'gamesTarget'
  | keyof AppFinalWinsFields
> & {
  /** The form is generated as the table its entry round is (`entryRoundForm`): everyone who plays is in the ladder. */
  entryRound?: boolean;
};

/** Whether everyone who plays is in the ladder: no pooling phase, so a warm-up and an entry round and no cut. */
const everyoneInOf = (form: LadderForm): boolean => form.entryRound === true || formHasEntryRound(form);

/** Why a ladder is not offered for this game format and pooling phase, or null when it is. */
export const ladderGateRefusal = (form: Pick<LadderForm, 'gameFormat' | 'poolingPhase'>): string | null =>
  appGateRefusal(GATE, form);

const OUT_NAME = /^Round (\d+)$/;

type Typed =
  | {
      ok: true;
      typed: LadderTyped;
      /** Typed numbers out whose round name is no ladder round of any ladder (a number before the first, or another name): they no longer apply. */
      orphans: TypedLine[];
    }
  | { ok: false; message: string };

/** What the organiser typed in the ladder fields, or the first that is no number (the plan's own limits are checked by the plan). */
export function ladderTypedOf(form: LadderForm, firstRound: number): Typed {
  const numbers = readTypedNumbers({
    play: [form.ladderExpected, 'Expected to play'],
    inLadder: [form.ladderInLadder, 'In the ladder'],
    bracketRounds: [form.ladderRounds, 'Bracket rounds'],
  });
  if (!numbers.ok) return numbers;
  const orphans: TypedLine[] = [];
  const outCounts: NonNullable<LadderTyped['outCounts']> = [];
  const format = getGameFormat(form.gameFormat);
  // A round of head-to-head matches, or of full rooms of teams, may send nobody out.
  const roomSize = format && deriveRoomSize(format);
  const takesZero = roomSize !== undefined && (isHeadToHeadRoom(roomSize) || inFullTeamRooms(roomSize));
  for (const line of parseTypedLines(form.ladderOutCounts)) {
    const out = takesZero && line.value === '0' ? 0 : typedWholeNumber(line.value);
    if (out === null || out === undefined) {
      return {
        ok: false,
        message: `The number out in ${line.name} must be a whole number — got "${line.value}".`,
      };
    }
    const named = OUT_NAME.exec(line.name);
    const round = named ? Number(named[1]) - firstRound : -1;
    if (round < 0) orphans.push(line);
    else outCounts.push({ round, out });
  }
  return {
    ok: true,
    typed: { ...numbers.typed, ...(outCounts.length > 0 ? { outCounts } : {}) },
    orphans,
  };
}

/** Whether `candidate` has the round of every number out that `own` has (of every one typed, with no `own`). */
const keepsOutCounts = (candidate: LadderPlan, own: LadderPlan | null): boolean =>
  candidate.outCounts.every((entry, index) => entry.applies || own?.outCounts[index].applies === false);

/** The plan, its bracket rounds chosen by "Games in all" when that is typed and the bracket rounds are not. */
export function ladderToGames(input: LadderInput, target: number | undefined): LadderResult {
  if (target === undefined || input.typed?.bracketRounds !== undefined) return planLadder(input);
  return planToGames(
    target,
    { from: LADDER_MIN_BRACKET_ROUNDS, to: LADDER_MAX_BRACKET_ROUNDS },
    (bracketRounds) =>
      planLadder(
        bracketRounds === undefined
          ? input
          : { ...input, roundsFromGames: true, typed: { ...input.typed, bracketRounds } },
      ),
    keepsOutCounts,
  );
}

export type LadderFormPlan =
  | { ok: true; plan: LadderPlan; roomSize: RoomSize; firstRound: number; orphans: TypedLine[] }
  | { ok: false; message: string };

/**
 * The plan for the form and the head count, or why there is none: the gate first, then the plan's own refusals. The last
 * few answers are kept (`keepingPlans`). `firstRoundNumber` is the number of the first ladder round when it is not the
 * one the form's table rounds give (a tournament under way).
 */
export const planLadderFor = keepingPlans(planLadderForUncached);

/** `planLadderFor` without the kept answers: for the test that the two give the same plan. */
export function planLadderForUncached(
  form: LadderForm,
  registered: number,
  firstRoundNumber?: number,
): LadderFormPlan {
  const gate = ladderGateRefusal(form);
  if (gate) return { ok: false, message: gate };
  const format = getGameFormat(form.gameFormat);
  if (!format) return { ok: false, message: 'This game format is not available yet.' };
  const roomSize = appRoomSize(format);
  const firstRound = firstRoundNumber ?? roundsBeforeBracket(form, registered) + 1;
  const typed = ladderTypedOf(form, firstRound);
  if (!typed.ok) return typed;
  const games = gamesTargetOf(form.gamesTarget);
  if (!games.ok) return games;
  const uneven = appFinalWins(form, roomSize);
  if (!uneven.ok) return uneven;
  const input = {
    registered,
    roomSize,
    firstRound,
    games: layeredGamesOf(form, roomSize, registered),
    typed: typed.typed,
    everyoneIn: everyoneInOf(form),
    unitPlural: unitLabelPluralLower(form.gameFormat),
    sendable: groupExitSendable(form, registered, 'a ladder'),
  };
  const planned = ladderToGames(input, games.target);
  if (!planned.ok) return planned;
  return { ok: true, plan: planned.plan, roomSize, firstRound, orphans: typed.orphans };
}

/** The graph text of the ladder for the form and the head count, or why there is none. */
export function ladderGraphFor(
  form: LadderForm,
  registered: number,
): { ok: true; text: string; play: number } | { ok: false; message: string } {
  const planned = planLadderFor(form, registered);
  if (!planned.ok) return planned;
  return {
    ok: true,
    text: ladderGraphText(planned.plan, planned.firstRound, {
      source: poolingSourceOf(form),
      finalWins: finalWinsOf(form),
    }),
    play: planned.plan.play.value,
  };
}

/**
 * The graph text "Adjust rounds by hand" hands to the Custom bracket: the worked-out rounds, each with the match format
 * the Setup selects and the per-round overrides gave it.
 */
export function ladderByHand(
  form: LadderForm,
  registered: number,
): { ok: true; text: string } | { ok: false; message: string } {
  const planned = planLadderFor(form, registered);
  if (!planned.ok) return planned;
  return {
    ok: true,
    text: ladderGraphText(planned.plan, planned.firstRound, {
      formatOf: (roundName) => roundFormatToken(roundName, form, 'ladder'),
      source: poolingSourceOf(form),
      finalWins: finalWinsOf(form),
    }),
  };
}
