// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ladderAt } from '../../../domain/tournament/__tests__/ladder-test-support';
import { afterSevenJoined } from '../../../domain/tournament/__tests__/layered-test-support';
import { ladderKeptPlayOf, ladderPlayOf } from '../../../domain/tournament/rule-versions';
import type { TournamentState } from '../../../domain/tournament/types';
import { LadderPlanCard } from './LadderPlanCard';
import { RunningWaterfallPanel } from './RunningWaterfallPanel';

let current: TournamentState;
/** What the card handed to `updateState`, in order. */
const saved: TournamentState[] = [];

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: current, updateState: (next: TournamentState) => saved.push(next) }),
}));

beforeEach(() => {
  saved.length = 0;
});

afterEach(cleanup);

const element = (id: string) => document.getElementById(id) as HTMLElement;
const card = () => document.getElementById('ladder-plan-card');
const outOf = (round: string) => screen.getByLabelText<HTMLInputElement>(`The number out of ${round}`);
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

/** The card for 31 registered planned for 28, with `absent` of them away. */
function showAt(absent: number) {
  current = ladderAt(absent);
  return render(<LadderPlanCard state={current} />);
}

describe('the card for a new plan of a ladder', () => {
  it('is not shown while the plan in use is the plan', () => {
    showAt(0).unmount();
    showAt(3);
    expect(card()).toBeNull();
  });

  it('is not shown for a layered bracket', () => {
    current = afterSevenJoined();
    render(<LadderPlanCard state={current} />);
    expect(card()).toBeNull();
  });

  it('shows the plan in use, read only, then the new one with its numbers out to type', () => {
    showAt(4);
    expect(card()?.textContent).toContain('27 play now, and the plan in use was made for 28 who play');
    const inUse = element('ladder-plan-in-use');
    const next = element('ladder-plan-new');
    // No "registered" here: while the tournament runs the roster and the number a plan was made for differ.
    expect(inUse.querySelector('p')?.textContent).toBe(
      '28 expected to play · 23 in the ladder · 5 out at the table · 13 games',
    );
    expect(next.querySelector('p')?.textContent).toBe(
      '27 expected to play · 22 in the ladder · 5 out at the table · 13 games',
    );
    expect(inUse.querySelectorAll('input')).toHaveLength(0);
    expect(next.querySelectorAll('input')).toHaveLength(3);
    expect(inUse.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('has the two buttons and the numbers that can change, without "Expected to play"', () => {
    showAt(4);
    expect([button('Use the new plan').disabled, button('Keep the current plan').disabled]).toEqual([
      false,
      false,
    ]);
    const fields = within(element('ladder-plan-fields'));
    expect(fields.getByLabelText<HTMLInputElement>('In the ladder (optional)').placeholder).toBe('22');
    expect(fields.getByLabelText('Bracket rounds (optional)')).toBeTruthy();
    expect(fields.queryByLabelText('Expected to play (optional)')).toBeNull();
  });

  it('"Use the new plan" saves it; "Keep the current plan" records the number', () => {
    showAt(4);
    fireEvent.click(button('Use the new plan'));
    expect(ladderPlayOf(saved[0])).toBe(27);
    expect(saved[0].cfg.qualAdv).toBe(22);
    fireEvent.click(button('Keep the current plan'));
    expect([ladderPlayOf(saved[1]), ladderKeptPlayOf(saved[1])]).toEqual([28, 27]);
  });

  it('plans again around a number out typed in a room of the new plan, and saves it with the plan', () => {
    showAt(4);
    fireEvent.change(outOf('Round 6'), { target: { value: '3' } });
    expect(outOf('Round 6').value).toBe('3');
    expect(card()?.textContent).toContain('Your typed numbers are used when you use the new plan.');
    fireEvent.click(button('Use the new plan'));
    expect(saved[0].settings?.ladderOutCounts).toBe('Round 6: 3');
  });

  it('shows why a typed number cannot be used, with the line to clear, and nothing to accept', () => {
    showAt(4);
    fireEvent.change(outOf('Round 6'), { target: { value: '7' } });
    expect(element('ladder-plan-new').textContent).toMatch(/7 out cannot be used in Round 6/);
    expect(button('Use the new plan').disabled).toBe(true);
    fireEvent.click(within(element('ladder-plan-typed-out-counts')).getByRole('button', { name: 'Clear' }));
    expect(button('Use the new plan').disabled).toBe(false);
    expect(outOf('Round 6').value).toBe('');
  });

  it('takes a typed number in the ladder', () => {
    showAt(4);
    fireEvent.change(screen.getByLabelText('In the ladder (optional)'), { target: { value: '20' } });
    expect(element('ladder-plan-new').textContent).toContain('20 in the ladder');
  });
});

describe('the running Admin of a ladder', () => {
  it('shows the card over the graph while a new plan waits', () => {
    current = ladderAt(4);
    render(<RunningWaterfallPanel state={current} />);
    expect(card()).toBeTruthy();
    expect(document.getElementById('layered-plan-card')).toBeNull();
  });
});
