import { MAX_ROUND_NAME_LENGTH } from '../../domain/tournament/round-notes';
import type { NotePictures } from '../../domain/tournament/types';
import { marshalForFirebase, unmarshalFromFirebase } from '../sync/firebase-marshal';
import { isValidPathSegment, validateTournamentId } from '../sync/tournament-write.shared';
import { IMAGE_ID_PATTERN, validateImageDataUrl } from './screenshots.shared';

/** The most settings pictures one tournament holds, the lobby screenshots not counted. */
export const MAX_NOTE_PICTURES = 24;

/** The box a picture belongs to: the round's own (`round`) or one of its games (`g1`…`g9`). */
const NOTE_SLOT_PATTERN = /^(round|g[1-9])$/;

export interface NotePictureSlot {
  tournamentId: string;
  roundName: string;
  slot: string;
}

export interface UploadNotePictureInput extends NotePictureSlot {
  /** `data:image/webp;base64,…` (or png or jpeg). */
  dataUrl: string;
}

export interface ReuseNotePictureInput extends NotePictureSlot {
  /** A picture the tournament already lists in one of its boxes. */
  imageId: string;
}

export interface CopyNotePicturesInput {
  fromTournamentId: string;
  toTournamentId: string;
  /** The source's rounds that take another name in the copy: their pictures arrive under it. */
  renames?: RoundRename[];
}

/** One round renamed: its pictures move to the new name. */
export interface RoundRename {
  from: string;
  to: string;
}

export interface RenameNotePictureRoundsInput {
  tournamentId: string;
  renames: RoundRename[];
}

/** The most rounds one call renames (a graph has far fewer). */
const MAX_ROUND_RENAMES = 100;

/** One picture to put into a box of a tournament. */
export interface NotePictureEntry {
  roundName: string;
  slot: string;
  imageId: string;
}

function isStorableRoundName(name: unknown): name is string {
  return typeof name === 'string' && isValidPathSegment(name) && name.length <= MAX_ROUND_NAME_LENGTH;
}

export function validateNotePictureSlot(input: NotePictureSlot): NotePictureSlot {
  if (!input || typeof input !== 'object') throw new Error('Invalid settings picture.');
  const tournamentId = validateTournamentId(input.tournamentId);
  if (!isStorableRoundName(input.roundName)) throw new Error('Invalid round name.');
  if (typeof input.slot !== 'string' || !NOTE_SLOT_PATTERN.test(input.slot)) {
    throw new Error('Invalid settings box.');
  }
  return { tournamentId, roundName: input.roundName, slot: input.slot };
}

/** A list of rounds renamed at once: each name once on either side, and none to itself. */
function validateRoundRenames(input: unknown): RoundRename[] {
  if (!Array.isArray(input) || input.length > MAX_ROUND_RENAMES) throw new Error('Invalid rename.');
  const renames = input.map((rename: RoundRename): RoundRename => {
    if (!rename || typeof rename !== 'object') throw new Error('Invalid rename.');
    if (!isStorableRoundName(rename.from) || !isStorableRoundName(rename.to)) {
      throw new Error('Invalid round name.');
    }
    return { from: rename.from, to: rename.to };
  });
  const distinct = (pick: (rename: RoundRename) => string) =>
    new Set(renames.map(pick)).size === renames.length;
  if (renames.some(({ from, to }) => from === to) || !distinct((r) => r.from) || !distinct((r) => r.to)) {
    throw new Error('Invalid rename.');
  }
  return renames;
}

export function validateNotePictureRenames(
  input: RenameNotePictureRoundsInput,
): RenameNotePictureRoundsInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid rename.');
  return {
    tournamentId: validateTournamentId(input.tournamentId),
    renames: validateRoundRenames(input.renames),
  };
}

export function validateNotePictureUpload(input: UploadNotePictureInput): UploadNotePictureInput {
  const slot = validateNotePictureSlot(input);
  return { ...slot, dataUrl: validateImageDataUrl(input.dataUrl, 'picture') };
}

export function validateNotePictureReuse(input: ReuseNotePictureInput): ReuseNotePictureInput {
  const slot = validateNotePictureSlot(input);
  if (typeof input.imageId !== 'string' || !IMAGE_ID_PATTERN.test(input.imageId)) {
    throw new Error('Invalid picture.');
  }
  return { ...slot, imageId: input.imageId };
}

export function validateNotePicturesCopyInput(input: CopyNotePicturesInput): CopyNotePicturesInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid copy.');
  const fromTournamentId = validateTournamentId(input.fromTournamentId);
  const toTournamentId = validateTournamentId(input.toTournamentId);
  if (fromTournamentId === toTournamentId) {
    throw new Error('A tournament cannot copy settings pictures onto itself.');
  }
  const renames = input.renames === undefined ? {} : { renames: validateRoundRenames(input.renames) };
  return { fromTournamentId, toTournamentId, ...renames };
}

