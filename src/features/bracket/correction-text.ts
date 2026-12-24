import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import type { SentBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import { pointsByHandOf } from '../../domain/tournament/hand-points';
import { unitDisplay } from '../../domain/tournament/roster';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import { parseScoreKey } from '../../domain/tournament/scoring';
import { isFinished, seatOfPath } from '../sync/score-seats';
import { roomDiffers, roomValues } from './correction-draft';
import type { ScoreCorrection, TournamentState } from '../../domain/tournament/types';
import { questionLabel } from './absence-banners';
import { namesItsRooms, roomTitle } from '../tournament/components/room-title';
import { destinationLabel } from '../tournament/components/exit-text';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';

/** The texts of a past room's correction: the button, the open box, the mark's details and where its units were sent. */

type RoundLabels = ReturnType<typeof bracketRoundLabels>;

/** The ✎ button's label: "Correct Room B of Round 2", or "Correct Round 2" for a round of one room. */
export function correctRoomLabel(
  state: TournamentState,
  roundIndex: number,
  roomIndex: number,
  labels: RoundLabels,
): string {
  const round = state.rounds[roundIndex];
  const roundName = destinationLabel(roundIndex, labels);
  return namesItsRooms(round)
    ? `Correct ${roomTitle(round, roomIndex)} of ${roundName}`
    : `Correct ${roundName}`;
}

/** The corrections saved for one room, oldest first. */
export function correctionsOfRoom(
  state: TournamentState,
  roundIndex: number,
  room: number,
): ScoreCorrection[] {
  return (state.scoreCorrections ?? []).filter(
    (record) => record.round === roundIndex && record.room === room,
  );
}

/** "14 Dec, 18:05" in the viewer's time zone (or `timeZone`). */
function timeText(at: number, timeZone?: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  }).format(at);
}

/** One changed score: "P22 120 → 160", with the game ("P22 G2 …") and a no score as a dash. */
function changeText(
  state: TournamentState,
  record: ScoreCorrection,
  change: NonNullable<ScoreCorrection['changes']>[number],
): string {
  const seat = parseScoreKey(change.key);
  if (!seat) return change.key;
  const entries = (state.assignments[record.round] ?? []).filter((entry) => entry.room === record.room);
  const name = entries[seat.position]?.name;
  const unit = name === undefined ? `Seat ${seat.position + 1}` : unitDisplay(state, name).label;
  const game = seat.game === null ? '' : ` G${seat.game}`;
  return `${unit}${game} ${change.before ?? '–'} → ${change.after ?? '–'}`;
}

/** One answer of a 0: "P31 absent", or "P31 played → absent" when the room had an earlier answer. */
function answerText(
  state: TournamentState,
  record: ScoreCorrection,
  answer: NonNullable<ScoreCorrection['answers']>[number],
): string {
  const seat = parseScoreKey(answer.key);
  if (!seat) return answer.key;
  const entries = (state.assignments[record.round] ?? []).filter((entry) => entry.room === record.room);
  const unit = entries[seat.position]?.name;
  const who =
    unit === undefined
      ? `Seat ${seat.position + 1}`
      : questionLabel(state, {
          unit,
          roundIndex: record.round,
          ...(seat.memberIndex === null ? {} : { memberIndex: seat.memberIndex }),
          ...(seat.game === null ? {} : { game: seat.game }),
        });
  return answer.before === undefined
    ? `${who} ${answer.after ?? '–'}`
    : `${who} ${answer.before} → ${answer.after ?? '–'}`;
}

/** The details of one saved correction: "Corrected 14 Dec, 18:05: P22 120 → 160, P31 absent". */
export function correctionDetails(
  state: TournamentState,
  record: ScoreCorrection,
  timeZone?: string,
): string {
  const parts = [
    ...(record.changes ?? []).map((change) => changeText(state, record, change)),
    ...(record.answers ?? []).map((answer) => answerText(state, record, answer)),
  ];
  return `Corrected ${timeText(record.at, timeZone)}: ${parts.join(', ')}`;
}

