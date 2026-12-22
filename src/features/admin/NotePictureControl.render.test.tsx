// @vitest-environment jsdom
import { fireEvent, render, within, type RenderResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { NotePictures } from '../../domain/tournament/types';
import { settle, testAppContext } from '../../test-support/test-app';
import { fixtureTournaments, type FixtureTournament } from '../../../e2e/screens/fixtures';
import { TournamentContext } from '../tournament/TournamentProvider';
import { reuseNotePicture, uploadNotePicture } from '../tournaments/note-pictures.server-fns';
import { RoundNotesField } from './RoundNotesField';

vi.mock('../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/firebase-client')>()),
  fetchScreenshotOnce: () => Promise.resolve(null),
}));
vi.mock('../tournaments/note-pictures.server-fns', () => ({
  uploadNotePicture: vi.fn(),
  reuseNotePicture: vi.fn(),
  deleteNotePicture: vi.fn(),
}));
vi.mock('../info/image-shrink', () => ({
  shrinkImageFile: () => Promise.resolve('data:image/webp;base64,AAAA'),
}));

const fixtureOf = (id: string) => fixtureTournaments().find((entry) => entry.id === id) as FixtureTournament;
const fixture = fixtureOf('ffa43-quarters');

/** The Final (three games) shows one picture in two of its game boxes, Round 1 its own, a round now gone a third. */
const PICTURES: NotePictures = {
  'Old Round': { round: 'picOldRound001' },
  Final: { g1: 'picFinalGames1', g2: 'picFinalGames1' },
  'Round 1': { round: 'picRoundOne001' },
};
const CACHED = ['picFinalGames1', 'picRoundOne001'];

function show(notePictures: NotePictures, shownFixture = fixture) {
  const context = testAppContext(shownFixture, 'admin', 'admin');
  const info = { ...context.state.info, scheduledAt: null, rulesText: '', screenshots: [], notePictures };
  return render(
    <TournamentContext.Provider value={{ ...context, state: { ...context.state, info } }}>
      <RoundNotesField />
    </TournamentContext.Provider>,
  );
}

const picker = (view: RenderResult) => view.queryByRole('dialog', { name: 'Pictures of this tournament' });
const addButton = (view: RenderResult, box = 'Final') =>
  view.getByRole('button', { name: `Add a picture to ${box}` });
const file = () => new File(['x'], 'lobby.png', { type: 'image/png' });

async function openPicker(view: RenderResult, box = 'Final') {
  fireEvent.click(addButton(view, box));
  await settle();
  return picker(view) as HTMLElement;
}

