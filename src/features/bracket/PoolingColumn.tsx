import { cn } from '../../components/ui';
import type { PictureBlock, PicturePooling } from '../info/schedule-picture-types';
import { ColumnTitleBar } from '../tournament/components/ColumnTitleBar';
import { Stripe } from '../tournament/components/ResultStripe';
import { bracketRowBase, rowSurfaceClasses } from '../tournament/components/result-row';
import { phoneFullWidthClass, phoneHiddenClass } from './phone-box';
import { RoundSettingsBand } from './RoundSettingsBand';

const COLUMN_BOX = 'overflow-hidden rounded-xs bg-cfp-game-deep outline-2 outline-cfp-game-frame';

/** The stripe of a place block: one tone, or a lucky place's two stacked, the first on top. */
function BlockStripe({ block }: { block: PictureBlock }) {
  return (
    <span className='flex w-1 shrink-0 flex-col self-stretch overflow-hidden rounded-xs'>
      {block.tones.map((tone, index) => (
        <Stripe className='h-auto min-h-0 w-full flex-1 rounded-none' key={index} tone={tone} />
      ))}
    </span>
  );
}

function PlaceRow({ block, index }: { block: PictureBlock; index: number }) {
  return (
    <li
      className={cn(
        bracketRowBase,
        'flex min-h-7.5 items-center gap-2 py-1.5',
        rowSurfaceClasses(index, false),
      )}
    >
      <BlockStripe block={block} />
      <span className='flex min-w-0 flex-1 flex-col text-[15px] font-bold'>
        {block.lines.map((line) => (
          <span className='wrap-break-word' key={line}>
            {line}
          </span>
        ))}
      </span>
    </li>
  );
}

/**
 * The block that stands in the standings column's place until the first scores are in: how the pooling rounds are
 * played and where the places of the last one go, as the schedule picture says it. Same width and look as the
 * standings column, without its status badge, exit icon, fold control or table link. No name appears in it.
 */
export function PoolingColumn({
  banded = false,
  block,
  phoneShown = true,
  title,
}: {
  /** Other rounds have a settings band: the column gets an empty one, so its box starts level with their rooms. */
  banded?: boolean;
  block: PicturePooling;
  /** The column is the box a phone shows (`RoundStrip`); hidden when not. */
  phoneShown?: boolean;
  title: string;
}) {
  return (
    <div
      className={cn(
        'relative flex w-82.5 min-w-82.5 shrink-0 flex-col',
        phoneFullWidthClass,
        phoneHiddenClass(phoneShown),
      )}
      data-standings-column
    >
      <ColumnTitleBar attached={banded} title={title} />
      {banded ? <RoundSettingsBand empty settings={null} /> : null}
      <div className={cn('mt-4.5', COLUMN_BOX)}>
        <div className='flex flex-col gap-0.5 px-3 py-2.5 text-sm text-muted'>
          {block.lines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
        {block.afterLast.length > 0 ? (
          <>
            <p className='px-3 pb-1.5 text-sm font-bold'>After the last round</p>
            <ul>
              {block.afterLast.map((placeBlock, index) => (
                <PlaceRow block={placeBlock} index={index} key={placeBlock.lines.join('|')} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
    </div>
  );
}
