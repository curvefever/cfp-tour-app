import {
  appGateRefusal,
  gamesTargetOf,
  keepingPlans,
  parseTypedLines,
  planToGames,
  readTypedNumbers,
  roundFormatToken,
  typedLinesText,
  typedWholeNumber,
  withTypedLine,
  type AppGate,
} from './app-plan-form';
import { formHasEntryRound } from './entry-round';
import { deriveRoomSize, getGameFormat, unitLabelPluralLower } from './formats';
import { groupsLineExit } from './group-exit';
import { groupSettingsOf, groupSizesOf } from './group-settings';
import { layeredGraphText } from './layered-graph';
import { headToHeadRooms } from './layered-search';
import {
  bracketRoundsRange,
  planLayered,
  USUAL_GAMES,
  type LayeredGames,
  type LayeredInput,
  type LayeredPlan,
  type LayeredResult,
  type LayeredTyped,
} from './layered-plan';
import { bestOfGameCount } from './match-format';
import { poolingRoundsOf, roundsBeforeBracket } from './pooling-rounds';
import type { StandingsSourceKind } from './waterfall-graph-text';
import type { GameFormatDefinition, GameFormatKey, PersistedSetup, PoolingPhaseKey, RoomSize } from './types';

/**
 * What the Setup form and a head count make of a layered bracket: the gate (which game formats and which pooling phases
 * it is written for), the plan, and the graph text the Custom bracket engine plays. The two lists are the only place
 * that says where it is offered: widening it means adding entries.
 */

/**
 * The game formats a layered bracket is written for: free-for-all rooms, rooms of four teams (full rooms) and head to
 * head (rooms of two, one player or one team against another).
 */
export const LAYERED_FORMATS: readonly GameFormatKey[] = [
  'ffa-individual',
  'team-2v2v2v2',
  'individual-1v1',
  'team-2v2',
  'team-3v3',
  'team-4v4',
  'team-5v5',
];

/**
 * The pooling phases a layered bracket can follow: a qualification table, a Swiss or a group stage, whose final ranking
 * puts the players into levels, and no pooling phase, whose warm-up and entry round are such a table (`entry-round.ts`).
 */
export const LAYERED_POOLING_PHASES: readonly PoolingPhaseKey[] = [
  'qual-table',
  'swiss',
  'group-stage',
  'none',
];

const ALTERNATIVES =
  'pick the upper and lower bracket, single elimination or the Custom bracket (built by hand) instead';

const GATE: AppGate = {
  name: 'A layered bracket',
  formats: LAYERED_FORMATS,
  phases: LAYERED_POOLING_PHASES,
  alternatives: () => ALTERNATIVES,
};

/** A team format of several teams a room that the layered bracket is not written for yet (three or five teams a room). */
function otherTeamRooms(gameFormat: GameFormatKey): boolean {
  const teamsPerRoom = getGameFormat(gameFormat)?.teamsPerRoom ?? 0;
  return teamsPerRoom >= 3 && !LAYERED_FORMATS.includes(gameFormat);
}

/** The refusal of a team format of three or five teams a room. */
const OTHER_TEAM_ROOMS_REFUSAL = `A layered bracket takes FFA, 2v2v2v2 or head to head for now; for this format ${ALTERNATIVES}.`;

export type LayeredForm = Pick<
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
  | 'layeredExpected'
  | 'layeredInBracket'
  | 'layeredRounds'
  | 'layeredLevels'
  | 'layeredTop'
  | 'layeredTopCounts'
  | 'layeredSemiOthers'
  | 'gamesTarget'
> & {
  /** The form is generated as the table its entry round is (`entryRoundForm`): everyone who plays is in the bracket. */
  entryRound?: boolean;
};

/** Whether everyone who plays is in the bracket: no pooling phase, so a warm-up and an entry round and no cut. */
const everyoneInOf = (form: LayeredForm): boolean => form.entryRound === true || formHasEntryRound(form);

/** Why a layered bracket is not offered for this game format and pooling phase, or null when it is. */
export const layeredGateRefusal = (form: Pick<LayeredForm, 'gameFormat' | 'poolingPhase'>): string | null =>
  otherTeamRooms(form.gameFormat) ? OTHER_TEAM_ROOMS_REFUSAL : appGateRefusal(GATE, form);

