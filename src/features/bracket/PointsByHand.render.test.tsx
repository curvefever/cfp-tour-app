// @vitest-environment jsdom
import { cleanup, fireEvent, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tableCorrectedAfterExit } from '../../domain/tournament/__tests__/past-room-fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { setPointsByHand } from '../../domain/tournament/points-by-hand';
import type { TournamentState } from '../../domain/tournament/types';
import { unfoldEverything } from '../../test-support/bracket-rows';
import { renderApp } from '../../test-support/test-app';
import { CORRECTED_AFTER_EXIT_LINE } from '../tournament/components/hand-points-text';

vi.mock('../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/firebase-client')>()),
  subscribePresence: () => () => {},
  subscribeServerClockOffset: () => () => {},
}));
vi.mock('../presence/presence.server-fns', () => ({ setSetupPresence: () => Promise.resolve(null) }));
vi.mock('../auth/server/session-check.server-fns', () => ({ checkSession: () => Promise.resolve('valid') }));
vi.mock('../version/build-id.server-fns', async () => {
  const { TOUR_BUILD_ID } = await import('../version/build-id');
  return { getLiveBuild: () => Promise.resolve(TOUR_BUILD_ID) };
});

window.matchMedia ??= (query) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// Each test renders the whole app on a Swiss of 31: more than the default five seconds when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

afterEach(cleanup);

type Tab = 'bracket' | 'standings';

function pageOf(
  shown: TournamentState,
  role: 'admin' | 'viewer',
  updates: TournamentState[] = [],
  tab: Tab = 'bracket',
) {
  // One page at a time: a second render replaces the first.
  cleanup();
  const view = renderApp(
    {
      id: 'points-by-hand',
      state: { ...shown, tournamentId: 'points-by-hand' },
      status: 'published',
      tabs: ['Bracket'],
    },
    {
      role,
      tab,
      context: {
        updateState: (value) => updates.push(typeof value === 'function' ? value(shown) : value),
      },
    },
  );
  if (tab === 'bracket') unfoldEverything(view.container);
  return view;
}

/** Swiss 31: rounds 1 and 2 played and sent on, round 3 in play and not scored. */
function swiss31(): TournamentState {
  const built = buildState({
    label: 'Swiss 31',
    count: 31,
    teams: false,
    setup: { gameFormat: 'individual-1v1', oddCountStrategy: 'bye', poolingPhase: 'swiss', qualAdv: '16' },
  }) as TournamentState;
  return pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0));
}

const state = swiss31();
const inPlay = 2;
const seated = (roundIndex: number) =>
  state.assignments[roundIndex].find((entry) => entry.room !== null)!.name;
const buttonIn = (scope: HTMLElement, name: string) =>
  within(scope).getByRole('button', { name: `Points by hand for ${name}` });
/** The card of a unit on a bye in the page. */
const byeCardOf = (view: ReturnType<typeof pageOf>, name: string) =>
  within(view.container)
    .getAllByText('BYE')
    .map((badge) => badge.closest('.rounded-xs') as HTMLElement)
    .find((card) => card.textContent?.includes(name)) as HTMLElement;
/** The open correction box: its caption's card. */
const boxOf = (view: ReturnType<typeof pageOf>) =>
  within(view.container).getByText(/^Correct /, { selector: 'div' }).parentElement as HTMLElement;

function fill(view: ReturnType<typeof pageOf>, points: string, reason: string) {
  fireEvent.change(view.getByLabelText('Points'), { target: { value: points } });
  fireEvent.change(view.getByLabelText('Reason'), { target: { value: reason } });
}

