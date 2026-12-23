// @vitest-environment jsdom
import { fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '../../lib/browser-download';
import { readExited, readLastView } from '../../lib/persistence/storage';
import { afterSyncDelay, renderProviderApp, STAMP } from '../../test-support/provider-app';
import { IMAGE_DATA_URL } from '../../test-support/server-test-data';
import { settle } from '../../test-support/test-app';
import {
  fixtureTournaments,
  loadedState,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { WRITE_ID_PATTERN } from '../sync/write-kinds';
import { startTournament } from '../tournaments/tournament-lifecycle.server-fns';

vi.mock('../../lib/browser-download', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/browser-download')>()),
  downloadBlob: vi.fn(),
}));

function fixtureOf(id: string): FixtureTournament {
  return fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
}

const pooling = fixtureOf('ffa37-pooling');
const quarters = fixtureOf('ffa37-quarters');
const drawn = fixtureOf('drawn-ffa-31');

/** A tab button of the header. */
const tabButton = (view: RenderResult, name: string) =>
  within(view.getByRole('navigation', { name: 'Tournament sections' })).getByRole('button', { name });

/** The page's heading with this title, if the page has one. */
const headingOf = (view: RenderResult, title: string) => view.queryAllByRole('heading', { name: title });

/** An empty score box of the round in play. */
function emptyScoreBox(view: RenderResult): HTMLInputElement {
  return [...view.container.querySelectorAll<HTMLInputElement>('input[data-key]')].find(
    (input) => input.value === '' && !input.disabled,
  ) as HTMLInputElement;
}

describe('data in and out', () => {
  it("an admin's typed score goes out as a patch holding that score", async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    const box = emptyScoreBox(view);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.blur(box);
    expect(view.sync.update).not.toHaveBeenCalled();

    await afterSyncDelay();

    expect(view.sync.update).toHaveBeenCalledTimes(1);
    expect(view.sync.update).toHaveBeenCalledWith(pooling.id, { [`scores/${box.dataset.key}`]: 7 }, STAMP);
  });

  it('an export right after typing a score sends that score first', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    const box = emptyScoreBox(view);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.blur(box);
    fireEvent.click(tabButton(view, 'Admin'));
    expect(view.sync.update).not.toHaveBeenCalled();

    fireEvent.click(view.getByRole('button', { name: 'Export' }));
    await settle();

    expect(view.sync.update).toHaveBeenCalledWith(pooling.id, { [`scores/${box.dataset.key}`]: 7 }, STAMP);
    expect(downloadBlob).toHaveBeenCalledTimes(1);
    expect(view.sync.update.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(downloadBlob).mock.invocationCallOrder[0],
    );
  });

  it('a viewer sends nothing', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'viewer', address: `?t=${pooling.id}` });
    await settle();
    expect(view.container.querySelector('input[data-key]')).toBeNull();
    // The stored tournament differs from what the viewer holds: a writer would send the difference back.
    const { scores: _scores, ...withoutScores } = storedState(pooling) as Record<string, unknown>;
    view.sync.pushRemote(withoutScores);
    fireEvent.click(tabButton(view, 'Rankings'));

    await afterSyncDelay();

    expect(view.sync.update).not.toHaveBeenCalled();
  });

  it('a change from elsewhere shows', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);

    view.sync.pushRemote({ ...(storedState(pooling) as object), title: 'Renamed Elsewhere Cup' });

    expect(headingOf(view, 'Renamed Elsewhere Cup').length).toBeGreaterThan(0);
    expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
  });
});

describe('Confirm & Start through the provider', () => {
  const confirm = (view: RenderResult) => view.getAllByRole('button', { name: 'Confirm & Start' })[0];

  async function openSetup() {
    const view = renderProviderApp({ fixtures: [drawn], role: 'admin', address: `?t=${drawn.id}` });
    await settle();
    fireEvent.click(tabButton(view, 'Admin'));
    return view;
  }

  it('sends the start alone when the draw is already stored, and shows the tournament started', async () => {
    vi.mocked(startTournament).mockResolvedValue(undefined);
    const view = await openSetup();
    expect(view.queryByRole('button', { name: 'Finish tournament' })).toBeNull();

    fireEvent.click(confirm(view));
    await settle();

    expect(startTournament).toHaveBeenCalledTimes(1);
    expect(startTournament).toHaveBeenCalledWith({
      data: {
        tournamentId: drawn.id,
        patch: { curRound: 0 },
        writeId: expect.stringMatching(WRITE_ID_PATTERN),
      },
    });
    expect(view.queryAllByRole('button', { name: 'Confirm & Start' })).toHaveLength(0);
    expect(view.getAllByRole('button', { name: 'Finish tournament' }).length).toBeGreaterThan(0);
  });

  it('carries a draw that is on the screen but not yet stored', async () => {
    vi.mocked(startTournament).mockResolvedValue(undefined);
    const view = await openSetup();
    // The draw's push is still waiting: the database holds the tournament without its rounds, and not at round 0.
    const { rounds: _rounds, ...withoutRounds } = storedState(drawn) as Record<string, unknown>;
    view.sync.pushRemote({ ...withoutRounds, curRound: 3 });

    fireEvent.click(confirm(view));
    await settle();

    expect(startTournament).toHaveBeenCalledTimes(1);
    const { data } = vi.mocked(startTournament).mock.calls[0][0] as {
      data: { tournamentId: string; patch: { rounds?: unknown[]; curRound?: number } };
    };
    expect(data.tournamentId).toBe(drawn.id);
    expect(data.patch.curRound).toBe(0);
    expect(data.patch.rounds).toHaveLength(loadedState(drawn).rounds.length);
  });

  it('shows the server refusal under the button and stays unstarted', async () => {
    vi.mocked(startTournament).mockRejectedValue(new Error('This tournament has already started.'));
    const view = await openSetup();

    fireEvent.click(confirm(view));
    await settle();

    expect(view.getAllByText('This tournament has already started.').length).toBeGreaterThan(0);
    expect(confirm(view)).toBeTruthy();
  });
});

