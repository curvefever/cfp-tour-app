import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFirebaseValue, fakeFirebaseWrites, resetFakeFirebase } from '../../test-support/fake-firebase';
import { lifecycleOf, testPaths } from '../../test-support/server-test-data';
import { writeTournamentPatch } from './tournament-write.server-fns';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('./firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

const paths = testPaths('cup');

describe('writeTournamentPatch', () => {
  beforeEach(() => {
    permission.require.mockClear();
  });

  it('refuses the patch of a stale admin tab once the tournament is finished, and writes nothing', async () => {
    resetFakeFirebase({
      [`${paths.tournament}/lifecycle`]: lifecycleOf('finished'),
      [`${paths.tournament}/title`]: 'Autumn Cup',
    });
    await expect(
      writeTournamentPatch({ data: { tournamentId: 'cup', patch: { title: 'Another title' } } }),
    ).rejects.toThrow('This tournament is finished. Reopen it to change it.');
    expect(fakeFirebaseWrites()).toBe(0);
    expect(fakeFirebaseValue(`${paths.tournament}/title`)).toBe('Autumn Cup');
  });
});
