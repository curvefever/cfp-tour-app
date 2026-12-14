import { takeBackDecision } from '../../domain/tournament/decisions-in-play';
import { useTournamentApp } from '../tournament/TournamentProvider';
import type { DecidedChip } from './decided-chips';

/** The chips of what the organiser decided in the rounds in play: the "Decided" label, then one chip per decision with a ↺ that takes it back (the card or question comes back). */
export function DecidedChips({ chips }: { chips: DecidedChip[] }) {
  const app = useTournamentApp();
  return (
    <>
      <span className='text-xs font-bold text-cfp-text-soft'>Decided</span>
      {chips.map((chip) => (
        <span
          className='inline-flex items-center gap-1 rounded-xs bg-cfp-game-fold py-0.5 pr-0.5 pl-2 text-xs text-foreground'
          key={chip.key}
        >
          {chip.text}
          <button
            aria-label={`Change ${chip.text}`}
            className='inline-flex size-6 cursor-pointer items-center justify-center rounded-xs border-0 bg-transparent text-muted hover:bg-surface-low hover:text-foreground max-[700px]:size-8'
            onClick={() => app.updateState((current) => takeBackDecision(current, chip.decision))}
            title='Change: ask again'
            type='button'
          >
            ↺
          </button>
        </span>
      ))}
    </>
  );
}

/** What the organiser decided in the rounds in play, on a one-line strip of its own (with the Likely absent line, the chips go on its strip instead). Nothing shows without a decision. */
export function DecidedStrip({ chips }: { chips: DecidedChip[] }) {
  if (!chips.length) return null;
  return (
    <div className='mb-4.5 flex flex-wrap items-center gap-2 rounded-xs bg-cfp-game-deep px-3.5 py-1.5 outline-2 outline-cfp-game-frame'>
      <DecidedChips chips={chips} />
    </div>
  );
}
