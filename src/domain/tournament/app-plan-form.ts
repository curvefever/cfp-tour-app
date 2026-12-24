import { appWrittenStageOf, type AppWrittenLogic, type PlanNumber } from './app-written-bracket';
import { deriveRoomSize, getGameFormat, unitLabelPluralLower } from './formats';
import { GROUP_EXIT_ADVICE, groupsLineExit } from './group-exit';
import { groupSettingsOf, groupSizesOf } from './group-settings';
import { headToHeadRooms } from './layered-search';
import { matchFormatToken, parseMatchFormatToken } from './match-format';
import {
  matchFormatConfig,
  parseMatchOverrides,
  stageFormat,
  type MatchSettings,
} from './round-match-formats';
import type { StandingsSourceKind } from './waterfall-graph-text';
import type { GameFormatDefinition, GameFormatKey, PersistedSetup, PoolingPhaseKey, RoomSize } from './types';

/**
 * What the Setup forms of the brackets the app writes from a plan (the layered bracket and the ladder) have in common:
 * the words of the gate, how typed numbers are read, the plans kept, and the match format a round is written with by
 * hand. Nothing here depends on the shape of a particular bracket.
 */

/** Which game formats and pooling phases a bracket is written for, and what a refusal calls it and offers instead. */
export interface AppGate {
  /** "A layered bracket". */
  name: string;
  formats: readonly GameFormatKey[];
  phases: readonly PoolingPhaseKey[];
  /** "pick the upper and lower bracket or single elimination instead", for the format chosen. */
  alternatives: (gameFormat: GameFormatKey) => string;
}

/** Each pooling phase as a refusal names it. */
const POOLING_PHASE_WHERE: Record<PoolingPhaseKey, string> = {
  none: 'without a pooling phase',
  'qual-table': 'after a qualification table',
  swiss: 'after a Swiss',
  'group-stage': 'after a group stage',
};

/** Each pooling phase as a refusal says the bracket follows it ("it follows the qualification table or a Swiss"). */
const POOLING_PHASE_FOLLOWED: Record<PoolingPhaseKey, string> = {
  none: 'no pooling phase',
  'qual-table': 'the qualification table',
  swiss: 'a Swiss',
  'group-stage': 'a group stage',
};

/** Each pooling phase as a refusal offers it ("Choose a Swiss or no pooling phase"). */
const POOLING_PHASE_CHOICE: Record<PoolingPhaseKey, string> = {
  none: 'no pooling phase',
  'qual-table': 'a qualification table',
  swiss: 'a Swiss',
  'group-stage': 'a group stage',
};

/** Why the bracket is not offered for this game format and pooling phase, or null when it is. */
export function appGateRefusal(
  gate: AppGate,
  form: { gameFormat: GameFormatKey; poolingPhase: PoolingPhaseKey },
): string | null {
  const alternatives = gate.alternatives(form.gameFormat);
  if (!gate.formats.includes(form.gameFormat)) {
    const label = getGameFormat(form.gameFormat)?.label ?? form.gameFormat;
    const written = gate.formats.map((key) => getGameFormat(key)?.label ?? key).join(' or ');
    return `${gate.name} is not available for ${label} yet: it is written for ${written}. Please ${alternatives}.`;
  }
  if (!gate.phases.includes(form.poolingPhase)) {
    const follows = gate.phases.map((phase) => POOLING_PHASE_FOLLOWED[phase]);
    const choices = gate.phases.map((phase) => POOLING_PHASE_CHOICE[phase]);
    return `${gate.name} cannot be written ${POOLING_PHASE_WHERE[form.poolingPhase]} yet: it follows ${follows.join(' or ')}. Choose ${choices.join(' or ')}, or ${alternatives}.`;
  }
  return null;
}

/** A typed whole number, undefined when the field is empty, null when it is not a positive whole number. */
export function typedWholeNumber(raw: string): number | null | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  return /^[1-9][0-9]*$/.test(text) ? Number(text) : null;
}

