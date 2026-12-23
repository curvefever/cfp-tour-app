// @vitest-environment jsdom
import { act, fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { afterSyncDelay, renderProviderApp, type ProviderAppOptions } from '../../test-support/provider-app';
import { IMAGE_DATA_URL, lifecycleOf } from '../../test-support/server-test-data';
import { settle } from '../../test-support/test-app';
import { downloadBlob } from '../../lib/browser-download';
import {
  fixtureTournaments,
  loadedState,
  setupOf,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { fetchScreenshotOnce, fetchSetupOnce } from '../sync/firebase-client';
import { marshalForFirebase } from '../sync/firebase-marshal';
import type { PatchOutcome } from '../sync/tournament-write.shared';
import { EXPORT_READ_TIMEOUT_MS } from '../tournament/useTournamentTransfer';
import { parseTournamentFile, type TournamentFile } from '../tournaments/tournament-file';

vi.mock('../../lib/browser-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/browser-download')>()),
  downloadBlob: vi.fn(),
}));

function fixtureOf(id: string): FixtureTournament {
  return fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
}

const ongoing = fixtureOf('ffa37-pooling');
const finished = fixtureOf('ffa37-finished');
const pictured: FixtureTournament = {
  ...ongoing,
  screenshotIds: ['picShot00001'],
  notePictures: { Final: { round: 'picNote00001' } },
};

const fourPictures: FixtureTournament = {
  ...ongoing,
  screenshotIds: ['picShot00001', 'picShot00002', 'picShot00003', 'picShot00004'],
};
/** A second tournament, to open while an export of the first still waits. */
const other = fixtureOf('ffa37-quarters');

/** The Setup form as the database holds it, told apart from the browser's by its tie margin. */
const storedSetup = { ...setupOf(ongoing), tieMargin: '3' };

const tabButton = (view: RenderResult, name: string) =>
  within(view.getByRole('navigation', { name: 'Tournament sections' })).getByRole('button', { name });

async function openAdmin(fixture: FixtureTournament, options: Partial<ProviderAppOptions> = {}) {
  const address = `?t=${fixture.id}`;
  const view = renderProviderApp({ fixtures: [fixture], role: 'admin', address, ...options });
  await settle();
  fireEvent.click(tabButton(view, 'Admin'));
  return view;
}

const exportButton = (view: RenderResult) => view.getByRole('button', { name: 'Export' });

async function pressExport(view: RenderResult) {
  fireEvent.click(exportButton(view));
  await settle();
}

function textOf(blob: Blob): Promise<string> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.readAsText(blob);
  });
}

const passTime = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

/** A read that never gets an answer. */
const noAnswer = <T,>() => new Promise<T>(() => {});

/** A connection that answers one picture read at a time, each after `ms`, however many were asked for at once. */
function oneReadAtATime(ms: number) {
  let queue = Promise.resolve();
  return () => {
    queue = queue.then(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    return queue.then(() => IMAGE_DATA_URL);
  };
}

/** Types 7 into the first empty score box of the bracket; returns that box's score key. */
function typeScore(view: RenderResult): string {
  const box = [...view.container.querySelectorAll<HTMLInputElement>('input[data-key]')].find(
    (input) => input.value === '' && !input.disabled,
  ) as HTMLInputElement;
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value: '7' } });
  fireEvent.blur(box);
  return box.dataset.key as string;
}

async function openOtherTournament(view: RenderResult) {
  fireEvent.click(tabButton(view, 'Tournaments'));
  await settle();
  fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
  await settle();
}

/** The one file that was saved: its name, and what an import would read from it. */
async function savedFile(): Promise<{ name: string; file: TournamentFile }> {
  expect(downloadBlob).toHaveBeenCalledTimes(1);
  const [name, blob] = vi.mocked(downloadBlob).mock.calls[0];
  const parsed = parseTournamentFile(await textOf(blob));
  if (!parsed.ok) throw new Error(parsed.message);
  return { name, file: parsed.file };
}

