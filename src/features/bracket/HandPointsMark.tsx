import { PopupIcon } from './PopupIcon';
import { cn } from '../../components/ui';

/** The ✎ after points the organiser set by hand, with the details ("2 points by hand · bye point") in a pop-up. */
export function HandPointsMark({
  className,
  lines,
  subject,
}: {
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
      icon='✎'
      label={`Points by hand: ${subject}`}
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
