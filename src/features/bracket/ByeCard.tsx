import { useState } from 'react';
import { canSetPointsByHand } from '../../domain/tournament/points-by-hand';
import type { TournamentState } from '../../domain/tournament/types';
import { Badge, cn } from '../../components/ui';
import { rowSurfaceClasses } from '../tournament/components/result-row';
import { PointsByHandButton, PointsByHandPanel } from './PointsByHandPanel';
import { PointsCell } from './PointsCell';
import { ManualMarker } from './RowMarks';
import { SeatSwapName } from './SeatSwap';

/** A unit sitting a round out: a one-row card with an orange BYE tag and the name, and the points the bye earned once the round has begun. */
export function ByeCard({
  admin,
  followed = false,
  handReason,
  manual = false,
  name,
  points,
  resultCode,
  roundIndex,
  state,
  unit,
  widePoints = false,
}: {
  /** The organiser may set the unit's points by hand (the round counts and has been reached). */
  admin?: boolean;
  followed?: boolean;
  /** Why the organiser set the bye's points by hand, when they did. */
  handReason?: string;
  /** The organiser put the unit on this bye by hand (a line-up correction): the ✋ mark follows the name. */
  manual?: boolean;
  /** The label shown. */
  name: string;
  /** What the bye earned: undefined when the round shows no points column. */
  points?: number | null;
  /** Match-result scoring: the result code beside the points ("TW"). */
  resultCode?: string;
  /** The round and the state the bye belongs to, for the points by hand; with `unit`, the unit's own name. */
  roundIndex?: number;
  state?: TournamentState;
  unit?: string;
  widePoints?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const canHand =
    admin === true &&
    state !== undefined &&
    roundIndex !== undefined &&
    unit !== undefined &&
    canSetPointsByHand(state, roundIndex, unit);
  return (
    <div className='rounded-xs bg-surface outline-2 outline-cfp-game-frame'>
      <div className={cn('flex min-h-8 items-center gap-2 px-3 py-1', rowSurfaceClasses(0, followed))}>
        <Badge tone='warning'>BYE</Badge>
        <span className='min-w-0 flex-1 wrap-break-word text-[15px] font-semibold'>
          {roundIndex !== undefined && unit !== undefined ? (
            <SeatSwapName roundIndex={roundIndex} unit={unit}>
              {name}
            </SeatSwapName>
          ) : (
            name
          )}
          {manual ? <ManualMarker /> : null}
        </span>
        {canHand ? (
          <PointsByHandButton name={name} onOpen={() => setOpen((current) => !current)} open={open} />
        ) : null}
        {points === undefined ? null : (
          <PointsCell
            handReason={handReason}
            points={points}
            resultCode={resultCode}
            subject={name}
            wide={widePoints}
          />
        )}
      </div>
      {canHand && open ? (
        <PointsByHandPanel name={unit} onClose={() => setOpen(false)} roundIndex={roundIndex} state={state} />
      ) : null}
    </div>
  );
}
