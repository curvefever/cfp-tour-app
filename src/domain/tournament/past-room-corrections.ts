import { answerOf, roomAwaitsAbsenceAnswer, zeroScoresOfRoom } from './absences';
import { withRoomAnswers } from './absence-answers';
import { isTieResolved, roomBasedComputeAdvancement } from './advancement';
import { bracketReached } from './after-exit';
import { currentUnit, doubleEliminationContributions, routeWaterfallRound } from './bracket-replay';
import { canGoBack, goBack } from './go-back';
import { pointsByHandOf } from './hand-points';
import { withAbsentByeFollowing } from './likely-absentees';
import { keepsOwnCorrections } from './own-corrections';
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
import { setRoomTieDecision, setRoundScore } from './score-edits';
import { heldTieDecision, roomKeyPrefix, sameTieDecision } from './scoring';
import { advanceTournamentRound } from './transitions';
import type { AbsenceAnswer, ScoreCorrection, TournamentState } from './types';

/**
 * Correcting a past room: retype its scores from the Bracket without Previous (docs/rules.md, "Correcting a past
 * round"). The corrected values count everywhere (the Bracket, Standings, Rankings); a round routed by its scores keeps
 * the values it was sent on with (`state.roundsAsSent`), and every replay routes it from those (`asSent`), so a
 * correction made after the next round was scored never makes the replays disagree with the pools.
 */

export const OPEN_TIE_MESSAGE = 'Decide the tie first.';
export const OPEN_ABSENCE_MESSAGE = 'Answer every score of 0 first.';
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
  /** The answer of each score of 0 of the room, by score key: what the box holds. A 0 with none is asked again and blocks the Save; a key that is not a 0 of the room is ignored. Left out: the stored answers stay. */
  answers?: Record<string, AbsenceAnswer>;
  /** A pooling room's tie decisions, at most one per tie of the room, each in place of the stored one (a tie left out keeps it); a bracket room asks nothing. */
  tieDecisions?: PastRoomTieDecision[];
  /** A pooling room's points by hand, by unit name: the value the box shows for each unit of the room, null for none. Units whose value is as stored are left alone. */
  pointsByHand?: Record<string, PointsByHandInput | null>;
}

type PastRoomRefusal = 'not-correctable' | 'not-in-room' | 'open-tie' | 'open-absence' | 'invalid-points';

export type PastRoomResult =
  | { status: 'done'; state: TournamentState }
  | {
      status: 'refused';
      reason: PastRoomRefusal;
      message: string;
      state: TournamentState;
    };

const refused = (state: TournamentState, reason: PastRoomRefusal, message: string): PastRoomResult => ({
  status: 'refused',
  reason,
  message,
  state,
});

/**
 * Whether a room of a past round can be corrected: a started tournament, a room of two or more units of a round that
 * is reached and not in play (in dependency play, a round sent on). Not Kings Valley, the upper and lower bracket or a
 * Final: those keep the corrections they have.
 */
export function canCorrectRoom(state: TournamentState, roundIndex: number, room: number): boolean {
  const round = state.rounds[roundIndex];
  if (!state.started || !round || keepsOwnCorrections(state, round)) return false;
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
): NonNullable<ScoreCorrection['changes']> {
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

/** The answers the box holds for the room's 0s that differ from the stored ones, as the record keeps them. */
function changedAnswers(
  stored: TournamentState,
  room: TournamentState,
  roundIndex: number,
  roomIndex: number,
): NonNullable<ScoreCorrection['answers']> {
  return zeroScoresOfRoom(room, roundIndex, roomIndex).flatMap(({ key }) => {
    const before = answerOf(stored, key);
    const after = answerOf(room, key);
    if (before === after) return [];
    return [{ key, ...(before === undefined ? {} : { before }), ...(after === undefined ? {} : { after }) }];
  });
}

/** The bye of each unit of the room follows who is absent now (an absent bye earns no points). */
function withByesFollowingAbsences(
  state: TournamentState,
  roundIndex: number,
  room: number,
): TournamentState {
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .reduce((current, entry) => withAbsentByeFollowing(current, entry.name), state);
}

/** The box's decision of each tie of the room, in place of the stored one. */
function withTieDecisions(state: TournamentState, decisions: PastRoomTieDecision[]): TournamentState {
  return decisions.reduce(
    (current, { key, picks, share }) =>
      setRoomTieDecision(current, key, { ranked: picks, shared: share ?? [] }),
    state,
  );
}

/** The ties of the room that stood in `before` with the same units and are decided another way in `after`, by score. */
function changedTies(before: TournamentState, after: TournamentState, roundIndex: number, room: number) {
  const prefix = roomKeyPrefix(roundIndex, room);
  const ties = detectTieBreaks(roundIndex, before.rounds[roundIndex], before);
  const now = detectTieBreaks(roundIndex, after.rounds[roundIndex], after);
  return Object.entries(ties).flatMap(([key, tie]) => {
    const names = new Set(now[key]?.players.map(({ name }) => name));
    const stands = names.size === tie.players.length && tie.players.every(({ name }) => names.has(name));
    if (!key.startsWith(prefix) || !stands) return [];
    const [stored, decided] = [before, after].map((state) => heldTieDecision(state, key, tie));
    return sameTieDecision(tie, stored, decided) ? [] : [tie.score];
  });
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
 * none, each changed score, the answers of the room's 0s (an open one refuses), the decision of each room tie (a pooling
 * room; an open one refuses), each changed value of points by hand, one `scoreCorrections` entry (for changed scores,
 * answers and ties decided again) and the re-draw offer when it holds. A correction that changes none of these returns
 * the same state object.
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
  const scored = changes.reduce(
    (current, change) => setRoundScore(current, change.key, change.after ?? null, roundIndex, room),
    state,
  );
  const answered = correction.answers
    ? withRoomAnswers(scored, roundIndex, room, correction.answers)
    : scored;
  const answers = changedAnswers(state, answered, roundIndex, room);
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
  const round = state.rounds[roundIndex];
  const pooling = isPoolingRound(round);
  const decided =
    pooling && correction.tieDecisions ? withTieDecisions(answered, correction.tieDecisions) : answered;
  const ties = pooling ? changedTies(state, decided, roundIndex, room) : [];
  if ([changes, answers, handChanged, ties].every((changed) => changed.length === 0))
    return { status: 'done', state };
  if (roomAwaitsAbsenceAnswer(answered, roundIndex, room))
    return refused(state, 'open-absence', OPEN_ABSENCE_MESSAGE);

  // The snapshot is of the round as it stood; the scores, the answers and the ties are then written, in that order.
  let next =
    !pooling && !hasRoundAsSent(state, roundIndex)
      ? {
          ...decided,
          roundsAsSent: {
            ...decided.roundsAsSent,
            [roundAsSentKey(roundIndex)]: snapshotRound(state, roundIndex, now),
          },
        }
      : decided;
  if (pooling && roomHasOpenTie(next, roundIndex, room)) return refused(state, 'open-tie', OPEN_TIE_MESSAGE);

  for (const [name, input] of handChanged) next = setPointsByHand(next, roundIndex, name, input);
  const afterExit = pooling && bracketReached(next);
  next = withByesFollowingAbsences(next, roundIndex, room);
  if (changes.length > 0 || answers.length > 0 || ties.length > 0) {
    const record: ScoreCorrection = {
      round: roundIndex,
      room,
      at: now,
      ...(afterExit ? { afterExit } : {}),
      ...(changes.length > 0 ? { changes } : {}),
      ...(answers.length > 0 ? { answers } : {}),
      ...(ties.length > 0 ? { ties } : {}),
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
