// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { generated } from '../../domain/tournament/__tests__/test-fixtures';
import { renderApp } from '../../test-support/test-app';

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

afterEach(cleanup);

/** P5 scored in round 1, removed, and the round advanced: an admin can bring P5 back. */
const left = () => {
  const start = {
    ...generated(37, { poolingPhase: 'qual-table', qualAdv: '16', qualRoundsOverride: '5' }),
    started: true,
    tournamentId: 'unit-return-viewer',
  };
  return pressNextRound(removeRosterUnit(scoreCurrentRound(start, 0), 'P5'));
};

const fixtureOf = () => ({
  id: 'unit-return-viewer',
  state: left(),
  status: 'published' as const,
  tabs: ['Rankings'],
});

describe('the units that left in the organiser tools', () => {
  it('gives an admin the ABSENT row with ＋ Bring back', () => {
    const view = renderApp(fixtureOf(), { role: 'admin', tab: 'rankings' });
    expect(view.getByRole('button', { name: 'Bring back P5' })).toBeTruthy();
  });

  it('shows nothing of it to a viewer, or to an admin looking as a viewer', () => {
    const viewer = renderApp(fixtureOf(), { role: 'viewer', tab: 'rankings' });
    expect(viewer.queryByRole('button', { name: 'Bring back P5' })).toBeNull();
    expect(viewer.queryByText(/removed in Round/)).toBeNull();
    cleanup();
    const spectating = renderApp(fixtureOf(), { role: 'admin', tab: 'rankings', spectating: true });
    expect(spectating.queryByRole('button', { name: 'Bring back P5' })).toBeNull();
    expect(spectating.queryByText(/removed in Round/)).toBeNull();
  });
});