describe('Export in the status panel', () => {
  it.each([
    ['a draft', ongoing, 'draft'],
    ['an ongoing tournament', ongoing, null],
    ['a finished tournament', finished, null],
  ] as const)('is offered for %s', async (_what, fixture, pushedStatus) => {
    const view = await openAdmin(fixture);
    if (pushedStatus) {
      view.sync.pushRemote({ ...(storedState(fixture) as object), lifecycle: lifecycleOf(pushedStatus) });
    }

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.tournament.tournamentId).toBe(fixture.id);
    expect(file.tournament.lifecycle?.status).toBe(pushedStatus ?? fixture.status);
    expect(view.getByText('Exported.')).toBeTruthy();
  });

  it('saves the tournament on screen with a score typed just before, its stored Setup and pictures', async () => {
    vi.setSystemTime(new Date(2026, 11, 3, 9, 5));
    vi.mocked(fetchSetupOnce).mockResolvedValue(storedSetup);
    vi.mocked(fetchScreenshotOnce).mockResolvedValue(IMAGE_DATA_URL);
    const view = renderProviderApp({ fixtures: [pictured], role: 'admin', address: `?t=${pictured.id}` });
    await settle();
    const scoreKey = typeScore(view);
    fireEvent.click(tabButton(view, 'Admin'));

    await pressExport(view);

    const { name, file } = await savedFile();
    expect(name).toBe('Ffa37 Pooling - 2026-12-03 0905.json');
    const onScreen = loadedState(pictured);
    expect(file.tournament).toEqual({
      ...onScreen,
      // The fixture's time moves with the clock.
      info: { ...onScreen.info, scheduledAt: expect.any(Number) },
      scores: { ...onScreen.scores, [scoreKey]: 7 },
    });
    expect(file.setup).toEqual(storedSetup);
    expect(file.images).toEqual({ picShot00001: IMAGE_DATA_URL, picNote00001: IMAGE_DATA_URL });
    expect(fetchScreenshotOnce).toHaveBeenCalledWith(pictured.id, 'picShot00001');
    expect(view.getByText('Exported.')).toBeTruthy();
  });

  it('goes on past a picture that cannot be read, saves the file without it and says so', async () => {
    vi.mocked(fetchScreenshotOnce).mockImplementation((_tournamentId, imageId) => {
      if (imageId === 'picShot00001') return Promise.reject(new Error('Permission denied.'));
      return Promise.resolve(imageId === 'picShot00002' ? null : IMAGE_DATA_URL);
    });
    const view = await openAdmin(fourPictures);

    await pressExport(view);

    const { file } = await savedFile();
    expect(Object.keys(file.images)).toEqual(['picShot00003', 'picShot00004']);
    expect(view.getByText('Exported, but 2 of its 4 pictures could not be read.')).toBeTruthy();
  });

  it('gives every picture of a slow connection the whole wait to itself', async () => {
    const view = await openAdmin(fourPictures);
    // Only now: the page reads the pictures it shows too, and those reads must not be in the export's way.
    vi.mocked(fetchScreenshotOnce).mockImplementation(oneReadAtATime(5_500));
    await pressExport(view);

    await passTime(4 * 5_500);

    const { file } = await savedFile();
    expect(Object.keys(file.images)).toEqual(fourPictures.screenshotIds);
    expect(view.getByText('Exported.')).toBeTruthy();
  });

  it('stops reading pictures at the first that gets no answer', async () => {
    const view = await openAdmin(fourPictures);
    // The page reads the pictures it shows too: only the export's reads are counted.
    vi.mocked(fetchScreenshotOnce).mockClear();
    vi.mocked(fetchScreenshotOnce).mockImplementation((_tournamentId, imageId) =>
      imageId === 'picShot00002' ? noAnswer() : Promise.resolve(IMAGE_DATA_URL),
    );
    await pressExport(view);

    await passTime(EXPORT_READ_TIMEOUT_MS);

    const { file } = await savedFile();
    expect(Object.keys(file.images)).toEqual(['picShot00001']);
    expect(fetchScreenshotOnce).toHaveBeenCalledTimes(2);
    expect(view.getByText('Exported, but 3 of its 4 pictures could not be read.')).toBeTruthy();
  });

  it("takes the browser's Setup when the stored one cannot be read but has arrived", async () => {
    const view = await openAdmin(ongoing);

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.setup).toEqual(setupOf(ongoing));
  });

  it('counts a read that does not answer as failed', async () => {
    vi.mocked(fetchSetupOnce).mockReturnValue(noAnswer());
    const view = await openAdmin(ongoing);
    await pressExport(view);
    expect(view.getByRole('button', { name: 'Exporting…' })).toHaveProperty('disabled', true);
    expect(downloadBlob).not.toHaveBeenCalled();

    await passTime(EXPORT_READ_TIMEOUT_MS);

    const { file } = await savedFile();
    expect(file.setup).toEqual(setupOf(ongoing));
    expect(exportButton(view)).toHaveProperty('disabled', false);
  });

  it('does not wait for ever for a send that gets no answer', async () => {
    const view = renderProviderApp({ fixtures: [ongoing], role: 'admin', address: `?t=${ongoing.id}` });
    await settle();
    view.sync.update.mockReturnValue(noAnswer());
    const scoreKey = typeScore(view);
    fireEvent.click(tabButton(view, 'Admin'));
    await pressExport(view);
    expect(downloadBlob).not.toHaveBeenCalled();

    await passTime(EXPORT_READ_TIMEOUT_MS);

    const { file } = await savedFile();
    expect(file.tournament.scores[scoreKey]).toBe(7);
    expect(exportButton(view)).toHaveProperty('disabled', false);
  });

  it('saves the tournament Export was pressed on, though another is opened while it waits', async () => {
    let answer: (setup: unknown) => void = () => {};
    vi.mocked(fetchSetupOnce).mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const view = await openAdmin(ongoing, { fixtures: [ongoing, other] });
    await pressExport(view);
    await openOtherTournament(view);

    act(() => answer(storedSetup));
    await settle();

    const { file } = await savedFile();
    expect(file.tournament.tournamentId).toBe(ongoing.id);
    expect(file.setup).toEqual(storedSetup);
  });

  it('saves the tournament Export was pressed on, though another is opened while the send waits', async () => {
    vi.mocked(fetchSetupOnce).mockResolvedValue(storedSetup);
    const view = renderProviderApp({
      fixtures: [ongoing, other],
      role: 'admin',
      address: `?t=${ongoing.id}`,
    });
    await settle();
    let sent: () => void = () => {};
    view.sync.update.mockReturnValueOnce(
      new Promise<PatchOutcome>((resolve) => (sent = () => resolve({ status: 'saved' }))),
    );
    typeScore(view);
    fireEvent.click(tabButton(view, 'Admin'));
    await pressExport(view);
    await openOtherTournament(view);
    expect(downloadBlob).not.toHaveBeenCalled();

    act(() => sent());
    await settle();
    await settle();

    const { file } = await savedFile();
    expect(file.tournament.tournamentId).toBe(ongoing.id);
  });

  it('never takes the Setup form of another tournament opened while it waits', async () => {
    vi.mocked(fetchSetupOnce).mockReturnValue(noAnswer());
    const view = await openAdmin(ongoing, { fixtures: [ongoing, other] });
    await pressExport(view);
    await openOtherTournament(view);

    await passTime(EXPORT_READ_TIMEOUT_MS);

    expect(downloadBlob).not.toHaveBeenCalled();
  });

  it('saves no file when the Setup form cannot be read at all', async () => {
    const view = await openAdmin(ongoing, { setupNeverArrives: true });
    await afterSyncDelay();

    await pressExport(view);

    expect(downloadBlob).not.toHaveBeenCalled();
    expect(view.getByText('The Setup form could not be read. Try again.')).toBeTruthy();
    expect(exportButton(view)).toHaveProperty('disabled', false);
  });

  it('reads a stored Setup that holds markers for empty values', async () => {
    vi.mocked(fetchSetupOnce).mockResolvedValue(marshalForFirebase({ ...storedSetup, semisOverride: null }));
    const view = await openAdmin(ongoing, { setupNeverArrives: true });

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.setup).toEqual({ ...storedSetup, semisOverride: '' });
  });
});
