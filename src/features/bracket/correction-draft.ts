import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import { answerOf, zeroScoresOfRoom } from '../../domain/tournament/absences';
import { pointsByHandOf } from '../../domain/tournament/hand-points';
import {
  correctPastRoom,
  type PastRoomResult,
  type PastRoomTieDecision,
} from '../../domain/tournament/past-room-corrections';
import { detectTieBreaks, type RoomTieCluster } from '../../domain/tournament/room-ties';
import {
  decidedOrder,
  heldTieDecision,
  roomKeyPrefix,
  scoredTeamSize,
  scoreKeysForPosition,
  type TieDecision,
} from '../../domain/tournament/scoring';
import { setPointsByHand, type PointsByHandInput } from '../../domain/tournament/points-by-hand';
import { setRoomTieDecision } from '../../domain/tournament/score-edits';
import { isPoolingRound } from '../../domain/tournament/pooling';
import type { TournamentState } from '../../domain/tournament/types';
import { holdsSeat } from '../sync/score-seats';

/** One thing done in a correction box: a score, an answer, a tie pick or points by hand, as a change of a state. */
export type DraftEdit = (current: TournamentState) => TournamentState;

/** What the box shows: the tournament as it is now, with what was done in the box done again. */
export const draftOf = (state: TournamentState, edits: readonly DraftEdit[]): TournamentState =>
  edits.reduce((current, edit) => edit(current), state);

const ofRoom = <T>(map: Record<string, T>, prefix: string) =>
  Object.fromEntries(
    Object.entries(map).filter(
      ([key, value]) => key.startsWith(prefix) && value !== null && value !== undefined,
    ),
  );

