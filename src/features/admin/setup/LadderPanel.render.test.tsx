// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LADDER_SETUP } from '../../../domain/tournament/__tests__/ladder-test-support';
import { rosterFor } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { FormatPanel } from './FormatPanel';
import { LadderPanel } from './LadderPanel';
import { useAppPlan } from './useAppPlan';

let current: { state: ReturnType<typeof createDefaultTournamentState>; setup: PersistedSetup };
/** What the panels handed to `updateSetup`: the form after each change. */
const setups: PersistedSetup[] = [];

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    ...current,
    updateState: () => {},
    updateSetup: (change: (current: PersistedSetup) => PersistedSetup) => setups.push(change(current.setup)),
    setup: current.setup,
  }),
}));

beforeEach(() => {
  setups.length = 0;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function atCount(count: number | null, setup: Partial<PersistedSetup> = {}) {
  const form = createDefaultSetup({ scheduleLogic: 'ladder', ...LADDER_SETUP, ...setup });
  current = {
    state: createDefaultTournamentState(
      count === null ? {} : { confirmedCount: count, players: rosterFor(form.gameFormat, count) },
    ),
    setup: form,
  };
}

const formatPanel = () => render(<FormatPanel error='' onGenerate={() => {}} />);

const element = (id: string) => document.getElementById(id) as HTMLElement;
const box = (name: string) => document.querySelector(`[data-box="${name}"]`) as HTMLElement;
const outOf = (round: string) => screen.getByLabelText<HTMLInputElement>(`The number out of ${round}`);

describe('the Setup panel of a ladder with no pooling phase', () => {
  it('37 registered: everyone who plays is in the ladder, and there is no figure for the table', () => {
    atCount(37, { poolingPhase: 'none' });
    render(<LadderPanel />);
    expect(
      screen.getByText(/^37 registered · 33 expected to play · 33 in the ladder · \d+ games$/),
    ).toBeTruthy();
    const numbers = element('ladder-numbers').textContent ?? '';
    expect(numbers).not.toContain('Out at the table');
    expect(numbers).toContain('everyone who plays goes on after the entry round');
  });

  it('words its fields for the entry round, not for a table', () => {
    atCount(37, { poolingPhase: 'none' });
    formatPanel();
    const text = document.body.textContent ?? '';
    expect(text).toContain('a smaller number sends the rest out after the entry round');
    expect(text).toContain('The rounds after the entry round: the ladder rounds');
    expect(text).not.toContain('the table sends the rest out');
  });
});

describe('the Setup panel of a head-to-head ladder', () => {
  it('1v1 at 31 after a table: a box of matches per ladder round, its "Out" taking 0 or 2', () => {
    atCount(31, { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' });
    render(<LadderPanel />);
    expect(box('Round 5 · Matches').textContent).toContain(
      '11 matches22the losers of Rooms 10 and 11 go out',
    );
    expect(box('Round 14 · Room 2').textContent).toContain('Round 14 - Room 2');
    expect(outOf('Round 5').placeholder).toBe('2');
    expect(outOf('Round 5').min).toBe('0');
    expect(document.querySelectorAll('[aria-label^="The number out of"]')).toHaveLength(9);
  });
});

describe('the Setup panel of a ladder of full rooms of teams', () => {
  const fours = { gameFormat: 'team-2v2v2v2' } as const;

  it('2v2v2v2 at 31: the winner two rooms up, and one field, taking 0, for what two rooms send out', () => {
    atCount(31, fours);
    render(<LadderPanel />);
    expect(box('Round 5 · Room 3').textContent).toContain('41 up two rooms · 1 stay · 2 down');
    expect(box('Round 5 · Room 5').textContent).toBe('Room 541 up two rooms · 1 stay · 2 out');
    expect(box('Round 5 · Room 6').textContent).toContain('2 outroom endsOut of Rooms 5 and 6, the app');
    expect([outOf('Round 5').min, outOf('Round 5').placeholder]).toEqual(['0', '4']);
    expect(document.querySelectorAll('[aria-label^="The number out of"]')).toHaveLength(4);
    expect(document.getElementById('ladder-flags')).toBeNull();
  });

  it('names the two rooms beside a typed number too, and no room for a round with nobody out', () => {
    atCount(31, { ...fours, ladderOutCounts: 'Round 5: 0' });
    render(<LadderPanel />);
    expect(box('Round 5 · Room 6').textContent).toContain('Out, yours');
    expect(box('Round 6 · Room 6').textContent).toContain('Out of Rooms 5 and 6, the app');
    cleanup();
    atCount(31, { ...fours, ladderOutCounts: 'Round 5: 4' });
    render(<LadderPanel />);
    expect(box('Round 5 · Room 6').textContent).toContain('Out of Rooms 5 and 6, yours');
  });
});

describe('the Setup panel of a ladder', () => {
  it('shows nothing for another schedule logic', () => {
    atCount(31, { scheduleLogic: 'layered' });
    render(<LadderPanel />);
    expect(screen.queryByText('LADDER')).toBeNull();
  });

  it('asks for a roster', () => {
    atCount(null);
    render(<LadderPanel />);
    expect(element('ladder-summary').textContent).toBe(
      'Type a head count, or load the roster, to see the plan.',
    );
  });

  it('31 registered: the heading, the numbers with their reasons, and no flag', () => {
    atCount(31);
    render(<LadderPanel />);
    expect(
      screen.getByText(
        '31 registered · 28 expected to play · 23 in the ladder · 5 out at the table · 13 games',
      ),
    ).toBeTruthy();
    const numbers = within(element('ladder-numbers'));
    expect(numbers.getByText("the app's: 9 in 10 of the 31 registered")).toBeTruthy();
    expect(numbers.getByText("the app's: the usual 6 bracket rounds")).toBeTruthy();
    expect(numbers.getByText('the 28 who play less the 23 in the ladder')).toBeTruthy();
    expect(document.getElementById('ladder-flags')).toBeNull();
    expect(document.getElementById('ladder-usual')).toBeNull();
  });

  it('31 registered: one grid, a column per round, each room with its seats and moves', () => {
    atCount(31);
    render(<LadderPanel />);
    expect(
      [...document.querySelectorAll('#ladder-grid section')].map((section) =>
        section.getAttribute('data-round'),
      ),
    ).toEqual(['Round 5', 'Round 6', 'Round 7', 'Round 8', 'Semi-Final B', 'Final']);
    expect(box('Round 5 · Room 2').textContent).toContain('82 up · 2 stay · 4 down');
    expect(box('Round 5 · Room 3').textContent).toContain('72 up · 3 stay · 2 out');
    expect(box('Round 7 · Room 3').textContent).toContain('63 up · 3 outroom ends');
    expect(box('Round 8 · Room 1').textContent).toContain('Semi-Final A84 to the Final · 4 to Semi-Final B');
    expect(box('Round 8 · Room 2').textContent).toContain('Round 8 - Room 284 to Semi-Final B · 4 out');
    expect(box('Round 8 · Room 3')).toBeNull();
    expect(box('Final · Room 1').textContent).toBe('8the title is decided here');
  });

  it('has one input per ladder round, in the box that loses the players, with the app’s number as placeholder', () => {
    atCount(31);
    render(<LadderPanel />);
    expect(screen.getAllByLabelText(/^The number out of /)).toHaveLength(3);
    expect([outOf('Round 7').placeholder, outOf('Round 7').value]).toEqual(['3', '']);
    expect(box('Round 7 · Room 3').contains(outOf('Round 7'))).toBe(true);
    fireEvent.change(outOf('Round 6'), { target: { value: '4' } });
    expect(setups.at(-1)?.ladderOutCounts).toBe('Round 6: 4');
  });

  it('shows a typed number in the ladder as yours, and plans around it', () => {
    atCount(31, { ladderInLadder: '22' });
    render(<LadderPanel />);
    expect(within(element('ladder-numbers')).getByText('yours')).toBeTruthy();
    expect(element('ladder-summary').textContent).toContain('22 in the ladder · 6 out at the table');
    expect(box('Round 5 · Room 1').textContent).toContain('8');
  });

  it('shows a refusal in the words of generation, with the typed lines to clear', () => {
    atCount(31, { ladderOutCounts: 'Round 6: 7' });
    render(<LadderPanel />);
    expect(element('ladder-summary').textContent).toContain('7 out cannot be used in Round 6; 4 can.');
    expect(screen.queryByRole('button', { name: 'Adjust rounds by hand' })).toBeNull();
    const typed = within(element('ladder-typed-out-counts'));
    expect(element('ladder-typed-out-counts').textContent).toContain('Round 6 7 out, yours');
    fireEvent.click(typed.getByRole('button', { name: 'Clear' }));
    expect(setups.at(-1)?.ladderOutCounts).toBe('');
  });

  it('shows "no longer applies" beside a number for a round the plan does not have, and clears it on a press', () => {
    atCount(31, { ladderOutCounts: 'Round 9: 3\nRound 6: 2' });
    render(<LadderPanel />);
    const line = document.querySelector('[data-no-longer-applies="Round 9"]') as HTMLElement;
    expect(line.textContent).toContain('Round 9 3 out');
    expect(line.textContent).toContain('no longer applies');
    fireEvent.click(within(line).getByRole('button', { name: 'Clear' }));
    expect(setups.at(-1)?.ladderOutCounts).toBe('Round 6: 2');
  });

  it('flags the rounds that cut more than half', () => {
    atCount(43, { ladderRounds: '6' });
    render(<LadderPanel />);
    expect(element('ladder-flags').textContent).toBe(
      '3 rounds where the bottom room loses more than half of its players',
    );
  });

  it('offers the usual values when the form differs', () => {
    atCount(31, { semisGames: '1' });
    render(<LadderPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual values' }));
    expect(setups.at(-1)).toMatchObject({ semisGames: '2', finalsGames: '2', qualRoundsOverride: '4' });
  });

  it('hands the rounds over as a Custom bracket graph once confirmed', () => {
    atCount(31);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<LadderPanel />);
    const button = screen.getByRole('button', { name: 'Adjust rounds by hand' });
    fireEvent.click(button);
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('will no longer work the ladder out'));
    expect(setups).toHaveLength(0);
    confirm.mockReturnValue(true);
    fireEvent.click(button);
    expect(setups.at(-1)?.scheduleLogic).toBe('waterfall-bracket');
    expect(setups.at(-1)?.waterfallGraph).toContain('Semi-Final A = 8 GAMES 2');
    expect(setups.at(-1)?.waterfallGraph).toContain('Round 7 - Room 3: 1-3->Round 8 - Room 2');
  });
});

describe('the ladder in the format panel', () => {
  const logics = () =>
    [...document.querySelectorAll<HTMLOptionElement>('#cfg-schedule-logic option')].map(
      (option) => option.textContent,
    );

  it('is offered below the layered bracket where it can be written, and no retired bracket is', () => {
    atCount(31, { scheduleLogic: 'single-elimination' });
    formatPanel();
    const offered = logics();
    expect(offered.indexOf('Ladder (the app writes it)')).toBe(
      offered.indexOf('Layered bracket (the app writes it)') + 1,
    );
    expect(offered.filter((name) => /Kings Valley|Upper and lower/.test(name ?? ''))).toEqual([]);
  });

  it.each(['team-2v2v2', 'team-3v3v3', 'team-2v2v2v2', 'team-2v2v2v2v2'] as const)(
    'is offered for %s, with three or more teams a room',
    (gameFormat) => {
      atCount(31, { scheduleLogic: 'single-elimination', gameFormat });
      formatPanel();
      expect(logics()).toContain('Ladder (the app writes it)');
    },
  );

  it('shows its three fields with the app’s numbers as placeholders, and the three format selects', () => {
    atCount(31);
    formatPanel();
    const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
    expect(field('Expected to play (optional)').placeholder).toBe('28');
    expect(field('In the ladder (optional)').placeholder).toBe('23');
    expect(field('Bracket rounds (optional)').placeholder).toBe('6');
    for (const label of ['Ladder rounds', 'Semis format', 'Finals format']) {
      expect(screen.getByLabelText(label), label).toBeTruthy();
    }
    expect(screen.queryByLabelText('Advance to bracket')).toBeNull();
    fireEvent.change(field('In the ladder (optional)'), { target: { value: '22' } });
    expect(setups.at(-1)?.ladderInLadder).toBe('22');
  });
});

/** The panel and the format panel as the Setup view feeds them: the head count typed in THE APP'S PLAN. */
function WithTypedCount({ typed }: { typed: string }) {
  const appPlan = useAppPlan(typed);
  return (
    <>
      <FormatPanel appPlan={appPlan} error='' onGenerate={() => {}} />
      <LadderPanel appPlan={appPlan} />
    </>
  );
}

describe('a head count typed for the app’s plan', () => {
  const placeholder = (label: string) => screen.getByLabelText<HTMLInputElement>(label).placeholder;

  it('31 typed and no roster: the whole plan, the app’s numbers as placeholders, no "Adjust rounds by hand"', () => {
    atCount(null);
    render(<WithTypedCount typed='31' />);
    expect(
      screen.getByText(
        '31 registered · 28 expected to play · 23 in the ladder · 5 out at the table · 13 games',
      ),
    ).toBeTruthy();
    expect(box('Round 5 · Room 3').textContent).toContain('72 up · 3 stay · 2 out');
    expect(outOf('Round 7').placeholder).toBe('3');
    expect(placeholder('Expected to play (optional)')).toBe('28');
    expect(placeholder('In the ladder (optional)')).toBe('23');
    expect(placeholder('Bracket rounds (optional)')).toBe('6');
    expect(screen.queryByRole('button', { name: 'Adjust rounds by hand' })).toBeNull();
  });

  it('leaves a loaded roster in charge: 31 loaded and 43 typed shows 31', () => {
    atCount(31);
    render(<WithTypedCount typed='43' />);
    expect(screen.getByText(/^31 registered · 28 expected to play · 23 in the ladder/)).toBeTruthy();
    expect(placeholder('In the ladder (optional)')).toBe('23');
    expect(screen.getByRole('button', { name: 'Adjust rounds by hand' })).toBeTruthy();
  });

  it('waits for a roster where the typed count is too many to work out', () => {
    atCount(null);
    render(<WithTypedCount typed='201' />);
    expect(element('ladder-summary').textContent).toBe(
      'Type a head count, or load the roster, to see the plan.',
    );
    expect(placeholder('In the ladder (optional)')).toBe('automatic');
  });
});

describe('a stored count that stayed behind a roster changed during play', () => {
  it('does not reach the panel or its fields: they count the roster’s 31', () => {
    atCount(31);
    current = { ...current, state: { ...current.state, confirmedCount: 43 } };
    const { unmount } = formatPanel();
    expect(screen.getByLabelText<HTMLInputElement>('In the ladder (optional)').placeholder).toBe('23');
    unmount();
    render(<LadderPanel />);
    expect(screen.getByText(/^31 registered · 28 expected to play · 23 in the ladder/)).toBeTruthy();
  });
});
