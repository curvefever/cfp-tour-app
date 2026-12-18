/**
 * Absentees (`gamemodeConfig.absenceVersion` 1, 2 or 3). A typed score of 0 in the column in play asks the organiser whether
 * that unit (or member) played or was absent; the answer is kept in `state.absences`, keyed by the score key the 0
 * is stored under (`r{ri}-rm{room}-p{pos}`, then `-g{n}` in a multi-game round, then `-m{i}` for a member).
 *
 * An answer counts only while its key's stored score is still 0 (`isMarkedAbsent`), so a stale answer left behind by
 * a line-up edit, Previous or a swap reads as present. The one exception is the hand mark of a member of a team with one score, stored under
 * the member key (which has no score): only display code reads it (`isMemberMarkedAbsent`).
 *
 * The Final and the grand final are left out: their 0s are never asked.
 *
 * Answering a question and taking an answer back are in `absence-answers.ts`: they re-check the tie decisions.
 */
import { getGameFormat, isOneScorePerTeam } from './formats';
import { roomMatch } from './match-format';
import { asksOneScorePerTeamZeros, routesAbsenteesByLastPlace, usesAbsences } from './rule-versions';
import { buildTeamMap } from './roster';
import { isCurrentRound, roundsInPlay } from './round-columns';
import {
  getFinalUnitScore,
  getUnitScore,
  occupiedRooms,
  parseScoreKey,
  roomKeyPrefix,
  roundKeyPrefix,
  scoredMemberSlots,
  scoredTeamSize,
  scoreKey,
  scoreOrDefault,
  seatKeyPrefix,
} from './scoring';
import type { AbsenceAnswer, TournamentRound, TournamentState } from './types';
import { absenteeDestination } from './waterfall-bracket';

export const PENDING_ABSENCES_MESSAGE = 'Answer every score of 0 before advancing.';

/** One score key the bar asks about: a unit's own score, or one member's score of it, in one game. */
export interface AbsenceQuestion {
  key: string;
  roundIndex: number;
  room: number;
  position: number;
  /** The unit's key: a player's name or a team id. */
  unit: string;
  /** Set when the key is a member's score (sum of members: any member; Save your Buddy: the defender's). */
  memberIndex?: number;
  /** Set in a round of several games. */
  game?: number;
}

export interface RoomAbsenceQuestions {
  roundIndex: number;
  room: number;
  questions: AbsenceQuestion[];
}

/**
 * Whether the absentee at `rankIndex` (0-indexed, after every present unit) of a Custom bracket room of `roomSize` drawn
 * units is out of the bracket: its rank's seat does not lead where the room's last place goes (`absenceVersion` 2).
 */
export function absenteeLeavesCustomBracket(
  state: Pick<TournamentState, 'gamemodeConfig'>,
  round: Pick<TournamentRound, 'isWaterfall' | 'waterfallRoutes'>,
  room: number,
  roomSize: number,
  rankIndex: number,
): boolean {
  return (
    Boolean(round.isWaterfall) &&
    routesAbsenteesByLastPlace(state) &&
    absenteeDestination(round as TournamentRound, room, roomSize, rankIndex) === null
  );
}

/** Whether a round's 0s are asked: every round but the Final and the grand final. */
function roundAsks(round: TournamentRound | undefined): round is TournamentRound {
  return round !== undefined && !round.isFinal && round.bracket !== 'grand-final';
}

/** The answer given for a key (stored tournaments from before the field existed have none). */
export function answerOf(state: Pick<TournamentState, 'absences'>, key: string): AbsenceAnswer | undefined {
  return (state.absences as TournamentState['absences'] | undefined)?.[key];
}

/** Whether any answer is recorded: without one nothing is absent, which spares the scoring code the work of looking. */
function hasAnswers(state: TournamentState): boolean {
  return usesAbsences(state) && Object.keys(state.absences ?? {}).length > 0;
}

/** True when the key holds a score of 0 that the organiser answered "absent". */
export function isMarkedAbsent(state: TournamentState, key: string): boolean {
  return (
    usesAbsences(state) && scoreOrDefault(state.scores[key], null) === 0 && answerOf(state, key) === 'absent'
  );
}

/** True when a member of a team with one score was marked absent by hand (display only; scoring never reads it). */
export function isMemberMarkedAbsent(state: TournamentState, memberKey: string): boolean {
  return usesAbsences(state) && answerOf(state, memberKey) === 'absent';
}

