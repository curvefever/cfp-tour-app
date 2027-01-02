// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LADDER_SETUP } from '../../../domain/tournament/__tests__/ladder-test-support';
import { rosterFor } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { BracketVersionsPanel } from './BracketVersionsPanel';
import { LadderPanel } from './LadderPanel';
import { LayeredPanel } from './LayeredPanel';

let current: { state: ReturnType<typeof createDefaultTournamentState>; setup: PersistedSetup };
/** Draws the panels again after a change of the form. */
let redraw = () => {};

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    ...current,
    updateState: () => {},
    updateSetup: (change: (current: PersistedSetup) => PersistedSetup) => {
      current = { ...current, setup: change(current.setup) };
      redraw();
    },
    setup: current.setup,
  }),
}));

afterEach(cleanup);

type TypedCount = { count: number | null; tooMany: boolean };

/** The versions panel above the brackets' own panels, as Setup lays them out; each change of the form draws them again. */
function show(count: number | null, setup: Partial<PersistedSetup> = {}, appPlan?: TypedCount) {
  const form = createDefaultSetup({ scheduleLogic: 'ladder', ...LADDER_SETUP, ...setup });
  current = {
    state: createDefaultTournamentState(
      count === null ? {} : { confirmedCount: count, players: rosterFor(form.gameFormat, count) },
    ),
    setup: form,
  };
  const panels = () => (
    <>
      <BracketVersionsPanel appPlan={appPlan} />
      <LayeredPanel appPlan={appPlan} />
      <LadderPanel appPlan={appPlan} />
    </>
  );
  const view = render(panels());
  redraw = () => view.rerender(panels());
}

const row = (logic: string) => document.querySelector(`[data-version="${logic}"]`) as HTMLElement;
const gamesField = () => screen.getByLabelText<HTMLInputElement>(/Games in all/);
const useThis = (name: string) => screen.getByRole('button', { name: `Use this: ${name}` });

describe('the versions panel', () => {
  it('shows one line a bracket, with its figures, the one in use marked and without a button', () => {
    show(31);
    expect(screen.getByRole('heading', { name: 'VERSIONS FOR 31 PLAYERS' })).toBeTruthy();
    expect(
      [...document.querySelectorAll('[data-version]')].map((line) => line.getAttribute('data-version')),
    ).toEqual(['layered', 'ladder']);
    expect(row('ladder').textContent).toContain(
      'Ladderin usesuggested10rounds in all23in it5out at the table13games',
    );
    expect(within(row('ladder')).queryByRole('button')).toBeNull();
    expect(within(row('layered')).getByRole('button').textContent).toBe('Use this');
  });

  it('shows "rounds in all" on every planned line, and not on a refused one', () => {
    show(53);
    const planned = [...document.querySelectorAll<HTMLElement>('[data-version]')];
    expect(planned.map((line) => within(line).getAllByText('rounds in all').length)).toEqual([1, 1, 1, 1]);
    cleanup();
    show(20);
    expect(within(row('layered')).getByText('rounds in all')).toBeTruthy();
    expect(within(row('ladder')).queryByText('rounds in all')).toBeNull();
  });

  it.each([
    ['none', ['layered', 'ladder']],
    ['qual-table', ['layered', 'ladder']],
  ] as const)('2v2v2v2 with pooling %s: lists %j', (poolingPhase, logics) => {
    show(31, { gameFormat: 'team-2v2v2v2', poolingPhase });
    expect(
      [...document.querySelectorAll('[data-version]')].map((line) => line.getAttribute('data-version')),
    ).toEqual(logics);
    expect(within(row('ladder')).queryByRole('button')).toBeNull();
    expect(screen.getByText('LADDER')).toBeTruthy();
  });

  it('marks no line with a schedule logic the app does not write, and offers every one', () => {
    show(31, { scheduleLogic: 'single-elimination' });
    expect(screen.queryByText('in use')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Use this/ })).toHaveLength(2);
  });

  it('"Use this" chooses the bracket, and its own panel follows', () => {
    show(31);
    expect(screen.getByText('LADDER')).toBeTruthy();
    fireEvent.click(useThis('Layered bracket'));
    expect(current.setup.scheduleLogic).toBe('layered');
    expect(screen.getByText('LAYERED BRACKET')).toBeTruthy();
    expect(screen.queryByText('LADDER')).toBeNull();
    expect(row('layered').textContent).toContain('in use');
    fireEvent.click(useThis('Ladder'));
    expect(current.setup.scheduleLogic).toBe('ladder');
    expect(screen.getByText('LADDER')).toBeTruthy();
  });

  it('"Games in all" writes the setting, and the lines and the panel below are planned to it', () => {
    show(43);
    expect(gamesField().placeholder).toBe('any');
    fireEvent.change(gamesField(), { target: { value: '13' } });
    expect(current.setup.gamesTarget).toBe('13');
    expect(within(row('ladder')).getByText('13 ✓').className).toContain('text-cfp-green-text');
    expect(document.getElementById('ladder-numbers')?.textContent).toContain('13, your games in all');
  });

  it('shows why a number of games cannot be read, with the lines as with none', () => {
    show(31);
    const before = row('ladder').textContent;
    fireEvent.change(gamesField(), { target: { value: '99' } });
    const refusal = 'Games in all must be a whole number from 1 to 60 — got "99".';
    // Once under the header, once by the ladder's own panel below.
    expect(screen.getAllByText(refusal)).toHaveLength(2);
    expect(row('ladder').textContent).toBe(before);
  });

  it('keeps a bracket that cannot be planned, with its refusal and "Use this"', () => {
    show(20, { scheduleLogic: 'layered' });
    expect(row('ladder').textContent).toContain('A ladder needs at least 18');
    expect(row('ladder').querySelector('[role="img"]')).toBeNull();
    fireEvent.click(useThis('Ladder'));
    expect(document.getElementById('ladder-summary')?.textContent).toContain('A ladder needs at least 18');
  });

  it('plans for the typed head count before a roster is loaded', () => {
    show(null, {}, { count: 43, tooMany: false });
    expect(screen.getByRole('heading', { name: 'VERSIONS FOR 43 PLAYERS' })).toBeTruthy();
    expect(row('ladder').textContent).toContain('30in it');
    fireEvent.click(useThis('Layered bracket'));
    const below = document.getElementById('layered-summary')?.textContent;
    expect(below).toContain('43 registered · 39 expected to play');
  });

  it('waits for a head count, with the field there already', () => {
    show(null);
    expect(screen.getByRole('heading', { name: 'VERSIONS' })).toBeTruthy();
    expect(document.getElementById('bracket-versions')?.textContent).toBe(
      'Type a head count, or load the roster, to see the plan.',
    );
    expect(gamesField()).toBeTruthy();
  });
});