describe('the picture control of a settings box', () => {
  beforeEach(() => {
    window.localStorage.clear();
    for (const imageId of CACHED) {
      window.localStorage.setItem(`curveFFA_img_${imageId}`, 'data:image/webp;base64,AAAA');
    }
    vi.mocked(reuseNotePicture).mockReset().mockResolvedValue(undefined);
    vi.mocked(uploadNotePicture).mockReset().mockResolvedValue({ imageId: 'picUploaded001' });
  });

  it('is a file choice while the tournament has no other picture, also to replace its own', async () => {
    const view = show({ Final: { round: 'picRoundOne001' } });
    await settle();
    expect(view.getByLabelText('Replace the picture of Final').getAttribute('type')).toBe('file');
    expect(view.queryByRole('button', { name: 'Replace the picture of Final' })).toBeNull();
  });

  it('is a file choice everywhere in a tournament without pictures', () => {
    const view = show({});
    expect(view.getByLabelText('Add a picture to Final').getAttribute('type')).toBe('file');
    expect(view.queryByRole('button', { name: /picture/ })).toBeNull();
  });

  it('lists the other pictures in the editor order, named by their first box', async () => {
    const view = show(PICTURES);
    await settle();
    const button = addButton(view);
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    const open = await openPicker(view);

    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(open);
    const items = within(open).getAllByRole('listitem');
    expect(items.map((item) => item.textContent)).toEqual([
      'Round 1',
      'Final · Game 1 +1',
      'Not availableOld Round',
    ]);
    expect(
      within(open)
        .getAllByRole('button')
        .map((b) => b.querySelector('img')?.alt),
    ).toEqual(['Use the picture of Round 1', 'Use the picture of Final · Game 1']);
    expect(within(open).getByLabelText('Upload a new one for Final').getAttribute('type')).toBe('file');
  });

  it('names a box as the editor does where that differs from the stored round name', async () => {
    // A double elimination calls a losers' round by its column: the one stored as "LB Round 4" reads "LB Round 3".
    const view = show({ 'LB Round 4': { round: 'picRoundOne001' } }, fixtureOf('double-elim-1v1-16'));
    await settle();
    const open = await openPicker(view, 'Grand Final');
    expect(within(open).getByRole('img', { name: 'Use the picture of LB Round 3' })).toBeTruthy();
    expect(within(open).getByRole('listitem').textContent).toBe('LB Round 3');
  });

  it("leaves the box's own picture out, for ↻ too", async () => {
    const view = show(PICTURES);
    await settle();
    fireEvent.click(view.getByRole('button', { name: 'Replace the picture of Round 1' }));
    await settle();
    const open = picker(view) as HTMLElement;
    expect(within(open).queryByRole('img', { name: 'Use the picture of Round 1' })).toBeNull();
    expect(within(open).getByRole('img', { name: 'Use the picture of Final · Game 1' })).toBeTruthy();
  });

  it('reuses the picked picture for this box and closes', async () => {
    const view = show(PICTURES);
    await settle();
    const open = await openPicker(view);
    fireEvent.click(within(open).getByRole('button', { name: 'Use the picture of Round 1' }));
    await settle();
    expect(reuseNotePicture).toHaveBeenCalledWith({
      data: { tournamentId: fixture.id, roundName: 'Final', slot: 'round', imageId: 'picRoundOne001' },
    });
    expect(picker(view)).toBeNull();
  });

  it('shows a refusal under the box', async () => {
    vi.mocked(reuseNotePicture).mockRejectedValue(new Error('That picture was just removed.'));
    const view = show(PICTURES);
    await settle();
    const open = await openPicker(view);
    fireEvent.click(within(open).getByRole('button', { name: 'Use the picture of Round 1' }));
    await settle();
    expect(view.getByText('That picture was just removed.')).toBeTruthy();
  });

  it('closes on Escape, with the focus back on its button, and on a click outside, not inside', async () => {
    const view = show(PICTURES);
    await settle();
    await openPicker(view);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(picker(view)).toBeNull();
    expect(document.activeElement).toBe(addButton(view));

    const open = await openPicker(view);
    fireEvent.mouseDown(within(open).getByText('Upload a new one'));
    expect(picker(view)).not.toBeNull();
    fireEvent.mouseDown(document.body);
    expect(picker(view)).toBeNull();
  });

  it('uploads a chosen file and closes', async () => {
    const view = show(PICTURES);
    await settle();
    const open = await openPicker(view);
    fireEvent.change(within(open).getByLabelText('Upload a new one for Final'), {
      target: { files: [file()] },
    });
    await settle();
    expect(uploadNotePicture).toHaveBeenCalledTimes(1);
    expect(picker(view)).toBeNull();
  });

  it('uploads a pasted picture without opening the picker, or with it open', async () => {
    const view = show(PICTURES);
    await settle();
    fireEvent.paste(addButton(view), { clipboardData: { files: [file()] } });
    await settle();
    expect(picker(view)).toBeNull();
    expect(uploadNotePicture).toHaveBeenCalledTimes(1);

    const open = await openPicker(view);
    fireEvent.paste(open, { clipboardData: { files: [file()] } });
    await settle();
    expect(uploadNotePicture).toHaveBeenCalledTimes(2);
    expect(picker(view)).toBeNull();
  });
});
