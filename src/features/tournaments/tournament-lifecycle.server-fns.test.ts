import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtureTournaments,
  loadedState,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { STALE_DRAW_MESSAGE } from '../../domain/tournament/pre-start-roster';
import { tournamentWinners } from '../../domain/tournament/rankings';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import {
  FAKE_SERVER_NOW,
  fakeFirebaseValue,
  fakeFirebaseWrites,
  resetFakeFirebase,
} from '../../test-support/fake-firebase';
import { testPaths } from '../../test-support/server-test-data';
import { marshalForFirebase, unmarshalFromFirebase } from '../sync/firebase-marshal';
import { createTournament, finishTournament, startTournament } from './tournament-lifecycle.server-fns';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('../sync/firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

function fixtureNamed(id: string): FixtureTournament {
  const found = fixtureTournaments().find((fixture) => fixture.id === id);
  if (!found) throw new Error(`No fixture ${id}.`);
  return found;
}

/** The database holding `fixture` as the app stores it. */
function seedFixture(fixture: FixtureTournament) {
  resetFakeFirebase({ [testPaths(fixture.id).tournament]: storedState(fixture) });
}

describe('tournament lifecycle server functions', () => {
  beforeEach(() => {
    permission.require.mockClear();
  });

  describe('startTournament', () => {
    const drawn = fixtureNamed('drawn-ffa-31');
    const paths = testPaths(drawn.id);
    const start = () => startTournament({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } });

    it('starts a tournament once', async () => {
      seedFixture(drawn);
      await start();
      expect(fakeFirebaseValue(`${paths.tournament}/started`)).toBe(true);
      expect(fakeFirebaseValue(`${paths.index}/started`)).toBe(true);
      await expect(start()).rejects.toThrow('This tournament has already started.');
    });

    it('refuses the second of two simultaneous starts at the claim', async () => {
      seedFixture(drawn);
      const results = await Promise.allSettled([start(), start()]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect((refused?.reason as Error).message).toBe('This tournament has already started.');
    });

    it('leaves no started flag when the draw no longer fits the roster', async () => {
      seedFixture(drawn);
      const fewerPlayers = marshalForFirebase(drawn.state.players.slice(1));
      await expect(
        startTournament({ data: { tournamentId: drawn.id, patch: { players: fewerPlayers } } }),
      ).rejects.toThrow(STALE_DRAW_MESSAGE);
      expect(fakeFirebaseValue(`${paths.tournament}/started`)).not.toBe(true);
      expect(fakeFirebaseWrites()).toBe(0);
    });
  });

  it('stores the winners of the stored tournament when it is finished, though the call carries none', async () => {
    const complete = fixtureNamed('ffa37-final-complete');
    seedFixture(complete);
    const expected = tournamentWinners(loadedState(complete));
    expect(expected.length).toBeGreaterThan(0);
    await finishTournament({ data: { tournamentId: complete.id } });
    const paths = testPaths(complete.id);
    expect(unmarshalFromFirebase(fakeFirebaseValue(`${paths.index}/winners`))).toEqual(expected);
    expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/status`)).toBe('finished');
  });

  it('stores a test run on the test site even when the call says it is not one', async () => {
    resetFakeFirebase();
    await createTournament({
      data: {
        tournamentId: 'new-cup',
        state: createDefaultTournamentState(),
        setup: createDefaultSetup(),
        testRun: false,
      },
    });
    const paths = testPaths('new-cup');
    expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/testRun`)).toBe(true);
    expect(fakeFirebaseValue(`${paths.index}/testRun`)).toBe(true);
    expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/createdAt`)).toBe(FAKE_SERVER_NOW);
  });
});
