import { answerPastRoomAbsence, clearPastRoomAbsence } from '../../domain/tournament/absence-answers';
import type { TournamentState } from '../../domain/tournament/types';
import { AbsenceBar } from './AbsenceBanners';
import { pastRoomAbsences } from './absence-banners';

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
            <span
              className='inline-flex items-center gap-1 rounded-xs bg-cfp-game-fold py-0.5 pr-0.5 pl-2 text-xs text-foreground'
              key={chip.key}
            >
              {chip.text}
              <button
                aria-label={`Change ${chip.text}`}
                className='inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted hover:bg-surface-low hover:text-foreground max-[700px]:size-8'
                title='Change: ask again'
                onClick={() =>
                  setDraft((current) => clearPastRoomAbsence(current, roundIndex, room, chip.key))
                }
                type='button'
              >
                ↺
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </>
  );
}
