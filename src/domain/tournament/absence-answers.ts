import {
  answerOf,
  oneScoreTeamMemberKey,
  seatScoreKeys,
  withoutAbsenceAnswer,
  zeroScoresInPlay,
  zeroScoresOfRoom,
} from './absences';
import { likelyAbsentInRound } from './likely-absentees';
import { invalidateStaleTieResolutions } from './room-ties';
import { isCurrentRound, roundsInPlay } from './round-columns';
import { parseScoreKey } from './scoring';
import type { AbsenceAnswer, TournamentState } from './types';

/** The edits to the absence answers that re-check ties: answering a 0, taking an answer back, and unmarking a member of a team with one score. `absences.ts` reads the answers and makes the other edits. */

/** An answer changes who is in a room's ties: the decisions of the rooms it touches are checked again. */
function invalidateTiesOfKeys(state: TournamentState, keys: string[]): TournamentState {
  const rooms = new Map<string, [number, number]>();
  for (const key of keys) {
    const parsed = parseScoreKey(key);
    if (parsed) rooms.set(`${parsed.roundIndex}:${parsed.room}`, [parsed.roundIndex, parsed.room]);
  }
  let next = state;
  for (const [roundIndex, room] of rooms.values()) {
    next = invalidateStaleTieResolutions(next, roundIndex, room);
  }
  return next;
}

/** Writes the answer to each key and checks the ties of the rooms it touches: the body both the bar and the past room's box share. */
function writeAnswers(state: TournamentState, keys: string[], answer: AbsenceAnswer): TournamentState {
  const next = {
    ...state,
    absences: { ...state.absences, ...Object.fromEntries(keys.map((key) => [key, answer])) },
  };
  return invalidateTiesOfKeys(next, keys);
}

/** Takes one key's answer back and checks the ties of its room. */
function withdrawAnswer(state: TournamentState, key: string): TournamentState {
  if (answerOf(state, key) === undefined) return state;
  return invalidateTiesOfKeys({ ...state, absences: withoutAbsenceAnswer(state.absences, key) }, [key]);
}

/** Answers the given keys. Keys that are not a score of 0 in the rounds in play are ignored. */
export function answerAbsence(
  state: TournamentState,
  keys: string[],
  answer: AbsenceAnswer,
): TournamentState {
  const askable = new Set(
    zeroScoresInPlay(state).flatMap((room) => room.questions.map((question) => question.key)),
  );
  const answered = keys.filter((key) => askable.has(key));
  return answered.length ? writeAnswers(state, answered, answer) : state;
}

/** Takes an answer back (the panel's undo), so the question is asked again. Only in the rounds in play. */
export function clearAbsenceAnswer(state: TournamentState, key: string): TournamentState {
  const roundIndex = parseScoreKey(key)?.roundIndex ?? null;
  if (roundIndex === null || !isCurrentRound(state, roundIndex)) return state;
  return withdrawAnswer(state, key);
}

/** The keys of a past room that hold a score of 0 (the ones its box asks about). */
function zeroKeysOfRoom(state: TournamentState, roundIndex: number, room: number): Set<string> {
  return new Set(zeroScoresOfRoom(state, roundIndex, room).map((question) => question.key));
}

/** Answers the given keys of a past room's box. Keys that are not a score of 0 of the room are ignored. */
export function answerPastRoomAbsence(
  state: TournamentState,
  roundIndex: number,
  room: number,
  keys: string[],
  answer: AbsenceAnswer,
): TournamentState {
  const zeros = zeroKeysOfRoom(state, roundIndex, room);
  const answered = keys.filter((key) => zeros.has(key));
  return answered.length ? writeAnswers(state, answered, answer) : state;
}

/** Takes an answer of a past room back, so its box asks again. */
export function clearPastRoomAbsence(
  state: TournamentState,
  roundIndex: number,
  room: number,
  key: string,
): TournamentState {
  return zeroKeysOfRoom(state, roundIndex, room).has(key) ? withdrawAnswer(state, key) : state;
}

/**
 * The room's scores of 0 given exactly the answers in `answers` (a key with none is asked again): a past room's Save
 * writes what its box holds. Answers for keys that are not a 0 of the room are ignored, and so are the room's other keys.
 */
export function withRoomAnswers(
  state: TournamentState,
  roundIndex: number,
  room: number,
  answers: Record<string, AbsenceAnswer>,
): TournamentState {
  return zeroScoresOfRoom(state, roundIndex, room).reduce((current, { key }) => {
    const wanted = answers[key];
    if (wanted === undefined) return withdrawAnswer(current, key);
    return answerOf(current, key) === wanted ? current : writeAnswers(current, [key], wanted);
  }, state);
}

/** Takes the hand mark of a member of a team with one score back. */
export function unmarkOneScoreTeamMemberAbsent(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  memberIndex: number,
): TournamentState {
  return clearAbsenceAnswer(state, oneScoreTeamMemberKey(roundIndex, room, position, memberIndex));
}

/** A seat the "Still absent" click marks: its place and every score key it has to answer. */
interface StillAbsentSeat {
  roundIndex: number;
  room: number;
  unit: string;
  keys: string[];
}

/**
 * Whether the seat's scores allow marking it absent: no score above 0, no answer "played". A seat with no score key (a
 * Save your Buddy team without a defender) has nothing to mark.
 */
function canMarkSeat(state: TournamentState, keys: string[]): boolean {
  return (
    keys.length > 0 &&
    keys.every((key) => (state.scores[key] ?? 0) === 0 && answerOf(state, key) !== 'played')
  );
}

/** The seats of the rounds in play whose unit is still expected missing from them (ABS?) and can be marked absent. */
function stillAbsentSeats(state: TournamentState): StillAbsentSeat[] {
  return roundsInPlay(state).flatMap((roundIndex) => {
    const likely = likelyAbsentInRound(state, roundIndex);
    if (likely.size === 0) return [];
    const seated: Record<number, number> = {};
    return (state.assignments[roundIndex] ?? []).flatMap((entry): StillAbsentSeat[] => {
      if (entry.room === null) return [];
      const position = (seated[entry.room] = (seated[entry.room] ?? -1) + 1);
      if (!likely.has(entry.name)) return [];
      const keys = seatScoreKeys(state, roundIndex, entry.room, position);
      return canMarkSeat(state, keys) ? [{ roundIndex, room: entry.room, unit: entry.name, keys }] : [];
    });
  });
}

/** The round of the first seat each unit still expected missing can be marked absent in, by unit. */
export function stillAbsentRounds(state: TournamentState): Map<string, number> {
  const rounds = new Map<string, number>();
  for (const seat of stillAbsentSeats(state))
    if (!rounds.has(seat.unit)) rounds.set(seat.unit, seat.roundIndex);
  return rounds;
}

/**
 * "Still absent": for each given unit expected missing from a round in play, writes a 0 under every score key of its
 * seat (every member, every game of the round) and answers each absent, then checks the ties of the rooms once. A seat
 * with a score above 0 or an answer "played" is never touched, nor is a bye or the Final. The same state comes back
 * when there is nothing to mark, so a second press changes nothing. Typing the team's scores over the 0s drops the answers.
 */
export function markStillAbsent(state: TournamentState, units: string[]): TournamentState {
  const wanted = new Set(units);
  const keys = stillAbsentSeats(state)
    .filter((seat) => wanted.has(seat.unit))
    .flatMap((seat) => seat.keys);
  if (keys.length === 0) return state;
  const zeroed = {
    ...state,
    scores: { ...state.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) },
  };
  return writeAnswers(zeroed, keys, 'absent');
}