export type LayeredFormPlan =
  | {
      ok: true;
      plan: LayeredPlan;
      roomSize: RoomSize;
      firstRound: number;
      /** Typed top places of each room whose round name is no round of a bracket (a number before the first bracket round, or no such level): they no longer apply. */
      orphans: TopCountLine[];
    }
  | { ok: false; message: string };

/** One line of the typed top places of each room: a round's name ("Round 6 - Middle") and the number as typed. */
export interface TopCountLine {
  name: string;
  top: string;
}

/** The lines of the `layeredTopCounts` field, in the order typed. */
export const parseTopCounts = (text: string): TopCountLine[] =>
  parseTypedLines(text).map(({ name, value }) => ({ name, top: value }));

export const topCountsText = (lines: TopCountLine[]): string =>
  typedLinesText(lines.map(({ name, top }) => ({ name, value: top })));

/** The field's text with the number of one round and level set, or taken out when `top` is empty. */
export const withTopCount: (text: string, name: string, top: string) => string = withTypedLine;

const COUNT_NAME = /^Round (\d+) - (Upper|Middle|Lower)$/;

type Typed = { ok: true; typed: LayeredTyped; orphans: TopCountLine[] } | { ok: false; message: string };

/** What the organiser typed in the layered fields, or the first that is no number (the plan's own limits are checked by the plan). */
export function layeredTypedOf(form: LayeredForm, firstRound: number): Typed {
  const numbers = readTypedNumbers({
    play: [form.layeredExpected, 'Expected to play'],
    inBracket: [form.layeredInBracket, 'In the bracket'],
    bracketRounds: [form.layeredRounds, 'Bracket rounds'],
    topLevel: [form.layeredTop, 'Top level'],
  });
  if (!numbers.ok) return numbers;
  const typed: LayeredTyped = { ...numbers.typed };
  const levels = form.layeredLevels.trim();
  if (levels && levels !== '2' && levels !== '3') {
    return { ok: false, message: `Levels must be 2 or 3 — got "${form.layeredLevels}".` };
  }
  if (levels) typed.levels = levels === '2' ? 2 : 3;
  if (form.layeredSemiOthers) typed.semiOthers = form.layeredSemiOthers;
  const orphans: TopCountLine[] = [];
  const topCounts: NonNullable<LayeredTyped['topCounts']> = [];
  for (const line of parseTopCounts(form.layeredTopCounts)) {
    const top = typedWholeNumber(line.top);
    if (!top) {
      return {
        ok: false,
        message: `The top places of each room for ${line.name} must be a whole number — got "${line.top}".`,
      };
    }
    const named = COUNT_NAME.exec(line.name);
    const round = named ? Number(named[1]) - firstRound : -1;
    if (!named || round < 0) orphans.push(line);
    else topCounts.push({ round, level: named[2] as 'Upper' | 'Middle' | 'Lower', top });
  }
  if (topCounts.length > 0) typed.topCounts = topCounts;
  return { ok: true, typed, orphans };
}

/** The settings a plan's games are counted from: the table's rounds and the formats of every stage. */
export type PlanGamesForm = Omit<LayeredForm, `layered${string}` | 'gamesTarget' | 'groupExit'>;

/** The most games a room can need in a stage: a Best of N takes its deciding game, else the games summed. */
function gamesOfStage(games: string, bestOf: string, roomUnits: number): number {
  const best = Number.parseInt(bestOf, 10);
  return best ? bestOfGameCount(best, roomUnits) : Number.parseInt(games, 10) || 1;
}

/**
 * How the form's formats count the games of the whole tournament: every table round (pooling format), an ordinary
 * bracket round (bracket rounds format), a Semi-Final and the Final. Per-round overrides are not counted.
 */
export function layeredGamesOf(form: PlanGamesForm, roomSize: RoomSize, registered: number): LayeredGames {
  const room = roomSize.ideal;
  const table =
    roundsBeforeBracket(form, registered) * gamesOfStage(form.poolingGames, form.poolingBestOf, room);
  return {
    table,
    bracket: gamesOfStage(form.bracketGames, form.bracketBestOf, room),
    semis: gamesOfStage(form.semisGames, form.semisBestOf, room),
    final: gamesOfStage(form.finalsGames, form.finalsBestOf, room),
  };
}

