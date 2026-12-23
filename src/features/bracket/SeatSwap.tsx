import { createContext, type ReactNode, useContext, useState } from 'react';
import { unitDisplay } from '../../domain/tournament/roster';
import { seatSwapProblem, seatSwapRefusal, swapSeats } from '../../domain/tournament/seat-swap';
import { Alert, Button, cn } from '../../components/ui';
import { useTournamentApp } from '../tournament/TournamentProvider';
import { ifAccepted } from '../tournament/repeatable-update';
import { SEAT_SWAP_HINT, seatSwapConfirmText } from './seat-swap-text';

/**
 * Swapping two units of a round in play from the Bracket (docs/views.md, "Swapping two units"): one swap mode on the
 * whole Bracket, switched on from the "⇄ Swap" button on the line at the top of a round. While it is on, the unit
 * names of that round become buttons: pick one, then one in another room or on a bye.
 */

/** What a unit's name does in a round in swap mode: the first pick, the picked unit, a unit it can trade with, or nothing. */
type NameRole = 'first' | 'picked' | 'target' | 'blocked';

interface SeatSwapControl {
  /** The round the mode is on for, while it still can be (a round that left play ends the mode), else null. */
  activeRound: number | null;
  error: string;
  /** The unit picked first, while it is still in the round. */
  picked: string | null;
  /** Whether the round has a toggle: a signed-in admin of a started tournament, a round that allows a swap. */
  canSwap(roundIndex: number): boolean;
  nameRole(roundIndex: number, unit: string): NameRole | null;
  labelOf(unit: string): string;
  toggle(roundIndex: number): void;
  pick(roundIndex: number, unit: string): void;
}

const SeatSwapContext = createContext<SeatSwapControl | null>(null);

/** The swap mode and its pick for the Bracket's rounds; `editable` is the admin's right to change this tournament. */
export function SeatSwapProvider({ children, editable }: { children: ReactNode; editable: boolean }) {
  const app = useTournamentApp();
  const { state } = app;
  const [round, setRound] = useState<number | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState('');
  const canSwap = (roundIndex: number) => editable && seatSwapRefusal(state, roundIndex) === null;
  const activeRound = round !== null && canSwap(round) ? round : null;
  const seated = (roundIndex: number, unit: string) =>
    (state.assignments[roundIndex] ?? []).some((entry) => entry.name === unit);
  const livePick = activeRound !== null && picked !== null && seated(activeRound, picked) ? picked : null;

  function swap(roundIndex: number, first: string, second: string) {
    const question = seatSwapConfirmText(state, roundIndex, first, second);
    if (question && !window.confirm(question)) return;
    const result = swapSeats(state, roundIndex, first, second);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    app.updateState(ifAccepted(state, (current) => swapSeats(current, roundIndex, first, second)));
    setPicked(null);
  }

  const control: SeatSwapControl = {
    activeRound,
    error,
    picked: livePick,
    canSwap,
    labelOf: (unit) => unitDisplay(state, unit).label,
    nameRole(roundIndex, unit) {
      if (activeRound !== roundIndex) return null;
      if (livePick === unit) return 'picked';
      if (livePick === null) return 'first';
      return seatSwapProblem(state, roundIndex, livePick, unit) === null ? 'target' : 'blocked';
    },
    toggle(roundIndex) {
      setRound(activeRound === roundIndex ? null : roundIndex);
      setPicked(null);
      setError('');
    },
    pick(roundIndex, unit) {
      setError('');
      if (livePick === unit) setPicked(null);
      else if (livePick === null) setPicked(unit);
      else swap(roundIndex, livePick, unit);
    },
  };
  return <SeatSwapContext.Provider value={control}>{children}</SeatSwapContext.Provider>;
}

/**
 * The line at the top of a round's body, for an admin on a round that allows a swap: the "⇄ Swap" button, and while the
 * mode is on what to pick, or why the last swap was refused. Nothing for a visitor or a round that allows no swap.
 */
export function SeatSwapLine({ roundIndex }: { roundIndex: number }) {
  const control = useContext(SeatSwapContext);
  if (!control?.canSwap(roundIndex)) return null;
  const on = control.activeRound === roundIndex;
  return (
    <div className='flex flex-wrap items-center gap-x-3 gap-y-2'>
      <Button
        aria-pressed={on}
        className='h-7 px-2.5 max-[700px]:h-9'
        onClick={() => control.toggle(roundIndex)}
        size='sm'
        title='Swap two units'
        variant={on ? 'primary' : 'secondary'}
      >
        ⇄ Swap
      </Button>
      {on && control.error ? <Alert tone='danger'>{control.error}</Alert> : null}
      {on && !control.error ? <p className='text-sm text-muted'>{SEAT_SWAP_HINT}</p> : null}
    </div>
  );
}

/** A unit's name in a row: plain text, or while its round is in swap mode a button that picks it or swaps it with the pick. */
export function SeatSwapName({
  children,
  roundIndex,
  unit,
}: {
  children: ReactNode;
  roundIndex: number;
  unit: string;
}) {
  const control = useContext(SeatSwapContext);
  const role = control?.nameRole(roundIndex, unit) ?? null;
  if (!control || role === null) return <>{children}</>;
  const label = control.labelOf(unit);
  const picking = role === 'first' || role === 'picked';
  const description =
    role === 'target' && control.picked !== null
      ? `Swap ${control.labelOf(control.picked)} with ${label}`
      : picking
        ? `Pick ${label} for a swap`
        : label;
  return (
    <button
      aria-label={description}
      aria-pressed={picking ? role === 'picked' : undefined}
      className={cn(
        'cursor-pointer rounded-xs px-1 text-left underline decoration-dotted underline-offset-2 focus-visible:outline-2 focus-visible:outline-primary',
        role === 'picked' ? 'bg-primary text-on-primary' : 'hover:bg-primary/16',
        role === 'blocked' && 'cursor-not-allowed opacity-50 no-underline',
      )}
      disabled={role === 'blocked'}
      onClick={() => control.pick(roundIndex, unit)}
      type='button'
    >
      {children}
    </button>
  );
}
