/**
 * A unit marked back from an absence after the round it is in was drawn (`absenceVersion` 3). Nobody is re-drawn: only
 * the returning unit may move, to the room expected to have the fewest players (the likely absentees still counted
 * as missing, the unit itself taken out of its room first). A room with a score, or one that the move would take over the
 * round's largest room or under its smallest, is not used; when nothing is better the unit stays, now counted as present.
 * Players already told their room are not moved for one player. Rooms of 2 (head to head) never lose a unit, so they keep
 * today's draw.
 */
import { clickConfirmation, clickTeamConfirmation } from './confirmations';
import { declaredRoundOfUnit } from './declared-absences';
import { roomLetter } from './room-letter';
import { lineupMoveCandidates, moveUnitToRoom, roomHasScore, type LineupEditResult } from './lineup-edit';
import {
  moveReturningUnitToMatch,
  noMatchFreeNotice,
  returnQuestion,
  returningMoveOf,
} from './returning-match';
import { pairsAbsenteesInRound } from './wave-draw';
import {
  absenceMarks,
  holdsAbsentBye,
  likelyAbsentInRound,
  likelyAbsentees,
  unitsOfPlayer,
} from './likely-absentees';
import { buildTeamMap, unitDisplay } from './roster';
import { roundInPlayOf } from './round-columns';
import { playersOfUnit } from './unit-seat';
import { roomChoiceCost } from './wave-fill';
import type { TournamentState } from './types';

/** `moved` to another room, `stays` in its room (nothing better, or nowhere to go), `scored` its room has scores, `undrawn` it has no room yet. */
type SeatOutcome = 'moved' | 'stays' | 'scored' | 'undrawn';

export interface SeatResult {
  state: TournamentState;
  outcome: SeatOutcome;
  /** The room the unit is in now (null: undrawn). */
  room: number | null;
}

/** The unit of the player seated in a room of the column in play, with the round and room. */
function seatOf(
  state: TournamentState,
  playerName: string,
): { unit: string; roundIndex: number; room: number } | null {
  for (const unit of unitsOfPlayer(state, playerName)) {
    const roundIndex = roundInPlayOf(state, unit);
    const entry = (state.assignments[roundIndex] ?? []).find((candidate) => candidate.name === unit);
    if (entry && entry.room !== null) return { unit, roundIndex, room: entry.room };
  }
  return null;
}

/** Of the rooms the unit may be in, the one the usual draw measures prefer: the fewest repeat pairs, its own room first on a tie. */
function bestOf(
  state: TournamentState,
  roundIndex: number,
  unit: string,
  own: number,
  rooms: number[],
): number {
  if (rooms.includes(own)) return own;
  const entries = state.assignments[roundIndex] ?? [];
  const weights = {
    roomHistory: state.roomHistory,
    targetRoundIndex: roundIndex,
    diversityWeight: 1,
    balanceWeight: 0,
  };
  const inRoom = new Map(
    rooms.map((room) => [
      room,
      entries.filter((entry) => entry.room === room && entry.name !== unit).map((entry) => entry.name),
    ]),
  );
  const costs = rooms.map((room) =>
    roomChoiceCost({ name: unit, tierRank: 0 }, room, inRoom, new Map(), 0, weights),
  );
  return rooms[costs.indexOf(Math.min(...costs))];
}

/**
 * Places the returning player's unit (a player, or the player's team) as above. Call it after `markBack`, so the unit is
 * no longer counted among the likely absentees. The same state comes back unless the unit moves.
 */
export function seatReturningUnit(state: TournamentState, playerName: string): SeatResult {
  const seat = seatOf(state, playerName);
  if (!seat) return { state, outcome: 'undrawn', room: null };
  const { unit, roundIndex, room: own } = seat;
  const stays = (outcome: SeatOutcome = 'stays'): SeatResult => ({ state, outcome, room: own });
  if (roomHasScore(state, roundIndex, own)) return stays('scored');

  const likely = likelyAbsentees(state, roundIndex);
  const entries = state.assignments[roundIndex] ?? [];
  const expected = (room: number) =>
    entries.filter((entry) => entry.room === room && entry.name !== unit && !likely.has(entry.name)).length;
  const eligible = lineupMoveCandidates(state, roundIndex, unit);
  const fewest = Math.min(...eligible.map(expected));
  const target = bestOf(
    state,
    roundIndex,
    unit,
    own,
    eligible.filter((room) => expected(room) === fewest),
  );
  if (target === own) return stays();
  const moved = moveUnitToRoom(state, roundIndex, unit, target);
  return moved.ok ? { state: moved.state, outcome: 'moved', room: target } : stays();
}

/**
 * The unit stays in a room it shares with another likely absentee (`absenceVersion` 4): a question when a real match is
 * free (never moved alone), the "no real match is free" notice otherwise; null when it does not apply.
 */