/** The settings of the organiser's usual tournament: 4 table rounds with the first not counted, the Semi-Finals and the Final over two games each. */
export const USUAL_FORM_VALUES = {
  qualRoundsOverride: '4',
  nonCountingRounds: '1',
  semisGames: '2',
  semisBestOf: '',
  finalsGames: '2',
  finalsBestOf: '',
} as const satisfies Partial<PersistedSetup>;

/** The usual values a form is set to: with an entry round it has no table rounds to set, only the Semis and Finals formats. */
export function usualValuesOf(
  form: Pick<PersistedSetup, 'poolingPhase' | 'scheduleLogic'>,
): Partial<PersistedSetup> {
  if (!formHasEntryRound(form)) return USUAL_FORM_VALUES;
  const { qualRoundsOverride: _rounds, nonCountingRounds: _nonCounting, ...gamesOnly } = USUAL_FORM_VALUES;
  return gamesOnly;
}

/** Whether the form's table rounds, non-counting rounds, Semis or Finals format differ from the usual values. An entry round has fixed rounds. */
export function differsFromUsualValues(form: PlanGamesForm, registered: number): boolean {
  const games = layeredGamesOf(form, { min: 1, ideal: 8, max: 8 }, registered);
  const { rounds, nonCounting } = poolingRoundsOf(form, registered);
  const tableDiffers =
    !formHasEntryRound(form) &&
    (rounds.value !== Number(USUAL_FORM_VALUES.qualRoundsOverride) ||
      nonCounting.value !== Number(USUAL_FORM_VALUES.nonCountingRounds));
  return (
    tableDiffers ||
    games.semis !== USUAL_GAMES.semis ||
    games.final !== USUAL_GAMES.final ||
    form.semisBestOf !== '' ||
    form.finalsBestOf !== ''
  );
}

/**
 * Whether `candidate` has what `own` has of the numbers typed per round (all of them, with no `own`): the round and
 * level of every typed top places, and a first semi-final the typed choice for its other half still applies to.
 */
function keepsTypedRounds(candidate: LayeredPlan, own: LayeredPlan | null): boolean {
  const topCounts = candidate.topCounts.every(
    (entry, index) => entry.applies || own?.topCounts[index].applies === false,
  );
  const { setBy, value } = candidate.semiOthers;
  const semiOthersLost = setBy === 'organiser' && value === 'last-semi';
  return topCounts && (!semiOthersLost || own?.semiOthers.value === 'last-semi');
}

/**
 * The plan, its bracket rounds chosen by "Games in all" when that is typed and the bracket rounds are not: every number
 * of bracket rounds the kind of rooms allows (`bracketRoundsRange`) is tried.
 */
export function layeredToGames(input: LayeredInput, target: number | undefined): LayeredResult {
  if (target === undefined || input.typed?.bracketRounds !== undefined) return planLayered(input);
  const range = bracketRoundsRange(input.roomSize);
  const planWith = (bracketRounds?: number): LayeredResult =>
    planLayered(
      bracketRounds === undefined
        ? input
        : { ...input, roundsFromGames: true, typed: { ...input.typed, bracketRounds } },
    );
  if (headToHeadRooms(input.roomSize)) {
    const clean = planToGames(
      target,
      range,
      (rounds) => withoutBestLosers(planWith(rounds)),
      keepsTypedRounds,
    );
    if (clean.ok) return withCleanGamesReason(clean.plan, target);
  }
  return planToGames(target, range, planWith, keepsTypedRounds);
}

const NO_BEST_LOSERS = 'a plan with best losers';

/** A plan only when it keeps no best loser: in head to head "Games in all" looks at those first. */
function withoutBestLosers(result: LayeredResult): LayeredResult {
  const best = result.ok && result.plan.rounds.some((round) => round.levels.some((level) => level.best > 0));
  return best ? { ok: false, message: NO_BEST_LOSERS } : result;
}

/** The games reason of a clean plan that misses the target: it is the closest with no best losers. */
function withCleanGamesReason(plan: LayeredPlan, target: number): LayeredResult {
  if (plan.games === target) return { ok: true, plan };
  const reason = `${plan.games} games: the closest to your ${target} games in all with no best losers (${plan.bracketRounds.value} bracket rounds)`;
  return { ok: true, plan: { ...plan, bracketRounds: { ...plan.bracketRounds, setBy: 'app', reason } } };
}

/**
 * The rooms of a layered bracket for the game format: in head to head always full rooms of two, whatever the odd-count
 * strategy (a Flex room of three is never read, as in the upper and lower bracket).
 */
