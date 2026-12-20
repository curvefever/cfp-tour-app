import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeFirebaseValue, resetFakeFirebase, updateFirebase } from '../../test-support/fake-firebase';
import { IMAGE_DATA_URL, lifecycleOf, testPaths } from '../../test-support/server-test-data';
import { copyNotePictures, uploadNotePicture } from './note-pictures.server-fns';
import { MAX_NOTE_PICTURES } from './note-pictures.shared';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));
/** Runs once when a media image is read, to play another admin changing the target meanwhile. */
const concurrent = vi.hoisted(() => ({ onMediaRead: undefined as (() => Promise<void>) | undefined }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('../sync/firebase-admin.server', async () => {
  const fake = await import('../../test-support/fake-firebase');
  return {
    ...fake,
    readFirebaseOnce: async (path: string) => {
      const value = await fake.readFirebaseOnce(path);
      if (path.includes('/media/') && concurrent.onMediaRead) {
        const hook = concurrent.onMediaRead;
        concurrent.onMediaRead = undefined;
        await hook();
      }
      return value;
    },
  };
});
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

const source = testPaths('source');
const target = testPaths('target');
const picturesOf = (paths: { tournament: string }) => `${paths.tournament}/info/notePictures`;
const imageId = (round: number) => `picture${String(round).padStart(2, '0')}`;

/** The image ids the tournament lists in its settings boxes, sorted. */
const listedImages = (paths: { tournament: string }) =>
  Object.values(fakeFirebaseValue(picturesOf(paths)) as Record<string, { round: string }>)
    .map((box) => box.round)
    .sort();
/** The image ids stored under its media, sorted. */
const storedImages = (paths: { media: string }) =>
  Object.keys(fakeFirebaseValue(paths.media) as object).sort();

/** Pictures in the `round` box of rounds `from` to `to`, with their images stored under `paths.media`. */
function picturesInRounds(paths: { media: string }, from: number, to: number) {
  const rounds = Array.from({ length: to - from + 1 }, (_, index) => from + index);
  return {
    pictures: Object.fromEntries(rounds.map((round) => [`Round ${round}`, { round: imageId(round) }])),
    images: Object.fromEntries(rounds.map((round) => [`${paths.media}/${imageId(round)}`, IMAGE_DATA_URL])),
  };
}

function seedTournament(
  paths: { tournament: string; media: string },
  from: number,
  to: number,
  status: 'published' | 'finished' = 'published',
) {
  const { pictures, images } = picturesInRounds(paths, from, to);
  return {
    [`${paths.tournament}/lifecycle`]: lifecycleOf(status),
    [picturesOf(paths)]: pictures,
    ...images,
  };
}

describe('settings picture server functions', () => {
  beforeEach(() => {
    permission.require.mockClear();
    concurrent.onMediaRead = undefined;
  });

  it('deletes the image a new picture replaces', async () => {
    resetFakeFirebase(seedTournament(target, 1, 1));
    const { imageId: added } = await uploadNotePicture({
      data: { tournamentId: 'target', roundName: 'Round 1', slot: 'round', dataUrl: IMAGE_DATA_URL },
    });
    expect(fakeFirebaseValue(picturesOf(target))).toEqual({ 'Round 1': { round: added } });
    expect(Object.keys(fakeFirebaseValue(target.media) as object)).toEqual([added]);
  });

  it('leaves no orphan image when the list is full', async () => {
    resetFakeFirebase(seedTournament(target, 1, MAX_NOTE_PICTURES));
    const before = fakeFirebaseValue(picturesOf(target));
    await expect(
      uploadNotePicture({
        data: { tournamentId: 'target', roundName: 'Final', slot: 'round', dataUrl: IMAGE_DATA_URL },
      }),
    ).rejects.toThrow(`A tournament holds at most ${MAX_NOTE_PICTURES} settings pictures. Delete one first.`);
    expect(fakeFirebaseValue(picturesOf(target))).toEqual(before);
    expect(Object.keys(fakeFirebaseValue(target.media) as object)).toHaveLength(MAX_NOTE_PICTURES);
  });

  it('copies only as many pictures as the target has room for, and lists every copy it stores', async () => {
    resetFakeFirebase({
      ...seedTournament(source, 1, 5),
      ...seedTournament(target, 101, 100 + MAX_NOTE_PICTURES - 2),
    });
    const { copied } = await copyNotePictures({
      data: { fromTournamentId: 'source', toTournamentId: 'target' },
    });
    expect(copied).toBe(2);
    expect(listedImages(target)).toHaveLength(MAX_NOTE_PICTURES);
    expect(storedImages(target)).toEqual(listedImages(target));
  });

  it('deletes the copies it could not list when another admin fills a box meanwhile', async () => {
    resetFakeFirebase({ ...seedTournament(source, 1, 3), ...seedTournament(target, 101, 101) });
    concurrent.onMediaRead = () =>
      updateFirebase({
        [`${picturesOf(target)}/Round 1/round`]: imageId(90),
        [`${target.media}/${imageId(90)}`]: IMAGE_DATA_URL,
      });
    const { copied } = await copyNotePictures({
      data: { fromTournamentId: 'source', toTournamentId: 'target' },
    });
    // Round 1's box is taken by then: Rounds 2 and 3 are copied, and the image copied for Round 1 is deleted again.
    expect(copied).toBe(2);
    expect(listedImages(target)).toHaveLength(4);
    expect(storedImages(target)).toEqual(listedImages(target));
  });
});
