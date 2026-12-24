import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { isTieResolved } from '../../domain/tournament/advancement';
import type { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomAwaitsAbsenceAnswer } from '../../domain/tournament/absences';
import type { PastRoomTieDecision } from '../../domain/tournament/past-room-corrections';
import { isPoolingRound } from '../../domain/tournament/pooling';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { unitDisplay } from '../../domain/tournament/roster';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import { heldTieDecision, roomKeyPrefix } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Alert, Button, ButtonRow } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { roomRows } from '../../domain/tournament/room-rows';
import { RoomCard } from './RoomCard';
import { ScoreDraftProvider } from './ScoreDraftContext';
import { correctionSave, draftOf, handedOver, roomDiffers, type DraftEdit } from './correction-draft';
import { correctRoomLabel, HANDED_OVER_TEXT, replacedByBox } from './correction-text';
import { PastRoomAbsences } from './PastRoomAbsences';
import { roundRoomContext } from './room-card-context';

/** The ties of the room that the draft leaves undecided, by key. */
function openRoomTies(draft: TournamentState, roundIndex: number, room: number) {
  const round = draft.rounds[roundIndex];
  if (!isPoolingRound(round)) return [];
  const prefix = roomKeyPrefix(roundIndex, room);
  return Object.entries(detectTieBreaks(roundIndex, round, draft)).filter(
    ([key, tie]) => key.startsWith(prefix) && !isTieResolved(key, tie, draft),
  );
}

/**
 * The tournament the box shows: the newest, until a box of the room changes hands. From then on it is, for good, the
 * last one that had the same holders, so that what was typed stays beside the name it was typed for.
 */
function useSameHolders(newest: TournamentState, roundIndex: number, room: number) {
  const [opened] = useState(newest);
  const [held, setHeld] = useState({ state: newest, changed: false });
  if (!held.changed && held.state !== newest) {
    const changed = handedOver(opened, newest, roundIndex, room);
    setHeld(changed ? { ...held, changed } : { state: newest, changed });
  }
  return { opened, state: held.changed ? held.state : newest, changed: held.changed };
}

/**
 * A past room opened for correction: its card on a draft of the state, whose boxes write to the draft until Save keeps
 * them (`correctPastRoom`) or Cancel drops them. A tie the typed scores leave in a pooling room is decided here too.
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
  const [decisions, setDecisions] = useState<Record<string, PastRoomTieDecision>>({});
  const [message, setMessage] = useState('');
  // The rows keep the order they had when the box opened: places and points follow the typed scores, the rows do not move.
  const [rowOrder] = useState(() => roomRows(state, roundIndex, room).rows.map((row) => row.position));
  // A tie at 0 only holds units that played: it is shown once no 0 waits for its answer.
  const ties = roomAwaitsAbsenceAnswer(draft, roundIndex, room) ? [] : openRoomTies(draft, roundIndex, room);

  const replaced = blocked ? null : replacedByBox(opened, state, draft, roundIndex, room);
  const closes = blocked !== null && !typing && !roomDiffers(state, draft, roundIndex, room);
  useLayoutEffect(() => {
    if (closes) onClose();
  }, [closes, onClose]);

  function decide(key: string, change: (decision: PastRoomTieDecision) => PastRoomTieDecision) {
    setDecisions((current) => ({ ...current, [key]: change(current[key] ?? { key, picks: [] }) }));
  }
  function pick(key: string, name: string) {
    setDraft((current) => resolveTournamentTie(current, key, name));
    decide(key, (decision) => ({ ...decision, picks: [...decision.picks, name] }));
  }
  function share(key: string, names: string[]) {
    setDraft((current) => shareTiedPoints(current, key, names));
    decide(key, (decision) => ({ ...decision, share: names }));
  }
  function save() {
    const correction = correctionSave({ roundIndex, room, edits, decisions }, Date.now());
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
      {ties.map(([key, tie]) => {
        const ranked = heldTieDecision(draft, key, tie).ranked;
        const remaining = tie.players.filter((player) => !ranked.includes(player.name));
        return (
          <div className='rounded-xs bg-danger/12 px-3 py-2.5 outline-2 outline-danger/55' key={key}>
            <div className='text-[13px] text-cfp-text-soft'>
              Tied on {tie.score}:{' '}
              {tie.players.map((player) => unitDisplay(draft, player.name).label).join(', ')} — pick who ranks
              next, or share points
            </div>
            <ButtonRow className='mt-2'>
              {remaining.map((player) => (
                <Button key={player.name} onClick={() => pick(key, player.name)} size='sm' variant='warning'>
                  {unitDisplay(draft, player.name).label} ranks next
                </Button>
              ))}
              <Button
                onClick={() =>
                  share(
                    key,
                    remaining.map((player) => player.name),
                  )
                }
                size='sm'
              >
                Share points
              </Button>
            </ButtonRow>
          </div>
        );
      })}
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
