// @vitest-environment jsdom
import { fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { readExited, readLastView } from '../../lib/persistence/storage';
import { afterSyncDelay, renderProviderApp, traverseHistory } from '../../test-support/provider-app';
import { settle } from '../../test-support/test-app';
import {
  fixtureTournaments,
  loadedState,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { startTournament } from '../tournaments/tournament-lifecycle.server-fns';
import { UNAVAILABLE_NOTICE } from '../tournaments/visit';
import { writePageEntry } from './page-entry';

// Each test renders the whole app: more than the default five seconds when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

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
    expect(view.sync.update).toHaveBeenCalledWith(pooling.id, { [`scores/${box.dataset.key}`]: 7 });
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
      data: { tournamentId: drawn.id, patch: { curRound: 0 } },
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

const isCurrent = (view: RenderResult, name: string) =>
  tabButton(view, name).getAttribute('aria-current') === 'page';

/** The list is on screen with nothing loaded: no tournament button, no `?t` in the address. */
function expectListOnly(view: RenderResult) {
  expect(isCurrent(view, 'Tournaments')).toBe(true);
  expect(view.queryByRole('button', { name: 'Exit tournament view' })).toBeNull();
  expect(window.location.search).toBe('');
}

describe('the Back and Forward buttons', () => {
  it('go through the tabs: Bracket, Info, Admin, then Back, Back and Forward', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    expect(isCurrent(view, 'Bracket')).toBe(true);
    fireEvent.click(tabButton(view, 'Info'));
    fireEvent.click(tabButton(view, 'Admin'));
    await settle();
    expect(isCurrent(view, 'Admin')).toBe(true);

    await traverseHistory(-1);
    expect(isCurrent(view, 'Info')).toBe(true);
    await traverseHistory(-1);
    expect(isCurrent(view, 'Bracket')).toBe(true);
    await traverseHistory(1);
    expect(isCurrent(view, 'Info')).toBe(true);
    expect(window.location.search).toBe(`?t=${pooling.id}`);
  });

  it('opening from the list adds exactly one entry; Back shows the list with nothing loaded, Forward loads it again', async () => {
    const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
    await settle();
    const entries = window.history.length;

    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();
    expect(window.history.length).toBe(entries + 1);
    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);

    await traverseHistory(-1);
    expectListOnly(view);
    expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);

    await traverseHistory(1);
    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
    expect(isCurrent(view, 'Bracket')).toBe(true);
    expect(window.location.search).toBe(`?t=${quarters.id}`);
  });

  it('go back to the first tournament with its own title, after the list and a second tournament', async () => {
    const view = renderProviderApp({
      fixtures: [pooling, quarters],
      role: 'admin',
      address: `?t=${pooling.id}`,
    });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
    await settle();
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();
    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);

    await traverseHistory(-1, 2);

    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
    expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);
    expect(isCurrent(view, 'Info')).toBe(true);
    expect(window.location.search).toBe(`?t=${pooling.id}`);
  });

  it('after Exit, bring the tournament back', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
    await settle();
    expectListOnly(view);

    await traverseHistory(-1);

    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
    expect(isCurrent(view, 'Info')).toBe(true);
  });

  it("send an admin's typed score before the tournament is left", async () => {
    const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
    await settle();
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Pooling/ }));
    await settle();
    const box = emptyScoreBox(view);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '9' } });
    fireEvent.blur(box);
    expect(view.sync.update).not.toHaveBeenCalled();

    await traverseHistory(-1);

    expectListOnly(view);
    expect(view.sync.update).toHaveBeenCalledWith(pooling.id, { [`scores/${box.dataset.key}`]: 9 });
  });

  it('to a tournament that is gone show the list with the notice, replacing the entry', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    window.history.pushState(
      writePageEntry(window.history.state, { tournamentId: 'deleted-cup', tab: 'info', scrollY: 0 }),
      '',
      '?t=deleted-cup',
    );
    await traverseHistory(-1, 2);
    const entries = window.history.length;

    await traverseHistory(1, 2);

    expectListOnly(view);
    expect(view.getByText(UNAVAILABLE_NOTICE)).toBeTruthy();
    expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
    expect(window.history.length).toBe(entries);
  });

  it('to a draft after signing out show the list with the notice', async () => {
    const draftCup = { ...pooling, status: 'draft' } as unknown as FixtureTournament;
    const view = renderProviderApp({ fixtures: [draftCup], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);

    fireEvent.click(view.getByRole('button', { name: /^Signed in as/ }));
    fireEvent.click(view.getByRole('menuitem', { name: 'Sign out' }));
    await settle();
    expectListOnly(view);

    await traverseHistory(-1);

    expectListOnly(view);
    expect(view.getByText(UNAVAILABLE_NOTICE)).toBeTruthy();
  });

  describe('while unsent edits are being flushed', () => {
    /** The list, then a tournament with a typed score whose patch is held back until `release` is called. */
    async function withHeldPatch() {
      const view = renderProviderApp({
        fixtures: [pooling, quarters],
        role: 'admin',
        address: `?t=${pooling.id}`,
      });
      await settle();
      fireEvent.click(tabButton(view, 'Info'));
      fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
      await settle();
      fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
      await settle();
      let release: () => void = () => {};
      view.sync.update.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
      const box = emptyScoreBox(view);
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value: '5' } });
      fireEvent.blur(box);
      return { view, release: () => release() };
    }

    it('two Backs show only the last page', async () => {
      const { view, release } = await withHeldPatch();

      // Both Backs wait for the held patch: the tournament is not left before it has been sent.
      await traverseHistory(-1, 2);
      expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
      release();
      await settle();

      expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
      expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);
      expect(isCurrent(view, 'Info')).toBe(true);
    });

    it('a click on a tab wins over a Back that is still waiting', async () => {
      const { view, release } = await withHeldPatch();

      await traverseHistory(-1);
      fireEvent.click(tabButton(view, 'Info'));
      release();
      await settle();

      expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
      expect(isCurrent(view, 'Info')).toBe(true);
      expect(window.location.search).toBe(`?t=${quarters.id}`);
    });
  });
});

