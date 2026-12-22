import { createServerFn } from '@tanstack/react-start';
import { requireTourAdminPermission } from '../auth/server/tour-permissions.server';
import { readFirebaseOnce, transactFirebase, updateFirebase } from '../sync/firebase-admin.server';
import {
  copyableNotePictures,
  MAX_NOTE_PICTURES,
  type NotePictureEntry,
  notePicturesAfterRemoval,
  notePicturesAfterRename,
  notePicturesOf,
  storedNotePictures,
  validateNotePictureSlot,
  validateNotePictureRenames,
  validateNotePictureReuse,
  validateNotePicturesCopyInput,
  validateNotePictureUpload,
  withNotePicture,
  withNotePicturesAdded,
  withReusedNotePicture,
} from './note-pictures.shared';
import { newImageId, requestPaths, requireEditableTournament } from './tournament-store.server';

const FULL_MESSAGE = `A tournament holds at most ${MAX_NOTE_PICTURES} different settings pictures. Reuse one, or remove one from every box that shows it.`;
const GONE_MESSAGE = 'That picture was just removed. Choose another one or upload it again.';
const CHANGING = 'settings pictures';

const picturesPath = (tournamentPath: string) => `${tournamentPath}/info/notePictures`;

/**
 * Stores one shrunk picture in a settings box, replacing the box's picture, never going over the limit even when two
 * admins upload at once. The replaced image is deleted once the new one is listed, unless another box shows it too.
 */
export const uploadNotePicture = createServerFn({ method: 'POST' })
  .inputValidator(validateNotePictureUpload)
  .handler(async ({ data }): Promise<{ imageId: string }> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireEditableTournament(paths, CHANGING);
    const imageId = newImageId();
    await updateFirebase({ [`${paths.media}/${imageId}`]: data.dataUrl });
    let orphaned: string | undefined;
    const listed = await transactFirebase(picturesPath(paths.tournament), (current) => {
      const change = withNotePicture(current, data.roundName, data.slot, imageId);
      orphaned = change?.orphaned;
      return change && storedNotePictures(change.pictures);
    });
    if (!listed) {
      await updateFirebase({ [`${paths.media}/${imageId}`]: null });
      throw new Error(FULL_MESSAGE);
    }
    if (orphaned) await updateFirebase({ [`${paths.media}/${orphaned}`]: null });
    return { imageId };
  });

/** Puts a picture the tournament already has into a settings box; nothing new is stored. */
export const reuseNotePicture = createServerFn({ method: 'POST' })
  .inputValidator(validateNotePictureReuse)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireEditableTournament(paths, CHANGING);
    let found = false;
    let orphaned: string | undefined;
    await transactFirebase(picturesPath(paths.tournament), (current) => {
      const step = withReusedNotePicture(current, data.roundName, data.slot, data.imageId);
      found = step.found;
      orphaned = step.orphaned;
      return step.value;
    });
    if (!found) throw new Error(GONE_MESSAGE);
    if (orphaned) await updateFirebase({ [`${paths.media}/${orphaned}`]: null });
  });

/** Empties a settings box: unlists its picture, then deletes the image unless another box shows it too. */
export const deleteNotePicture = createServerFn({ method: 'POST' })
  .inputValidator(validateNotePictureSlot)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireEditableTournament(paths, CHANGING);
    let orphaned: string | undefined;
    await transactFirebase(picturesPath(paths.tournament), (current) => {
      const step = notePicturesAfterRemoval(current, data.roundName, data.slot);
      orphaned = step.orphaned;
      return step.value;
    });
    if (orphaned) await updateFirebase({ [`${paths.media}/${orphaned}`]: null });
  });

/**
 * Moves the pictures of renamed rounds to their new names, in one transaction (a rename of a round in the Setup's
 * graph carries its pictures). The image files stay where they are: their path is the image id, not the round name.
 * A picture a move leaves without a box is deleted.
 */
export const renameNotePictureRounds = createServerFn({ method: 'POST' })
  .inputValidator(validateNotePictureRenames)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireEditableTournament(paths, CHANGING);
    let dropped: string[] = [];
    await transactFirebase(picturesPath(paths.tournament), (current) => {
      const step = notePicturesAfterRename(current, data.renames);
      dropped = step.dropped;
      return step.value;
    });
    if (dropped.length) {
      await updateFirebase(Object.fromEntries(dropped.map((imageId) => [`${paths.media}/${imageId}`, null])));
    }
  });

/**
 * Reads each source picture once and gives it one new id, which every box that showed it takes over: the boxes of the
 * copy, and the images to store by their new id. A picture that can't be read is left out.
 */
async function readCopies(mediaPath: string, entries: NotePictureEntry[]) {
  const newIds = new Map<string, string>();
  const images = new Map<string, string>();
  for (const sourceId of new Set(entries.map(({ imageId }) => imageId))) {
    const image = await readFirebaseOnce(`${mediaPath}/${sourceId}`);
    if (typeof image !== 'string') continue;
    const imageId = newImageId();
    newIds.set(sourceId, imageId);
    images.set(imageId, image);
  }
  const copies = entries.flatMap((entry) => {
    const imageId = newIds.get(entry.imageId);
    return imageId ? [{ ...entry, imageId }] : [];
  });
  return { copies, images };
}

/**
 * Copies the pictures of one tournament into the same boxes of another, only into empty boxes and as far as the limit
 * leaves room; resolves with how many different pictures arrived. A round the copy renames (`renames`) is renamed in
 * the source's list first, so its pictures arrive under the new name and the target's own never move.
 */
export const copyNotePictures = createServerFn({ method: 'POST' })
  .inputValidator(validateNotePicturesCopyInput)
  .handler(async ({ data }): Promise<{ copied: number }> => {
    await requireTourAdminPermission();
    const from = requestPaths(data.fromTournamentId);
    const to = requestPaths(data.toTournamentId);
    await requireEditableTournament(to, CHANGING);
    const stored = await readFirebaseOnce(picturesPath(from.tournament));
    const source = notePicturesOf(notePicturesAfterRename(stored, data.renames ?? []).value);
    const target = notePicturesOf(await readFirebaseOnce(picturesPath(to.tournament)));
    const { copies, images } = await readCopies(from.media, copyableNotePictures(source, target));
    if (!copies.length) return { copied: 0 };
    await updateFirebase(Object.fromEntries([...images].map(([id, image]) => [`${to.media}/${id}`, image])));
    let applied: NotePictureEntry[] = [];
    const listed = await transactFirebase(picturesPath(to.tournament), (current) => {
      const addition = withNotePicturesAdded(current, copies);
      applied = addition?.applied ?? [];
      return addition && storedNotePictures(addition.pictures);
    });
    const kept = new Set(listed ? applied.map(({ imageId }) => imageId) : []);
    const unused = [...images.keys()].filter((id) => !kept.has(id));
    if (unused.length) {
      await updateFirebase(Object.fromEntries(unused.map((id) => [`${to.media}/${id}`, null])));
    }
    if (!listed) throw new Error(FULL_MESSAGE);
    return { copied: kept.size };
  });
