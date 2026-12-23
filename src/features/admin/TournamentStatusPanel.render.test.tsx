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
    const box = [...view.container.querySelectorAll<HTMLInputElement>('input[data-key]')].find(
      (input) => input.value === '' && !input.disabled,
    ) as HTMLInputElement;
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.blur(box);
    fireEvent.click(tabButton(view, 'Admin'));

    await pressExport(view);

    const { name, file } = await savedFile();
    expect(name).toBe('Ffa37 Pooling - 2026-12-03 0905.json');
    const onScreen = loadedState(pictured);
    expect(file.tournament).toEqual({
      ...onScreen,
      // The fixture's time moves with the clock.
      info: { ...onScreen.info, scheduledAt: expect.any(Number) },
      scores: { ...onScreen.scores, [box.dataset.key as string]: 7 },
    });
    expect(file.setup).toEqual(storedSetup);
    expect(file.images).toEqual({ picShot00001: IMAGE_DATA_URL, picNote00001: IMAGE_DATA_URL });
    expect(fetchScreenshotOnce).toHaveBeenCalledWith(pictured.id, 'picShot00001');
    expect(view.getByText('Exported.')).toBeTruthy();
  });

  it('saves the file without a picture that cannot be read, and says so', async () => {
    vi.mocked(fetchScreenshotOnce).mockImplementation((_tournamentId, imageId) =>
      Promise.resolve(imageId === 'picShot00001' ? IMAGE_DATA_URL : null),
    );
    const view = await openAdmin(pictured);

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.images).toEqual({ picShot00001: IMAGE_DATA_URL });
    expect(view.getByText('Exported, but 1 of its 2 pictures could not be read.')).toBeTruthy();
  });

  it("takes the browser's Setup when the stored one cannot be read but has arrived", async () => {
    const view = await openAdmin(ongoing);

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.setup).toEqual(setupOf(ongoing));
  });

  it('counts a read that does not answer as failed', async () => {
    vi.mocked(fetchSetupOnce).mockReturnValue(new Promise(() => {}));
    const view = await openAdmin(ongoing);
    await pressExport(view);
    expect(view.getByRole('button', { name: 'Exporting…' })).toHaveProperty('disabled', true);
    expect(downloadBlob).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(EXPORT_READ_TIMEOUT_MS));

    const { file } = await savedFile();
    expect(file.setup).toEqual(setupOf(ongoing));
    expect(exportButton(view)).toHaveProperty('disabled', false);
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
    vi.mocked(fetchSetupOnce).mockResolvedValue(marshalForFirebase(storedSetup));
    const view = await openAdmin(ongoing, { setupNeverArrives: true });

    await pressExport(view);

    const { file } = await savedFile();
    expect(file.setup).toEqual(storedSetup);
  });
});
