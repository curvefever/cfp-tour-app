import { getGameFormat } from './formats';
import { redrawFixedRoundsLeft } from './fixed-draw-redraw';
import { generatedConfig } from './generated-config';
import { joinerGroup, restSeatsLeft, withGroupJoiner } from './group-joiner';
import { pointsByHandKey } from './hand-points';
import { regenerateForRoster } from './pre-start-roster';
import { discardDrawsAfter, drawnAheadStatus } from './redraw';
import { rebuildFutureRounds, refitFuturePoolingRounds } from './replan-future-rounds';
import { typedTeamPlayerRefusal } from './player-names';
import {
  findUnit,
  findUnstorableNames,
  isDisplayNameTaken,
  isWithdrawnName,
  rosterKeys,
  teamNames,
  withoutUnit,
  withUnit,
} from './roster';
import { createTournamentRuntime, type TournamentRuntime } from './runtime';
import { swapWindowOpen } from './unit-swaps';
import { replanUpperLower } from './upper-lower-replan';
import type { TournamentState, TournamentTeam } from './types';

/** The reserves: admitting one to the roster before or after the start, walk-ups and the bench, and why a joiner can't be drawn in. */

/** Why a walk-up can't join the draw but may still wait on the bench for a ⇄ Swap. */
export type BenchReason = 'group-stage' | 'waterfall-bracket';

const isBenchReason = (reason: string): reason is BenchReason =>
  reason === 'group-stage' || reason === 'waterfall-bracket';

export type ReserveAddResult =
  | { status: 'added'; state: TournamentState }
  | {
      status: 'blocked';
      reason:
        | 'closed'
        | 'group-stage'
        | 'waterfall-bracket'
        | 'strict-room'
        | 'room-cap'
        | 'duplicate-name'
        | 'withdrawn-name'
        | 'no-members'
        | 'unstorable-name';
    }
  | { status: 'blocked'; reason: 'duplicate-player'; message: string }
  | { status: 'blocked'; reason: 'generation'; message: string }
  | { status: 'benched'; reason: BenchReason; state: TournamentState }
  | { status: 'confirm-over-cap'; room: number; count: number }
  | {
      status: 'confirm-late-join';
      missedRounds: number;
      /** A group stage only: the matches the joiner would miss in the group it goes to, which count as 0. */
      missedMatches?: number;
    };

export interface ReserveAddOptions {
  allowOverCap?: boolean;
  allowLateJoin?: boolean;
  /** A group stage: the group the unit goes to (a unit coming back goes to its own), instead of the one the rule picks. */
  intoGroup?: number;
}

/**
 * Counted pooling rounds a unit added now would miss: the qualification, Swiss and group
 * rounds up to and including the one in play. The leading non-counting rounds
 * (`excludeFromStandings`) are played but earn nothing, so they don't count.
 * Given the key of a unit that is coming back, only the rounds it has nothing in: no seat, no bye and no points by hand
 * (the rounds it played keep their results).
 */
export function missedCountedRounds(
  state: Pick<TournamentState, 'rounds' | 'curRound'> &
    Partial<Pick<TournamentState, 'assignments' | 'byes' | 'pointsByHand'>>,
  key?: string,
): number {
  return state.rounds
    .slice(0, state.curRound + 1)
    .filter(
      (round, index) =>
        (round.isQual || round.isSwiss || round.isGroupStage) &&
        !round.excludeFromStandings &&
        (key === undefined || !hasPlaceInRound(state, index, key)),
    ).length;
}

/** Whether the unit has a result in the round to keep: a seat (a room or a bye), a bye, or points set by hand. */
function hasPlaceInRound(
  state: Partial<Pick<TournamentState, 'assignments' | 'byes' | 'pointsByHand'>>,
  roundIndex: number,
  key: string,
): boolean {
  return (
    (state.assignments?.[roundIndex] ?? []).some((entry) => entry.name === key) ||
    (state.byes?.[roundIndex] ?? []).includes(key) ||
    Boolean(state.pointsByHand?.[pointsByHandKey(roundIndex)]?.[key])
  );
}

