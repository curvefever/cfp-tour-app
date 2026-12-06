// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FixtureTournament } from '../../../e2e/screens/fixtures';
import { renderApp } from '../../test-support/test-app';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { buildQualWaterfall, QUAL_GRAPH } from '../../domain/tournament/__tests__/qual-waterfall';
import type { TournamentState } from '../../domain/tournament/types';

// Only what reaches the network is replaced, as in the other render tests of the shell.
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

/** A Custom bracket with no pooling phase, the warm-up played and the entry round in play (32 registered). */
const inEntryRound = (): TournamentState =>
  pressNextRound(scoreCurrentRound(buildQualWaterfall(32, QUAL_GRAPH, { poolingPhase: 'none' }), 0));

const fixtureOf = (state: TournamentState): FixtureTournament => ({
  id: 'entry-round',
  state,
  status: 'published',
  tabs: ['Entry round'],
});

describe('an entry round, as the people following the tournament read it', () => {
  it('names the Standings tab and its explanation "Entry round"', () => {
    const view = renderApp(fixtureOf(inEntryRound()), { role: 'viewer', tab: 'standings' });
    expect(view.getAllByText('Entry round').length).toBeGreaterThan(0);
    expect(view.getAllByText('How the entry round works').length).toBeGreaterThan(0);
    expect(view.queryByText('Qualification')).toBeNull();
  });
});
