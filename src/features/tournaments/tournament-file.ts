import type { PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { notePicturesOf, picturesInUse, type NotePictureBox } from './note-pictures.shared';
import { screenshotIdsOf, validateImageDataUrl } from './screenshots.shared';
import {
  cleanSetup,
  DAMAGED_FILE_MESSAGE,
  importedStateRefusal,
  isRecord,
  NEWER_FILE_MESSAGE,
} from './tournament-lifecycle.shared';

/** The file an exported tournament is saved as, and what an import reads back from it. */

const KIND = 'curve-tournament';
const VERSION = 1;
const NOT_A_TOURNAMENT_MESSAGE = 'This file is not an exported tournament.';

export interface TournamentFile {
  kind: typeof KIND;
  version: typeof VERSION;
  /** Epoch milliseconds. */
  exportedAt: number;
  /** As the app holds it, without the database's markers. */
  tournament: TournamentState;
  setup: PersistedSetup;
  /** Image id → data URL. */
  images: Record<string, string>;
}

export type TournamentFileContent = Pick<TournamentFile, 'exportedAt' | 'setup' | 'images'> & {
  state: TournamentState;
};

export type ParsedTournamentFile = { ok: true; file: TournamentFile } | { ok: false; message: string };

/**
 * One picture to give the copy: a lobby screenshot, or a settings picture with its first box and the others that
 * show it. `dataUrl` is null when the file does not hold the picture.
 */
export type PictureToSend =
  | { kind: 'screenshot'; dataUrl: string | null }
  | { kind: 'settings'; dataUrl: string | null; box: NotePictureBox; reuses: NotePictureBox[] };

export function buildTournamentFile({ state, ...content }: TournamentFileContent): TournamentFile {
  // The stamps belong to the stored tournament, not to a copy of it.
  const { revision: _revision, ...tournament } = state;
  return { kind: KIND, version: VERSION, tournament, ...content };
}

function listedPictures(state: TournamentState) {
  return {
    screenshots: [...new Set(screenshotIdsOf(state.info?.screenshots))],
    settings: picturesInUse(notePicturesOf(state.info?.notePictures)),
  };
}

/** Every picture the tournament shows, each id once. */
export function tournamentImageIds(state: TournamentState): string[] {
  const { screenshots, settings } = listedPictures(state);
  return [...new Set([...screenshots, ...settings.map(({ imageId }) => imageId)])];
}

/** The uploads that rebuild the copy's picture lists, in order. */
export function picturesToSend({ tournament, images }: TournamentFile): PictureToSend[] {
  const { screenshots, settings } = listedPictures(tournament);
  // An image id can spell the name of an object's built-in property.
  const dataUrlOf = (imageId: string) => (Object.hasOwn(images, imageId) ? images[imageId] : null);
  return [
    ...screenshots.map((imageId): PictureToSend => ({ kind: 'screenshot', dataUrl: dataUrlOf(imageId) })),
    ...settings.map(({ imageId, boxes: [box, ...reuses] }): PictureToSend => {
      return { kind: 'settings', dataUrl: dataUrlOf(imageId), box, reuses };
    }),
  ];
}

function readJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function readSetup(value: unknown): PersistedSetup | null {
  try {
    return cleanSetup(value);
  } catch {
    return null;
  }
}

function isImage([, dataUrl]: [string, unknown]): boolean {
  try {
    validateImageDataUrl(dataUrl, 'picture');
    return true;
  } catch {
    return false;
  }
}

/** The images that can be uploaded; any other counts as missing from the file. */
function readImages(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(isImage)) as Record<string, string>;
}

function refused(message: string): ParsedTournamentFile {
  return { ok: false, message };
}

export function parseTournamentFile(text: string): ParsedTournamentFile {
  const parsed = readJson(text);
  if (!isRecord(parsed) || parsed.kind !== KIND) return refused(NOT_A_TOURNAMENT_MESSAGE);
  if (typeof parsed.version === 'number' && parsed.version > VERSION) return refused(NEWER_FILE_MESSAGE);
  if (parsed.version !== VERSION) return refused(DAMAGED_FILE_MESSAGE);
  const refusal = importedStateRefusal(parsed.tournament);
  if (refusal) return refused(refusal);
  const setup = readSetup(parsed.setup);
  if (!setup) return refused(DAMAGED_FILE_MESSAGE);
  const file = buildTournamentFile({
    state: parsed.tournament as TournamentState,
    setup,
    images: readImages(parsed.images),
    exportedAt: typeof parsed.exportedAt === 'number' ? parsed.exportedAt : 0,
  });
  return { ok: true, file };
}
