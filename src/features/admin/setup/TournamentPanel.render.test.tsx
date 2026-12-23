// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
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

describe('the tournament name in Setup', () => {
  it('is handed over as a change of the name alone, run on the tournament as it is then', () => {
    const updateState = vi.fn();
    const state: TournamentState = { ...createDefaultTournamentState(), tournamentId: 'cup', title: 'Cup' };
    const view = renderApp(
      { id: 'cup', state, status: 'published', tabs: [] },
      { role: 'admin', tab: 'admin', context: { updateState } },
    );
    fireEvent.change(view.getByLabelText('Name'), { target: { value: 'Winter Cup' } });

    const theirs = { ...state, scheduledAt: 123 };
    expect(lastUpdate(updateState, theirs)).toEqual({ ...theirs, title: 'Winter Cup' });
  });
});
