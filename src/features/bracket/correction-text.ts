import type { SentBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import { unitDisplay } from '../../domain/tournament/roster';
import { parseScoreKey } from '../../domain/tournament/scoring';
import type { ScoreCorrection, TournamentState } from '../../domain/tournament/types';
import { namesItsRooms, roomTitle } from '../tournament/components/room-title';
import { destinationLabel } from '../tournament/components/exit-text';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';

/** The texts of a corrected past room: the button, the mark's details and the line of where its units were sent. */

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
  change: ScoreCorrection['changes'][number],
): string {
  const seat = parseScoreKey(change.key);
  if (!seat) return change.key;
  const entries = (state.assignments[record.round] ?? []).filter((entry) => entry.room === record.room);
  const name = entries[seat.position]?.name;
  const unit = name === undefined ? `Seat ${seat.position + 1}` : unitDisplay(state, name).label;
  const game = seat.game === null ? '' : ` G${seat.game}`;
  return `${unit}${game} ${change.before ?? '–'} → ${change.after ?? '–'}`;
}

/** The details of one saved correction: "Corrected 14 Dec, 18:05: P22 120 → 160, P07 80 → 90". */
export function correctionDetails(
  state: TournamentState,
  record: ScoreCorrection,
  timeZone?: string,
): string {
  const changes = record.changes.map((change) => changeText(state, record, change)).join(', ');
  return `Corrected ${timeText(record.at, timeZone)}: ${changes}`;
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
