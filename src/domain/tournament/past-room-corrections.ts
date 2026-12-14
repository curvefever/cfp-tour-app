import { isTieResolved, roomBasedComputeAdvancement } from './advancement';
import { bracketReached } from './after-exit';
import { currentUnit, doubleEliminationContributions, routeWaterfallRound } from './bracket-replay';
import { canGoBack, goBack } from './go-back';
import { pointsByHandOf } from './hand-points';
import { isPoolingRound } from './pooling';
import {
  canSetPointsByHand,
  parsePointsByHand,
  type PointsByHandInput,
  setPointsByHand,
} from './points-by-hand';
import { drawnAheadStatus } from './redraw';
import { detectTieBreaks } from './room-ties';
import { asSent, hasRoundAsSent, roundAsSentKey, snapshotRound, withoutRedrawOffer } from './round-as-sent';
import { bracketRoundLabels } from './bracket';
import {
  isCurrentRound,
  isRoundReached,
  roundColumn,
  roundsInPlay,
  usesDependencyPlay,
} from './round-columns';
import { rosterKeys } from './roster';
import { isUpperLowerBracket } from './rule-versions';
import { resolveTournamentTie, setRoundScore, shareTiedPoints } from './score-edits';
import { roomKeyPrefix } from './scoring';
import { advanceTournamentRound } from './transitions';
import type { ScoreCorrection, TournamentState } from './types';

/**
 * Correcting a past room: retype its scores from the Bracket without Previous (docs/rules.md, "Correcting a past
 * round"). The corrected values count everywhere (the Bracket, Standings, Rankings); a round routed by its scores keeps
 * the values it was sent on with (`state.roundsAsSent`), and every replay routes it from those (`asSent`), so a
 * correction made after the next round was scored never makes the replays disagree with the pools.
 */

export const OPEN_TIE_MESSAGE = 'Decide the tie first.';
const NOT_CORRECTABLE_MESSAGE = 'This room can not be corrected.';

export interface PastRoomTieDecision {
  /** The room tie's key (`r{round}-rm{room}-s{score}`). */
  key: string;
  /** The units picked to rank next, in order. */
  picks: string[];
  /** The units that share the next place, when the tie is shared. */
  share?: string[];
}

export interface PastRoomCorrection {
  roundIndex: number;
  room: number;
  /** The room's score keys the organiser changed, with the typed value (empty or invalid: no score). */
  scores: Record<string, string | number | null>;
  /** A pooling room's tie decisions, one per tie of the room; a bracket room asks nothing. */
  tieDecisions?: PastRoomTieDecision[];
  /** A pooling room's points by hand, by unit name: the value the box shows for each unit of the room, null for none. Units whose value is as stored are left alone. */
  pointsByHand?: Record<string, PointsByHandInput | null>;
}

export type PastRoomResult =
  | { status: 'done'; state: TournamentState }
  | {
      status: 'refused';
      reason: 'not-correctable' | 'not-in-room' | 'open-tie' | 'invalid-points';
      message: string;
      state: TournamentState;
    };

const refused = (
  state: TournamentState,
  reason: 'not-correctable' | 'not-in-room' | 'open-tie' | 'invalid-points',
  message: string,
): PastRoomResult => ({ status: 'refused', reason, message, state });

/**
 * Whether a room of a past round can be corrected: a started tournament, a room of two or more units of a round that
 * is reached and not in play (in dependency play, a round sent on). Not Kings Valley, the upper and lower bracket or a
 * Final: those keep the corrections they have.
 */
export function canCorrectRoom(state: TournamentState, roundIndex: number, room: number): boolean {
  const round = state.rounds[roundIndex];
  if (!state.started || !round || round.isFinal || round.bracket === 'grand-final') return false;
  if (round.isKingsValley || state.scheduleLogic === 'kings-valley' || isUpperLowerBracket(state))
    return false;
  if (!isRoundReached(state, roundIndex) || isCurrentRound(state, roundIndex)) return false;
  return (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).length >= 2;
}

/** The typed value as `setRoundScore` stores it: a non-negative integer, else no score. */
function typedScore(value: string | number | null): number | null {
  const raw = value === '' || value === null ? null : String(value);
  const numeric = raw === null ? Number.NaN : Number(raw);
  return Number.isInteger(numeric) && numeric >= 0 ? numeric : null;
}

