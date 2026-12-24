import { useState } from 'react';
import { canCorrectRoom } from '../../domain/tournament/past-room-corrections';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';
import type { TournamentState } from '../../domain/tournament/types';
import { CorrectRoomButton } from './CorrectionMarks';
import { RoomCard } from './RoomCard';
import { RoomCorrection } from './RoomCorrection';
import { correctRoomLabel, uncorrectableText } from './correction-text';
import type { RoundRoomContext } from './room-card-context';

/** One room of a round: its card, with the ✎ that swaps it for the correction box while it is open (an admin, a past room). */
export function RoomCardSlot({
  state,
  roundIndex,
  roomIndex,
  context,
  rowsEditable,
  correctable,
  followKey,
  labels,
}: {
  state: TournamentState;
  roundIndex: number;
  roomIndex: number;
  context: RoundRoomContext;
  rowsEditable: boolean;
  /** The viewer is an admin of a started tournament: a room of a past round can be corrected. */
  correctable: boolean;
  followKey: string | null;
  labels: ReturnType<typeof bracketRoundLabels>;
}) {
  const [open, setOpen] = useState(false);
  const canCorrect = correctable && canCorrectRoom(state, roundIndex, roomIndex + 1);
  const card = (
    <RoomCard
      {...context}
      correctButton={
        canCorrect ? (
          <CorrectRoomButton
            label={correctRoomLabel(state, roundIndex, roomIndex, labels)}
            onOpen={() => setOpen(true)}
          />
        ) : undefined
      }
      followKey={followKey}
      labels={labels}
      roomIndex={roomIndex}
      roundIndex={roundIndex}
      rowsEditable={rowsEditable}
      state={state}
    />
  );
  // An open box outlives `canCorrect`: what was typed in it is not dropped without a word.
  if (!open) return card;
  return (
    <RoomCorrection
      blocked={canCorrect ? null : uncorrectableText(state, roundIndex, labels)}
      card={card}
      followKey={followKey}
      labels={labels}
      onClose={() => setOpen(false)}
      roomIndex={roomIndex}
      roundIndex={roundIndex}
      state={state}
    />
  );
}