/** The numbers typed into some fields, each by its key and with its name in Setup; or the first that is no number. */
export function readTypedNumbers<Key extends string>(
  fields: Record<Key, readonly [raw: string, label: string]>,
): { ok: true; typed: Partial<Record<Key, number>> } | { ok: false; message: string } {
  const typed: Partial<Record<Key, number>> = {};
  for (const [key, [raw, label]] of Object.entries(fields) as Array<[Key, readonly [string, string]]>) {
    const value = typedWholeNumber(raw);
    if (value === null) return { ok: false, message: `${label} must be a whole number — got "${raw}".` };
    if (value !== undefined) typed[key] = value;
  }
  return { ok: true, typed };
}

/** The most games "Games in all" may ask for. */
const MAX_GAMES_IN_ALL = 60;

/**
 * The "Games in all" typed, undefined when the field is empty; or why it cannot be read. The settings stored with a
 * tournament generated before the field was there have no value at all, which reads as empty.
 */
export function gamesTargetOf(
  raw = '',
): { ok: true; target: number | undefined } | { ok: false; message: string } {
  const target = typedWholeNumber(raw);
  if (target === null || (target !== undefined && target > MAX_GAMES_IN_ALL)) {
    return {
      ok: false,
      message: `Games in all must be a whole number from 1 to ${MAX_GAMES_IN_ALL} — got "${raw}".`,
    };
  }
  return { ok: true, target };
}

/** What choosing by the games reads of a plan. */
interface TimedPlan {
  games: number;
  bracketRounds: PlanNumber;
}

type Planned<Plan> = { ok: true; plan: Plan } | { ok: false; message: string };

/** Why the app took these bracket rounds, when "Games in all" chose them. */
function gamesReason(plan: TimedPlan, target: number): string {
  const rounds = `${plan.bracketRounds.value} bracket rounds`;
  const wanted = `${target} ${target === 1 ? 'game' : 'games'} in all`;
  return plan.games === target
    ? `${rounds} make ${plan.games} games, your games in all`
    : `the closest to your ${wanted}: ${rounds} make ${plan.games}`;
}

/** Whether `plan` is closer to the games wanted than `other`; of two as close, the one with fewer games. */
function isCloser(plan: TimedPlan, other: TimedPlan, target: number): boolean {
  const distance = Math.abs(plan.games - target);
  const otherDistance = Math.abs(other.games - target);
  return distance < otherDistance || (distance === otherDistance && plan.games < other.games);
}

/**
 * The plan whose games are the target, or the closest to it, over the bracket rounds from `from` to `to`; each candidate
 * is the plan with that number of bracket rounds typed. Of two as close, the one with fewer games; of equal games, the
 * app's own plan without the condition, then the fewer bracket rounds. `keeps` says whether a candidate still has every
 * number typed per round that the app's own plan has (all of them when it has no plan): one that leaves a typed number
 * out is not a candidate. With no candidate the app's own answer stands.
 */
export function planToGames<Plan extends TimedPlan>(
  target: number,
  range: { from: number; to: number },
  planWith: (bracketRounds?: number) => Planned<Plan>,
  keeps: (candidate: Plan, own: Plan | null) => boolean,
): Planned<Plan> {
  const own = planWith();
  const ownPlan = own.ok ? own.plan : null;
  let best = ownPlan;
  // A plan that meets the target cannot be beaten by a later candidate, so the rest need not be made.
  for (let rounds = range.from; rounds <= range.to && best?.games !== target; rounds += 1) {
    const made = planWith(rounds);
    if (!made.ok || !keeps(made.plan, ownPlan)) continue;
    if (!best || isCloser(made.plan, best, target)) best = made.plan;
  }
  if (!best) return own;
  const reason = gamesReason(best, target);
  return { ok: true, plan: { ...best, bracketRounds: { ...best.bracketRounds, setBy: 'app', reason } } };
}

/** One line of a field that holds a number per round: a round's name and the number as typed. */
export interface TypedLine {
  name: string;
  value: string;
}

/** The lines of such a field, in the order typed. */
export function parseTypedLines(text: string): TypedLine[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.lastIndexOf(':');
      return at < 0
        ? { name: line, value: '' }
        : { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() };
    });
}

export const typedLinesText = (lines: TypedLine[]): string =>
  lines.map((line) => `${line.name}: ${line.value}`).join('\n');