/** The scores whose stored value differs from the typed one. */
function changedScores(
  state: TournamentState,
  scores: PastRoomCorrection['scores'],
): ScoreCorrection['changes'] {
  return Object.entries(scores).flatMap(([key, value]) => {
    const before = state.scores[key] ?? null;
    const after = typedScore(value);
    if (before === after) return [];
    return [{ key, ...(before === null ? {} : { before }), ...(after === null ? {} : { after }) }];
  });
}

/** The units whose points by hand the box changed, with the value to write (null clears it): a value equal to the stored one is no change. */
function changedPointsByHand(
  state: TournamentState,
  roundIndex: number,
  typed: PastRoomCorrection['pointsByHand'],
): Array<[string, PointsByHandInput | null]> {
  return Object.entries(typed ?? {}).filter(([name, input]) => {
    const stored = pointsByHandOf(state, roundIndex, name);
    if (input === null || stored === null) return input !== stored;
    return Number(input.points) !== stored.points || input.reason.trim() !== stored.reason;
  });
}

/** The room ties' decisions applied through the writers of a tie in play: each pick, then the shared place. */
function withTieDecisions(state: TournamentState, decisions: PastRoomTieDecision[]): TournamentState {
  return decisions.reduce((current, decision) => {
    const picked = decision.picks.reduce(
      (next, name) => resolveTournamentTie(next, decision.key, name),
      current,
    );
    return decision.share ? shareTiedPoints(picked, decision.key, decision.share) : picked;
  }, state);
}

/** Whether a tie of the room is still open: a pooling room needs its tie decided before the correction is kept. */
function roomHasOpenTie(state: TournamentState, roundIndex: number, room: number): boolean {
  const prefix = roomKeyPrefix(roundIndex, room);
  return Object.entries(detectTieBreaks(roundIndex, state.rounds[roundIndex], state)).some(
    ([key, tie]) => key.startsWith(prefix) && !isTieResolved(key, tie, state),
  );
}

/**
 * Previous would reopen exactly the corrected round (column play: its column; dependency play: the press that sent it
 * on, undone) and nothing drawn after it has a score, so Next Round would draw it again from its corrected results.
 */
export function canRedrawAfterCorrection(state: TournamentState, roundIndex: number): boolean {
  if (!canGoBack(state) || roundsInPlay(state).includes(roundIndex)) return false;
  const back = goBack(state);
  if (!roundsInPlay(back).includes(roundIndex)) return false;
  if (usesDependencyPlay(back)) return back.waterfallSteps.length < state.waterfallSteps.length;
  return drawnAheadStatus(back, back.curRound) !== 'locked';
}

/**
 * Applies a Save of a corrected past room, or refuses it: the round's snapshot when it is routed by its scores and has
 * none, each changed score, the room tie's decision (a pooling room), each changed value of points by hand, one
 * `scoreCorrections` entry (for the scores) and the re-draw offer when it holds. An unchanged draft returns the same
 * state object.
 */