/** The pictures in the stored (marshalled) map; an entry with a bad round name, box or image id is ignored. */
export function notePicturesOf(stored: unknown): NotePictures {
  const decoded = unmarshalFromFirebase(stored);
  const pictures: NotePictures = {};
  if (typeof decoded !== 'object' || decoded === null || Array.isArray(decoded)) return pictures;
  for (const [roundName, slots] of Object.entries(decoded)) {
    if (!isStorableRoundName(roundName) || typeof slots !== 'object' || slots === null) continue;
    const valid = Object.entries(slots).filter(
      (entry): entry is [string, string] =>
        NOTE_SLOT_PATTERN.test(entry[0]) && typeof entry[1] === 'string' && IMAGE_ID_PATTERN.test(entry[1]),
    );
    if (valid.length > 0) pictures[roundName] = Object.fromEntries(valid);
  }
  return pictures;
}

const imageIdsOf = (pictures: NotePictures): Set<string> =>
  new Set(Object.values(pictures).flatMap((slots) => Object.values(slots)));

/** How many different pictures the boxes show: one shown in several boxes counts once. */
export function notePictureCount(pictures: NotePictures): number {
  return imageIdsOf(pictures).size;
}

/** A settings box, by its round and its slot in it. */
export interface NotePictureBox {
  roundName: string;
  slot: string;
}

/** A stored picture and the boxes that show it. */
export interface NotePictureUse {
  imageId: string;
  boxes: NotePictureBox[];
}

export function picturesInUse(pictures: NotePictures): NotePictureUse[] {
  const boxes = new Map<string, NotePictureBox[]>();
  for (const [roundName, slots] of Object.entries(pictures)) {
    for (const [slot, imageId] of Object.entries(slots)) {
      boxes.set(imageId, [...(boxes.get(imageId) ?? []), { roundName, slot }]);
    }
  }
  return [...boxes].map(([imageId, shown]) => ({ imageId, boxes: shown }));
}

/** The map as it is stored: empty values marked, so nothing is deleted by Firebase. */
export function storedNotePictures(pictures: NotePictures): unknown {
  return marshalForFirebase(pictures);
}

function pictureIn(pictures: NotePictures, roundName: string, slot: string): string | undefined {
  return Object.hasOwn(pictures, roundName) ? pictures[roundName][slot] : undefined;
}

function withPictureIn(
  pictures: NotePictures,
  roundName: string,
  slot: string,
  imageId: string,
): NotePictures {
  return { ...pictures, [roundName]: { ...pictures[roundName], [slot]: imageId } };
}

export interface NotePicturesChange {
  pictures: NotePictures;
  /** The id of the picture the change took out of its box, when no other box lists it: its image can be deleted. */
  orphaned?: string;
}

/** `pictures` as changed, with the picture `taken` out of a box marked as orphaned if no box lists it any more. */
function changeTo(pictures: NotePictures, taken: string | undefined): NotePicturesChange {
  return taken && !imageIdsOf(pictures).has(taken) ? { pictures, orphaned: taken } : { pictures };
}

/**
 * The pictures with a new `imageId` in a box, or `undefined` when that would make more than the limit. A picture
 * already in the box is replaced: that stays within the limit, unless another box still shows the replaced one.
 */
export function withNotePicture(
  stored: unknown,
  roundName: string,
  slot: string,
  imageId: string,
): NotePicturesChange | undefined {
  const current = notePicturesOf(stored);
  const pictures = withPictureIn(current, roundName, slot, imageId);
  if (notePictureCount(pictures) > MAX_NOTE_PICTURES) return undefined;
  return changeTo(pictures, pictureIn(current, roundName, slot));
}

export interface NotePictureReuse {
  /** What the transaction writes: the map with the picture in the box, or the stored value as it is. */
  value: unknown;
  /** The id of the replaced picture, when no box lists it any more. */
  orphaned?: string;
  /** False when no box lists the chosen picture any more, so there is nothing to reuse. */
  found: boolean;
}

/**
 * The step of a transaction that puts a picture the tournament already has into a box. Like
 * `notePicturesAfterRemoval` it never returns `undefined`. The limit is not checked: reusing adds no picture.
 */
export function withReusedNotePicture(
  stored: unknown,
  roundName: string,
  slot: string,
  imageId: string,
): NotePictureReuse {
  const current = notePicturesOf(stored);
  const found = imageIdsOf(current).has(imageId);
  const taken = pictureIn(current, roundName, slot);
  if (!found || taken === imageId) return { value: stored ?? null, found };
  const { pictures, orphaned } = changeTo(withPictureIn(current, roundName, slot, imageId), taken);
  return { value: storedNotePictures(pictures), found, ...(orphaned && { orphaned }) };
}

