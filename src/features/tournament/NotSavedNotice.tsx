import { Alert, BANNER_WIDTH, cn } from '../../components/ui';
import type { NotSavedSection } from './not-saved-text';

/**
 * Tells an admin what was not saved because another admin changed the tournament; stays until dismissed. It sits under
 * the header and stays in view with it: a long list scrolls inside, so that Dismiss is always in reach.
 */
export function NotSavedNotice({ sections, onDismiss }: { sections: NotSavedSection[]; onDismiss(): void }) {
  return (
    <div className='py-2.5'>
      <Alert
        className={cn('flex flex-wrap items-start gap-x-3 gap-y-1', BANNER_WIDTH)}
        role='alert'
        tone='danger'
      >
        <div
          aria-label='What was not saved'
          className='flex max-h-[min(33dvh,12rem)] min-w-0 flex-1 basis-60 flex-col gap-2 overflow-y-auto wrap-break-word focus-visible:outline-2 focus-visible:outline-primary'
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
        <button className='ml-auto cursor-pointer underline' onClick={onDismiss} type='button'>
          Dismiss
        </button>
      </Alert>
    </div>
  );
}