const teamMaps = new WeakMap<
  object,
  { players: unknown; reserves: unknown; map: ReturnType<typeof buildTeamMap> }
>();

/** The roster's teams by id, built once per state: the scoring code asks for it for every room it reads. */
function teamsOf(state: TournamentState): ReturnType<typeof buildTeamMap> {
  const cached = teamMaps.get(state);
  if (cached && cached.players === state.players && cached.reserves === state.reserves) return cached.map;
  const map = buildTeamMap(state);
  teamMaps.set(state, { players: state.players, reserves: state.reserves, map });
  return map;
}

/** The key under which a member of a team with one score is marked absent by hand: round-wide, whatever the number of games. */
export function oneScoreTeamMemberKey(
  roundIndex: number,
  room: number,
  position: number,
  memberIndex: number,
): string {
  return scoreKey(roundIndex, room, position, null, memberIndex);
}

function unitsOfRoom(state: TournamentState, roundIndex: number, room: number): string[] {
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .map((entry) => entry.name);
}

/**
 * The games of a room whose 0s are asked: all of them, or, in a Best-of room, those up to the deciding game (or
 * the game in play), since the games after the decision are never played.
 */
function askedGames(state: TournamentState, roundIndex: number, room: number): number {
  const numGames = Math.max(state.rounds[roundIndex]?.numGames ?? 1, 1);
  const match = roomMatch(state, roundIndex, room);
  if (!match) return numGames;
  return Math.min(match.decidingGame ?? match.countedGames + 1, numGames);
}

/**
 * Every score key of one seat that can hold a 0: per game, the unit's own key, or one per member that takes a score
 * and exists (every member in sum of members, the defender alone in Save your Buddy).
 */
function seatQuestions(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  unit: string,
  games = askedGames(state, roundIndex, room),
): AbsenceQuestion[] {
  // Scores carry a game part whenever the round has several games, however few of them are asked (a match decided at game 1).
  const severalGames = (state.rounds[roundIndex]?.numGames ?? 1) > 1;
  const teamSize = scoredTeamSize(state);
  const team = teamSize ? teamsOf(state)[unit] : undefined;
  const slots = teamSize ? scoredMemberSlots(state, unit, roundIndex, teamSize) : [];
  const questions: AbsenceQuestion[] = [];
  for (let game = 1; game <= games; game += 1) {
    const gamePart = severalGames ? game : null;
    const seat = { roundIndex, room, position, unit, ...(severalGames ? { game } : {}) };
    if (!teamSize) {
      questions.push({ ...seat, key: scoreKey(roundIndex, room, position, gamePart) });
      continue;
    }
    for (const memberIndex of slots) {
      const key = scoreKey(roundIndex, room, position, gamePart, memberIndex);
      // A team that has left the roster has no member list: its slots are the ones that hold a stored score.
      const exists = team ? Boolean(team.members?.[memberIndex]) : state.scores[key] !== undefined;
      if (exists) questions.push({ ...seat, key, memberIndex });
    }
  }
  return questions;
}

function groupBy<T, K>(items: T[], keyOf: (item: T) => K): T[][] {
  const groups = new Map<K, T[]>();
  for (const item of items) groups.set(keyOf(item), [...(groups.get(keyOf(item)) ?? []), item]);
  return [...groups.values()];
}

/** A seat is absent from a room only if it is absent in every game; in a game, a team is absent when every key asked about it is (all its members, or the defender alone in Save your Buddy). */
function isSeatAbsent(state: TournamentState, questions: AbsenceQuestion[]): boolean {
  return (
    questions.length > 0 &&
    groupBy(questions, (question) => question.game ?? 0).every((game) =>
      game.every((question) => isMarkedAbsent(state, question.key)),
    )
  );
}

/** Whether the unit at `position` of the room is absent from it. Always false without `absenceVersion` and in the Final. */
export function isUnitAbsentFromRoom(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): boolean {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  if (!hasAnswers(state) || !roundAsks(state.rounds[roundIndex]) || unit === undefined) return false;
  return isSeatAbsent(state, seatQuestions(state, roundIndex, room, position, unit));
}

/**
 * Whether a score of 0 is never asked and counts as played: One score per team before `absenceVersion` 5. From 5 its 0
 * asks and blocks like every other mode.
 */
