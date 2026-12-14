import { isTieResolved, roomBasedComputeAdvancement } from './advancement';
import { currentUnit, doubleEliminationContributions, routeWaterfallRound } from './bracket-replay';
import { canGoBack, goBack } from './go-back';
import { isPoolingRound } from './pooling';
import { drawnAheadStatus } from './redraw';
import { detectTieBreaks } from './room-ties';
import { asSent, hasRoundAsSent, roundAsSentKey, snapshotRound, withoutRedrawOffer } from './round-as-sent';
import { isCurrentRound, isRoundReached, roundsInPlay, usesDependencyPlay } from './round-columns';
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
  /** A pooling room's tie decision; a bracket room asks nothing. */
  tieDecision?: PastRoomTieDecision;
}

export type PastRoomResult =
  | { status: 'done'; state: TournamentState }
  | {
      status: 'refused';
      reason: 'not-correctable' | 'not-in-room' | 'open-tie';
      message: string;
      state: TournamentState;
    };

const refused = (
  state: TournamentState,
  reason: 'not-correctable' | 'not-in-room' | 'open-tie',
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

/** The room tie's decision applied through the writers of a tie in play: each pick, then the shared place. */
function withTieDecision(state: TournamentState, decision: PastRoomTieDecision): TournamentState {
  const picked = decision.picks.reduce((next, name) => resolveTournamentTie(next, decision.key, name), state);
  return decision.share ? shareTiedPoints(picked, decision.key, decision.share) : picked;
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
 * none, each changed score, the room tie's decision (a pooling room), one `scoreCorrections` entry and the re-draw
 * offer when it holds. An unchanged draft returns the same state object.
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
  if (changes.length === 0) return { status: 'done', state };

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
  if (pooling && correction.tieDecision) next = withTieDecision(next, correction.tieDecision);
  if (pooling && roomHasOpenTie(next, roundIndex, room)) return refused(state, 'open-tie', OPEN_TIE_MESSAGE);

  const afterExit =
    pooling && next.rounds.some((candidate) => candidate.standingsRoutes && candidate.standingsExitOrder);
  const record: ScoreCorrection = {
    round: roundIndex,
    room,
    at: now,
    ...(afterExit ? { afterExit } : {}),
    changes,
  };
  next = { ...next, scoreCorrections: [...(next.scoreCorrections ?? []), record] };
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

const OUT = 'out';

/** Where each unit of the round goes (by the name it holds now): a round destination, `on` (a round with no graph), or out. Empty for a pooling round. */
function destinationsOf(state: TournamentState, roundIndex: number): Map<string, string> {
  const round = state.rounds[roundIndex];
  const destinations = new Map<string, string>();
  if (isPoolingRound(round)) return destinations;
  const roster = new Set(rosterKeys(state.players));
  const add = (names: string[], destination: string) => {
    for (const name of names) {
      const unit = currentUnit(state, roster, name);
      if (unit !== null) destinations.set(unit, destination);
    }
  };
  if (round.bracket) {
    for (const [destination, seeds] of doubleEliminationContributions(state, roundIndex).additions) {
      add(
        seeds.map((seed) => seed.name),
        `to ${destination}`,
      );
    }
  } else if (round.isWaterfall) {
    for (const [destination, seeds] of routeWaterfallRound(state, roundIndex, round)) {
      add(
        seeds.map((seed) => seed.name),
        `to ${destination}`,
      );
    }
  } else {
    add(
      roomBasedComputeAdvancement(state, roundIndex).advancing.map(({ name }) => name),
      'on',
    );
  }
  return destinations;
}

/**
 * The units of the room whose destination differs between the values the round was sent on with and the corrected
 * ones: who went on before the correction. Empty when the round has no snapshot (a pooling round, or none corrected).
 */
export function wentOnBeforeCorrection(state: TournamentState, roundIndex: number, room: number): string[] {
  if (!hasRoundAsSent(state, roundIndex)) return [];
  const before = destinationsOf(asSent(state), roundIndex);
  const after = destinationsOf(state, roundIndex);
  const roster = new Set(rosterKeys(state.players));
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .flatMap((entry) => {
      const unit = currentUnit(state, roster, entry.name);
      return unit !== null && (before.get(unit) ?? OUT) !== (after.get(unit) ?? OUT) ? [unit] : [];
    });
}