/** The field's text with the number of one name set, or taken out when `value` is empty. */
export function withTypedLine(text: string, name: string, value: string): string {
  const lines = parseTypedLines(text);
  const known = lines.some((line) => line.name === name);
  const next = known
    ? lines.map((line) => (line.name === name ? { name, value } : line))
    : [...lines, { name, value }];
  return typedLinesText(next.filter((line) => line.value.trim() !== ''));
}

/** The most plans kept: the running Admin plans the same few inputs again after every score. */
const PLAN_CACHE_SIZE = 8;

/**
 * `plan` with the answer for the same form, head count and first round kept (a few of them, the oldest dropped first), so
 * a score that leaves the number who play as it is does not plan again. A plan is pure in its inputs: the answer is the
 * one planning would give, and the plans it returns are read, never changed. `keyOf` names what of the form the answer
 * depends on, when the form given holds more than that.
 */
export function keepingPlans<Form, Result>(
  plan: (form: Form, registered: number, firstRoundNumber?: number) => Result,
  keyOf: (form: Form) => unknown = (form) => form,
): (form: Form, registered: number, firstRoundNumber?: number) => Result {
  const cache = new Map<string, Result>();
  return (form, registered, firstRoundNumber) => {
    const key = JSON.stringify([keyOf(form), registered, firstRoundNumber]);
    const kept = cache.get(key);
    if (kept !== undefined) return kept;
    const made = plan(form, registered, firstRoundNumber);
    if (cache.size >= PLAN_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
    cache.set(key, made);
    return made;
  };
}

/** The match format of a round as a ROUNDS-line token, or '' for the default single game (the Final carries none). */
export function roundFormatToken(roundName: string, form: MatchSettings, logic: AppWrittenLogic): string {
  if (roundName === 'Final') return '';
  const override = parseMatchFormatToken(parseMatchOverrides(form.matchOverrides)[roundName] ?? '');
  const match = override ?? stageFormat(appWrittenStageOf(roundName, false), matchFormatConfig(form, logic));
  return match.bestOf !== undefined || match.games !== 1 ? matchFormatToken(match) : '';
}

/**
 * The rooms of a bracket the app writes from a plan for the game format: in head to head always full rooms of two,
 * whatever the odd-count strategy (a Flex room of three is never read, as in the upper and lower bracket).
 */
export function appRoomSize(format: Readonly<GameFormatDefinition>): RoomSize {
  const roomSize = deriveRoomSize(format);
  return headToHeadRooms(roomSize) ? { min: 2, max: 2, ideal: 2, fullRooms: true } : roomSize;
}

/** The sizes a pooling exit can send to the bracket, and its refusal when none the plan looks at is one of them. */
export interface Sendable {
  accepts: (size: number) => boolean;
  refusal: string;
  /** How many groups there are. */
  groups: number;
}

/**
 * The bracket sizes a group stage's exit can send (`groupsLineExit`), or undefined after any other pooling phase: with
 * qualifiers per group, a size the groups share evenly. `bracketName` is what the refusal calls the bracket ("a layered
 * bracket", "a ladder").
 */
export function groupExitSendable(
  form: Pick<PersistedSetup, 'poolingPhase' | 'groupSize' | 'groupExit' | 'gameFormat'>,
  registered: number,
  bracketName: string,
): Sendable | undefined {
  if (form.poolingPhase !== 'group-stage') return undefined;
  const groupSizes = groupSizesOf(registered, groupSettingsOf(form).groupSize);
  const mode = form.groupExit ?? 'per-group';
  const unitPlural = unitLabelPluralLower(form.gameFormat);
  return {
    accepts: (size) => groupsLineExit(groupSizes, mode, size, unitPlural).refusal === null,
    groups: groupSizes.length,
    refusal: `${groupSizes.length} groups can't each send the same number of ${unitPlural} to ${bracketName}: ${GROUP_EXIT_ADVICE}`,
  };
}

/** The pooling line of the graph: `Groups` after a group stage, else `Qual` (a table, a Swiss, or the entry round). */
export const poolingSourceOf = (form: Pick<PersistedSetup, 'poolingPhase'>): StandingsSourceKind =>
  form.poolingPhase === 'group-stage' ? 'groups' : 'qual';