export function oneScoreZeroCountsAsPlayed(state: TournamentState): boolean {
  return isOneScorePerTeam(state) && !asksOneScorePerTeamZeros(state);
}

/**
 * Whether the unit at `position` of the room played: a score of its own that is not an absence. An unanswered 0 does not
 * count yet (its question is still open), except where a 0 counts as played (`oneScoreZeroCountsAsPlayed`).
 */
export function seatHasPlayed(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): boolean {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  if (unit === undefined || !roundAsks(state.rounds[roundIndex])) return false;
  return seatQuestions(state, roundIndex, room, position, unit).some(({ key }) => {
    const score = scoreOrDefault(state.scores[key], null);
    if (score === null || isMarkedAbsent(state, key)) return false;
    return score > 0 || answerOf(state, key) === 'played' || oneScoreZeroCountsAsPlayed(state);
  });
}

/** The seat of a unit in a room of a round: its place among the room's units, or null for a bye or a unit not drawn. */
function seatOf(
  state: TournamentState,
  roundIndex: number,
  unit: string,
): { room: number; position: number } | null {
  const found = (state.assignments[roundIndex] ?? []).find((entry) => entry.name === unit);
  if (!found || found.room === null) return null;
  return { room: found.room, position: unitsOfRoom(state, roundIndex, found.room).indexOf(unit) };
}

/**
 * Whether the unit at `position` of the room scored and was not absent from it. A unit that was absent from the room
 * never played it. In a Best-of room a decided match leaves games unplayed, so a score in any game is enough.
 */
function playedRoomSeat(state: TournamentState, roundIndex: number, room: number, position: number): boolean {
  const match = roomMatch(state, roundIndex, room);
  const scored = match
    ? match.units[position].perGame.some((score) => score !== null)
    : getUnitScore(state, roundIndex, room, position, null) !== null;
  return scored && !isUnitAbsentFromRoom(state, roundIndex, room, position);
}

/**
 * Whether the unit scored in a game of the Final. Final-round assignment entries always carry room: null (scores live
 * in `state.finalScores`, read via `getFinalUnitScore`), so the Final is read apart from the rooms of every other round.
 */
export function playedTheFinal(state: TournamentState, key: string): boolean {
  return state.assignments.some((roundAssignments, roundIndex) => {
    const round = state.rounds[roundIndex];
    if (!round?.isFinal || !roundAssignments.some((entry) => entry.name === key)) return false;
    return Array.from({ length: round.numGames ?? 1 }, (_, i) => i + 1).some(
      (game) => getFinalUnitScore(state, key, game, null) !== null,
    );
  });
}

/**
 * True if `key` was ever assigned to a real room (not a bye) with a score it was not absent for, or scored in the Final:
 * a unit removed right after competing in the Final must still count as having played.
 */
export function hasPlayedAnyMatch(state: TournamentState, key: string): boolean {
  if (playedTheFinal(state, key)) return true;
  return state.assignments.some((_, roundIndex) => {
    if (state.rounds[roundIndex]?.isFinal) return false;
    const seat = seatOf(state, roundIndex, key);
    return seat !== null && playedRoomSeat(state, roundIndex, seat.room, seat.position);
  });
}

/** The slots of a team's members on the roster; a team that has left it has no member list, so every slot (the reader skips vacant ones). */
function existingMemberSlots(state: TournamentState, unit: string, teamSize: number): number[] {
  const team = teamsOf(state)[unit];
  return Array.from({ length: teamSize }, (_, slot) => slot).filter(
    (slot) => !team || Boolean(team.members?.[slot]),
  );
}

/**
 * The slots of a team's members who showed up at its seat of a room, empty when the team did not play it. Scored one
 * by one (sum of members), a member showed up when one of its own scores is not an absence; in Save your Buddy only
 * the defender's score is entered, so when it is not an absence the team played and every member of it showed up;
 * with one score per team, when the seat played and the member was not marked absent by hand.
 */
