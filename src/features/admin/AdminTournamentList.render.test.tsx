// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://tournaments.curvefever.pro/" }
import { act, fireEvent, within, type RenderResult } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderProviderApp } from '../../test-support/provider-app';
import { settle } from '../../test-support/test-app';
import {
  fixtureTournaments,
  loadedState,
  setupOf,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { reuseNotePicture, uploadNotePicture } from '../tournaments/note-pictures.server-fns';
import { uploadScreenshot } from '../tournaments/screenshots.server-fns';
import { buildTournamentFile } from '../tournaments/tournament-file';
import { createTournament, importTournament } from '../tournaments/tournament-lifecycle.server-fns';

const fixture = fixtureTournaments().find(({ id }) => id === 'ffa37-pooling') as FixtureTournament;
const [first, second, shared] = [
  'data:image/png;base64,AAAA',
  'data:image/webp;base64,BBBB',
  'data:image/jpeg;base64,CCCC',
];

/** Two lobby screenshots, and one settings picture that two boxes of the Final show. */
const pictured: FixtureTournament = {
  ...fixture,
  screenshotIds: ['picShot00001', 'picShot00002'],
  notePictures: { Final: { round: 'picNote00001', g1: 'picNote00001' } },
};
const exported = buildTournamentFile({
  state: loadedState(pictured),
  setup: setupOf(pictured),
  images: { picShot00001: first, picShot00002: second, picNote00001: shared },
  exportedAt: 1,
});

/** jsdom's files have no `text()`. */
function fileHolding(content: string): File {
  return Object.assign(new File([content], 'cup.json'), { text: () => Promise.resolve(content) });
}

/** The Admin tab with nothing loaded: the list is empty, or the visit would open one of its tournaments. */
async function openList() {
  const view = renderProviderApp({ fixtures: [], role: 'admin' });
  await settle();
  openTab(view, 'Admin');
  return view;
}

async function choose(view: RenderResult, content = JSON.stringify(exported)) {
  fireEvent.change(view.getByLabelText('Tournament file'), { target: { files: [fileHolding(content)] } });
  await settle();
}

function openTab(view: RenderResult, name: string) {
  const tabs = view.getByRole('navigation', { name: 'Tournament sections' });
  fireEvent.click(within(tabs).getByRole('button', { name }));
}

/** A server call that waits for the test to answer it. */
function heldCall<T>() {
  let answer: (value: T) => void = () => {};
  let fail: (error: Error) => void = () => {};
  const call = new Promise<T>((resolve, reject) => {
    answer = resolve;
    fail = reject;
  });
  return { call, answer, fail };
}

const MISSING_PICTURE = 'The copy is under Drafts, but 1 of its 3 pictures could not be added.';

const loadedId = () => new URLSearchParams(window.location.search).get('t');
const copyId = () => vi.mocked(importTournament).mock.calls[0][0].data.tournamentId;

describe('Import on the admin list', () => {
  /** What was sent for the pictures, in order. */
  let sent: unknown[];

  beforeEach(() => {
    sent = [];
    vi.mocked(importTournament).mockResolvedValue(undefined);
    vi.mocked(uploadScreenshot).mockImplementation(({ data }) => {
      sent.push(data);
      return Promise.resolve({ imageId: 'newShot00001' });
    });
    vi.mocked(uploadNotePicture).mockImplementation(({ data }) => {
      sent.push(data);
      return Promise.resolve({ imageId: 'newNote00001' });
    });
    vi.mocked(reuseNotePicture).mockImplementation(({ data }) => {
      sent.push(data);
      return Promise.resolve();
    });
  });

  it('creates the copy, sends its pictures one by one and loads it', async () => {
    const view = await openList();

    await choose(view);

    expect(importTournament).toHaveBeenCalledTimes(1);
    const tournamentId = copyId();
    expect(tournamentId).not.toBe(fixture.id);
    expect(vi.mocked(importTournament).mock.calls[0][0].data).toEqual({
      tournamentId,
      state: JSON.parse(JSON.stringify(exported.tournament)),
      setup: exported.setup,
      testRun: false,
    });
    expect(sent).toEqual([
      { tournamentId, dataUrl: first },
      { tournamentId, dataUrl: second },
      { tournamentId, roundName: 'Final', slot: 'round', dataUrl: shared },
      { tournamentId, roundName: 'Final', slot: 'g1', imageId: 'newNote00001' },
    ]);
    expect(loadedId()).toBe(tournamentId);
    expect(view.getByRole('button', { name: '← All tournaments' })).toBeTruthy();
  });

  it('counts the pictures on the button, and ends on the Admin tab even when another was opened', async () => {
    let release: () => void = () => {};
    vi.mocked(uploadScreenshot).mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve({ imageId: 'newShot00001' }))),
    );
    const view = await openList();

    await choose(view);
    expect(view.getByRole('button', { name: 'Importing… picture 1 of 3' })).toHaveProperty('disabled', true);
    expect(view.getByRole('button', { name: 'New tournament' })).toHaveProperty('disabled', true);
    openTab(view, 'Tournaments');
    act(() => release());
    await settle();

    expect(loadedId()).toBe(copyId());
    expect(view.getByRole('button', { name: '← All tournaments' })).toBeTruthy();
  });

  it.each([true, false])('follows the Test run box on production (ticked: %s)', async (ticked) => {
    const view = await openList();
    if (ticked) fireEvent.click(view.getByRole('checkbox', { name: 'Test run' }));

    await choose(view);

    expect(vi.mocked(importTournament).mock.calls[0][0].data.testRun).toBe(ticked);
  });

  it('refuses a file that is not an exported tournament and sends nothing', async () => {
    const view = await openList();

    await choose(view, 'not a tournament');

    expect(view.getByText('This file is not an exported tournament.')).toBeTruthy();
    expect(importTournament).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(view.getByRole('button', { name: 'Import tournament' })).toHaveProperty('disabled', false);
  });

  it("shows the server's refusal and sends nothing after it", async () => {
    vi.mocked(importTournament).mockRejectedValue(new Error('The server says no.'));
    const view = await openList();

    await choose(view);

    expect(view.getByText('The server says no.')).toBeTruthy();
    expect(sent).toEqual([]);
    expect(loadedId()).toBeNull();
  });

  it('goes on past a picture that fails and stays on the list', async () => {
    vi.mocked(uploadScreenshot).mockRejectedValueOnce(new Error('Lost connection.'));
    const view = await openList();

    await choose(view);

    expect(
      view.getByText('The copy is under Drafts, but 1 of its 3 pictures could not be added.'),
    ).toBeTruthy();
    expect(sent).toHaveLength(3);
    expect(loadedId()).toBeNull();
    expect(view.getByRole('button', { name: 'Import tournament' })).toHaveProperty('disabled', false);
  });

  it('shows the running import again after the list was left, with both buttons still disabled', async () => {
    const [shot1, shot2] = [heldCall<{ imageId: string }>(), heldCall<{ imageId: string }>()];
    vi.mocked(uploadScreenshot).mockReturnValueOnce(shot1.call).mockReturnValueOnce(shot2.call);
    const view = await openList();
    await choose(view);

    openTab(view, 'Tournaments');
    act(() => shot1.answer({ imageId: 'newShot00001' }));
    await settle();
    openTab(view, 'Admin');

    expect(view.getByRole('button', { name: 'Importing… picture 2 of 3' })).toHaveProperty('disabled', true);
    expect(view.getByRole('button', { name: 'New tournament' })).toHaveProperty('disabled', true);
  });

  it('keeps the message of a picture that failed while the admin was away', async () => {
    const shot = heldCall<{ imageId: string }>();
    vi.mocked(uploadScreenshot).mockReturnValueOnce(shot.call);
    const view = await openList();
    await choose(view);

    openTab(view, 'Tournaments');
    shot.fail(new Error('Lost connection.'));
    await settle();
    openTab(view, 'Admin');

    expect(view.getByText(MISSING_PICTURE)).toBeTruthy();
    expect(view.getByRole('button', { name: 'Import tournament' })).toHaveProperty('disabled', false);
  });

  it('keeps a refusal that came while the admin was away', async () => {
    const creation = heldCall<undefined>();
    vi.mocked(importTournament).mockReturnValue(creation.call);
    const view = await openList();
    await choose(view);

    openTab(view, 'Tournaments');
    creation.fail(new Error('The server says no.'));
    await settle();
    openTab(view, 'Admin');

    expect(view.getByText('The server says no.')).toBeTruthy();
  });

  it.each(['Tournament file', 'New tournament'])(
    'takes the message away at the next start (%s)',
    async (next) => {
      vi.mocked(uploadScreenshot).mockRejectedValueOnce(new Error('Lost connection.'));
      const view = await openList();
      await choose(view);
      // Neither call is answered, so the list stays to be read.
      vi.mocked(importTournament).mockReturnValue(heldCall<undefined>().call);
      vi.mocked(createTournament).mockReturnValue(heldCall<undefined>().call);

      if (next === 'New tournament') fireEvent.click(view.getByRole('button', { name: next }));
      else await choose(view);

      expect(view.queryByText(MISSING_PICTURE)).toBeNull();
    },
  );

  it('counts a picture the file does not hold, and sends nothing for it', async () => {
    const view = await openList();

    await choose(
      view,
      JSON.stringify({ ...exported, images: { picShot00001: first, picShot00002: second } }),
    );

    expect(
      view.getByText('The copy is under Drafts, but 1 of its 3 pictures could not be added.'),
    ).toBeTruthy();
    expect(sent).toHaveLength(2);
    expect(uploadNotePicture).not.toHaveBeenCalled();
  });
});
