// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rosterFor } from '../../../domain/tournament/__tests__/test-fixtures';
import { ENTRY_ROUND_NONE_LABEL } from '../../../domain/tournament/entry-round';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { FormatPanel } from './FormatPanel';
import { LayeredPanel } from './LayeredPanel';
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

afterEach(cleanup);

const QUAL = { gameFormat: 'ffa-individual', poolingPhase: 'qual-table' } as const;

function atCount(count: number | null, setup: Partial<PersistedSetup> = {}) {
  const form = createDefaultSetup({ scheduleLogic: 'layered', ...QUAL, ...setup });
  current = {
    state: createDefaultTournamentState(
      count === null ? {} : { confirmedCount: count, players: rosterFor(form.gameFormat, count) },
    ),
    setup: form,
  };
}

const formatPanel = () => render(<FormatPanel error='' onGenerate={() => {}} />);

describe('the Setup panel of a layered bracket in head to head', () => {
  const SWISS_3V3 = { gameFormat: 'team-3v3', poolingPhase: 'swiss' } as const;

  it('3v3 at 31 after a Swiss: 24 in the bracket, one line for who stays in place of the top places, matches in the grid', () => {
    atCount(31, SWISS_3V3);
    render(<LayeredPanel />);
    expect(document.body.textContent).toContain(
      '31 registered · 28 expected to play · 24 in the bracket · 4 out at the table',
    );
    expect(document.getElementById('layered-head-to-head')?.textContent).toBe(
      "Every match's winner stays in its level, the loser drops one.",
    );
    expect(screen.queryByText('Top places of each room')).toBeNull();
    expect(screen.queryByLabelText(/The top places of each room/)).toBeNull();
    expect(document.getElementById('layered-best-losers')).toBeNull();
    expect(screen.getByLabelText('The rest of Semi-Final A')).toBeTruthy();
    const grid = document.querySelector('[data-grid="wide"]')?.textContent ?? '';
    expect(grid).toContain('8matches');
    expect(grid).not.toContain('top 1');
    cleanup();
    formatPanel();
    expect(document.body.textContent).toContain('4, 8 or 16 teams.');
  });

  it('1v1 at 53 after a table: the round with best losers, by pooling place', () => {
    atCount(53, { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' });
    render(<LayeredPanel />);
    expect(document.getElementById('layered-best-losers')?.textContent).toBe(
      'Round 4 - Lower: the 4 best-placed losers go on (by pooling place)',
    );
  });
});

describe('the Setup panel of a layered bracket for 2v2v2v2', () => {
  it('31 registered teams: 24 in the bracket, its reasons, the grid and the top-level hint in teams', () => {
    atCount(31, { gameFormat: 'team-2v2v2v2' });
    render(<LayeredPanel />);
    expect(document.body.textContent).toContain(
      '31 registered · 28 expected to play · 24 in the bracket · 4 out at the table',
    );
    const numbers = document.getElementById('layered-numbers')?.textContent ?? '';
    expect(numbers).toContain('two levels: three never seat in full rooms');
    expect(numbers).toContain('two full rooms of 4');
    expect(document.body.textContent).not.toContain('players');
    cleanup();
    formatPanel();
    expect(document.body.textContent).toContain('One, two or four full rooms (4, 8 or 16 teams).');
  });
});

describe('the Setup panel of a layered bracket for rooms of three and of five teams', () => {
  it('2v2v2 at 37 registered teams: 27 in the bracket, its reasons in teams and the top-level hint', () => {
    atCount(37, { gameFormat: 'team-2v2v2' });
    render(<LayeredPanel />);
    expect(document.body.textContent).toContain(
      '37 registered · 33 expected to play · 27 in the bracket · 6 out at the table',
    );
    const numbers = document.getElementById('layered-numbers')?.textContent ?? '';
    expect(numbers).toContain('2: Upper 9 · Lower 18');
    expect(numbers).toContain('three full rooms of 3: this bracket seats better than with two');
    expect(numbers).toContain('the usual 6 bracket rounds for two levels');
    expect(numbers).toContain('two levels: three never give a better bracket in full rooms');
    expect(document.body.textContent).not.toContain('players');
    cleanup();
    formatPanel();
    expect(document.body.textContent).toContain('One, two or three full rooms (3, 6 or 9 teams).');
  });

  it('2v2v2v2v2 at 31 registered teams: 20 in the bracket, the best 3rd of the Upper, the top-level hint', () => {
    atCount(31, { gameFormat: 'team-2v2v2v2v2' });
    render(<LayeredPanel />);
    expect(document.body.textContent).toContain(
      '31 registered · 28 expected to play · 20 in the bracket · 8 out at the table',
    );
    expect(document.body.textContent).toContain('the best 3rd place goes on with the top 2');
    cleanup();
    formatPanel();
    expect(document.body.textContent).toContain('One, two or five full rooms (5, 10 or 25 teams).');
  });
});

describe('the Setup panel of a layered bracket with no pooling phase', () => {
  it('37 registered: everyone who plays is in the bracket, and there is no figure for the table', () => {
    atCount(37, { poolingPhase: 'none' });
    render(<LayeredPanel />);
    expect(
      screen.getByText('37 registered · 33 expected to play · 33 in the bracket · 9 games'),
    ).toBeTruthy();
    expect(document.getElementById('layered-numbers')?.textContent).toContain(
      'everyone who plays goes on after the entry round',
    );
  });

  it('words its fields for the entry round, not for a table', () => {
    atCount(37, { poolingPhase: 'none' });
    formatPanel();
    const text = document.body.textContent ?? '';
    expect(text).toContain('a smaller number sends the rest out after the entry round');
    expect(text).toContain('The rounds after the entry round, Semi-Final B and the Final included.');
    expect(text).not.toContain('the table sends the rest out');
  });

  it('names the pooling choice for its warm-up and entry round', () => {
    atCount(37, { poolingPhase: 'none' });
    formatPanel();
    expect(screen.getByRole('option', { name: ENTRY_ROUND_NONE_LABEL })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'None — warm-up rounds, then the bracket' })).toBeNull();
  });

  it('leaves the words of a single elimination as they were', () => {
    atCount(37, { poolingPhase: 'none', scheduleLogic: 'single-elimination' });
    formatPanel();
    expect(screen.getByRole('option', { name: 'None — warm-up rounds, then the bracket' })).toBeTruthy();
  });
});

