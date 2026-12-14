import { formatStandingValue } from '../../domain/tournament/scoring';
import { cn } from '../../components/ui';
import { pointsColumnClass } from './game-columns';
import { HandPointsMark } from './HandPointsMark';
import { handPointsText } from '../tournament/components/hand-points-text';

/**
 * The PTS cell of a room row, a lone unit's row and a bye: "+2", with the result code before it under match results
 * ("TW +2"), or "void" for a match that does not count. Its width is `pointsColumnClass`, the one the headers use.
 */
export function PointsCell({
  points,
  resultCode,
  voided = false,
  wide,
  handReason,
  subject,
}: {
  /** What the unit earned; null or undefined while nothing is earned yet. */
  points: number | null | undefined;
  resultCode?: string;
  voided?: boolean;
  /** The column is wide enough for result codes. */
  wide: boolean;
  /** The reason the organiser set these points by hand; they then carry a ✎ with it. */
  handReason?: string;
  /** Whose points these are, for the ✎'s name. */
  subject?: string;
}) {
  return (
    <span
      className={cn(
        'shrink-0 text-right text-sm font-bold text-cfp-sky',
        handReason !== undefined && 'flex items-center justify-end',
        pointsColumnClass(wide),
      )}
    >
      {voided ? (
        <span className='text-xs font-normal text-muted'>void</span>
      ) : points === null || points === undefined ? null : (
        <>
          {handReason === undefined ? null : (
            <HandPointsMark
              className='mr-0.5 align-middle'
              lines={[handPointsText(points, handReason)]}
              subject={subject ?? ''}
            />
          )}
          {resultCode ? <span className='mr-1 text-xs font-bold text-muted'>{resultCode}</span> : null}
          {`+${formatStandingValue(points)}`}
        </>
      )}
    </span>
  );
}
