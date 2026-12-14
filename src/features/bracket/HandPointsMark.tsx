import { PopupIcon } from './PopupIcon';
import { cn } from '../../components/ui';

/** The ✎ after points the organiser set by hand, with the details ("2 points by hand · bye point") in a pop-up. */
export function HandPointsMark({
  beside = false,
  className,
  lines,
  subject,
}: {
  /** Inside a table that scrolls (the Standings): the pop-up opens beside the mark, inside its row, not against a card. */
  beside?: boolean;
  className?: string;
  /** What the pop-up says, a line each. */
  lines: string[];
  /** What the points belong to, for the button's name: "P12's points". */
  subject: string;
}) {
  return (
    <PopupIcon
      buttonClassName={cn(
        'inline-flex size-5 items-center justify-center rounded-xs text-xs leading-none font-extrabold text-cfp-gold max-[700px]:-m-2 max-[700px]:size-9',
        className,
      )}
      containerClassName={beside ? 'relative inline-flex align-middle' : undefined}
      icon='✎'
      label={`Points by hand: ${subject}`}
      popupClassName={
        beside
          ? 'top-1/2 right-full mr-1 w-max max-w-72 -translate-y-1/2 py-1.5 whitespace-normal'
          : undefined
      }
    >
      {(touch) =>
        lines.map((line) => (
          <p className={cn('m-0', touch && 'pr-8')} key={line}>
            {line}
          </p>
        ))
      }
    </PopupIcon>
  );
}
