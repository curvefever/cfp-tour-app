import { useId, useState } from 'react';
import { pointsByHandOf } from '../../domain/tournament/hand-points';
import {
  MAX_REASON_LENGTH,
  parsePointsByHand,
  setPointsByHand,
  type PointsByHandInput,
} from '../../domain/tournament/points-by-hand';
import type { TournamentState } from '../../domain/tournament/types';
import { Alert, Button, ButtonRow, Input } from '../../components/ui';
import { pointsByHandEdit } from './correction-draft';
import { useScoreWriter } from './ScoreDraftContext';

/** The button that opens a unit's points by hand under its row or bye card. */
export function PointsByHandButton({
  name,
  onOpen,
  open,
}: {
  name: string;
  onOpen: () => void;
  open: boolean;
}) {
  return (
    <button
      aria-expanded={open}
      aria-label={`Points by hand for ${name}`}
      className='flex h-6 shrink-0 cursor-pointer items-center rounded-xs px-1.5 text-[11px] leading-none font-bold text-muted hover:bg-foreground/10 hover:text-foreground focus-visible:outline-2 focus-visible:outline-primary max-[700px]:-my-2.5 max-[700px]:h-11'
      onClick={onOpen}
      title='Points by hand'
      type='button'
    >
      ± pts
    </button>
  );
}

/**
 * Points by hand for one unit in one pooling round: the points it gets instead of what the round gave it, and why.
 * Set writes them, Clear gives the round's own points back; it writes where the score boxes do (the draft of an open
 * correction, else the tournament).
 */
export function PointsByHandPanel({
  draftRoom,
  name,
  onClose,
  roundIndex,
  state,
}: {
  /** The room of the open correction box the panel is in; absent when it writes to the tournament. */
  draftRoom?: number;
  name: string;
  onClose: () => void;
  roundIndex: number;
  state: TournamentState;
}) {
  const write = useScoreWriter();
  const stored = pointsByHandOf(state, roundIndex, name);
  const [points, setPoints] = useState(stored ? String(stored.points) : '');
  const [reason, setReason] = useState(stored?.reason ?? '');
  const [message, setMessage] = useState<string | null>(null);
  const id = useId();

  const writeHand = (input: PointsByHandInput | null) =>
    write(
      draftRoom === undefined
        ? (current) => setPointsByHand(current, roundIndex, name, input)
        : pointsByHandEdit({ shown: state, roundIndex, room: draftRoom, name }, input),
    );

  function set() {
    const parsed = parsePointsByHand({ points, reason });
    if (parsed.status === 'invalid') {
      setMessage(parsed.message);
      return;
    }
    writeHand({ points, reason });
    onClose();
  }

  function clear() {
    writeHand(null);
    onClose();
  }

  return (
    <div className='flex flex-col gap-2 bg-cfp-game-fold px-3 py-2.5 text-sm'>
      <div className='flex flex-wrap items-end gap-2'>
        <label className='flex w-24 flex-col gap-1 font-bold' htmlFor={`${id}-points`}>
          Points
          <Input
            className='h-9 max-[700px]:h-11'
            id={`${id}-points`}
            inputMode='decimal'
            onChange={(event) => setPoints(event.target.value)}
            value={points}
          />
        </label>
        <label className='flex min-w-40 flex-1 flex-col gap-1 font-bold' htmlFor={`${id}-reason`}>
          Reason
          <Input
            className='h-9 max-[700px]:h-11'
            id={`${id}-reason`}
            maxLength={MAX_REASON_LENGTH}
            onChange={(event) => setReason(event.target.value)}
            value={reason}
          />
        </label>
      </div>
      {message ? <Alert tone='danger'>{message}</Alert> : null}
      <ButtonRow className='mt-0'>
        <Button onClick={set} size='sm' variant='success'>
          Set
        </Button>
        <Button disabled={stored === null} onClick={clear} size='sm'>
          Clear
        </Button>
      </ButtonRow>
    </div>
  );
}
