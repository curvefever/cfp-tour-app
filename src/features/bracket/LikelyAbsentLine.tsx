import { markStillAbsent } from '../../domain/tournament/absence-answers';
import { Button, cn } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { useConfirmationClick } from '../tournament/components/useConfirmationClick';
import { type DecidedChip } from './decided-chips';
import { DecidedChips } from './DecidedStrip';
import type { LikelyAbsentChip } from './likely-absent-line';

/** The element id the sticky bar's count scrolls to. */
export const LIKELY_ABSENT_LINE_ID = 'likely-absent-line';

/**
 * The organiser's box of names still counted as missing: a "?" chip per unit, which does what the Players tab's "?"
 * does. A box, not a warning: nothing here blocks Next Round, and a forgotten mark loses nothing.
 */
export function LikelyAbsentLine({
  chips,
  decided = [],
}: {
  chips: LikelyAbsentChip[];
  /** The Decided strip's chips: they share this strip, after the names, behind a thin divider. */
  decided?: DecidedChip[];
}) {
  const click = useConfirmationClick();
  const app = useTournamentApp();
  if (!chips.length) return null;
  const markable = chips.filter((chip) => chip.stillAbsentLabel !== null);
  const markAbsent = (units: string[]) => app.updateState((current) => markStillAbsent(current, units));
  return (
    <div
      className='mb-4.5 rounded-xs bg-cfp-game-deep px-3.5 py-2.5 outline-2 outline-cfp-game-frame'
      id={LIKELY_ABSENT_LINE_ID}
    >
      <div className='text-base font-bold text-foreground'>Likely absent ({chips.length})</div>
      <div className='mt-1 text-[13px] text-cfp-text-soft'>
        Absent last time and not marked back, so the draw counts them as missing. Click a name when the player
        is back{markable.length ? ", or Still absent to score this round's 0" : ''}.
      </div>
      <div className='mt-2.5 flex flex-wrap items-center gap-2'>
        {chips.map((chip) => (
          <span className='inline-flex' key={chip.unit}>
            <Button
              aria-label={`Mark ${chip.label} back`}
              className={cn('px-2.5 text-xs max-[700px]:min-h-11', chip.stillAbsentLabel && 'rounded-r-none')}
              onClick={() => click(chip.clickName)}
              size='sm'
              title={chip.title}
              variant='danger'
            >
              <span aria-hidden>?</span> {chip.label}
            </Button>
            {chip.stillAbsentLabel ? (
              <Button
                aria-label={chip.stillAbsentLabel}
                className='rounded-l-none px-2.5 text-xs max-[700px]:min-h-11'
                onClick={() => markAbsent([chip.unit])}
                size='sm'
              >
                Still absent
              </Button>
            ) : null}
          </span>
        ))}
        {markable.length >= 2 ? (
          <Button
            className='px-2.5 text-xs max-[700px]:min-h-11'
            onClick={() => markAbsent(markable.map((chip) => chip.unit))}
            size='sm'
          >
            All {markable.length} still absent
          </Button>
        ) : null}
        {decided.length ? (
          <>
            <span aria-hidden className='w-px self-stretch bg-cfp-game-frame' />
            <DecidedChips chips={decided} />
          </>
        ) : null}
      </div>
    </div>
  );
}
