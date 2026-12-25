import {
  type AbsenceQuestion,
  oneScoreZeroCountsAsPlayed,
  type RoomAbsenceQuestions,
  zeroScoresInPlay,
  zeroScoresOfRoom,
} from '../../domain/tournament/absences';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomLetter } from '../../domain/tournament/room-letter';
import { withRoomName } from '../tournament/components/room-title';
import { teamMembersInRound } from '../../domain/tournament/member-history';
import { unitDisplay } from '../../domain/tournament/roster';
import type { AbsenceAnswer, TournamentState } from '../../domain/tournament/types';

/** A button of the bar: answers every key in `keys` with `answer`. */
interface AbsenceBannerButton {
  label: string;
  keys: string[];
  answer: AbsenceAnswer;
}

/** One room's bar: the heading, the line under it, and the buttons. */
export interface AbsenceBannerRow {
  key: string;
  /** Danger when an unanswered 0 blocks Next Round, warning in One score per team where it counts as played. */
  tone: 'danger' | 'warning';
  heading: string;
  detail: string;
  buttons: AbsenceBannerButton[];
}

/** Who a score key belongs to as the bar names it: "Carol", "Alice (Red)", with " · game 2" in a multi-game round. */
export function questionLabel(
  state: TournamentState,
  question: Pick<AbsenceQuestion, 'unit' | 'memberIndex' | 'roundIndex' | 'game'>,
): string {
  const unit = unitDisplay(state, question.unit).label;
  const member =
    question.memberIndex === undefined
      ? null
      : teamMembersInRound(state, question.unit, question.roundIndex)[question.memberIndex]?.name;
  const who = member ? `${member} (${unit})` : unit;
  return question.game === undefined ? who : `${who} · game ${question.game}`;
}

const ONE_SCORE_NOTE = 'counted as played unless marked';

function shortcutLabel(count: number, answer: AbsenceAnswer): string {
  return count === 2 ? `Both ${answer}` : `All ${count} ${answer}`;
}

/** One absent button per unit still to answer, then the two shortcuts; a lone unit gets absent and played. */
function buttonsOf(pending: Array<{ key: string; label: string }>): AbsenceBannerButton[] {
  if (pending.length === 1) {
    const [only] = pending;
    return [
      { label: `${only.label} absent`, keys: [only.key], answer: 'absent' },
      { label: `${only.label} played`, keys: [only.key], answer: 'played' },
    ];
  }
  const keys = pending.map((question) => question.key);
  return [
    ...pending.map((question) => ({
      label: `${question.label} absent`,
      keys: [question.key],
      answer: 'absent' as const,
    })),
    { label: shortcutLabel(pending.length, 'absent'), keys, answer: 'absent' },
    { label: shortcutLabel(pending.length, 'played'), keys, answer: 'played' },
  ];
}

function namesOf(list: Array<{ label: string }>): string {
  return list.map((question) => question.label).join(', ');
}

/** One room's bar, or none when every 0 of it is answered. `inBox`: the bar of a past room's box, which names no room and lists no answers (the chips do). */
function roomBannerRow(
  state: TournamentState,
  roomQuestions: RoomAbsenceQuestions,
  inBox: boolean,
): AbsenceBannerRow[] {
  const countedAsPlayed = oneScoreZeroCountsAsPlayed(state);
  const named = roomQuestions.questions.map((question) => ({
    key: question.key,
    label: questionLabel(state, question),
    answer: state.absences[question.key],
  }));
  const pending = named.filter((question) => !question.answer);
  if (!pending.length) return [];
  const answered = named.length > pending.length;
  const count = `${pending.length} ${answered ? 'left' : 'at 0'}`;
  const given = (answer: AbsenceAnswer, title: string) => {
    const list = named.filter((question) => question.answer === answer);
    return list.length ? [`${title}: ${namesOf(list)}`] : [];
  };
  let detail = `${namesOf(pending)} scored 0 — pick who was absent; the others played`;
  if (inBox) detail = `${namesOf(pending)} scored 0: absent or played?`;
  else if (answered)
    detail = [
      ...given('absent', 'Absent'),
      ...given('played', 'Played'),
      `still to answer: ${namesOf(pending)}`,
    ].join(' — ');
  const roomName = withRoomName(
    bracketRoundLabels(state)[roomQuestions.roundIndex]?.label ?? '',
    state.rounds[roomQuestions.roundIndex],
    `Room ${roomLetter(roomQuestions.room)}`,
  );
  return [
    {
      key: `${roomQuestions.roundIndex}-${roomQuestions.room}`,
      tone: countedAsPlayed ? 'warning' : 'danger',
      heading: inBox ? `⚠ Score of 0 (${count})` : `⚠ Score of 0 — ${roomName} (${count})`,
      detail: countedAsPlayed ? `${detail} — ${ONE_SCORE_NOTE}` : detail,
      buttons: buttonsOf(pending),
    },
  ];
}

/**
 * The bars for the scores of 0 in the column in play that still have an unanswered question, one per room, in the
 * same place and pattern as the tie banners. Each names its round by the name the Bracket shows (a double elimination
 * numbers its rounds by column). Once some of a room's 0s are answered the heading counts what is left and the line lists the answers.
 */
export function absenceBannerRows(state: TournamentState): AbsenceBannerRow[] {
  return zeroScoresInPlay(state).flatMap((room) => roomBannerRow(state, room, false));
}

/** An answered 0 of a past room: its chip reads "P31 absent" and its ↺ asks again. */
export interface AnsweredZero {
  key: string;
  text: string;
}

/** What a past room's box shows about its scores of 0: the bar while some wait, and a chip for each answered one. */
export interface PastRoomAbsences {
  row: AbsenceBannerRow | null;
  answered: AnsweredZero[];
}

export function pastRoomAbsences(state: TournamentState, roundIndex: number, room: number): PastRoomAbsences {
  const questions = zeroScoresOfRoom(state, roundIndex, room);
  return {
    row: roomBannerRow(state, { roundIndex, room, questions }, true)[0] ?? null,
    answered: questions.flatMap((question) => {
      const answer = state.absences[question.key];
      return answer ? [{ key: question.key, text: `${questionLabel(state, question)} ${answer}` }] : [];
    }),
  };
}
