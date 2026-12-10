import { Badge, cn } from '../../components/ui';
import { rowSurfaceClasses } from '../tournament/components/result-row';
import { PointsCell } from './PointsCell';

/** A unit sitting a round out: a one-row card with an orange BYE tag and the name, and the points the bye earned once the round has begun. */
export function ByeCard({
  followed = false,
  name,
  points,
  resultCode,
  widePoints = false,
}: {
  followed?: boolean;
  name: string;
  /** What the bye earned: undefined when the round shows no points column. */
  points?: number | null;
  /** Match-result scoring: the result code beside the points ("TW"). */
  resultCode?: string;
  widePoints?: boolean;
}) {
  return (
    <div className='rounded-xs bg-surface outline-2 outline-cfp-game-frame'>
      <div className={cn('flex min-h-8 items-center gap-2 px-3 py-1', rowSurfaceClasses(0, followed))}>
        <Badge tone='warning'>BYE</Badge>
        <span className='min-w-0 flex-1 wrap-break-word text-[15px] font-semibold'>{name}</span>
        {points === undefined ? null : (
          <PointsCell points={points} resultCode={resultCode} wide={widePoints} />
        )}
      </div>
    </div>
  );
}
