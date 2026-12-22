import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fakeFirebaseValue,
  fakeFirebaseWrites,
  resetFakeFirebase,
  updateFirebase,
} from '../../test-support/fake-firebase';
import { IMAGE_DATA_URL, lifecycleOf, testPaths } from '../../test-support/server-test-data';
import {
  copyNotePictures,
  deleteNotePicture,
  reuseNotePicture,
  uploadNotePicture,
} from './note-pictures.server-fns';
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

/** The different image ids the tournament lists in its settings boxes, sorted. */
const listedImages = (paths: { tournament: string }) => {
  const rounds = Object.values(
    (fakeFirebaseValue(picturesOf(paths)) ?? {}) as Record<string, Record<string, string>>,
  );
  return [...new Set(rounds.flatMap((boxes) => Object.values(boxes)))].sort();
};
/** The image ids stored under its media, sorted. */
const storedImages = (paths: { media: string }) => Object.keys(fakeFirebaseValue(paths.media) ?? {}).sort();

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

  // Whatever a case did, the images stored for the target are exactly those its boxes list.
  afterEach(() => expect(storedImages(target)).toEqual(listedImages(target)));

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
    ).rejects.toThrow(
      `A tournament holds at most ${MAX_NOTE_PICTURES} different settings pictures. Reuse one, or remove one from every box that shows it.`,
    );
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

  const box = (roundName: string, slot: string) => ({ tournamentId: 'target', roundName, slot });
  const picturesIn = () => fakeFirebaseValue(picturesOf(target));

  it('lists a reused picture twice and stores nothing new', async () => {
    resetFakeFirebase(seedTournament(target, 1, 2));
    await reuseNotePicture({ data: { ...box('Final', 'g1'), imageId: imageId(1) } });
    expect(picturesIn()).toEqual({
      'Round 1': { round: imageId(1) },
      'Round 2': { round: imageId(2) },
      Final: { g1: imageId(1) },
    });
    expect(storedImages(target)).toEqual([imageId(1), imageId(2)]);
  });

  it('keeps a shared image while a box shows it, and deletes it with the last one', async () => {
    resetFakeFirebase(seedTournament(target, 1, 2));
    await reuseNotePicture({ data: { ...box('Final', 'g1'), imageId: imageId(1) } });
    await deleteNotePicture({ data: box('Round 1', 'round') });
    expect(picturesIn()).not.toHaveProperty('Round 1');
    expect(storedImages(target)).toEqual([imageId(1), imageId(2)]);
    await deleteNotePicture({ data: box('Final', 'g1') });
    expect(storedImages(target)).toEqual([imageId(2)]);
  });

  it('keeps a shared image when an upload replaces one of its uses', async () => {
    resetFakeFirebase(seedTournament(target, 1, 1));
    await reuseNotePicture({ data: { ...box('Final', 'g1'), imageId: imageId(1) } });
    await uploadNotePicture({ data: { ...box('Final', 'g1'), dataUrl: IMAGE_DATA_URL } });
    expect(storedImages(target)).toHaveLength(2);
    expect(storedImages(target)).toContain(imageId(1));
  });

  it('deletes the image a reused picture replaces, when no other box shows it', async () => {
    resetFakeFirebase(seedTournament(target, 1, 2));
    await reuseNotePicture({ data: { ...box('Round 2', 'round'), imageId: imageId(1) } });
    expect(storedImages(target)).toEqual([imageId(1)]);
  });

  it('refuses a picture another admin has just removed, and writes nothing', async () => {
    resetFakeFirebase(seedTournament(target, 1, 2));
    await deleteNotePicture({ data: box('Round 1', 'round') });
    const before = picturesIn();
    await expect(
      reuseNotePicture({ data: { ...box('Round 2', 'round'), imageId: imageId(1) } }),
    ).rejects.toThrow('That picture was just removed. Choose another one or upload it again.');
    expect(picturesIn()).toEqual(before);
  });

  it('writes nothing when the admin permission is refused to a reuse', async () => {
    resetFakeFirebase(seedTournament(target, 1, 1));
    permission.require.mockRejectedValueOnce(new Error('Not an admin.'));
    await expect(
      reuseNotePicture({ data: { ...box('Final', 'round'), imageId: imageId(1) } }),
    ).rejects.toThrow('Not an admin.');
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('refuses a reuse on a finished tournament', async () => {
    resetFakeFirebase(seedTournament(target, 1, 1, 'finished'));
    const before = picturesIn();
    await expect(
      reuseNotePicture({ data: { ...box('Final', 'round'), imageId: imageId(1) } }),
    ).rejects.toThrow('finished');
    expect(picturesIn()).toEqual(before);
  });

  it('copies a shared picture as one image, listed in every box that showed it', async () => {
    const { images } = picturesInRounds(source, 1, 2);
    resetFakeFirebase({
      ...seedTournament(target, 101, 101),
      [`${source.tournament}/lifecycle`]: lifecycleOf('published'),
      [picturesOf(source)]: {
        Final: { round: imageId(1), g1: imageId(1), g2: imageId(2) },
        Semis: { round: imageId(1) },
      },
      ...images,
    });
    const { copied } = await copyNotePictures({
      data: { fromTournamentId: 'source', toTournamentId: 'target' },
    });
    expect(copied).toBe(2);
    expect(storedImages(target)).toHaveLength(3);
    const stored = picturesIn() as { Final: Record<string, string>; Semis: Record<string, string> };
    expect(stored.Final.g1).toBe(stored.Final.round);
    expect(stored.Semis.round).toBe(stored.Final.round);
    expect(stored.Final.g2).not.toBe(stored.Final.round);
  });

  it('keeps a copied image listed in at least one box when others were filled meanwhile', async () => {
    const { images } = picturesInRounds(source, 1, 1);
    resetFakeFirebase({
      ...seedTournament(target, 101, 101),
      [`${source.tournament}/lifecycle`]: lifecycleOf('published'),
      [picturesOf(source)]: { Final: { round: imageId(1), g1: imageId(1) } },
      ...images,
    });
    concurrent.onMediaRead = () =>
      updateFirebase({
        [`${picturesOf(target)}/Final/round`]: imageId(90),
        [`${target.media}/${imageId(90)}`]: IMAGE_DATA_URL,
      });
    const { copied } = await copyNotePictures({
      data: { fromTournamentId: 'source', toTournamentId: 'target' },
    });
    expect(copied).toBe(1);
    expect(storedImages(target)).toHaveLength(3);
  });

  const shiftByOne = [
    { from: 'Round 4', to: 'Round 5' },
    { from: 'Round 5', to: 'Round 6' },
  ];
  const copyRenamed = (renames = shiftByOne) =>
    copyNotePictures({ data: { fromTournamentId: 'source', toTournamentId: 'target', renames } });

  it("copies a picture under its round's new name and leaves the own picture of the old name where it is", async () => {
    resetFakeFirebase({ ...seedTournament(source, 4, 4), ...seedTournament(target, 104, 104) });
    await updateFirebase({ [picturesOf(target)]: { 'Round 4': { round: imageId(104) } } });
    const { copied } = await copyRenamed();
    expect(copied).toBe(1);
    const stored = picturesIn() as Record<string, Record<string, string>>;
    expect(stored['Round 4']).toEqual({ round: imageId(104) });
    expect(stored['Round 5'].round).toBeDefined();
    expect(Object.keys(stored)).toEqual(['Round 4', 'Round 5']);
  });

  it('skips a box already filled under the new name, and stores no image for it', async () => {
    resetFakeFirebase({ ...seedTournament(source, 4, 4), ...seedTournament(target, 5, 5) });
    const { copied } = await copyRenamed();
    expect(copied).toBe(0);
    expect(picturesIn()).toEqual({ 'Round 5': { round: imageId(5) } });
    expect(storedImages(target)).toEqual([imageId(5)]);
  });

  it('stores a source picture shared by two renamed rounds once', async () => {
    const { images } = picturesInRounds(source, 4, 4);
    resetFakeFirebase({
      ...seedTournament(target, 101, 101),
      [`${source.tournament}/lifecycle`]: lifecycleOf('published'),
      [picturesOf(source)]: { 'Round 4': { round: imageId(4) }, 'Round 5': { round: imageId(4) } },
      ...images,
    });
    const { copied } = await copyRenamed();
    expect(copied).toBe(1);
    expect(storedImages(target)).toHaveLength(2);
    const stored = picturesIn() as Record<string, Record<string, string>>;
    expect(stored['Round 6']).toEqual(stored['Round 5']);
    expect(stored['Round 4']).toBeUndefined();
  });

  it('refuses a bad list of renames', async () => {
    resetFakeFirebase({ ...seedTournament(source, 4, 4), ...seedTournament(target, 101, 101) });
    await expect(copyRenamed([{ from: 'Round 4', to: 'Round 4' }])).rejects.toThrow('Invalid rename.');
    expect(storedImages(target)).toEqual([imageId(101)]);
  });
});