export function membersPresentAtSeat(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): number[] {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  if (unit === undefined) return [];
  const teamSize = scoredTeamSize(state);
  if (teamSize) {
    const present = seatQuestions(state, roundIndex, room, position, unit).filter(
      ({ key }) => scoreOrDefault(state.scores[key], null) !== null && !isMarkedAbsent(state, key),
    );
    const slots = [...new Set(present.map((question) => question.memberIndex ?? -1))].filter(
      (slot) => slot >= 0,
    );
    const everyMemberScores = scoredMemberSlots(state, unit, roundIndex, teamSize).length === teamSize;
    return everyMemberScores || slots.length === 0 ? slots : existingMemberSlots(state, unit, teamSize);
  }
  if (!playedRoomSeat(state, roundIndex, room, position)) return [];
  const size = getGameFormat(state.gameFormat)?.teamSize ?? 0;
  return Array.from({ length: size }, (_, slot) => slot).filter(
    (slot) => !isMemberMarkedAbsent(state, oneScoreTeamMemberKey(roundIndex, room, position, slot)),
  );
}

/**
 * Every score key of the seat that can hold a 0 in any game of its round (not only the games asked now), for marking the
 * seat absent in one click. Empty without `absenceVersion`, in the Final and for a seat with no score key.
 */
export function seatScoreKeys(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): string[] {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  if (!usesAbsences(state) || !roundAsks(state.rounds[roundIndex]) || unit === undefined) return [];
  const games = Math.max(state.rounds[roundIndex].numGames ?? 1, 1);
  return seatQuestions(state, roundIndex, room, position, unit, games).map((question) => question.key);
}

/** The units absent from a room, in seat order. */
export function absentInRoom(state: TournamentState, roundIndex: number, room: number): string[] {
  return absentSeats(state, roundIndex, room).map((seat) => seat.unit);
}

/** The seats of a room whose unit was absent, in seat order. */
export function absentSeats(
  state: TournamentState,
  roundIndex: number,
  room: number,
): Array<{ unit: string; position: number }> {
  return unitsOfRoom(state, roundIndex, room).flatMap((unit, position) =>
    isUnitAbsentFromRoom(state, roundIndex, room, position) ? [{ unit, position }] : [],
  );
}

/** The score keys of a seat that are marked absent: what "Mark as played" answers again. */
export function seatAbsenceKeys(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): string[] {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  if (unit === undefined) return [];
  return seatQuestions(state, roundIndex, room, position, unit)
    .filter((question) => isMarkedAbsent(state, question.key))
    .map((question) => question.key);
}

/**
 * How many players a unit has in play, for the relative score of a sum-of-members room: the members that exist and
 * are not absent in every game. Every other format, and a tournament without `absenceVersion`, counts a unit as 1.
 */
export function playersInPlay(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
): number {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  const weighted =
    state.gamemodeConfig.teamScoringRule !== 'designated-player' && scoredTeamSize(state) !== undefined;
  if (!usesAbsences(state) || !weighted || unit === undefined) return 1;
  const members = groupBy(
    seatQuestions(state, roundIndex, room, position, unit),
    (question) => question.memberIndex,
  );
  return members.filter((member) => !member.every((question) => isMarkedAbsent(state, question.key))).length;
}

function roomQuestions(state: TournamentState, roundIndex: number, room: number): AbsenceQuestion[] {
  return unitsOfRoom(state, roundIndex, room)
    .flatMap((unit, position) => seatQuestions(state, roundIndex, room, position, unit))
    .filter((question) => scoreOrDefault(state.scores[question.key], null) === 0);
}

/**
 * The units of a room with a score of 0 still waiting for an answer, in a mode that blocks on it: their 0 may be an
 * absence, so a tie at 0 is held back until it is answered. Empty outside the rounds in play, where a 0 counts as played
 * (`oneScoreZeroCountsAsPlayed`), and for a tournament without `absenceVersion`.
 */
export function unitsAwaitingAnswer(state: TournamentState, roundIndex: number, room: number): Set<string> {
  if (!usesAbsences(state) || oneScoreZeroCountsAsPlayed(state) || !isCurrentRound(state, roundIndex))
    return new Set();
  if (!roundAsks(state.rounds[roundIndex])) return new Set();
  return new Set(
    roomQuestions(state, roundIndex, room)
      .filter((question) => !answerOf(state, question.key))
      .map((question) => question.unit),
  );
}

/**
 * The scores of 0 of a room of any round that asks, answered or not: the questions the bar asks in a round in play and
 * the box asks in a past room. Empty without `absenceVersion` and in the Final.
 */
