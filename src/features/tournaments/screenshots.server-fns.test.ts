import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFirebaseValue, fakeFirebaseWrites, resetFakeFirebase } from '../../test-support/fake-firebase';
import { IMAGE_DATA_URL, lifecycleOf, testPaths } from '../../test-support/server-test-data';
import { MAX_SCREENSHOTS } from './screenshots.shared';
import { deleteScreenshot, uploadScreenshot } from './screenshots.server-fns';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('../sync/firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

const paths = testPaths('cup');
const listed = ['image001', 'image002'];

function seedTournament(status: 'published' | 'finished', screenshots = listed) {
  resetFakeFirebase({
    [`${paths.tournament}/lifecycle`]: lifecycleOf(status),
    [`${paths.tournament}/info/screenshots`]: screenshots,
    ...Object.fromEntries(screenshots.map((id) => [`${paths.media}/${id}`, IMAGE_DATA_URL])),
  });
}

describe('screenshot server functions', () => {
  beforeEach(() => {
    permission.require.mockClear();
  });

  it('refuses an upload and a delete on a finished tournament, and writes nothing', async () => {
    seedTournament('finished');
    const message = 'This tournament is finished. Reopen it to change its screenshots.';
    await expect(
      uploadScreenshot({ data: { tournamentId: 'cup', dataUrl: IMAGE_DATA_URL } }),
    ).rejects.toThrow(message);
    await expect(deleteScreenshot({ data: { tournamentId: 'cup', imageId: 'image001' } })).rejects.toThrow(
      message,
    );
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('leaves no orphan image when the list is full', async () => {
    const full = Array.from({ length: MAX_SCREENSHOTS }, (_, index) => `image00${index}`);
    seedTournament('published', full);
    await expect(
      uploadScreenshot({ data: { tournamentId: 'cup', dataUrl: IMAGE_DATA_URL } }),
    ).rejects.toThrow(`A tournament holds at most ${MAX_SCREENSHOTS} screenshots. Delete one first.`);
    expect(fakeFirebaseValue(`${paths.tournament}/info/screenshots`)).toEqual(full);
    expect(Object.keys(fakeFirebaseValue(paths.media) as object).sort()).toEqual(full);
  });

  it('writes nothing when the admin permission is refused', async () => {
    seedTournament('published');
    permission.require.mockRejectedValueOnce(new Error('Not an admin.'));
    await expect(
      uploadScreenshot({ data: { tournamentId: 'cup', dataUrl: IMAGE_DATA_URL } }),
    ).rejects.toThrow('Not an admin.');
    expect(fakeFirebaseWrites()).toBe(0);
  });
});