describe('the scroll position', () => {
  let scrollY = 0;
  const scrollTo = () => vi.mocked(window.scrollTo);

  /** jsdom never scrolls: make `scrollY` something a test sets, and `scrollTo` move it. */
  function simulateScrolling() {
    scrollY = 0;
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
    scrollTo().mockImplementation((_x, y) => {
      scrollY = Number(y);
    });
  }

  it('opens a tab at its top, and Back returns to where the page was', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    simulateScrolling();
    scrollY = 640;

    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    expect(scrollTo()).toHaveBeenLastCalledWith(0, 0);

    await traverseHistory(-1);
    expect(isCurrent(view, 'Bracket')).toBe(true);
    expect(scrollTo()).toHaveBeenLastCalledWith(0, 640);
  });

  it('goes to the top on a click on the tab that is already open, which adds no entry', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    simulateScrolling();
    scrollY = 300;
    const entries = window.history.length;

    fireEvent.click(tabButton(view, 'Bracket'));
    await settle();

    expect(scrollTo()).toHaveBeenLastCalledWith(0, 0);
    expect(window.history.length).toBe(entries);
  });

  it('does not move for an update from the database', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    simulateScrolling();
    scrollY = 300;

    view.sync.pushRemote({ ...(storedState(pooling) as object), title: 'Renamed Elsewhere Cup' });
    await settle();

    expect(scrollTo()).not.toHaveBeenCalled();
  });
});

describe('a score typed while another is being sent', () => {
  it.each(['Back', 'Exit'])('is sent before %s leaves the tournament', async (way) => {
    const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
    await settle();
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Pooling/ }));
    await settle();
    let release: () => void = () => {};
    view.sync.update.mockImplementationOnce(() => new Promise<void>((resolve) => (release = resolve)));
    const [first, second] = [...view.container.querySelectorAll<HTMLInputElement>('input[data-key]')].filter(
      (input) => input.value === '' && !input.disabled,
    );
    const type = (box: HTMLInputElement, value: string) => {
      fireEvent.focus(box);
      fireEvent.change(box, { target: { value } });
      fireEvent.blur(box);
    };
    type(first, '9');
    await afterSyncDelay();
    expect(view.sync.update).toHaveBeenCalledTimes(1);
    type(second, '8');

    if (way === 'Back') await traverseHistory(-1);
    else {
      fireEvent.click(tabButton(view, 'Info'));
      fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
      await settle();
    }
    // The tournament is still on screen: the second score has not gone out yet.
    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
    release();
    await settle();

    expect(view.sync.update).toHaveBeenCalledTimes(2);
    expect(view.sync.update).toHaveBeenLastCalledWith(pooling.id, { [`scores/${second.dataset.key}`]: 8 });
    expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
    expect(tabButton(view, 'Tournaments').getAttribute('aria-current')).toBe('page');
  });
});