export function zeroScoresOfRoom(
  state: TournamentState,
  roundIndex: number,
  room: number,
): AbsenceQuestion[] {
  if (!usesAbsences(state) || !roundAsks(state.rounds[roundIndex])) return [];
  return roomQuestions(state, roundIndex, room);
}

/** Whether a 0 of the room waits for an answer: never where a 0 counts as played (`oneScoreZeroCountsAsPlayed`), never in the Final. */
export function roomAwaitsAbsenceAnswer(state: TournamentState, roundIndex: number, room: number): boolean {
  return (
    !oneScoreZeroCountsAsPlayed(state) &&
    zeroScoresOfRoom(state, roundIndex, room).some(({ key }) => answerOf(state, key) === undefined)
  );
}

/** Every score of 0 in the rounds in play that the bar can ask about, answered or not, grouped by round and room. */
export function zeroScoresInPlay(state: TournamentState): RoomAbsenceQuestions[] {
  const rooms: RoomAbsenceQuestions[] = [];
  for (const roundIndex of roundsInPlay(state)) {
    for (const room of occupiedRooms(state, roundIndex)) {
      const questions = zeroScoresOfRoom(state, roundIndex, room);
      if (questions.length) rooms.push({ roundIndex, room, questions });
    }
  }
  return rooms;
}

/** The questions the bar still asks: each score of 0 in the rounds in play with no answer, by round and room. */
export function pendingAbsenceQuestions(state: TournamentState): RoomAbsenceQuestions[] {
  return zeroScoresInPlay(state)
    .map((room) => ({
      ...room,
      questions: room.questions.filter((question) => !answerOf(state, question.key)),
    }))
    .filter((room) => room.questions.length > 0);
}

/** True when Next Round must wait for an answer: not where a 0 counts as played (`oneScoreZeroCountsAsPlayed`). */
export function hasBlockingAbsenceQuestions(state: TournamentState): boolean {
  return !oneScoreZeroCountsAsPlayed(state) && pendingAbsenceQuestions(state).length > 0;
}

/** True when an answer still missing in this round in play holds back the rounds it feeds. */
export function hasBlockingAbsenceQuestionsInRound(state: TournamentState, roundIndex: number): boolean {
  return (
    !oneScoreZeroCountsAsPlayed(state) &&
    pendingAbsenceQuestions(state).some((room) => room.roundIndex === roundIndex)
  );
}

/** The answers without one key's: a changed score drops the answer given to the earlier one. */
export function withoutAbsenceAnswer(
  absences: TournamentState['absences'] | undefined,
  key: string,
): TournamentState['absences'] {
  return withoutAbsences(absences, (candidate) => candidate === key);
}

/** Marks a member of a team with one score absent by hand (display only). Ignored unless the member exists in the rounds in play. */
export function markOneScoreTeamMemberAbsent(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  memberIndex: number,
): TournamentState {
  const unit = unitsOfRoom(state, roundIndex, room)[position];
  const member = unit === undefined ? undefined : teamsOf(state)[unit]?.members?.[memberIndex];
  if (!usesAbsences(state) || !isOneScorePerTeam(state) || !roundAsks(state.rounds[roundIndex]) || !member)
    return state;
  if (!isCurrentRound(state, roundIndex)) return state;
  return {
    ...state,
    absences: {
      ...state.absences,
      [oneScoreTeamMemberKey(roundIndex, room, position, memberIndex)]: 'absent',
    },
  };
}

/** A member of a team with one score marked absent by hand, with the seat it sits in. */
export interface HandMarkedMember {
  key: string;
  roundIndex: number;
  room: number;
  position: number;
  /** The team's key. */
  unit: string;
  memberIndex: number;
}

/** The hand marks of the rounds in play whose member still sits in its room, in key order. */
export function handMarkedMembersInPlay(state: TournamentState): HandMarkedMember[] {
  if (!usesAbsences(state) || !isOneScorePerTeam(state)) return [];
  const marks: HandMarkedMember[] = [];
  for (const key of Object.keys(state.absences ?? {})) {
    const parsed = parseScoreKey(key);
    if (!parsed || parsed.game !== null || parsed.memberIndex === null) continue;
    const { roundIndex, room, position, memberIndex } = parsed;
    if (!isCurrentRound(state, roundIndex) || !isMemberMarkedAbsent(state, key)) continue;
    const unit = unitsOfRoom(state, roundIndex, room)[position];
    if (unit !== undefined && teamsOf(state)[unit]?.members?.[memberIndex]) {
      marks.push({ key, roundIndex, room, position, unit, memberIndex });
    }
  }
  return marks;
}

