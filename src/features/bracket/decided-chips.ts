import { absentSeats, answerOf, seatScoreKeys } from '../../domain/tournament/absences';
import { isTieResolved } from '../../domain/tournament/advancement';
import { type DecisionInPlay, decisionsInPlay } from '../../domain/tournament/decisions-in-play';
import { unitDisplay } from '../../domain/tournament/roster';
import { parseScoreKey } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { questionLabel } from './absence-banners';
import { roomLabelInPlay, tiedRoomName, tieHeading } from './tie-heading';

/** One decision of the Decided strip. */
export interface DecidedChip {
  /** The tie key, or the score key an answer is stored under. */
  key: string;
  /** What the chip reads: "Room A: Rex > Kai", "Room B: Mo absent". */
  text: string;
  /** What ↺ takes back: one decision, or every answer of a seat that made its unit absent from the room. */
  decisions: DecisionInPlay[];
}

function labelOf(state: TournamentState, names: readonly string[], separator: string): string {
  return names.map((name) => unitDisplay(state, name).label).join(separator);
}

/** The order a tie was decided in: the picks, then (a room tie decided but for its last unit) the unit left, or the shared units. */
export function tieOrderText(
  state: TournamentState,
  decision: Omit<Extract<DecisionInPlay, { kind: 'tie' }>, 'kind'>,
): string {
  const { key, tie, ranked, shared } = decision;
  const parts: string[] = [];
  if (ranked.length) parts.push(labelOf(state, ranked, ' > '));
  if (shared.length) parts.push(`${labelOf(state, shared, ' = ')} shared`);
  if (!isTieResolved(key, tie, state)) return `${parts.join(' > ')} …`;
  const left =
    'score' in tie ? tie.players.filter((player) => ![...ranked, ...shared].includes(player.name)) : [];
  if (left.length)
    parts.push(
      labelOf(
        state,
        left.map((player) => player.name),
        ' > ',
      ),
    );
  return parts.join(' > ');
}

function chipOf(state: TournamentState, decision: DecisionInPlay): DecidedChip {
  if (decision.kind === 'absence') {
    const who = questionLabel(state, { ...decision, game: parseScoreKey(decision.key)?.game ?? undefined });
    return {
      key: decision.key,
      text: `${roomLabelInPlay(state, decision.roundIndex, decision.room)}: ${who} ${decision.answer}`,
      decisions: [decision],
    };
  }
  const { key, tie } = decision;
  const where = 'score' in tie ? tiedRoomName(state, key, tie.rm) : tieHeading(state, key, tie);
  return { key, text: `${where}: ${tieOrderText(state, decision)}`, decisions: [decision] };
}

type AbsenceDecision = Extract<DecisionInPlay, { kind: 'absence' }>;

/** The seat an answer belongs to, as one key: the round, the room and the unit. */
const seatOfAnswer = (decision: AbsenceDecision) =>
  `${decision.roundIndex}:${decision.room}:${decision.unit}`;

/** The seat's "absent" answers that the strip does not list (a Best of room asks fewer games once a walkover decides it). */
function unlistedAnswers(
  state: TournamentState,
  seat: AbsenceDecision[],
  position: number,
): AbsenceDecision[] {
  const [first] = seat;
  const { roundIndex, room, unit } = first;
  const listed = new Set(seat.map((decision) => decision.key));
  return seatScoreKeys(state, roundIndex, room, position)
    .filter((key) => !listed.has(key) && answerOf(state, key) === 'absent')
    .map((key) => ({ kind: 'absence', key, answer: 'absent', roundIndex, room, unit }));
}

/**
 * One chip for a seat whose unit is absent from its room, whatever the number of its answers listed (a team's members
 * and games), so that one team does not fill the strip: "Room C: Red absent". Its ↺ takes back every "absent" answer of
 * the seat, asked or not. A seat absent in part keeps its separate chips.
 */
function groupedChip(state: TournamentState, seat: AbsenceDecision[], position: number): DecidedChip {
  const [first] = seat;
  const room = roomLabelInPlay(state, first.roundIndex, first.room);
  return {
    key: seat.map((decision) => decision.key).join('+'),
    text: `${room}: ${unitDisplay(state, first.unit).label} absent`,
    decisions: [...seat, ...unlistedAnswers(state, seat, position)],
  };
}

/** The chips of the Decided strip: one per decision of the rounds in play, ties first. */
export function decidedChips(state: TournamentState): DecidedChip[] {
  const decisions = decisionsInPlay(state);
  const seats = new Map<string, AbsenceDecision[]>();
  for (const decision of decisions) {
    if (decision.kind === 'absence' && decision.answer === 'absent') {
      seats.set(seatOfAnswer(decision), [...(seats.get(seatOfAnswer(decision)) ?? []), decision]);
    }
  }
  const grouped = new Map<AbsenceDecision[], number>();
  for (const seat of seats.values()) {
    const [first] = seat;
    const whole = absentSeats(state, first.roundIndex, first.room).find((entry) => entry.unit === first.unit);
    if (whole) grouped.set(seat, whole.position);
  }
  const placed = new Set<AbsenceDecision[]>();
  return decisions.flatMap((decision): DecidedChip[] => {
    const seat = decision.kind === 'absence' ? seats.get(seatOfAnswer(decision)) : undefined;
    if (!seat || !grouped.has(seat)) return [chipOf(state, decision)];
    if (placed.has(seat)) return [];
    placed.add(seat);
    return [groupedChip(state, seat, grouped.get(seat) ?? 0)];
  });
}