function layeredRoomSize(format: Readonly<GameFormatDefinition>): RoomSize {
  const roomSize = deriveRoomSize(format);
  return headToHeadRooms(roomSize) ? { min: 2, max: 2, ideal: 2, fullRooms: true } : roomSize;
}

/**
 * The bracket sizes a group stage's exit can send (`groupsLineExit`), or undefined after any other pooling phase: with
 * qualifiers per group, a size the groups share evenly.
 */
function groupExitSendable(
  form: Pick<LayeredForm, 'poolingPhase' | 'groupSize' | 'groupExit' | 'gameFormat'>,
  registered: number,
): LayeredInput['sendable'] {
  if (form.poolingPhase !== 'group-stage') return undefined;
  const groupSizes = groupSizesOf(registered, groupSettingsOf(form).groupSize);
  const mode = form.groupExit ?? 'per-group';
  const unitPlural = unitLabelPluralLower(form.gameFormat);
  return {
    accepts: (size) => groupsLineExit(groupSizes, mode, size, unitPlural).refusal === null,
    refusal: `${groupSizes.length} groups can't each send the same number of ${unitPlural} to a layered bracket: choose Even split or Fair cut.`,
  };
}

/**
 * The plan for the form and the head count, or why there is none: the gate first, then the plan's own refusals. The last
 * few answers are kept (`keepingPlans`). `firstRoundNumber` is the number of the first bracket round when it is not the one
 * the form's table rounds give (a tournament under way).
 */
export const planLayeredFor = keepingPlans(planLayeredForUncached);

/** `planLayeredFor` without the kept answers: for the test that the two give the same plan. */
export function planLayeredForUncached(
  form: LayeredForm,
  registered: number,
  firstRoundNumber?: number,
): LayeredFormPlan {
  const gate = layeredGateRefusal(form);
  if (gate) return { ok: false, message: gate };
  const format = getGameFormat(form.gameFormat);
  if (!format) return { ok: false, message: 'This game format is not available yet.' };
  const roomSize = layeredRoomSize(format);
  const firstRound = firstRoundNumber ?? roundsBeforeBracket(form, registered) + 1;
  const typed = layeredTypedOf(form, firstRound);
  if (!typed.ok) return typed;
  const games = gamesTargetOf(form.gamesTarget);
  if (!games.ok) return games;
  const input = {
    registered,
    roomSize,
    firstRound,
    games: layeredGamesOf(form, roomSize, registered),
    typed: typed.typed,
    everyoneIn: everyoneInOf(form),
    unitPlural: unitLabelPluralLower(form.gameFormat),
    formatLabel: format.label,
    sendable: groupExitSendable(form, registered),
  };
  const planned = layeredToGames(input, games.target);
  if (!planned.ok) return planned;
  return {
    ok: true,
    plan: planned.plan,
    roomSize,
    firstRound,
    orphans: typed.orphans,
  };
}

/** The pooling line of the graph: `Groups` after a group stage, else `Qual` (a table, a Swiss, or the entry round). */
export const layeredSourceOf = (form: Pick<LayeredForm, 'poolingPhase'>): StandingsSourceKind =>
  form.poolingPhase === 'group-stage' ? 'groups' : 'qual';

/** The graph text of the layered bracket for the form and the head count, or why there is none. */
export function layeredGraphFor(
  form: LayeredForm,
  registered: number,
): { ok: true; text: string; play: number } | { ok: false; message: string } {
  const planned = planLayeredFor(form, registered);
  if (!planned.ok) return planned;
  return {
    ok: true,
    text: layeredGraphText(planned.plan, planned.firstRound, { source: layeredSourceOf(form) }),
    play: planned.plan.play.value,
  };
}

/**
 * The graph text "Adjust rounds by hand" hands to the Custom bracket: the worked-out rounds, each with the match format
 * the Setup selects and the per-round overrides gave it.
 */
export function layeredByHand(
  form: LayeredForm,
  registered: number,
): { ok: true; text: string } | { ok: false; message: string } {
  const planned = planLayeredFor(form, registered);
  if (!planned.ok) return planned;
  return {
    ok: true,
    text: layeredGraphText(planned.plan, planned.firstRound, {
      formatOf: (roundName) => roundFormatToken(roundName, form, 'layered'),
      source: layeredSourceOf(form),
    }),
  };
}