export function correctPastRoom(
  state: TournamentState,
  correction: PastRoomCorrection,
  now: number,
): PastRoomResult {
  const { roundIndex, room } = correction;
  if (!canCorrectRoom(state, roundIndex, room))
    return refused(state, 'not-correctable', NOT_CORRECTABLE_MESSAGE);
  const prefix = roomKeyPrefix(roundIndex, room);
  if (Object.keys(correction.scores).some((key) => !key.startsWith(prefix))) {
    return refused(state, 'not-in-room', NOT_CORRECTABLE_MESSAGE);
  }
  const changes = changedScores(state, correction.scores);
  const handChanged = changedPointsByHand(state, roundIndex, correction.pointsByHand);
  const seated = new Set(
    (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map((entry) => entry.name),
  );
  for (const [name, input] of handChanged) {
    if (!seated.has(name) || !canSetPointsByHand(state, roundIndex, name))
      return refused(state, 'not-in-room', NOT_CORRECTABLE_MESSAGE);
    const parsed = input === null ? null : parsePointsByHand(input);
    if (parsed?.status === 'invalid') return refused(state, 'invalid-points', parsed.message);
  }
  if (changes.length === 0 && handChanged.length === 0) return { status: 'done', state };

  const round = state.rounds[roundIndex];
  const pooling = isPoolingRound(round);
  let next = state;
  if (!pooling && !hasRoundAsSent(next, roundIndex)) {
    next = {
      ...next,
      roundsAsSent: {
        ...next.roundsAsSent,
        [roundAsSentKey(roundIndex)]: snapshotRound(next, roundIndex, now),
      },
    };
  }
  for (const change of changes) {
    next = setRoundScore(next, change.key, change.after ?? null, roundIndex, room);
  }
  if (pooling && correction.tieDecisions) next = withTieDecisions(next, correction.tieDecisions);
  if (pooling && roomHasOpenTie(next, roundIndex, room)) return refused(state, 'open-tie', OPEN_TIE_MESSAGE);

  for (const [name, input] of handChanged) next = setPointsByHand(next, roundIndex, name, input);
  const afterExit = pooling && bracketReached(next);
  if (changes.length > 0) {
    const record: ScoreCorrection = {
      round: roundIndex,
      room,
      at: now,
      ...(afterExit ? { afterExit } : {}),
      changes,
    };
    next = { ...next, scoreCorrections: [...(next.scoreCorrections ?? []), record] };
  }
  return {
    status: 'done',
    state: canRedrawAfterCorrection(next, roundIndex) ? { ...next, redrawOffer: roundIndex } : next,
  };
}

/** The corrected round the re-draw offer stands for while it still holds, else null. */
export function standingRedrawOffer(state: TournamentState): number | null {
  const offer = state.redrawOffer;
  return offer !== undefined && canRedrawAfterCorrection(state, offer) ? offer : null;
}

/** The rounds a re-draw draws again: those in play now that Previous would take out of play. */
export function redrawTargets(state: TournamentState): number[] {
  const before = new Set(roundsInPlay(goBack(state)));
  return roundsInPlay(state).filter((roundIndex) => !before.has(roundIndex));
}

export type RedrawAfterCorrection =
  | { status: 'redrawn'; state: TournamentState }
  | { status: 'stopped'; message: string | null; state: TournamentState };

/**
 * "Re-draw Round N": Previous, then the Next Round press. A press that stops (a tie or an absence question in the
 * reopened round) leaves the state Previous made, with that round in play.
 */
export function redrawAfterCorrection(state: TournamentState): RedrawAfterCorrection {
  const back = goBack(state);
  const pressed = advanceTournamentRound(back);
  if (pressed.status === 'advanced') return { status: 'redrawn', state: withoutRedrawOffer(pressed.state) };
  return { status: 'stopped', message: 'message' in pressed ? pressed.message : null, state: back };
}

/** Where each unit of the round goes (by the name it holds now): the index of its destination round. A unit that goes nowhere has no entry. Empty for a pooling round. */
function destinationsOf(state: TournamentState, roundIndex: number): Map<string, number> {
  const round = state.rounds[roundIndex];
  const destinations = new Map<string, number>();
  if (isPoolingRound(round)) return destinations;
  const roster = new Set(rosterKeys(state.players));
  const add = (names: string[], destination: number) => {
    for (const name of names) {
      const unit = currentUnit(state, roster, name);
      if (unit !== null) destinations.set(unit, destination);
    }
  };
  if (round.bracket) {
    for (const [destination, seeds] of doubleEliminationContributions(state, roundIndex).additions) {
      add(
        seeds.map((seed) => seed.name),
        destination,
      );
    }
  } else if (round.isWaterfall) {
    for (const [destination, seeds] of routeWaterfallRound(state, roundIndex, round)) {
      add(
        seeds.map((seed) => seed.name),
        destination,
      );
    }
  } else {
    // A round with no graph sends its advancers to the round after its column.
    add(
      roomBasedComputeAdvancement(state, roundIndex).advancing.map(({ name }) => name),
      roundColumn(state.rounds, roundIndex).end + 1,
    );
  }
  return destinations;
}

/** A unit of a corrected room whose destination changed, with where it was sent before the correction: the round's label, or null for out. */
export interface SentBeforeCorrection {
  unit: string;
  sentTo: string | null;
}

/**
 * The units of the room whose destination differs between the values the round was sent on with and the corrected
 * ones, each with where it was sent. Empty when the round has no snapshot (a pooling round, or none corrected).
 */
export function wentOnBeforeCorrection(
  state: TournamentState,
  roundIndex: number,
  room: number,
): SentBeforeCorrection[] {
  if (!hasRoundAsSent(state, roundIndex)) return [];
  const before = destinationsOf(asSent(state), roundIndex);
  const after = destinationsOf(state, roundIndex);
  const roster = new Set(rosterKeys(state.players));
  const labels = bracketRoundLabels(state);
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .flatMap((entry) => {
      const unit = currentUnit(state, roster, entry.name);
      if (unit === null || before.get(unit) === after.get(unit)) return [];
      const sent = before.get(unit);
      return [{ unit, sentTo: sent === undefined ? null : (labels[sent]?.label ?? `Round ${sent + 1}`) }];
    });
}
