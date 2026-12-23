import { useCallback, useState, type RefObject } from 'react';
import type { TournamentRuntime } from '../../domain/tournament/runtime';
import type { ActiveTab, PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { downloadBlob, sanitizeFilename } from '../../lib/browser-download';
import { fetchScreenshotOnce, fetchSetupOnce } from '../sync/firebase-client';
import { decodeStoredSetup, type SetupSync } from '../sync/setup-sync';
import { reuseNotePicture, uploadNotePicture } from '../tournaments/note-pictures.server-fns';
import { uploadScreenshot } from '../tournaments/screenshots.server-fns';
import {
  buildTournamentFile,
  parseTournamentFile,
  picturesToSend,
  tournamentImageIds,
  type PictureToSend,
} from '../tournaments/tournament-file';
import { importTournament as createImportedTournament } from '../tournaments/tournament-lifecycle.server-fns';
import { errorText } from './error-text';

/** The loaded tournament as a file on this device, and a new copy of a tournament made from such a file. */

/** How long the export waits for an answer, so a lost connection never holds it. */
export const EXPORT_READ_TIMEOUT_MS = 15_000;

const SETUP_UNREAD_MESSAGE = 'The Setup form could not be read. Try again.';

/** What the status panel says once an export is over. */
export interface ExportOutcome {
  tone: 'success' | 'warning' | 'danger';
  message: string;
}

/** Where an import stands. Held by the app, not by the Admin list, so leaving the list and coming back loses neither. */
export interface ImportStatus {
  /** "Importing…", then "Importing… picture 3 of 9", while a file is being imported; null otherwise. */
  progress: string | null;
  /** Why the last import did not end on its copy; empty when there is nothing to say. */
  message: string;
}

const NO_IMPORT: ImportStatus = { progress: null, message: '' };

/** Told before each picture of an import is sent: which one, counted from 1, of how many. */
type PictureProgress = (picture: number, total: number) => void;

/** The read's answer: null when it fails, undefined when no answer comes in time. */
async function answerInTime<T>(read: Promise<T>): Promise<T | null | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, EXPORT_READ_TIMEOUT_MS, undefined);
  });
  try {
    return await Promise.race([read, late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readStoredSetup(tournamentId: string): Promise<PersistedSetup | null> {
  const stored = await answerInTime(fetchSetupOnce(tournamentId));
  return stored ? decodeStoredSetup(stored) : null;
}

/**
 * The pictures that could be read, by id. They are read one by one, so that on a slow connection each has the whole
 * wait to itself; the first that gets no answer ends the reading, so a lost connection costs that wait only once.
 */
async function readPictures(tournamentId: string, imageIds: string[]): Promise<Record<string, string>> {
  const read: [string, string][] = [];
  for (const imageId of imageIds) {
    const dataUrl = await answerInTime(fetchScreenshotOnce(tournamentId, imageId));
    if (dataUrl === undefined) break;
    if (dataUrl !== null) read.push([imageId, dataUrl]);
  }
  return Object.fromEntries(read);
}

/** `<title> - <YYYY-MM-DD HHmm>.json`, in local time, so several exports of a day don't share a name. */
function fileName(title: string, exportedAt: number): string {
  const at = new Date(exportedAt);
  const two = (value: number) => String(value).padStart(2, '0');
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `${sanitizeFilename(title)} - ${day} ${two(at.getHours())}${two(at.getMinutes())}.json`;
}

const picturesWord = (count: number) => (count === 1 ? 'picture' : 'pictures');

function saveFile(state: TournamentState, setup: PersistedSetup, images: Record<string, string>) {
  const file = buildTournamentFile({ state, setup, images, exportedAt: Date.now() });
  const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
  downloadBlob(fileName(state.title, file.exportedAt), blob);
}

function exportedOutcome(total: number, read: number): ExportOutcome {
  if (read === total) return { tone: 'success', message: 'Exported.' };
  const missing = `${total - read} of its ${total} ${picturesWord(total)}`;
  return { tone: 'warning', message: `Exported, but ${missing} could not be read.` };
}

/** A settings picture is uploaded into its first box, then put into the others, so it stays one picture. */
async function sendPicture(tournamentId: string, picture: PictureToSend): Promise<void> {
  const { dataUrl } = picture;
  if (dataUrl === null) throw new Error('The file does not hold this picture.');
  if (picture.kind === 'screenshot') {
    await uploadScreenshot({ data: { tournamentId, dataUrl } });
    return;
  }
  const { imageId } = await uploadNotePicture({ data: { tournamentId, ...picture.box, dataUrl } });
  for (const box of picture.reuses) await reuseNotePicture({ data: { tournamentId, ...box, imageId } });
}

/** Sends the pictures one by one, going on past a failure; resolves with how many did not arrive. */
async function sendPictures(tournamentId: string, pictures: PictureToSend[], onPicture: PictureProgress) {
  let failed = 0;
  for (const [index, picture] of pictures.entries()) {
    onPicture(index + 1, pictures.length);
    await sendPicture(tournamentId, picture).catch(() => (failed += 1));
  }
  return failed;
}

export function useTournamentTransfer({
  runtime,
  stateRef,
  setupRef,
  setupSync,
  flushPending,
  loadTournament,
}: {
  runtime: TournamentRuntime;
  stateRef: RefObject<TournamentState>;
  setupRef: RefObject<PersistedSetup>;
  setupSync: RefObject<SetupSync | null>;
  flushPending: () => Promise<void>;
  loadTournament: (tournamentId: string, tab: ActiveTab) => Promise<void>;
}) {
  const exportTournament = useCallback(async (): Promise<ExportOutcome> => {
    // Taken before any wait, so that opening another tournament meanwhile cannot mix the two.
    const state = stateRef.current;
    const tournamentId = state.tournamentId ?? '';
    const imageIds = tournamentImageIds(state);
    await answerInTime(flushPending());
    const [stored, images] = await Promise.all([
      readStoredSetup(tournamentId),
      readPictures(tournamentId, imageIds),
    ]);
    // The browser's form stands in only once it shows this tournament's stored one: never a blank one.
    const setup = stored ?? (setupSync.current?.hasReceived(tournamentId) ? setupRef.current : null);
    if (!setup) return { tone: 'danger', message: SETUP_UNREAD_MESSAGE };
    saveFile(state, setup, images);
    return exportedOutcome(imageIds.length, Object.keys(images).length);
  }, [flushPending, setupRef, setupSync, stateRef]);

  const [importStatus, setImportStatus] = useState(NO_IMPORT);

  /** Resolves with what to show on the list, or null once the copy is loaded. */
  const copyFromFile = useCallback(
    async (file: File, testRun: boolean, onPicture: PictureProgress): Promise<string | null> => {
      // A file that can't be read is not an exported tournament either.
      const parsed = parseTournamentFile(await file.text().catch(() => ''));
      if (!parsed.ok) return parsed.message;
      const tournamentId = runtime.ids.tournamentId();
      const { tournament: state, setup } = parsed.file;
      try {
        await createImportedTournament({ data: { tournamentId, state, setup, testRun } });
      } catch (error) {
        return errorText(error);
      }
      const pictures = picturesToSend(parsed.file);
      const failed = await sendPictures(tournamentId, pictures, onPicture);
      if (failed) {
        const missing = `${failed} of its ${pictures.length} ${picturesWord(pictures.length)}`;
        return `The copy is under Drafts, but ${missing} could not be added.`;
      }
      await loadTournament(tournamentId, 'admin');
      return null;
    },
    [loadTournament, runtime],
  );

  const importTournament = useCallback(
    async (file: File, testRun: boolean): Promise<void> => {
      const show = (progress: string) => setImportStatus({ progress, message: '' });
      show('Importing…');
      const message = await copyFromFile(file, testRun, (picture, total) =>
        show(`Importing… picture ${picture} of ${total}`),
      );
      setImportStatus({ progress: null, message: message ?? '' });
    },
    [copyFromFile],
  );

  const dismissImportMessage = useCallback(
    () => setImportStatus((status) => ({ ...status, message: '' })),
    [],
  );

  return { exportTournament, importStatus, importTournament, dismissImportMessage };
}