/** Tolerates a state cached before the field existed. */
function withoutAbsences(
  absences: TournamentState['absences'] | undefined,
  isRemoved: (key: string) => boolean,
): TournamentState['absences'] {
  return Object.fromEntries(Object.entries(absences ?? {}).filter(([key]) => !isRemoved(key)));
}

/** The answers without those of one round: for a round whose draw or line-up is thrown away. */
export function withoutRoundAbsences(
  absences: TournamentState['absences'],
  roundIndex: number,
): TournamentState['absences'] {
  const prefix = roundKeyPrefix(roundIndex);
  return withoutAbsences(absences, (key) => key.startsWith(prefix));
}

/** The answers without those of some rooms of one round: for rooms whose line-up changes while the others keep their scores. */
export function withoutRoomAbsences(
  absences: TournamentState['absences'],
  roundIndex: number,
  rooms: number[],
): TournamentState['absences'] {
  const prefixes = rooms.map((room) => roomKeyPrefix(roundIndex, room));
  return withoutAbsences(absences, (key) => prefixes.some((prefix) => key.startsWith(prefix)));
}

/**
 * The answers of a room after the unit at `removedPosition` left it: that seat's answers (every game and member, and the
 * hand mark of a member of a team with one score) are dropped, and each later seat's move up one seat with its unit.
 */
export function withSeatsShiftedUp(
  absences: TournamentState['absences'],
  roundIndex: number,
  room: number,
  removedPosition: number,
): TournamentState['absences'] {
  // Matches the seat exactly (`p1` is never the start of `p10`), and keeps whatever follows it: games, members, hand marks.
  const seatPattern = new RegExp(`^${roomKeyPrefix(roundIndex, room)}p(\\d+)(-.*)?$`);
  const shifted: TournamentState['absences'] = {};
  for (const [key, answer] of Object.entries(absences ?? {})) {
    const match = seatPattern.exec(key);
    const position = match ? Number(match[1]) : -1;
    if (!match || position < removedPosition) {
      shifted[key] = answer;
    } else if (position > removedPosition) {
      shifted[scoreKey(roundIndex, room, position - 1) + (match[2] ?? '')] = answer;
    }
  }
  return shifted;
}

/** The answers of one seat (every game and member, and the hand mark of a member of a team with one score), by key. */
export function seatAbsenceAnswers(
  absences: TournamentState['absences'],
  roundIndex: number,
  room: number,
  position: number,
): TournamentState['absences'] {
  const own = scoreKey(roundIndex, room, position);
  const prefix = seatKeyPrefix(roundIndex, room, position);
  return Object.fromEntries(
    Object.entries(absences ?? {}).filter(([key]) => key === own || key.startsWith(prefix)),
  );
}

/**
 * The answers of a room after a unit came back to `position`: the inverse of `withSeatsShiftedUp`. Each seat from
 * `position` on moves down one seat with its unit, and `own` (the answers the unit had at that seat) is put back.
 */
export function withSeatsShiftedDown(
  absences: TournamentState['absences'],
  roundIndex: number,
  room: number,
  position: number,
  own: TournamentState['absences'],
): TournamentState['absences'] {
  const seatPattern = new RegExp(`^${roomKeyPrefix(roundIndex, room)}p(\\d+)(-.*)?$`);
  const shifted: TournamentState['absences'] = {};
  for (const [key, answer] of Object.entries(absences ?? {})) {
    const match = seatPattern.exec(key);
    const seat = match ? Number(match[1]) : -1;
    shifted[match && seat >= position ? scoreKey(roundIndex, room, seat + 1) + (match[2] ?? '') : key] =
      answer;
  }
  return { ...shifted, ...own };
}

/** The answers without those of one seat (every game and member, and the hand mark of a member of a team with one score): for a swapped-out unit. */
export function withoutSeatAbsences(
  absences: TournamentState['absences'],
  roundIndex: number,
  room: number,
  position: number,
): TournamentState['absences'] {
  const own = scoreKey(roundIndex, room, position);
  const prefix = seatKeyPrefix(roundIndex, room, position);
  return withoutAbsences(absences, (key) => key === own || key.startsWith(prefix));
}
