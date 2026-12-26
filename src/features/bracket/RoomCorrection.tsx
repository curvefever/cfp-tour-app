import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';
import type { TournamentState } from '../../domain/tournament/types';
import { Alert, Button, ButtonRow } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { roomRows } from '../../domain/tournament/room-rows';
import { RoomCard } from './RoomCard';
import { ScoreDraftProvider } from './ScoreDraftContext';
import { correctionSave, draftOf, handedOver, roomDiffers, type DraftEdit } from './correction-draft';
import { correctRoomLabel, HANDED_OVER_TEXT, replacedByBox } from './correction-text';
import { PastRoomAbsences } from './PastRoomAbsences';
import { PastRoomTies } from './PastRoomTies';
import { roundRoomContext } from './room-card-context';

/**
 * The tournament the box shows: the newest, until a box of the room changes hands. From then on it is, for good, the
 * last one that had the same holders, so that what was typed stays beside the name it was typed for.
 */
function useSameHolders(newest: TournamentState, roundIndex: number, room: number) {
  const [opened] = useState(newest);
  const [held, setHeld] = useState({ state: newest, changed: false });
  if (!held.changed && held.state !== newest) {
    const changed = handedOver(held.state, newest, roundIndex, room);
    setHeld(changed ? { ...held, changed } : { state: newest, changed });
  }
  return { opened, state: held.changed ? held.state : newest, changed: held.changed };
}

/**
 * A past room opened for correction: its card on a draft of the state, whose boxes write to the draft until Save keeps
 * them (`correctPastRoom`) or Cancel drops them. The ties of a pooling room are decided here too (`PastRoomTies`).
 * The draft is the tournament as it is now with what was done in the box, so it follows other admins' changes. When the
 * room can no longer be corrected (`closed` says why), or another player or member holds one of its boxes, a box with
 * something typed stays readable, any other closes.
 */
export function RoomCorrection({
  state: newest,
  roundIndex,
  roomIndex,
  followKey,
  labels,
  closed,
  card,
  onClose,
}: {
  state: TournamentState;
  roundIndex: number;
  roomIndex: number;
  followKey: string | null;
  labels: ReturnType<typeof bracketRoundLabels>;
  /** Why the room can no longer be corrected; null while it can. */
  closed: string | null;
  /** The room's card, shown in place of the box in the spectator view. */
  card: ReactNode;
  onClose: () => void;
}) {
  const app = useTournamentApp();
  const room = roomIndex + 1;
  const { opened, state, changed } = useSameHolders(newest, roundIndex, room);
  const blocked = closed ?? (changed ? HANDED_OVER_TEXT : null);
  // What was done in the box, not a copy of the state: a seat not touched here always shows what is stored.
  const [edits, setEdits] = useState<DraftEdit[]>([]);
  const draft = useMemo(() => draftOf(state, edits), [state, edits]);
  const setDraft = (edit: DraftEdit) => setEdits((current) => [...current, edit]);
  // A score box hands over its value when it is left: until then what is typed is nowhere but in the box.
  const [typing, setTyping] = useState(false);
  const [message, setMessage] = useState('');
  // The rows keep the order they had when the box opened: places and points follow the typed scores, the rows do not move.
  const [rowOrder] = useState(() => roomRows(state, roundIndex, room).rows.map((row) => row.position));

  const replaced = blocked ? null : replacedByBox(opened, state, draft, roundIndex, room);
  const closes = blocked !== null && !typing && !roomDiffers(state, draft, roundIndex, room);
  useLayoutEffect(() => {
    if (closes) onClose();
  }, [closes, onClose]);

  function save() {
    const correction = correctionSave({ roundIndex, room, edits }, Date.now());
    const result = correction.run(app.state);
    if (result.status === 'refused') {
      setMessage(result.message);
      return;
    }
    app.updateState(correction.redo);
    onClose();
  }

  if (!app.unlocked || app.isViewer) return card;
  if (closes) return null;
  return (
    <div className='flex flex-col gap-2' onBlur={() => setTyping(false)} onChange={() => setTyping(true)}>
      <div className='text-sm font-bold text-muted'>
        {correctRoomLabel(state, roundIndex, roomIndex, labels)}
      </div>
      <ScoreDraftProvider value={setDraft}>
        <RoomCard
          {...roundRoomContext(draft, roundIndex, { fromSent: false })}
          followKey={followKey}
          labels={labels}
          plain
          rowOrder={rowOrder}
          roomIndex={roomIndex}
          roundIndex={roundIndex}
          rowsEditable
          state={draft}
        />
      </ScoreDraftProvider>
      <PastRoomAbsences draft={draft} room={room} roundIndex={roundIndex} setDraft={setDraft} />
      <PastRoomTies draft={draft} room={room} roundIndex={roundIndex} setDraft={setDraft} />
      {message ? <Alert tone='danger'>{message}</Alert> : null}
      {replaced ? (
        <Alert tone='warning'>
          <p>Another admin corrected this room meanwhile.</p>
          {replaced.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </Alert>
      ) : null}
      {blocked ? <Alert tone='danger'>{blocked}</Alert> : null}
      <ButtonRow className='mt-0'>
        <Button disabled={blocked !== null} onClick={save} variant='success'>
          Save
        </Button>
        <Button onClick={onClose}>Cancel</Button>
      </ButtonRow>
    </div>
  );
}
