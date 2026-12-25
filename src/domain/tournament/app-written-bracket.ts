import { deriveRoomSize, getGameFormat } from './formats';
import { isRoundReached } from './round-columns';
import { isLadderBracket, isLayeredBracket, isUpperLowerBracket } from './rule-versions';
import type { RoomSize, ScheduleLogicKey, TournamentRound, TournamentState } from './types';

/**
 * What every bracket the app writes itself has in common (the built-in upper and lower bracket, the layered bracket and the ladder): at runtime it is
 * a Custom bracket, a mark on `gamemodeConfig` (read in `rule-versions.ts`) says the app wrote it, its rounds carry the
 * match stage they play, and it can be worked out again until a bracket round is drawn. Nothing here depends on the
 * shape of a particular bracket.
 */

/** The schedule logics whose bracket the app writes: only a Setup choice and a settings snapshot hold one, and the tournament it makes is a Custom bracket. */
export const APP_WRITTEN_LOGICS = [
  'upper-lower',
  'layered',
  'ladder',
] as const satisfies readonly ScheduleLogicKey[];

export type AppWrittenLogic = (typeof APP_WRITTEN_LOGICS)[number];

export const isAppWrittenLogic = (logic: ScheduleLogicKey): logic is AppWrittenLogic =>
  (APP_WRITTEN_LOGICS as readonly ScheduleLogicKey[]).includes(logic);

/** One number of a plan the app writes: its value, who set it, and the app's reason (empty when the organiser set it). */
export interface PlanNumber {
  value: number;
  setBy: 'app' | 'organiser';
  reason: string;
}

/** A number the app worked out, with why. */
export const appNumber = (value: number, reason: string): PlanNumber => ({ value, setBy: 'app', reason });
/** A number the organiser typed. */
export const typedNumber = (value: number): PlanNumber => ({ value, setBy: 'organiser', reason: '' });

/** "27 or 29", "29" or "": the nearest number below and above a number that cannot be used, among those that can. */
export function nearestText(
  works: (value: number) => boolean,
  from: number,
  lowest: number,
  highest: number,
): string {
  let below: number | undefined;
  for (let value = from - 1; value >= lowest && below === undefined; value -= 1)
    if (works(value)) below = value;
  let above: number | undefined;
  for (let value = from + 1; value <= highest && above === undefined; value += 1)
    if (works(value)) above = value;
  return [below, above].filter((value) => value !== undefined).join(' or ');
}

/** Lists every object's keys in one order. */
const withKeysInOrder = (_key: string, value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).sort(([first], [second]) => first.localeCompare(second)))
    : value;

/**
 * Whether two stored values hold the same, whatever order their objects list their keys in: the database gives a
 * tournament back with its keys sorted, so a stored bracket and the same bracket just built do not list them alike.
 */
export const sameStoredValue = (first: unknown, second: unknown): boolean =>
  JSON.stringify(first, withKeysInOrder) === JSON.stringify(second, withKeysInOrder);

/** What reads the logic of a tournament: the schedule logic, or one of `APP_WRITTEN_LOGICS` for a Custom bracket the app works out itself. */
export type BracketLogic = ScheduleLogicKey;

/**
 * The logic a tournament is set up and shown with. At runtime a bracket the app wrote is a Custom bracket
 * (`state.scheduleLogic` is `'waterfall-bracket'`, never one of `APP_WRITTEN_LOGICS`); the mark on `gamemodeConfig`
 * (`rule-versions.ts`) says which.
 */
export function bracketLogicOf(
  state: Pick<TournamentState, 'scheduleLogic' | 'gamemodeConfig'>,
): BracketLogic {
  if (isUpperLowerBracket(state)) return 'upper-lower';
  if (isLadderBracket(state)) return 'ladder';
  return isLayeredBracket(state) ? 'layered' : state.scheduleLogic;
}

/** The match stage a round of an app-written bracket plays: the Final the Finals format, a Semi-Final the Semis format, every other round the bracket rounds format. */
export function appWrittenStageOf(name: string, isFinal: boolean): 'bracket' | 'semis' | 'finals' {
  if (isFinal) return 'finals';
  return name.startsWith('Semi-Final') ? 'semis' : 'bracket';
}

/**
 * Marks the rounds of a freshly built app-written bracket with the match stage they play: a Semi-Final round the
 * Semis format, the Final the Finals format, every other round the bracket rounds format. `applyMatchFormats` then
 * formats the marked rounds as it formats any stage, so each format can change live.
 */
export function markAppWrittenStages(rounds: TournamentRound[]): TournamentRound[] {
  return rounds.map((entry) => ({
    ...entry,
    graphMatchStage: appWrittenStageOf(entry.customLabel ?? '', entry.isFinal === true),
  }));
}

/** Where a bracket the app wrote can still be worked out again: no bracket round is drawn. */
function notEnteredYet(state: TournamentState): { first: number; roomSize: RoomSize } | null {
  const first = state.rounds.findIndex((round) => round.isWaterfall);
  const format = getGameFormat(state.gameFormat);
  if (first === -1 || !format || isRoundReached(state, first)) return null;
  return { first, roomSize: deriveRoomSize(format) };
}

/** Where the built-in upper and lower bracket can still be worked out again: its mark is set and no bracket round is drawn. */
export function replannable(state: TournamentState): { first: number; roomSize: RoomSize } | null {
  return isUpperLowerBracket(state) ? notEnteredYet(state) : null;
}

/** Where a bracket planned from the head count can still be planned again, for one that is marked as its kind. */
function planAgainFrom(state: TournamentState, marked: boolean): { first: number } | null {
  const found = marked ? notEnteredYet(state) : null;
  return found && { first: found.first };
}

/** Where a layered bracket can still be planned again: its mark is set and no bracket round is drawn. */
export const layeredReplannable = (state: TournamentState): { first: number } | null =>
  planAgainFrom(state, isLayeredBracket(state));

/** Where a ladder can still be planned again: its mark is set and no bracket round is drawn. */
export const ladderReplannable = (state: TournamentState): { first: number } | null =>
  planAgainFrom(state, isLadderBracket(state));

/** A value as the database gives it back: no nulls, undefined values, empty lists or empty objects, and a list as an object of its places. */
function storedForm(value: unknown): unknown {
  if (value === null || value === undefined || typeof value !== 'object') return value ?? undefined;
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value);
  const kept = entries.flatMap(([key, item]) => {
    const form = storedForm(item);
    return form === undefined ? [] : [[key, form] as const];
  });
  return kept.length ? Object.fromEntries(kept) : undefined;
}

/** The JSON of a value as stored, with its keys in one order: what `sameStoredValueIgnoringEmpty` compares. */
export const storedJson = (value: unknown): string =>
  JSON.stringify(storedForm(value), withKeysInOrder) ?? '';

/**
 * `sameStoredValue` for values that may have been through the database or not: it drops what the database drops
 * (nulls, empty lists and objects), so a value built just now matches the same value read back.
 */
export const sameStoredValueIgnoringEmpty = (first: unknown, second: unknown): boolean =>
  storedJson(first) === storedJson(second);
