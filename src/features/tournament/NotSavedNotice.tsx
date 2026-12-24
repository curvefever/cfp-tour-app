import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Alert, BANNER_WIDTH, cn } from '../../components/ui';
import type { NotSavedSection } from './not-saved-text';

/** Whether the text of a scrolling box goes on below what it shows. */
function useMoreBelow() {
  const ref = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const measure = useCallback(() => {
    const box = ref.current;
    // A pixel of slack: a zoomed page leaves a fraction when scrolled to the end.
    if (box) setMoreBelow(box.scrollHeight - box.scrollTop - box.clientHeight > 1);
  }, []);
  // Every render may bring new lines; the window's size sets how many are shown.
  useLayoutEffect(measure);
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);
  return { ref, moreBelow, measure };
}

/**
 * Tells an admin what was not saved because another admin changed the tournament; stays until dismissed. It sits under
 * the header and stays in view with it: a long list scrolls inside, so that Dismiss is always in reach. Its lower edge
 * fades while there is more to read: a cut between two lines would look like the end.
 */
export function NotSavedNotice({ sections, onDismiss }: { sections: NotSavedSection[]; onDismiss(): void }) {
  const { ref, moreBelow, measure } = useMoreBelow();
  return (
    <div className='py-2.5'>
      <Alert
        className={cn('flex flex-wrap items-start gap-x-3 gap-y-1', BANNER_WIDTH)}
        role='alert'
        tone='danger'
      >
        {/* The focus ring is drawn around the fading box: its mask would hide a ring of its own. */}
        <div className='min-w-0 flex-1 basis-60 has-focus-visible:outline-2 has-focus-visible:outline-primary'>
          <div
            aria-label='What was not saved'
            className='flex max-h-[min(33dvh,12rem)] flex-col gap-2 overflow-y-auto wrap-break-word outline-none data-more-below:[mask-image:linear-gradient(to_bottom,black_calc(100%-2.5rem),transparent)]'
            data-more-below={moreBelow || undefined}
            onScroll={measure}
            ref={ref}
            role='region'
            tabIndex={0}
          >
            {sections.map((section) => (
              <div key={section.heading}>
                <p className='font-bold'>{section.heading}</p>
                {section.lines.length ? (
                  <ul className='text-foreground'>
                    {section.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : null}
                {section.footer ? <p>{section.footer}</p> : null}
              </div>
            ))}
          </div>
        </div>
        <button className='ml-auto cursor-pointer underline' onClick={onDismiss} type='button'>
          Dismiss
        </button>
      </Alert>
    </div>
  );
}