describe('the layered bracket with the other number of levels', () => {
  const layeredRows = () =>
    [...document.querySelectorAll('[data-version="layered"]')].map((line) =>
      line.getAttribute('data-levels'),
    );

  it('FFA at 53: a "Layered, 3 levels" line, whose "Use this" chooses the layered bracket with 3 levels', () => {
    show(53);
    expect(layeredRows()).toEqual([null, '3']);
    fireEvent.click(useThis('Layered, 3 levels'));
    expect([current.setup.scheduleLogic, current.setup.layeredLevels]).toEqual(['layered', '3']);
    // The plan in use now has three levels: the other line is the plan of two.
    expect(screen.getByText('Layered, 2 levels')).toBeTruthy();
  });

  it('3v3 at 31 after a Swiss (head to head): the layered line and "Layered, 3 levels"', () => {
    show(31, { gameFormat: 'team-3v3', poolingPhase: 'swiss', scheduleLogic: 'layered' });
    expect(screen.getByRole('heading', { name: 'VERSIONS FOR 31 TEAMS' })).toBeTruthy();
    expect(layeredRows()).toEqual([null, '3']);
    expect(screen.getByRole('button', { name: 'Use this: Layered, 3 levels' })).toBeTruthy();
  });
});

describe('the suggested bracket', () => {
  const lines = () => [...document.querySelectorAll<HTMLElement>('[data-version]')];
  const marked = () => lines().filter((line) => within(line).queryByText('suggested') !== null);
  const WHY = 'In simulations the ladder ranked the strongest best at this length.';

  it('carries the badge and its reason under the line', () => {
    show(31, { scheduleLogic: 'layered' });
    expect(marked()).toEqual([row('ladder')]);
    // The fixture's semi-finals and Final are of two games, which were not simulated: the reason says so.
    const reason = `${WHY} The simulations played one game a round and three in the Final, not these match formats.`;
    expect(within(row('ladder')).getByText(reason).className).toContain('text-muted');
    expect(within(row('layered')).queryByText(WHY)).toBeNull();
  });

  it('"Use this" on "Ladder, 8 bracket rounds" chooses the ladder with 8 rounds, then marked on its own line', () => {
    show(53, { scheduleLogic: 'layered' });
    fireEvent.click(useThis('Ladder, 8 bracket rounds'));
    expect([current.setup.scheduleLogic, current.setup.ladderRounds]).toEqual(['ladder', '8']);
    expect(screen.queryByText('Ladder, 8 bracket rounds')).toBeNull();
    expect(marked()).toHaveLength(1);
    expect(marked()[0].textContent).toContain('Ladderin usesuggested');
    expect(marked()[0].textContent).toContain(WHY);
  });

  it('is not marked while the panel waits for a head count', () => {
    show(null);
    expect(screen.queryByText('suggested')).toBeNull();
  });
});
