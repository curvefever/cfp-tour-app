import { answerPastRoomAbsence, clearPastRoomAbsence } from '../../domain/tournament/absence-answers';
import type { TournamentState } from '../../domain/tournament/types';
import { AbsenceBar } from './AbsenceBanners';
import { pastRoomAbsences } from './absence-banners';
import { TakeBackChip } from './TakeBackChip';

/**
 * The scores of 0 of a past room being corrected: the bar while some wait for an answer, and a chip for each answered
 * one whose ↺ asks again. Both write to the draft of the box.
 */
export function PastRoomAbsences({
  draft,
  roundIndex,
  room,
  setDraft,
}: {
  draft: TournamentState;
  roundIndex: number;
  room: number;
  setDraft: (updater: (current: TournamentState) => TournamentState) => void;
}) {
  const { row, answered } = pastRoomAbsences(draft, roundIndex, room);
  return (
    <>
      {row ? (
        <AbsenceBar
          onAnswer={(keys, answer) =>
            setDraft((current) => answerPastRoomAbsence(current, roundIndex, room, keys, answer))
          }
          row={row}
        />
      ) : null}
      {answered.length ? (
        <div className='flex flex-wrap gap-1.5'>
          {answered.map((chip) => (
            <TakeBackChip
              key={chip.key}
              onTakeBack={() =>
                setDraft((current) => clearPastRoomAbsence(current, roundIndex, room, chip.key))
              }
              text={chip.text}
            />
          ))}
        </div>
      ) : null}
    </>
  );
}
