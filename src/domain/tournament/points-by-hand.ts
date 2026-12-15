import { bracketReached } from './after-exit';
import { pointsByHandKey, pointsByHandOf } from './hand-points';
import { isCountedPoolingRound } from './pooling';
import { isRoundReached } from './round-columns';
import type { PointsByHand, TournamentRound, TournamentState } from './types';

/**
 * Points by hand (docs/rules.md, "Points by hand"): the organiser sets one unit's points for one pooling round, a bye's
 * point or 0 as a penalty, with a short reason. The value replaces what the round gave the unit in the standings;
 * room share, head to head and every other unit's points are unchanged. The standings read it through
 * `applyPointsByHand` (`hand-points.ts`).
 */

export const MAX_REASON_LENGTH = 60;
export const POINTS_MESSAGE = 'Points: a number from 0, with at most one decimal.';
export const REASON_MESSAGE = `Reason: 1 to ${MAX_REASON_LENGTH} characters.`;

/** What the organiser typed: points as text or a number, and a reason. */
export interface PointsByHandInput {
  points: string | number;
  reason: string;
}

export type ParsedPointsByHand =
  { status: 'ok'; hand: PointsByHand } | { status: 'invalid'; message: string };

/** The typed values as they are stored: points from 0 with at most one decimal, and a reason of 1 to 60 characters once trimmed. */
export function parsePointsByHand({ points, reason }: PointsByHandInput): ParsedPointsByHand {
  const text = String(points).trim();
  const numeric = text === '' ? Number.NaN : Number(text);
  if (!Number.isFinite(numeric) || numeric < 0 || Math.round(numeric * 10) / 10 !== numeric) {
    return { status: 'invalid', message: POINTS_MESSAGE };
  }
  const trimmed = reason.trim();
  if (trimmed.length < 1 || trimmed.length > MAX_REASON_LENGTH) {
    return { status: 'invalid', message: REASON_MESSAGE };
  }
  return { status: 'ok', hand: { points: numeric, reason: trimmed } };
}

/** A round whose points go to the standings: a counted qualification, Swiss or group round. */
function isCountedPointsRound(round: TournamentRound): boolean {
  return isCountedPoolingRound(round) || Boolean(round.isGroupStage && !round.excludeFromStandings);
}

/** The names the round holds a place for: its rooms, its byes (a group stage's too). */
function seatedNames(state: TournamentState, roundIndex: number): Set<string> {
  return new Set([
    ...(state.assignments[roundIndex] ?? []).map((entry) => entry.name),
    ...(state.byes[roundIndex] ?? []),
    ...(state.rounds[roundIndex]?.groupByes ?? []),
  ]);
}

/** Whether points can be set for the unit in the round: a started tournament, a counted pooling round that is reached (in play or past), and a unit with a place in it. */
export function canSetPointsByHand(state: TournamentState, roundIndex: number, name: string): boolean {
  const round = state.rounds[roundIndex];
  if (!state.started || !round || !isCountedPointsRound(round) || !isRoundReached(state, roundIndex)) {
    return false;
  }
  return seatedNames(state, roundIndex).has(name);
}

/**
 * The state with the unit's points for the round set (the values as typed), or cleared with null so the round gives its
 * own points again. A value the rules refuse (`canSetPointsByHand`, `parsePointsByHand`) leaves the state as it is, and so
 * does one that changes nothing. Made after the bracket was entered, the entry says so (`afterExit`).
 */
export function setPointsByHand(
  state: TournamentState,
  roundIndex: number,
  name: string,
  input: PointsByHandInput | null,
): TournamentState {
  const key = pointsByHandKey(roundIndex);
  const before = pointsByHandOf(state, roundIndex, name);
  if (input === null) return before === null ? state : withHand(state, key, name, null);
  const parsed = parsePointsByHand(input);
  if (parsed.status === 'invalid' || !canSetPointsByHand(state, roundIndex, name)) return state;
  const { points, reason } = parsed.hand;
  if (before?.points === points && before.reason === reason) return state;
  const afterExit = bracketReached(state);
  return withHand(state, key, name, { points, reason, ...(afterExit ? { afterExit } : {}) });
}

/** The state with the unit's value for the round stored as it is (or dropped with null), whatever its seat: the writer under `setPointsByHand`. */
export function withHand(
  state: TournamentState,
  key: string,
  name: string,
  hand: PointsByHand | null,
): TournamentState {
  const { [name]: _replaced, ...others } = state.pointsByHand?.[key] ?? {};
  const round = hand === null ? others : { ...others, [name]: hand };
  const { [key]: _round, ...rest } = state.pointsByHand ?? {};
  return { ...state, pointsByHand: Object.keys(round).length === 0 ? rest : { ...rest, [key]: round } };
}