/** The pictures with a box emptied; a round left without pictures is dropped. */
export function withoutNotePicture(stored: unknown, roundName: string, slot: string): NotePicturesChange {
  const current = notePicturesOf(stored);
  const removed = pictureIn(current, roundName, slot);
  if (!removed) return { pictures: current };
  const { [slot]: _removed, ...rest } = current[roundName];
  const { [roundName]: _round, ...others } = current;
  return changeTo(Object.keys(rest).length > 0 ? { ...others, [roundName]: rest } : others, removed);
}

export interface NotePictureRemoval {
  /** What the transaction writes: the map without the box, or the stored value as it is when the box was empty. */
  value: unknown;
  /** The id of the picture taken out of its box, when no other box lists it. */
  orphaned?: string;
}

/**
 * The step of a transaction that empties a box. It never aborts (returns `undefined`): the Admin SDK's first call sees
 * `null` when nothing is cached, and an aborted transaction is not retried, so a map that exists would be left as it
 * is. Writing the stored value back makes the server check it and call again with the real one.
 */
export function notePicturesAfterRemoval(
  stored: unknown,
  roundName: string,
  slot: string,
): NotePictureRemoval {
  if (!pictureIn(notePicturesOf(stored), roundName, slot)) return { value: stored ?? null };
  const { pictures, orphaned } = withoutNotePicture(stored, roundName, slot);
  return { value: storedNotePictures(pictures), ...(orphaned && { orphaned }) };
}

export interface NotePicturesAddition {
  pictures: NotePictures;
  /** The entries put in: those whose box was empty, as far as the limit leaves room. */
  applied: NotePictureEntry[];
}

/**
 * The pictures with `entries` added to their boxes, only where the box is empty; `undefined` when that would make
 * more than the limit.
 */
export function withNotePicturesAdded(
  stored: unknown,
  entries: NotePictureEntry[],
): NotePicturesAddition | undefined {
  const pictures = notePicturesOf(stored);
  const applied: NotePictureEntry[] = [];
  for (const entry of entries) {
    if (Object.hasOwn(pictures, entry.roundName) && pictures[entry.roundName][entry.slot]) continue;
    pictures[entry.roundName] = { ...pictures[entry.roundName], [entry.slot]: entry.imageId };
    applied.push(entry);
  }
  return notePictureCount(pictures) > MAX_NOTE_PICTURES ? undefined : { pictures, applied };
}

/**
 * The entries of `source` whose box is empty in `target`, in order. A picture shown in several boxes takes room once:
 * the limit leaves out the entries of the pictures it has no room for.
 */
export function copyableNotePictures(source: NotePictures, target: NotePictures): NotePictureEntry[] {
  let room = Math.max(MAX_NOTE_PICTURES - notePictureCount(target), 0);
  const entries = Object.entries(source).flatMap(([roundName, slots]) =>
    Object.entries(slots)
      .filter(([slot]) => !pictureIn(target, roundName, slot))
      .map(([slot, imageId]) => ({ roundName, slot, imageId })),
  );
  const taken = new Set<string>();
  return entries.filter(({ imageId }) => {
    if (taken.has(imageId)) return true;
    if (room === 0) return false;
    room -= 1;
    taken.add(imageId);
    return true;
  });
}

export interface NotePictureRenaming {
  /** What the transaction writes: the map with the rounds moved, or the stored value as it is when nothing moved. */
  value: unknown;
  /** The ids of pictures a move left without any box (the new name already held a picture in theirs): their images can be deleted. */
  dropped: string[];
}

/**
 * The step of a transaction that renames rounds: each round's boxes move to its new name, all at once (so "Round 4"
 * to "Round 5" and "Round 5" to "Round 6" never collide). A name that is not itself renamed and already holds a
 * picture in a box keeps it; the moved picture is dropped. Like `notePicturesAfterRemoval` it never returns
 * `undefined`: the first call may see `null` when nothing is cached, and an aborted transaction is not retried, so
 * the stored value goes back as it is when nothing moves and the server calls again with the real one.
 */
export function notePicturesAfterRename(stored: unknown, renames: RoundRename[]): NotePictureRenaming {
  const current = notePicturesOf(stored);
  const target = new Map(renames.map(({ from, to }) => [from, to]));
  if (!Object.keys(current).some((name) => target.has(name))) return { value: stored ?? null, dropped: [] };
  const moved: NotePictures = {};
  for (const [name, slots] of Object.entries(current)) if (!target.has(name)) moved[name] = slots;
  const dropped: string[] = [];
  for (const [name, slots] of Object.entries(current)) {
    const to = target.get(name);
    if (to === undefined) continue;
    const kept = Object.hasOwn(moved, to) ? moved[to] : {};
    dropped.push(
      ...Object.entries(slots)
        .filter(([slot]) => slot in kept)
        .map(([, imageId]) => imageId),
    );
    moved[to] = { ...slots, ...kept };
  }
  const listed = imageIdsOf(moved);
  return {
    value: storedNotePictures(moved),
    dropped: [...new Set(dropped)].filter((imageId) => !listed.has(imageId)),
  };
}