// The count after one more unit would leave a unit out of every pooling round
// when "None" (pair everyone, no byes) is the odd-count strategy -- the same
// condition generation refuses at the start.
function breaksStrictPooling(state: TournamentState): boolean {
  const format = getGameFormat(state.gameFormat);
  const poolingPhase = state.cfg.poolingPhase ?? 'none';
  return Boolean(
    format?.supportedOddCountStrategies &&
    state.gamemodeConfig.oddCountStrategy === 'none' &&
    poolingPhase !== 'none' &&
    poolingPhase !== 'group-stage' &&
    (state.players.length + 1) % (format.idealRoomSize as number) !== 0,
  );
}

function moveReserveToPlayers(state: TournamentState, key: string): TournamentState | null {
  const format = getGameFormat(state.gameFormat);
  if (!format) return null;
  if (!format.teamSize) {
    return {
      ...state,
      players: withUnit(state.players, key),
      reserves: withoutUnit(state.reserves, key),
    };
  }
  const team = findUnit(state.reserves, key);
  if (typeof team !== 'object') return null;
  return {
    ...state,
    players: withUnit(state.players, team),
    reserves: withoutUnit(state.reserves, key),
  };
}

// A tournament without a pooling phase: the reserve window ends with its first
// bracket round, and a unit added during it is seated in that round, in the
// least-full room.
function seatInRoundInPlay(
  state: TournamentState,
  key: string,
  options: ReserveAddOptions,
): ReserveAddResult {
  const config = generatedConfig(state);
  const round = state.rounds[state.curRound];
  if (!getGameFormat(state.gameFormat) || !config || !round) return { status: 'blocked', reason: 'room-cap' };
  const { roomSize } = config;
  const assignments = state.assignments[state.curRound] ?? [];
  let room = 1;
  let count = assignments.filter((entry) => entry.room === room).length;
  for (let candidate = 2; candidate <= round.rooms.length; candidate += 1) {
    const candidateCount = assignments.filter((entry) => entry.room === candidate).length;
    if (candidateCount < count) {
      room = candidate;
      count = candidateCount;
    }
  }
  if (count >= roomSize.max && state.gamemodeConfig.oddCountStrategy === 'none') {
    return { status: 'blocked', reason: 'strict-room' };
  }
  if (count >= roomSize.max && !options.allowOverCap) {
    return { status: 'confirm-over-cap', room, count };
  }
  const moved = moveReserveToPlayers(state, key);
  if (!moved) return { status: 'blocked', reason: 'room-cap' };
  const nextAssignments = state.assignments.map((entries) => entries.map((entry) => ({ ...entry })));
  nextAssignments[state.curRound] = [
    ...(nextAssignments[state.curRound] ?? []),
    { name: key, room, isLucky: false },
  ];
  const rebuilt = rebuildFutureRounds({ ...moved, assignments: nextAssignments });
  if (!rebuilt) return { status: 'blocked', reason: 'room-cap' };
  return { status: 'added', state: rebuilt };
}

/**
 * Before Confirm & Start a joiner is part of the draw: with no rounds yet it just joins the roster, with
 * rounds the schedule is redone for the new head count and generation is the only judge. Null when the
 * tournament has started, or has no stored settings to redo the schedule from (no Generate has run).
 */
function addBeforeStart(
  state: TournamentState,
  key: string,
  runtime: TournamentRuntime,
): ReserveAddResult | null {
  if (state.started) return null;
  const moved = moveReserveToPlayers(state, key);
  if (!moved) return { status: 'blocked', reason: 'room-cap' };
  if (!state.rounds.length) {
    return { status: 'added', state: { ...moved, confirmedCount: rosterKeys(moved.players).length } };
  }
  const regenerated = regenerateForRoster(moved, runtime);
  if (regenerated.status === 'generated') return { status: 'added', state: regenerated.state };
  if (regenerated.status === 'invalid') {
    return { status: 'blocked', reason: 'generation', message: regenerated.message };
  }
  return null;
}