function sharedRoomAnswer(
  result: SeatResult,
  marked: TournamentState,
  seat: { unit: string; roundIndex: number; room: number },
): { notice: string | null; question?: ReturnQuestion } | null {
  if (result.outcome !== 'stays') return null;
  const move = returningMoveOf(marked, seat.roundIndex, seat.unit);
  if (move)
    return {
      notice: null,
      question: { unit: seat.unit, roundIndex: seat.roundIndex, ...returnQuestion(marked, move) },
    };
  const round = marked.rounds[seat.roundIndex];
  if (!round || !pairsAbsenteesInRound(marked, round, seat.roundIndex)) return null;
  const partner = (marked.assignments[seat.roundIndex] ?? []).find(
    (entry) => entry.room === seat.room && entry.name !== seat.unit,
  );
  const stillAbsent = likelyAbsentInRound(marked, seat.roundIndex, seat.room);
  if (!partner || !stillAbsent.has(partner.name) || roomHasScore(marked, seat.roundIndex, seat.room))
    return null;
  return { notice: noMatchFreeNotice(marked, seat.unit, seat.room, partner.name) };
}

/** A question for the organiser (`returning-match.ts`): the text to ask, the words after a "no", and the unit to move. */
export interface ReturnQuestion {
  unit: string;
  roundIndex: number;
  question: string;
  declined: string;
}

/**
 * The domain function behind a "yes": the returning player's unit takes a real match (`returningMoveOf`), two seats
 * trading places. A refusal says why, as the line-up tools do (a room got a score since the question was asked).
 */
export function moveReturningUnit(state: TournamentState, playerName: string): LineupEditResult {
  const seat = seatOf(state, playerName);
  if (!seat) return { ok: false, error: 'That unit has no room in the round in play.' };
  return moveReturningUnitToMatch(state, seat.roundIndex, seat.unit);
}

/** What the organiser is told after the click: where the returning unit is now; null before the draw (the toggle turning ✓ is the feedback). */
function returnNotice(state: TournamentState, unit: string, { outcome, room }: SeatResult): string | null {
  if (outcome === 'undrawn' || room === null) return null;
  const label = unitDisplay(state, unit).label;
  const where = `Room ${roomLetter(room)}`;
  if (outcome === 'moved') return `${label} is back: moved to ${where}.`;
  if (outcome === 'scored') return `${label} is back. ${where} already has scores, so ${label} stays there.`;
  return `${label} is back and stays in ${where}.`;
}

/** What a click leads to besides the new state: the notice to show, and a question about a returning unit's match. */
interface ClickResult {
  state: TournamentState;
  notice: string | null;
  question?: ReturnQuestion;
}

/**
 * A click on a name's toggle: what `clickConfirmation` does, and, when it marks a unit back after the round it is in
 * was drawn, the unit's seat and the notice to show. The notice is null for every other click.
 */
export function clickConfirmationAndSeat(state: TournamentState, name: string): ClickResult {
  return seatAfterClick(state, clickConfirmation(state, name), name);
}

/** The same for a click on a team's box (`clickTeamConfirmation`); `teamId` is the team's unit. */
export function clickTeamConfirmationAndSeat(state: TournamentState, teamId: string): ClickResult {
  const [first] = unitMembers(state, teamId);
  const clicked = clickTeamConfirmation(state, teamId);
  return first === undefined ? { state: clicked, notice: null } : seatAfterClick(state, clicked, first);
}

/** The player names of a unit. */
function unitMembers(state: TournamentState, unit: string): string[] {
  return playersOfUnit(buildTeamMap(state), unit);
}

/** The seat and the notice that follow a click that took `state` to `clicked`, for the player `name`. */
function seatAfterClick(state: TournamentState, clicked: TournamentState, name: string): ClickResult {
  const absentSince = absenceMarks(state).absent.get(name);
  const heldByeBefore = holdsAbsentBye(state, name);
  // A bye taken while likely absent is a normal bye once the unit is back and the round is not sent on.
  if (heldByeBefore && !holdsAbsentBye(clicked, name)) {
    return {
      state: clicked,
      notice: `${unitDisplay(clicked, name).label} is back: the bye now counts as a normal bye.`,
    };
  }
  const seat = absentSince === undefined ? null : seatOf(clicked, name);
  // The round a real absence was in is not a draw the unit could have been moved in; a declaration counts from its own round, so the draw of that round is one.
  const declared = seat !== null && declaredRoundOfUnit(state, seat.unit) === absentSince;
  if (!seat || absentSince === undefined || seat.roundIndex <= absentSince - (declared ? 1 : 0))
    return { state: clicked, notice: null };
  const result = seatReturningUnit(clicked, name);
  const shared = sharedRoomAnswer(result, clicked, seat);
  if (shared) return { state: result.state, ...shared };
  return { state: result.state, notice: returnNotice(result.state, seat.unit, result) };
}
