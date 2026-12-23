// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadedState, type FixtureTournament } from '../../../../e2e/screens/fixtures';
import { buildState } from '../../../domain/tournament/__tests__/play-through';
import { unitDisplay } from '../../../domain/tournament/roster';
import type { TournamentState } from '../../../domain/tournament/types';
import { lastUpdate, renderApp } from '../../../test-support/test-app';

vi.mock('../../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../sync/firebase-client')>()),
  subscribePresence: () => () => {},
  subscribeServerClockOffset: () => () => {},
}));
vi.mock('../../presence/presence.server-fns', () => ({ setSetupPresence: () => Promise.resolve(null) }));
vi.mock('../../auth/server/session-check.server-fns', () => ({
  checkSession: () => Promise.resolve('valid'),
}));
vi.mock('../../version/build-id.server-fns', async () => {
  const { TOUR_BUILD_ID } = await import('../../version/build-id');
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

afterEach(cleanup);

/** An FFA of 37 with its first qualification round in play. */
function inQualification(): FixtureTournament {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { poolingPhase: 'qual-table', qualRoundsOverride: '4', nonCountingRounds: '0', qualAdv: '24' },
  }) as TournamentState;
  const state: TournamentState = { ...built, started: true, tournamentId: 'cup' };
  return { id: 'cup', state, status: 'published', tabs: [] };
}

function openAdmin() {
  const updateState = vi.fn();
  const tournament = inQualification();
  const view = renderApp(tournament, { role: 'admin', tab: 'admin', context: { updateState } });
  const state = loadedState(tournament);
  /** What the change handed over makes of a newer tournament: the one shown, renamed by another admin. */
  const onNewer = (theirs: TournamentState = { ...state, title: 'Theirs' }) =>
    lastUpdate(updateState, theirs);
  return { view, state, onNewer };
}

describe('the live corrections hand over a change that can be run again', () => {
  it('for the line-up', () => {
    const { view, state, onNewer } = openAdmin();
    const [first, second] = [1, 2].map(
      (room) => state.assignments[0].find((entry) => entry.room === room)!.name,
    );
    const roomOf = (name: string) => view.getByLabelText(`Room for ${unitDisplay(state, name).label}`);
    fireEvent.change(roomOf(first), { target: { value: '2' } });
    fireEvent.change(roomOf(second), { target: { value: '1' } });
    fireEvent.click(view.getByRole('button', { name: 'Save line-up' }));

    const again = onNewer();

    expect(again.title).toBe('Theirs');
    expect(again.assignments[0].find((entry) => entry.name === first)!.room).toBe(2);
    const marked: TournamentState = { ...state, absences: { 'r0-rm1-p0': 'absent' } };
    expect(onNewer(marked)).toBe(marked);
  });

  it('for the advancement', () => {
    const { view, state, onNewer } = openAdmin();
    fireEvent.change(view.getByLabelText(/^Advance to bracket/), { target: { value: '16' } });
    fireEvent.click(view.getByRole('button', { name: 'Save advancement' }));

    const again = onNewer();

    expect(again.title).toBe('Theirs');
    expect(again.cfg.qualAdv).toBe(16);
    // A decision on the cut of the old number, stored meanwhile: the edit would drop it.
    const decided = { ...state, tieResolutions: { 'qual-cutoff': ['Player 01'] } } as never;
    expect(onNewer(decided)).toBe(decided);
  });
});