/**
 * A group stage: the joiner takes the rest seats of a group (`group-joiner.ts`) from the next round on. It sits the
 * round in play out, as in any pooling round, and a round drawn ahead that nobody has scored is drawn again by the
 * next press from the rounds as patched. The confirm for a late join (2 or more counted rounds missed) names the
 * matches it would miss, read from the joined state so it can't differ from what the join stores.
 */
function addToGroupStage(state: TournamentState, key: string, options: ReserveAddOptions): ReserveAddResult {
  const groupIndex = options.intoGroup ?? joinerGroup(state);
  if (groupIndex === null || restSeatsLeft(state, groupIndex).length === 0) {
    return { status: 'blocked', reason: 'group-stage' };
  }
  const moved = moveReserveToPlayers(state, key);
  if (!moved) return { status: 'blocked', reason: 'room-cap' };
  const settled =
    drawnAheadStatus(moved, moved.curRound) === 'redraw' ? discardDrawsAfter(moved, moved.curRound) : moved;
  const joined = withGroupJoiner(settled, key, groupIndex);
  const missedRounds = missedCountedRounds(state, key);
  if (missedRounds >= 2 && !options.allowLateJoin) {
    return {
      status: 'confirm-late-join',
      missedRounds,
      missedMatches: joined.missedGroupMatches?.[key] ?? 0,
    };
  }
  return { status: 'added', state: joined };
}

/**
 * Why the draw can't take a newcomer, or null when it can: a group stage in which no group has a resting member in
 * a round left (every group plays every round); a Custom bracket with no pooling phase (its routing is an
 * exact-headcount graph with nothing to absorb a late arrival; with a pooling phase the pooling exit refits the first
 * round to whoever arrives). A fixed draw takes a joiner: its rounds left are drawn again (`fixed-draw-redraw.ts`).
 */
export function drawCannotTakeNewcomer(state: TournamentState): BenchReason | null {
  if (state.cfg.poolingPhase === 'group-stage') return joinerGroup(state) === null ? 'group-stage' : null;
  if (state.scheduleLogic === 'waterfall-bracket' && state.cfg.poolingPhase === 'none') {
    return 'waterfall-bracket';
  }
  return null;
}

export function addReserveUnit(
  state: TournamentState,
  key: string,
  options: ReserveAddOptions = {},
  runtime: TournamentRuntime = createTournamentRuntime(),
): ReserveAddResult {
  if (!state.reserveOpen) return { status: 'blocked', reason: 'closed' };
  const beforeStart = addBeforeStart(state, key, runtime);
  if (beforeStart) return beforeStart;
  const undrawable = drawCannotTakeNewcomer(state);
  if (undrawable) return { status: 'blocked', reason: undrawable };
  const isWaterfall = state.scheduleLogic === 'waterfall-bracket';
  const round = state.rounds[state.curRound];
  if (round?.isGroupStage) return addToGroupStage(state, key, options);
  if (!round?.isNoElim) return seatInRoundInPlay(state, key, options);

  // A pooling round in play stays as drawn: the joiner sits it out and is
  // drawn in, with everyone else, when the round advances.
  if (breaksStrictPooling(state)) return { status: 'blocked', reason: 'strict-room' };
  const missedRounds = missedCountedRounds(state, key);
  if (missedRounds >= 2 && !options.allowLateJoin) {
    return { status: 'confirm-late-join', missedRounds };
  }
  const moved = moveReserveToPlayers(state, key);
  if (!moved) return { status: 'blocked', reason: 'room-cap' };
  const fixed = state.gamemodeConfig.drawPublication === 'fixed';
  const settled =
    fixed && drawnAheadStatus(moved, moved.curRound) === 'redraw'
      ? discardDrawsAfter(moved, moved.curRound)
      : moved;
  const replanned = isWaterfall
    ? replanUpperLower(refitFuturePoolingRounds(settled))
    : rebuildFutureRounds(settled);
  if (!replanned) return { status: 'blocked', reason: 'room-cap' };
  return {
    status: 'added',
    state: fixed ? redrawFixedRoundsLeft(replanned) : replanned,
  };
}