describe('which tournament is loaded', () => {
  it('a link opens its tournament', async () => {
    const view = renderProviderApp({
      fixtures: [pooling, quarters],
      role: 'admin',
      address: `?t=${quarters.id}`,
    });
    await settle();

    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
    expect(tabButton(view, 'Bracket').getAttribute('aria-current')).toBe('page');
    expect(window.location.search).toBe(`?t=${quarters.id}`);
  });

  it('opening from the Tournaments list loads it on its phase tab and puts it in the address', async () => {
    const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
    await settle();
    expect(tabButton(view, 'Tournaments').getAttribute('aria-current')).toBe('page');
    expect(window.location.search).toBe('');

    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();

    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
    expect(tabButton(view, 'Bracket').getAttribute('aria-current')).toBe('page');
    expect(window.location.search).toBe(`?t=${quarters.id}`);
    expect(readLastView(window.localStorage)).toEqual({ tournamentId: quarters.id, tab: 'bracket' });
  });

  it('a tab change is remembered and adds one history entry, with the address unchanged', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    const entries = window.history.length;

    fireEvent.click(tabButton(view, 'Info'));
    await settle();

    expect(readLastView(window.localStorage)).toEqual({ tournamentId: pooling.id, tab: 'info' });
    expect(window.history.length).toBe(entries + 1);
    expect(window.location.search).toBe(`?t=${pooling.id}`);

    // The tab that is already open adds none.
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    expect(window.history.length).toBe(entries + 1);
  });

  it('the first visit adds no history entry', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    expect(window.history.length).toBe(view.entriesAtStart);
  });

  it('Exit leaves the tournament, and a later visit without a link does not load it again', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();

    fireEvent.click(tabButton(view, 'Info'));
    fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
    await settle();

    expect(tabButton(view, 'Tournaments').getAttribute('aria-current')).toBe('page');
    expect(window.location.search).toBe('');
    expect(readExited(window.localStorage)?.tournamentId).toBe(pooling.id);

    view.unmount();
    const later = renderProviderApp({ fixtures: [pooling], role: 'admin', keepBrowserMemory: true });
    await settle();
    expect(tabButton(later, 'Tournaments').getAttribute('aria-current')).toBe('page');
    expect(later.queryByRole('button', { name: 'Exit tournament view' })).toBeNull();
  });
});

describe('the cached pictures of a browser', () => {
  const first: FixtureTournament = {
    ...pooling,
    notePictures: { Final: { round: 'picFirstNote01' } },
    screenshotIds: ['picFirstShot01'],
  };
  const second: FixtureTournament = {
    ...quarters,
    notePictures: { Final: { round: 'picSecondNote1' } },
    screenshotIds: ['picSecondShot1'],
  };
  const cachedIds = () =>
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith('curveFFA_img_'))
      .map((key) => key.slice('curveFFA_img_'.length))
      .sort();

  it('are those of the open tournament: another one drops the rest, a database update nothing', async () => {
    const view = renderProviderApp({ fixtures: [first, second], role: 'admin', address: `?t=${first.id}` });
    await settle();
    const all = ['picFirstNote01', 'picFirstShot01', 'picSecondNote1', 'picSecondShot1'];
    for (const imageId of all) window.localStorage.setItem(`curveFFA_img_${imageId}`, IMAGE_DATA_URL);

    view.sync.pushRemote({ ...(storedState(first) as object), title: 'Renamed Elsewhere Cup' });
    await settle();
    expect(cachedIds()).toEqual(all);

    fireEvent.click(tabButton(view, 'Tournaments'));
    await settle();
    expect(cachedIds()).toEqual(all);
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();

    expect(cachedIds()).toEqual(['picSecondNote1', 'picSecondShot1']);
  });
});