const unitsOfRoom = (state: TournamentState, roundIndex: number, room: number): string[] =>
  (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map(({ name }) => name);

/** The decided ties of a pooling room by key, their units as seats: a rename changes nothing. A bracket room's box decides none. */
function tieValues(state: TournamentState, roundIndex: number, room: number) {
  const round = state.rounds[roundIndex];
  if (!isPoolingRound(round)) return {};
  const units = unitsOfRoom(state, roundIndex, room);
  const seatsOf = (names: string[]) => names.map((name) => units.indexOf(name));
  const prefix = roomKeyPrefix(roundIndex, room);
  const ties = Object.entries(detectTieBreaks(roundIndex, round, state)).filter(([key]) =>
    key.startsWith(prefix),
  );
  return Object.fromEntries(
    ties.flatMap(([key, tie]) => {
      const decision = heldTieDecision(state, key, tie);
      const ranked = seatsOf(decidedOrder(decision, tie));
      const shared = seatsOf(decision.shared).sort((first, second) => first - second);
      return ranked.length + shared.length > 0 ? [[key, { ranked, shared }]] : [];
    }),
  );
}

/** What a Save of one room can change: its scores, its answers of a 0, its ties' decisions and each seat's points by hand. */
export function roomValues(state: TournamentState, roundIndex: number, room: number) {
  const prefix = roomKeyPrefix(roundIndex, room);
  return {
    scores: ofRoom(state.scores, prefix),
    absences: ofRoom(state.absences, prefix),
    ties: tieValues(state, roundIndex, room),
    hands: (state.assignments[roundIndex] ?? [])
      .filter((entry) => entry.room === room)
      .map(({ name }) => pointsByHandOf(state, roundIndex, name)),
  };
}

export const roomDiffers = (
  first: TournamentState,
  second: TournamentState,
  roundIndex: number,
  room: number,
): boolean => !sameStoredValue(roomValues(first, roundIndex, room), roomValues(second, roundIndex, room));

/**
 * Whether a box of the room has another holder in `state` than in `seen`: what was typed for one unit or member is not
 * for the next. A rename is no change of holder, so `seen` should be the state just before: two renames or more between
 * the two can read as one. The seats are compared whatever has become of the tournament.
 */
export function handedOver(
  seen: TournamentState,
  state: TournamentState,
  roundIndex: number,
  room: number,
): boolean {
  const numGames = seen.rounds[roundIndex].numGames;
  const teamSize = scoredTeamSize(seen);
  return seen.assignments[roundIndex]
    .filter((entry) => entry.room === room)
    .flatMap((_, position) => scoreKeysForPosition({ roundIndex, room, position, numGames, teamSize }))
    .some((key) => !holdsSeat(seen, state, `scores/${key}`));
}

/** A tie of a room, on the state the box shows when its decision is made. */
export interface AskedTie {
  shown: TournamentState;
  roundIndex: number;
  room: number;
  key: string;
  tie: RoomTieCluster;
}

/**
 * A decision on a tie made in the box. Its units are remembered by seat, so it follows a rename. It counts only while
 * exactly the seats it was asked for are tied.
 */
export function tieDecisionEdit(
  { shown, roundIndex, room, key, tie }: AskedTie,
  decision: TieDecision,
): DraftEdit {
  const before = unitsOfRoom(shown, roundIndex, room);
  const seatsOf = (names: string[]) => names.map((name) => before.indexOf(name));
  const tied = seatsOf(tie.players.map(({ name }) => name));
  const [ranked, shared] = [decision.ranked, decision.shared].map(seatsOf);
  return (current) => {
    const units = unitsOfRoom(current, roundIndex, room);
    const named = (seats: number[]) => seats.map((seat) => units[seat]);
    const now = detectTieBreaks(roundIndex, current.rounds[roundIndex], current)[key]?.players ?? [];
    const asked = named(tied);
    const same = now.length === asked.length && now.every(({ name }) => asked.includes(name));
    const whole = { ranked: named(ranked), shared: named(shared) };
    return same ? setRoomTieDecision(current, key, whole) : current;
  };
}

/** A unit of a room, on the state the box shows when its points are set by hand. */
export interface HandUnit {
  shown: TournamentState;
  roundIndex: number;
  room: number;
  name: string;
}

/** Points by hand Set or cleared (null) in the box. The unit is remembered by seat, so they follow a rename. */
export function pointsByHandEdit(
  { shown, roundIndex, room, name }: HandUnit,
  input: PointsByHandInput | null,
): DraftEdit {
  const seat = unitsOfRoom(shown, roundIndex, room).indexOf(name);
  return (current) =>
    setPointsByHand(current, roundIndex, unitsOfRoom(current, roundIndex, room)[seat], input);
}

/** The room's score keys with the draft's value for each (no value for one the draft dropped). */
function draftScores(state: TournamentState, draft: TournamentState, prefix: string) {
  const keys = new Set([...Object.keys(state.scores), ...Object.keys(draft.scores)]);
  return Object.fromEntries(
    [...keys].filter((key) => key.startsWith(prefix)).map((key) => [key, draft.scores[key] ?? null]),
  );
}

/** The answer the draft holds for each score of 0 of the room (a 0 with none is left out: it is asked). */
function draftAnswers(draft: TournamentState, roundIndex: number, room: number) {
  return Object.fromEntries(
    zeroScoresOfRoom(draft, roundIndex, room).flatMap(({ key }) => {
      const answer = answerOf(draft, key);
      return answer ? [[key, answer]] : [];
    }),
  );
}

/** The points by hand the draft holds for each unit of the room: the value as stored, or null for none. */
function draftHands(draft: TournamentState, roundIndex: number, room: number) {
  return Object.fromEntries(
    (draft.assignments[roundIndex] ?? [])
      .filter((entry) => entry.room === room)
      .map(({ name }) => [name, pointsByHandOf(draft, roundIndex, name)]),
  );
}

/** The decision the draft holds on each tie of the room: what the box shows. */
function draftTieDecisions(draft: TournamentState, roundIndex: number, room: number): PastRoomTieDecision[] {
  const prefix = roomKeyPrefix(roundIndex, room);
  return Object.entries(detectTieBreaks(roundIndex, draft.rounds[roundIndex], draft))
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, tie]) => {
      const { ranked, shared } = heldTieDecision(draft, key, tie);
      return { key, picks: ranked, ...(shared.length > 0 ? { share: shared } : {}) };
    });
}

interface CorrectionBox {
  roundIndex: number;
  room: number;
  edits: readonly DraftEdit[];
}

/**
 * A Save of the box. It is worked out from the tournament it is run on, so what was not touched in the box is written
 * as stored there, also when the Save is run again on a newer one: `run` says what it makes of a tournament, `redo`
 * is the change as the sync runs it (a refused one changes nothing).
 */
export function correctionSave({ roundIndex, room, edits }: CorrectionBox, savedAt: number) {
  const run = (current: TournamentState): PastRoomResult => {
    const draft = draftOf(current, edits);
    return correctPastRoom(
      current,
      {
        roundIndex,
        room,
        scores: draftScores(current, draft, roomKeyPrefix(roundIndex, room)),
        answers: draftAnswers(draft, roundIndex, room),
        pointsByHand: draftHands(draft, roundIndex, room),
        tieDecisions: draftTieDecisions(draft, roundIndex, room),
      },
      savedAt,
    );
  };
  const redo = (current: TournamentState) => {
    const result = run(current);
    return result.status === 'refused' ? current : result.state;
  };
  return { run, redo };
}
