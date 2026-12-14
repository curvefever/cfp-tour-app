import type { TournamentState } from '../../domain/tournament/types';
import { cn } from '../../components/ui';
import { PopupIcon } from './PopupIcon';
import { correctionDetails, correctionsOfRoom } from './correction-text';

/** The ✎ button that opens a past room's correction box. */
export function CorrectRoomButton({ label, onOpen }: { label: string; onOpen: () => void }) {
  return (
    <button
      aria-label={label}
      className='flex size-7 cursor-pointer items-center justify-center rounded-xs text-base hover:bg-current/15 focus-visible:outline-2 focus-visible:outline-current max-[700px]:-m-2 max-[700px]:size-11'
      onClick={onOpen}
      title={label}
      type='button'
    >
      ✎
    </button>
  );
}

/** "✎ corrected" in the header of a room whose scores were corrected, with each correction's details in a pop-up. */
export function CorrectedMark({
  state,
  roundIndex,
  room,
}: {
  state: TournamentState;
  roundIndex: number;
  room: number;
}) {
  const records = correctionsOfRoom(state, roundIndex, room);
  if (records.length === 0) return null;
  return (
    <PopupIcon
      buttonClassName='h-6 rounded-xs bg-current/15 px-1.5 text-[11px] leading-none font-extrabold whitespace-nowrap max-[700px]:-my-2.5 max-[700px]:h-11'
      icon='✎ corrected'
      label='Details of the corrections made to this room'
    >
      {(touch) =>
        records.map((record) => (
          <p className={cn('m-0', touch && 'pr-8')} key={record.at}>
            {correctionDetails(state, record)}
          </p>
        ))
      }
    </PopupIcon>
  );
}