describe('points by hand on the rows of a room in play', () => {
  const name = seated(inPlay);

  it('an admin gets the button on each row, a viewer none', () => {
    expect(
      pageOf(state, 'admin').getAllByRole('button', { name: /^Points by hand for / }).length,
    ).toBeGreaterThan(20);
    expect(pageOf(state, 'viewer').queryAllByRole('button', { name: /^Points by hand for / })).toHaveLength(
      0,
    );
  });

  it('opens Points and Reason with Set and Clear, Clear waiting for a value', () => {
    const view = pageOf(state, 'admin');
    fireEvent.click(buttonIn(view.container, name));
    expect(view.getByLabelText('Points')).toBeTruthy();
    expect(view.getByLabelText('Reason')).toBeTruthy();
    expect(view.getByRole('button', { name: 'Set' })).toBeTruthy();
    expect((view.getByRole('button', { name: 'Clear' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Set writes the value to the tournament, and the row then carries the ✎ with its reason', () => {
    const updates: TournamentState[] = [];
    const view = pageOf(state, 'admin', updates);
    fireEvent.click(buttonIn(view.container, name));
    fill(view, '0.5', 'Late start');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    expect(updates).toHaveLength(1);
    expect(updates[0].pointsByHand?.r2?.[name]).toEqual({ points: 0.5, reason: 'Late start' });
  });

  it('refuses a value the rules refuse and writes nothing', () => {
    const updates: TournamentState[] = [];
    const view = pageOf(state, 'admin', updates);
    fireEvent.click(buttonIn(view.container, name));
    fill(view, '-1', 'Why');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    expect(view.getByText('Points: a number from 0, with at most one decimal.')).toBeTruthy();
    fill(view, '1', '');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    expect(view.getByText('Reason: 1 to 60 characters.')).toBeTruthy();
    expect(updates).toHaveLength(0);
  });

  it('Clear gives the round its own points back', () => {
    const set = setPointsByHand(state, inPlay, name, { points: 2, reason: 'Bye point' });
    const updates: TournamentState[] = [];
    const view = pageOf(set, 'admin', updates);
    fireEvent.click(buttonIn(view.container, name));
    expect((view.getByLabelText('Points') as HTMLInputElement).value).toBe('2');
    fireEvent.click(view.getByRole('button', { name: 'Clear' }));
    expect(updates[0].pointsByHand?.r2?.[name]).toBeUndefined();
  });
});

describe('points by hand in a past round', () => {
  const name = seated(1);
  const set = setPointsByHand(state, 1, name, { points: 7.5, reason: 'Late start' });

  it('everyone sees the ✎ on the row with its reason', () => {
    for (const role of ['viewer', 'admin'] as const) {
      const view = pageOf(set, role);
      const marks = view.getAllByRole('button', { name: `Points by hand: ${name}` });
      expect(marks.length).toBeGreaterThan(0);
      fireEvent.focus(marks[0]);
      expect(view.getByRole('tooltip').textContent).toBe('7.5 points by hand · Late start');
      if (role === 'viewer') {
        expect(view.queryAllByRole('button', { name: /^Points by hand for / })).toHaveLength(0);
      }
    }
  });

  it('inside the ✎ box a value is a draft: nothing is written until Save', () => {
    const updates: TournamentState[] = [];
    const room = state.assignments[1].find((entry) => entry.name === name)!.room as number;
    const view = pageOf(state, 'admin', updates);
    const roomLetter = String.fromCharCode(64 + room);
    fireEvent.click(view.getAllByRole('button', { name: `Correct Room ${roomLetter} of Round 2` })[0]);
    fireEvent.click(buttonIn(boxOf(view), name));
    fill(view, '3', 'Penalty reversed');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(updates[0].pointsByHand?.r1?.[name]).toEqual({ points: 3, reason: 'Penalty reversed' });
  });

  it('Cancel drops a value set in the box', () => {
    const updates: TournamentState[] = [];
    const room = state.assignments[1].find((entry) => entry.name === name)!.room as number;
    const view = pageOf(state, 'admin', updates);
    fireEvent.click(
      view.getAllByRole('button', { name: `Correct Room ${String.fromCharCode(64 + room)} of Round 2` })[0],
    );
    fireEvent.click(buttonIn(boxOf(view), name));
    fill(view, '3', 'Reason');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(updates).toHaveLength(0);
  });
});

describe('the button of a team row', () => {
  it('names the team, not its id', () => {
    const built = buildState({
      label: 'Swiss of teams',
      count: 31,
      setup: { gameFormat: 'team-2v2', oddCountStrategy: 'bye', poolingPhase: 'swiss', qualAdv: '16' },
      teams: true,
    }) as TournamentState;
    const teams = pressNextRound(scoreCurrentRound(built, 2));
    const names = pageOf(teams, 'admin')
      .getAllByRole('button', { name: /^Points by hand for / })
      .map((button) => button.getAttribute('aria-label'));

    expect(names.length).toBeGreaterThan(8);
    for (const label of names) expect(label).toMatch(/^Points by hand for Team \d+$/);
  });
});

describe('the bye card', () => {
  const byeName = state.byes[1][0];

  it('gives an admin the button, writes the value straight away and shows the ✎ afterwards', () => {
    const updates: TournamentState[] = [];
    const view = pageOf(state, 'admin', updates);
    fireEvent.click(buttonIn(byeCardOf(view, byeName), byeName));
    fill(view, '0', 'Left the lobby');
    fireEvent.click(view.getByRole('button', { name: 'Set' }));
    expect(updates[0].pointsByHand?.r1?.[byeName]).toEqual({ points: 0, reason: 'Left the lobby' });
    const marked = pageOf(updates[0], 'viewer');
    expect(marked.getAllByRole('button', { name: `Points by hand: ${byeName}` }).length).toBeGreaterThan(0);
  });

  it('is not offered to a viewer', () => {
    const view = pageOf(state, 'viewer');
    expect(view.queryAllByRole('button', { name: `Points by hand for ${byeName}` })).toHaveLength(0);
  });
});

describe('the Standings', () => {
  const name = seated(1);
  const set = setPointsByHand(state, 1, name, { points: 7.5, reason: 'Late start' });

  it('show a ✎ after the unit total with the round and the reason', () => {
    const view = pageOf(set, 'viewer', [], 'standings');
    const marks = view.getAllByRole('button', { name: `Points by hand: ${name}` });
    fireEvent.focus(marks[0]);
    expect(within(view.container).getAllByRole('tooltip')[0].textContent).toMatch(
      /^Round 2: 7\.5 points by hand · Late start$/,
    );
  });

  it('say nothing of a correction after the exit before the bracket was drawn', () => {
    const view = pageOf(set, 'viewer', [], 'standings');
    expect(view.queryByText(CORRECTED_AFTER_EXIT_LINE)).toBeNull();
  });

  it('say the bracket kept the table when points were set after it was drawn', () => {
    const { entry, roundIndex, last } = tableCorrectedAfterExit();
    const result = setPointsByHand(entry, roundIndex, last, { points: 50, reason: 'Reason' });
    const view = pageOf(result, 'viewer', [], 'standings');
    expect(view.getAllByText(CORRECTED_AFTER_EXIT_LINE).length).toBeGreaterThan(0);
  });
});
