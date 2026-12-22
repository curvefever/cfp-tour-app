import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useCloseOnEscape } from '../../components/ui/useCloseOnEscape';
import { ScreenshotThumb } from '../info/ScreenshotThumb';
import type { NotePictureChoice } from './note-picture-choices';

/**
 * The small pop-up under a settings box: the pictures already in the tournament, then a file choice for a new one.
 * It takes the focus when it opens, and Escape closes it. It is placed against the box (the nearest positioned
 * element), so it stays inside the box's card wherever the picture's own buttons have wrapped to.
 */
export function NotePicturePicker({
  choices,
  onEscape,
  onPick,
  tournamentId,
  upload,
}: {
  choices: NotePictureChoice[];
  onEscape: () => void;
  onPick: (imageId: string) => void;
  tournamentId: string;
  /** The file input of "Upload a new one". */
  upload: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useCloseOnEscape(onEscape);
  useEffect(() => panel.current?.focus(), []);
  return (
    <div
      aria-labelledby={titleId}
      className='absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-surface-hover bg-surface p-2 shadow-[0_10px_30px_var(--shadow-floating)] outline-none'
      ref={panel}
      role='dialog'
      tabIndex={-1}
    >
      <div className='text-sm font-bold text-foreground' id={titleId}>
        Pictures of this tournament
      </div>
      <ul className='mt-1.5 grid max-h-60 grid-cols-[repeat(auto-fill,minmax(68px,1fr))] gap-1.5 overflow-y-auto p-0.5'>
        {choices.map(({ imageId, title, more }) => (
          <li className='flex min-w-0 flex-col gap-0.5' key={imageId}>
            <ScreenshotThumb
              alt={`Use the picture of ${title}`}
              className='h-12 w-full cursor-pointer text-center leading-tight'
              imageId={imageId}
              onOpen={() => onPick(imageId)}
              tournamentId={tournamentId}
            />
            <span className='text-center text-[11px] leading-tight text-muted wrap-break-word'>
              {more ? `${title} +${more}` : title}
            </span>
          </li>
        ))}
      </ul>
      <label className='mt-2 flex min-h-9 cursor-pointer items-center justify-center rounded-sm border border-dashed border-cfp-text-dim text-xs font-bold text-muted hover:text-foreground focus-within:outline-2 focus-within:outline-primary max-[700px]:min-h-11'>
        Upload a new one
        {upload}
      </label>
    </div>
  );
}