/**
 * Why a walk-up would stay on the bench now, or null: the same test `addWalkUpIndividual` / `addWalkUpTeam` end with, for the
 * Reserves panel to say what its ＋ does. Only after the start, while reserves are open and the swap window is.
 */
export function benchReasonOf(state: TournamentState): BenchReason | null {
  if (!state.started || !state.reserveOpen || !swapWindowOpen(state)) return null;
  return drawCannotTakeNewcomer(state);
}

/**
 * A walk-up refused only because the draw can't take a newcomer (a group stage, a fixed draw, a custom bracket)
 * stays on the bench while a swap can still use it: `benched` carries the state with it in the reserves. The swap
 * window check is a safety net: `reserveOpen` already closes with the first elimination round (a unit out in the
 * round in play has no rank yet), so the two windows end together and `closed` is answered first.
 */
function benchIfSwappable(
  before: TournamentState,
  withReserve: TournamentState,
  result: ReserveAddResult,
): ReserveAddResult {
  if (result.status !== 'blocked' || !isBenchReason(result.reason) || !swapWindowOpen(before)) return result;
  return { status: 'benched', reason: result.reason, state: withReserve };
}

export function addWalkUpIndividual(
  state: TournamentState,
  name: string,
  options: ReserveAddOptions = {},
  runtime?: TournamentRuntime,
): ReserveAddResult {
  const trimmed = name.trim();
  if (!trimmed || getGameFormat(state.gameFormat)?.teamSize) {
    return { status: 'blocked', reason: 'room-cap' };
  }
  if (findUnit(state.players, trimmed) !== undefined || findUnit(state.reserves, trimmed) !== undefined) {
    return { status: 'blocked', reason: 'duplicate-name' };
  }
  if (isWithdrawnName(state, trimmed)) return { status: 'blocked', reason: 'withdrawn-name' };
  if (findUnstorableNames([trimmed]).length) return { status: 'blocked', reason: 'unstorable-name' };
  const withReserve = { ...state, reserves: withUnit(state.reserves, trimmed) };
  return benchIfSwappable(state, withReserve, addReserveUnit(withReserve, trimmed, options, runtime));
}

/** Adds a brand-new team: it joins the reserves and is admitted at once, like a walk-up individual. */
export function addWalkUpTeam(
  state: TournamentState,
  team: TournamentTeam,
  options: ReserveAddOptions = {},
  runtime?: TournamentRuntime,
): ReserveAddResult {
  if (!getGameFormat(state.gameFormat)?.teamSize) return { status: 'blocked', reason: 'room-cap' };
  if (team.members.every((member) => !member)) return { status: 'blocked', reason: 'no-members' };
  if (isDisplayNameTaken(state, team.teamName)) return { status: 'blocked', reason: 'duplicate-name' };
  const message = typedTeamPlayerRefusal(state, team);
  if (message) return { status: 'blocked', reason: 'duplicate-player', message };
  if (findUnstorableNames(teamNames(team)).length) return { status: 'blocked', reason: 'unstorable-name' };
  const withReserve = { ...state, reserves: withUnit(state.reserves, team) };
  return benchIfSwappable(state, withReserve, addReserveUnit(withReserve, team.teamId, options, runtime));
}

export function removeReserveUnit(state: TournamentState, key: string): TournamentState {
  return { ...state, reserves: withoutUnit(state.reserves, key) };
}
