import { roomAwaitsAbsenceAnswer } from '../../domain/tournament/absences';
import { isTieResolved } from '../../domain/tournament/advancement';
import { isPoolingRound } from '../../domain/tournament/pooling';
import { detectTieBreaks, type RoomTieCluster } from '../../domain/tournament/room-ties';
import { unitDisplay } from '../../domain/tournament/roster';
import { setRoomTieDecision } from '../../domain/tournament/score-edits';
import { heldTieDecision, roomKeyPrefix, type TieDecision } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { Button, ButtonRow } from '../../components/ui';
import { whileTied, type DraftEdit } from './correction-draft';
import { tieOrderText } from './decided-chips';
import { TakeBackChip } from './TakeBackChip';

/** The ties of a pooling room. None while a 0 waits for its answer: a tie at 0 only holds units that played. */
function roomTies(draft: TournamentState, roundIndex: number, room: number) {
  const round = draft.rounds[roundIndex];
  if (!isPoolingRound(round) || roomAwaitsAbsenceAnswer(draft, roundIndex, room)) return [];
  const prefix = roomKeyPrefix(roundIndex, room);
  return Object.entries(detectTieBreaks(roundIndex, round, draft)).filter(([key]) => key.startsWith(prefix));
}

function OpenTie({
  draft,
  tie,
  ranked,
  decide,
}: {
  draft: TournamentState;
  tie: RoomTieCluster;
  ranked: string[];
  decide: (decision: TieDecision) => void;
}) {
  const remaining = tie.players.map(({ name }) => name).filter((name) => !ranked.includes(name));
  const label = (name: string) => unitDisplay(draft, name).label;
  return (
    <div className='rounded-xs bg-danger/12 px-3 py-2.5 outline-2 outline-danger/55'>
      <div className='text-[13px] text-cfp-text-soft'>
        Tied on {tie.score}: {tie.players.map(({ name }) => label(name)).join(', ')} — pick who ranks next, or
        share points
      </div>
      <ButtonRow className='mt-2'>
        {remaining.map((name) => (
          <Button
            key={name}
            onClick={() => decide({ ranked: [...ranked, name], shared: [] })}
            size='sm'
            variant='warning'
          >
            {label(name)} ranks next
          </Button>
        ))}
        <Button onClick={() => decide({ ranked, shared: remaining })} size='sm'>
          Share points
        </Button>
      </ButtonRow>
    </div>
  );
}

/**
 * The ties of a past pooling room being corrected: the tie card while one is open, and a chip for each decision whose ↺
 * asks the tie again. Each writes the tie's whole decision to the draft of the box, so what the box shows is what Save
 * stores, whatever was decided on it meanwhile.
 */
export function PastRoomTies({
  draft,
  roundIndex,
  room,
  setDraft,
}: {
  draft: TournamentState;
  roundIndex: number;
  room: number;
  setDraft: (edit: DraftEdit) => void;
}) {
  return roomTies(draft, roundIndex, room).map(([key, tie]) => {
    const { ranked, shared } = heldTieDecision(draft, key, tie);
    const tied = tie.players.map(({ name }) => name);
    const decide = (decision: TieDecision) =>
      setDraft(whileTied(roundIndex, key, tied, (current) => setRoomTieDecision(current, key, decision)));
    return (
      <div className='contents' key={key}>
        {isTieResolved(key, tie, draft) ? null : (
          <OpenTie decide={decide} draft={draft} ranked={ranked} tie={tie} />
        )}
        {ranked.length + shared.length > 0 ? (
          <TakeBackChip
            className='self-start'
            onTakeBack={() => decide({ ranked: [], shared: [] })}
            text={`Tie on ${tie.score}: ${tieOrderText(draft, { key, tie, ranked, shared })}`}
          />
        ) : null}
      </div>
    );
  });
}
