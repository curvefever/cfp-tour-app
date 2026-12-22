// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup } from '../../../domain/tournament/state-defaults';
import { CopySettings, type CopyOutcome } from './CopySettingsPanel';

const calls = vi.hoisted(() => ({
  order: [] as string[],
  sent: [] as unknown[],
  finishCopy: () => {},
  sourcePictures: 2,
}));

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: { tournamentId: 'target-1' } }),
}));
vi.mock('../../tournaments/useTournamentIndex', () => ({
  useTournamentIndex: () => ({ status: 'ready', summaries: [] }),
}));
vi.mock('../../sync/firebase-client', () => ({
  fetchTournamentOnce: () => Promise.resolve({}),
  fetchSetupOnce: () => Promise.resolve({}),
}));
vi.mock('../../tournaments/screenshots.server-fns', () => ({
  copyScreenshots: () => Promise.resolve({ copied: 0 }),
}));
vi.mock('../../tournaments/note-pictures.server-fns', () => ({
  copyNotePictures: ({ data }: { data: unknown }) => {
    calls.order.push('copy started');
    calls.sent.push(data);
    return new Promise((resolve) => {
      calls.finishCopy = () => {
        calls.order.push('copy resolved');
        resolve({ copied: 2 });
      };
    });
  },
}));
vi.mock('./past-tournament-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./past-tournament-settings')>()),
  settingsFromSnapshot: () => ({
    ok: true,
    settings: createDefaultSetup(),
    title: 'Source',
    rulesText: '',
    roundNotes: undefined,
    gameNotes: undefined,
    screenshotCount: 0,
    notePictureCount: calls.sourcePictures,
  }),
}));

beforeEach(() => {
  calls.order.length = 0;
  calls.sent.length = 0;
  calls.sourcePictures = 2;
});
afterEach(cleanup);

function copyFromLink(onApply: () => CopyOutcome) {
  render(<CopySettings onApply={onApply} />);
  fireEvent.click(screen.getByRole('button', { name: 'Choose…' }));
  fireEvent.change(screen.getByPlaceholderText('Tournament link or id'), { target: { value: 'source-1' } });
  fireEvent.click(screen.getAllByRole('button', { name: 'Copy settings' }).at(-1) as HTMLElement);
}

describe('Copy settings and the pictures of renamed rounds', () => {
  it('hands the renames to the copy, which is the only picture call', async () => {
    const pictureRenames = new Map([['Round 4', 'Round 5']]);
    copyFromLink(() => ({ message: 'Copied settings.', pictureRenames }));
    await waitFor(() => expect(calls.order).toEqual(['copy started']));
    calls.finishCopy();
    const confirmation = await screen.findByText(/Copied settings\./);
    expect(confirmation.textContent).toContain('2 settings pictures copied.');
    expect(calls.sent).toEqual([
      {
        fromTournamentId: 'source-1',
        toTournamentId: 'target-1',
        renames: [{ from: 'Round 4', to: 'Round 5' }],
      },
    ]);
    expect(calls.order).toEqual(['copy started', 'copy resolved']);
  });

  it('asks for no picture copy when the source has none, even when rounds were renamed', async () => {
    calls.sourcePictures = 0;
    copyFromLink(() => ({ message: 'Copied settings.', pictureRenames: new Map([['Round 4', 'Round 5']]) }));
    await screen.findByText(/Copied settings\./);
    expect(calls.order).toEqual([]);
  });
});