describe('the Setup panel of a layered bracket', () => {
  it('shows nothing for another schedule logic', () => {
    atCount(31, { scheduleLogic: 'waterfall-bracket' });
    render(<LayeredPanel />);
    expect(screen.queryByText('LAYERED BRACKET')).toBeNull();
  });

  it('asks for a roster', () => {
    atCount(null);
    render(<LayeredPanel />);
    expect(screen.getByText('Type a head count, or load the roster, to see the plan.')).toBeTruthy();
  });

  it('shows a refusal as an alert, in the words of generation', () => {
    atCount(18, { gameFormat: 'team-2v2v2v2v2', poolingPhase: 'none' });
    render(<LayeredPanel />);
    expect(document.getElementById('layered-summary')?.textContent).toMatch(
      /^No layered bracket fits 16 teams with no pooling phase\./,
    );
    expect(screen.queryByRole('button', { name: 'Adjust rounds by hand' })).toBeNull();
  });

  it('31 registered: the heading, the numbers with who set each, the rounds as boxes', () => {
    atCount(31);
    render(<LayeredPanel />);
    expect(
      screen.getByText(
        '31 registered · 28 expected to play · 23 in the bracket · 5 out at the table · 9 games',
      ),
    ).toBeTruthy();
    const numbers = within(document.getElementById('layered-numbers') as HTMLElement);
    expect(numbers.getByText("the app's: 9 in 10 of the 31 registered")).toBeTruthy();
    expect(numbers.getByText('2: Upper 8 · Lower 15')).toBeTruthy();
    const wide = within(document.querySelector('[data-grid="wide"]') as HTMLElement);
    expect(wide.getAllByText('Semi-Final A').length).toBeGreaterThan(0);
    expect(wide.getByText('Round 4')).toBeTruthy();
    expect(wide.getByText('Upper')).toBeTruthy();
    expect(wide.getByText('Lower')).toBeTruthy();
    expect(wide.getByText('4 wait for Semi-Final B · 4 out')).toBeTruthy();
  });

  it('draws one block per round for a phone, the same rounds as the grid', () => {
    atCount(53);
    render(<LayeredPanel />);
    const blocks = within(document.querySelector('[data-grid="phone"]') as HTMLElement);
    for (const title of ['Round 4', 'Round 5', 'Round 6', 'Semi-Final B', 'Final']) {
      expect(blocks.getAllByText(title).length, title).toBeGreaterThan(0);
    }
    expect(document.querySelectorAll('[data-grid="phone"] section')).toHaveLength(5);
  });

  it('80 registered: three levels, and the flag in words', () => {
    atCount(80);
    render(<LayeredPanel />);
    expect(document.getElementById('layered-flags')?.textContent).toBe(
      '1 room where more than half of the players do not stay in their level',
    );
    expect(
      within(document.querySelector('[data-grid="wide"]') as HTMLElement).getByText('Middle'),
    ).toBeTruthy();
  });

  it('shows a typed number as "yours"', () => {
    atCount(31, { layeredExpected: '26' });
    render(<LayeredPanel />);
    expect(within(document.getElementById('layered-numbers') as HTMLElement).getByText('yours')).toBeTruthy();
  });
});