/** "As sent before this correction: P07 to Round 3, P22 out.", or null when no unit's destination changed. */
export function wentOnLine(sent: SentBeforeCorrection[], state: TournamentState): string | null {
  if (sent.length === 0) return null;
  const parts = sent.map(({ unit, sentTo }) => {
    const label = unitDisplay(state, unit).label;
    return sentTo === null ? `${label} out` : `${label} to ${sentTo}`;
  });
  return `As sent before this correction: ${parts.join(', ')}.`;
}

/** "Team Rocket, Ana G2": whose box a score of the room is, with the game where there are several. */
function boxName(state: TournamentState, key: string): string {
  const seat = seatOfPath(state, `scores/${key}`);
  const { position, game, roundIndex } = parseScoreKey(key)!;
  const who = seat
    ? [unitDisplay(state, seat.unit).label, seat.member].filter(Boolean).join(', ')
    : `Seat ${position + 1}`;
  const several = (state.rounds[roundIndex]?.numGames ?? 1) > 1;
  return several && game !== null ? `${who} G${game}` : who;
}

/** A line per score the box would replace: stored differs from what the box opened on, and from what it shows. */
function replacedScores(
  [opened, stored, draft]: TournamentState[],
  roundIndex: number,
  room: number,
): string[] {
  const [before, now, mine] = [opened, stored, draft].map((state) => roomValues(state, roundIndex, room));
  const keys = Object.keys({ ...before.scores, ...now.scores, ...mine.scores });
  return keys
    .sort((first, second) => first.localeCompare(second, 'en', { numeric: true }))
    .filter((key) => before.scores[key] !== now.scores[key] && mine.scores[key] !== now.scores[key])
    .map((key) => {
      const [theirs, typed] = [now.scores[key] ?? 'no score', mine.scores[key] ?? 'no score'];
      return `${boxName(stored, key)} is now ${theirs}: Save replaces it with your ${typed}.`;
    });
}

/** The same for points by hand, seat by seat: a unit renamed meanwhile keeps its seat. */
function replacedHands(
  [opened, stored, draft]: TournamentState[],
  roundIndex: number,
  room: number,
): string[] {
  const names = (state: TournamentState) =>
    (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map((entry) => entry.name);
  const [openedNames, storedNames, draftNames] = [opened, stored, draft].map(names);
  const points = (state: TournamentState, name: string) =>
    pointsByHandOf(state, roundIndex, name)?.points ?? 'none';
  return storedNames.flatMap((name, seat) => {
    const before = pointsByHandOf(opened, roundIndex, openedNames[seat]);
    const now = pointsByHandOf(stored, roundIndex, name);
    const mine = pointsByHandOf(draft, roundIndex, draftNames[seat]);
    if (sameStoredValue(before, now) || sameStoredValue(mine, now)) return [];
    const label = unitDisplay(stored, name).label;
    return [
      `${label}'s points by hand are now ${points(stored, name)}: Save replaces them with your ${points(draft, draftNames[seat])}.`,
    ];
  });
}

/**
 * What the open box says when the room changed under it, or null while it has not: a line for each score or points by
 * hand that Save would put back over the newer one (none when Save replaces nothing).
 */
export function replacedByBox(
  opened: TournamentState,
  stored: TournamentState,
  draft: TournamentState,
  roundIndex: number,
  room: number,
): string[] | null {
  if (!roomDiffers(opened, stored, roundIndex, room)) return null;
  const states = [opened, stored, draft];
  return [...replacedScores(states, roundIndex, room), ...replacedHands(states, roundIndex, room)];
}

/** Why an open box can not be saved: its room is no longer one to correct. */
export function uncorrectableText(state: TournamentState, roundIndex: number, labels: RoundLabels): string {
  const round = destinationLabel(roundIndex, labels);
  const why = isFinished(state)
    ? 'the tournament is finished'
    : !state.started
      ? 'the tournament is back in draft'
      : isCurrentRound(state, roundIndex)
        ? `${round} is in play again`
        : `${round} is no longer a past round`;
  return `This room can't be corrected any more: ${why}. Your scores were not saved.`;
}