describe('the line about the usual values', () => {
  it('is shown when the form differs, and its button sets the usual values and nothing else', () => {
    atCount(31);
    render(<LayeredPanel />);
    expect(screen.getByText(/The usual tournament has 4 table rounds/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual values' }));
    expect(setups).toHaveLength(1);
    expect(setups[0]).toMatchObject({
      qualRoundsOverride: '4',
      nonCountingRounds: '1',
      semisGames: '2',
      finalsGames: '2',
    });
    expect({
      ...setups[0],
      qualRoundsOverride: '',
      nonCountingRounds: '0',
      semisGames: '1',
      finalsGames: '3',
    }).toEqual(current.setup);
  });

  it('is not shown once the form has the usual values, and nothing is set without a press', () => {
    atCount(31, { qualRoundsOverride: '4', nonCountingRounds: '1', semisGames: '2', finalsGames: '2' });
    render(<LayeredPanel />);
    expect(screen.queryByText(/The usual tournament has/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use the usual values' })).toBeNull();
    expect(setups).toHaveLength(0);
  });
});

describe('the line about the usual values with no pooling phase', () => {
  it('is for the Semi-Finals and the Final only, and its button leaves the table rounds alone', () => {
    atCount(37, { poolingPhase: 'none' });
    render(<LayeredPanel />);
    expect(
      screen.getByText(/^The usual tournament has two games for the Semi-Finals and the Final/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use the usual values' }));
    expect(setups[0]).toMatchObject({ semisGames: '2', finalsGames: '2' });
    expect(setups[0].qualRoundsOverride).toBe(current.setup.qualRoundsOverride);
    expect(setups[0].nonCountingRounds).toBe(current.setup.nonCountingRounds);
  });

  it('is not shown once those games are the usual ones', () => {
    atCount(37, { poolingPhase: 'none', semisGames: '2', finalsGames: '2' });
    render(<LayeredPanel />);
    expect(screen.queryByText(/The usual tournament has/)).toBeNull();
  });
});

describe('"Adjust rounds by hand"', () => {
  const asked = (answer: boolean) => vi.spyOn(window, 'confirm').mockReturnValue(answer);

  it('after a confirm writes the worked-out text, with the formats of the selects, and makes it a Custom bracket', () => {
    atCount(31, { semisBestOf: '3' });
    const confirm = asked(true);
    render(<LayeredPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Adjust rounds by hand' }));
    expect(confirm.mock.calls[0][0]).toMatch(/no longer work the levels and rooms out/);
    expect(setups).toHaveLength(1);
    expect(setups[0].scheduleLogic).toBe('waterfall-bracket');
    expect(setups[0].waterfallGraph).toContain('Semi-Final A = 8 BO3');
    expect(setups[0].waterfallGraph).toContain('Qual: 1-8->Semi-Final A, 9-23->Round 4 - Lower');
    confirm.mockRestore();
  });

  it('changes nothing when the confirm is declined', () => {
    atCount(31);
    const confirm = asked(false);
    render(<LayeredPanel />);
    fireEvent.click(screen.getByRole('button', { name: 'Adjust rounds by hand' }));
    expect(setups).toHaveLength(0);
    confirm.mockRestore();
  });
});

describe('the Format panel', () => {
  it('offers the layered bracket for FFA after a qualification table, with its numbers as fields', () => {
    atCount(31, { scheduleLogic: 'single-elimination' });
    formatPanel();
    expect(screen.getByRole('option', { name: 'Layered bracket (the app writes it)' })).toBeTruthy();
    expect(screen.queryByLabelText('Expected to play (optional)')).toBeNull();
  });

  it.each([
    ['1v1 after a Swiss', { poolingPhase: 'swiss' as const, gameFormat: 'individual-1v1' as const }],
    ['3v3 after a group stage', { poolingPhase: 'group-stage' as const, gameFormat: 'team-3v3' as const }],
  ])('offers it for %s', (_what, setup) => {
    atCount(31, { scheduleLogic: 'single-elimination', ...setup });
    formatPanel();
    expect(screen.getByRole('option', { name: 'Layered bracket (the app writes it)' })).toBeTruthy();
  });

  it('offers it for a team format of three teams a room', () => {
    atCount(31, { scheduleLogic: 'single-elimination', gameFormat: 'team-2v2v2' });
    formatPanel();
    expect(screen.getByRole('option', { name: 'Layered bracket (the app writes it)' })).toBeTruthy();
  });

  it('offers it after no pooling phase: its warm-up and entry round are a table', () => {
    atCount(31, { scheduleLogic: 'single-elimination', poolingPhase: 'none' });
    formatPanel();
    expect(screen.getByRole('option', { name: 'Layered bracket (the app writes it)' })).toBeTruthy();
  });

  it('keeps the option while it is the chosen one, so the refusal can be read', () => {
    atCount(31, { gameFormat: 'team-2v2v2' });
    formatPanel();
    expect(screen.getByRole('option', { name: 'Layered bracket (the app writes it)' })).toBeTruthy();
  });

  it('shows the five numbers empty, with the app as placeholder, and the bracket formats; not the table advance', () => {
    atCount(31);
    formatPanel();
    const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
    expect(field('Expected to play (optional)').placeholder).toBe('28');
    expect(field('In the bracket (optional)').placeholder).toBe('23');
    expect(field('Bracket rounds (optional)').placeholder).toBe('4');
    expect(field('Top level (optional)').placeholder).toBe('8');
    expect(screen.getByRole('option', { name: 'Automatic: 2' })).toBeTruthy();
    for (const label of [
      'Expected to play (optional)',
      'In the bracket (optional)',
      'Bracket rounds (optional)',
      'Top level (optional)',
    ]) {
      expect(field(label).value).toBe('');
    }
    expect(screen.queryByLabelText('Advance to bracket')).toBeNull();
    expect(screen.queryByLabelText('Advance to bracket (optional)')).toBeNull();
    expect(screen.getByLabelText('Bracket rounds format')).toBeTruthy();
    expect(screen.getByLabelText('Semis format')).toBeTruthy();
    expect(screen.getByLabelText('Finals format')).toBeTruthy();
  });

  it('types a number into the form', () => {
    atCount(31);
    formatPanel();
    fireEvent.change(screen.getByLabelText('Expected to play (optional)'), { target: { value: '26' } });
    expect(setups.at(-1)?.layeredExpected).toBe('26');
    fireEvent.change(screen.getByLabelText('Levels (optional)'), { target: { value: '3' } });
    expect(setups.at(-1)?.layeredLevels).toBe('3');
  });

  it('shows the placeholder of a field given what else is typed', () => {
    atCount(31, { layeredExpected: '26' });
    formatPanel();
    expect(screen.getByLabelText<HTMLInputElement>('In the bracket (optional)').placeholder).toBe('22');
  });
});

describe('the top places of each room and the other half of Semi-Final A', () => {
  const topField = (name: string) =>
    screen.getByLabelText<HTMLInputElement>(`The top places of each room in ${name}`);

  it("has a field per level of every round, empty, with the app's number as placeholder", () => {
    atCount(53);
    render(<LayeredPanel />);
    expect(topField('Round 4 - Upper').placeholder).toBe('4');
    expect(topField('Round 4 - Lower').placeholder).toBe('5');
    expect(topField('Round 5 - Lower').placeholder).toBe('4');
    expect(topField('Round 6 - Lower').placeholder).toBe('4');
    expect(topField('Round 4 - Lower').value).toBe('');
    expect(screen.queryByLabelText('The top places of each room in Semi-Final A')).toBeNull();
  });

  it('keeps what is typed in the form line, and keeps the schedule logic: only Adjust rounds by hand makes a Custom bracket', () => {
    atCount(53);
    render(<LayeredPanel />);
    fireEvent.change(topField('Round 5 - Lower'), { target: { value: '4' } });
    expect(setups.at(-1)?.layeredTopCounts).toBe('Round 5 - Lower: 4');
    expect(setups.at(-1)?.scheduleLogic).toBe('layered');
    fireEvent.change(screen.getByLabelText('The rest of Semi-Final A'), { target: { value: 'wait' } });
    expect(setups.at(-1)?.layeredSemiOthers).toBe('wait');
    expect(setups.at(-1)?.scheduleLogic).toBe('layered');
  });

  it('shows a typed number as yours, and clearing the field takes the line out', () => {
    atCount(53, { layeredTopCounts: 'Round 5 - Lower: 4\nRound 6 - Lower: 4' });
    render(<LayeredPanel />);
    expect(topField('Round 5 - Lower').value).toBe('4');
    expect(within(topField('Round 5 - Lower').closest('li') as HTMLElement).getByText('yours')).toBeTruthy();
    fireEvent.change(topField('Round 5 - Lower'), { target: { value: '' } });
    expect(setups.at(-1)?.layeredTopCounts).toBe('Round 6 - Lower: 4');
  });

  it("shows the other half of Semi-Final A with the app's own choice, and what was typed as yours", () => {
    atCount(53);
    const { unmount } = render(<LayeredPanel />);
    expect(screen.getByRole('option', { name: 'Automatic: Play on in the level below' })).toBeTruthy();
    unmount();
    atCount(53, { layeredSemiOthers: 'wait' });
    render(<LayeredPanel />);
    const select = screen.getByLabelText<HTMLSelectElement>('The rest of Semi-Final A');
    expect(select.value).toBe('wait');
  });

  it('shows "no longer applies" beside a number for a level or round the plan does not have, and clears it on a press', () => {
    atCount(31, { layeredTopCounts: 'Round 5 - Middle: 3\nRound 4 - Lower: 4' });
    render(<LayeredPanel />);
    const line = document.querySelector('[data-no-longer-applies="Round 5 - Middle"]') as HTMLElement;
    expect(within(line).getByText('no longer applies')).toBeTruthy();
    expect(line.textContent).toContain('Round 5 - Middle');
    expect(line.textContent).toContain('the top 3');
    fireEvent.click(within(line).getByRole('button', { name: 'Clear' }));
    expect(setups.at(-1)?.layeredTopCounts).toBe('Round 4 - Lower: 4');
  });

  it('shows a refusal with the numbers that can be used, and the typed lines to clear', () => {
    atCount(53, { layeredTopCounts: 'Round 4 - Lower: 7' });
    render(<LayeredPanel />);
    expect(document.getElementById('layered-summary')?.textContent).toContain(
      'The top 7 of each room cannot be used in Round 4 - Lower; 6 can.',
    );
    const typed = within(document.getElementById('layered-typed-top-counts') as HTMLElement);
    expect(typed.getByText(/the top 7, yours/)).toBeTruthy();
    fireEvent.click(typed.getByRole('button', { name: 'Clear' }));
    expect(setups.at(-1)?.layeredTopCounts).toBe('');
  });
});

describe('the other half of Semi-Final A where the first semi-final is in the last round', () => {
  it('shows a typed choice as "no longer applies" with a Clear button, at 24 registered', () => {
    atCount(24, { layeredSemiOthers: 'wait' });
    render(<LayeredPanel />);
    const note = document.querySelector('[data-no-longer-applies="semi-others"]') as HTMLElement;
    expect(note.textContent).toBe('no longer applies');
    fireEvent.click(within(note.parentElement as HTMLElement).getByRole('button', { name: 'Clear' }));
    expect(setups.at(-1)?.layeredSemiOthers).toBe('');
  });

  it('shows nothing of the kind when it applies, or when nothing was typed', () => {
    atCount(53, { layeredSemiOthers: 'wait' });
    const { unmount } = render(<LayeredPanel />);
    expect(document.querySelector('[data-no-longer-applies="semi-others"]')).toBeNull();
    unmount();
    atCount(24);
    render(<LayeredPanel />);
    expect(document.querySelector('[data-no-longer-applies="semi-others"]')).toBeNull();
  });
});

/** The panel and the format panel as the Setup view feeds them: the head count typed in THE APP'S PLAN. */
function WithTypedCount({ typed }: { typed: string }) {
  const appPlan = useAppPlan(typed);
  return (
    <>
      <FormatPanel appPlan={appPlan} error='' onGenerate={() => {}} />
      <LayeredPanel appPlan={appPlan} />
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
        '31 registered · 28 expected to play · 23 in the bracket · 5 out at the table · 9 games',
      ),
    ).toBeTruthy();
    expect(document.getElementById('layered-grid')).toBeTruthy();
    expect(placeholder('Expected to play (optional)')).toBe('28');
    expect(placeholder('In the bracket (optional)')).toBe('23');
    expect(screen.queryByRole('button', { name: 'Adjust rounds by hand' })).toBeNull();
  });

  it('leaves a loaded roster in charge: 31 loaded and 43 typed shows 31', () => {
    atCount(31);
    render(<WithTypedCount typed='43' />);
    expect(screen.getByText(/^31 registered · 28 expected to play · 23 in the bracket/)).toBeTruthy();
    expect(placeholder('In the bracket (optional)')).toBe('23');
    expect(screen.getByRole('button', { name: 'Adjust rounds by hand' })).toBeTruthy();
  });

  it('waits for a roster where the typed count is too many to work out', () => {
    atCount(null);
    render(<WithTypedCount typed='201' />);
    expect(screen.getByText('Type a head count, or load the roster, to see the plan.')).toBeTruthy();
    expect(placeholder('In the bracket (optional)')).toBe('automatic');
  });
});

describe('a stored count that stayed behind a roster changed during play', () => {
  it('does not reach the panel or its fields: they count the roster’s 31', () => {
    atCount(31);
    current = { ...current, state: { ...current.state, confirmedCount: 43 } };
    const { unmount } = formatPanel();
    expect(screen.getByLabelText<HTMLInputElement>('In the bracket (optional)').placeholder).toBe('23');
    unmount();
    render(<LayeredPanel />);
    expect(screen.getByText(/^31 registered · 28 expected to play · 23 in the bracket/)).toBeTruthy();
  });
});

describe('the Setup panel of a head-to-head layered bracket with a rest or with best losers', () => {
  const SIXTEEN_WITH_REST = {
    gameFormat: 'team-2v2',
    poolingPhase: 'swiss',
    swissRoundsOverride: '4',
    layeredExpected: '16',
    layeredInBracket: '16',
    layeredRounds: '7',
  } as const;

  it('16 teams, 7 rounds typed: the rest line, the resting cell on both grids, no empty match box, no warning', () => {
    atCount(16, SIXTEEN_WITH_REST);
    render(<LayeredPanel />);
    expect(document.getElementById('layered-rests')?.textContent).toBe(
      'Round 7: the Upper rests. The losers of Round 6 - Upper join Round 8 - Lower; Semi-Final A can start as soon as Round 6 - Upper is done.',
    );
    for (const layout of ['wide', 'phone']) {
      const grid = document.querySelector(`[data-grid="${layout}"]`)?.textContent ?? '';
      expect(grid, layout).toContain('rests this round');
      expect(grid, layout).not.toMatch(/(^|\D)0matches/);
    }
    expect(document.getElementById('layered-best-losers')).toBeNull();
    expect(document.getElementById('layered-last-resort')).toBeNull();
  });

  it('30 players with 20 typed in the bracket: the warning under the best losers names 16 and 24', () => {
    atCount(30, { gameFormat: 'individual-1v1', layeredInBracket: '20' });
    render(<LayeredPanel />);
    const warning = document.getElementById('layered-last-resort');
    expect(warning?.textContent).toBe(
      'Best losers are the last resort. Without them: 16 or 24 in the bracket.',
    );
    expect(warning?.previousElementSibling?.id).toBe('layered-best-losers');
    expect(document.getElementById('layered-rests')).toBeNull();
  });

  it('has neither line in rooms of more than two', () => {
    atCount(31, { gameFormat: 'team-2v2v2v2' });
    render(<LayeredPanel />);
    expect(document.getElementById('layered-rests')).toBeNull();
    expect(document.getElementById('layered-last-resort')).toBeNull();
  });
});

describe('the hint under "Top level"', () => {
  it('stays the short bracket’s while the typed top level is refused', () => {
    atCount(18, { layeredTop: '16' });
    formatPanel();
    expect(document.body.textContent).toContain('One full room (8 players): a short bracket.');
  });
});
