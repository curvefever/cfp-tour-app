// @vitest-environment jsdom
import { act, fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PAGE_BOX, PAGE_WIDTH } from '../../components/ui';
import { afterSyncDelay, renderProviderApp, STAMP, traverseHistory } from '../../test-support/provider-app';
import type { PatchOutcome } from '../sync/tournament-write.shared';
import { settle } from '../../test-support/test-app';
import { fixtureTournaments, storedState, type FixtureTournament } from '../../../e2e/screens/fixtures';
import * as firebaseClient from '../sync/firebase-client';
import { UNAVAILABLE_NOTICE } from '../tournaments/visit';
import { writePageEntry } from '../../lib/page-entry';

function fixtureOf(id: string): FixtureTournament {
  return fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
}

const pooling = fixtureOf('ffa37-pooling');
const quarters = fixtureOf('ffa37-quarters');

/** A tab button of the header. */
const tabButton = (view: RenderResult, name: string) =>
  within(view.getByRole('navigation', { name: 'Tournament sections' })).getByRole('button', { name });

/** The page's heading with this title, if the page has one. */
const headingOf = (view: RenderResult, title: string) => view.queryAllByRole('heading', { name: title });

/** An empty score box of the round in play. */
function emptyScoreBox(view: RenderResult): HTMLInputElement {
  return emptyScoreBoxes(view)[0];
}

function emptyScoreBoxes(view: RenderResult): HTMLInputElement[] {
  return [...view.container.querySelectorAll<HTMLInputElement>('input[data-key]')].filter(
    (input) => input.value === '' && !input.disabled,
  );
}

function typeScore(box: HTMLInputElement, value: string) {
  fireEvent.focus(box);
  fireEvent.change(box, { target: { value } });
  fireEvent.blur(box);
}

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
    expect(view.sync.update).toHaveBeenCalledWith(pooling.id, { [`scores/${box.dataset.key}`]: 9 }, STAMP);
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

  it('to a tournament that is gone leave a notice that opening another tournament clears', async () => {
    const view = renderProviderApp({
      fixtures: [pooling, quarters],
      role: 'admin',
      address: `?t=${pooling.id}`,
    });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    window.history.pushState(
      writePageEntry(window.history.state, { tournamentId: 'deleted-cup', tab: 'info', scrollY: 0 }),
      '',
      '?t=deleted-cup',
    );
    await traverseHistory(-1, 2);
    await traverseHistory(1, 2);
    expect(view.getByText(UNAVAILABLE_NOTICE)).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();
    expect(view.queryByText(UNAVAILABLE_NOTICE)).toBeNull();
    fireEvent.click(tabButton(view, 'Info'));
    fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
    await settle();

    expectListOnly(view);
    expect(view.queryByText(UNAVAILABLE_NOTICE)).toBeNull();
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
      view.sync.update.mockImplementationOnce(
        () => new Promise<PatchOutcome>((resolve) => (release = () => resolve({ status: 'saved' }))),
      );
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

let scrollY = 0;

/** jsdom never scrolls: make `scrollY` something a test sets, and `scrollTo` move it. */
function simulateScrolling(startAt = 0) {
  scrollY = startAt;
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => scrollY });
  vi.mocked(window.scrollTo).mockImplementation((_x, y) => {
    scrollY = Number(y);
  });
}

describe('the scroll position', () => {
  const scrollTo = () => vi.mocked(window.scrollTo);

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
    view.sync.update.mockImplementationOnce(
      () => new Promise<PatchOutcome>((resolve) => (release = () => resolve({ status: 'saved' }))),
    );
    const [first, second] = emptyScoreBoxes(view);
    typeScore(first, '9');
    await afterSyncDelay();
    expect(view.sync.update).toHaveBeenCalledTimes(1);
    typeScore(second, '8');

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
    expect(view.sync.update).toHaveBeenLastCalledWith(
      pooling.id,
      { [`scores/${second.dataset.key}`]: 8 },
      STAMP,
    );
    expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
    expect(isCurrent(view, 'Tournaments')).toBe(true);
  });

  it.each(['Back', 'Exit'])(
    'is sent when typed while the send that %s itself started is under way',
    async (way) => {
      const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
      await settle();
      fireEvent.click(view.getByRole('button', { name: /Ffa37 Pooling/ }));
      await settle();
      let release: () => void = () => {};
      view.sync.update.mockImplementationOnce(
        () => new Promise<PatchOutcome>((resolve) => (release = () => resolve({ status: 'saved' }))),
      );
      const [first, second] = emptyScoreBoxes(view);
      // Typed and left at once: the flush of the Back or Exit starts the send, not the debounce.
      typeScore(first, '9');
      if (way === 'Back') await traverseHistory(-1);
      else {
        fireEvent.click(tabButton(view, 'Info'));
        fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
        await settle();
      }
      expect(view.sync.update).toHaveBeenCalledTimes(1);
      expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
      typeScore(second, '8');
      release();
      await settle();

      expect(view.sync.update).toHaveBeenCalledTimes(2);
      expect(view.sync.update).toHaveBeenLastCalledWith(
        pooling.id,
        { [`scores/${second.dataset.key}`]: 8 },
        STAMP,
      );
      expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
    },
  );
});

describe('a click before the first visit is resolved', () => {
  it('adds no history entry, so Back from the first page still leaves the site', async () => {
    let deliverList: () => void = () => {};
    const realSubscribe = firebaseClient.subscribeTournamentIndex;
    vi.spyOn(firebaseClient, 'subscribeTournamentIndex').mockImplementation((onChange, onError) => {
      deliverList = () => void realSubscribe(onChange, onError);
      return () => {};
    });
    const view = renderProviderApp({ fixtures: [pooling], role: 'viewer', address: `?t=${pooling.id}` });
    await settle();

    fireEvent.click(tabButton(view, 'Tournaments'));
    await settle();
    expect(window.history.length).toBe(view.entriesAtStart);

    act(() => deliverList());
    await settle();
    expect(window.history.length).toBe(view.entriesAtStart);
    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
    expect(window.location.search).toBe(`?t=${pooling.id}`);
  });
});

describe('the rules for each way of changing page', () => {
  it('Open in the Admin list adds one entry, and Back returns to the list with nothing loaded', async () => {
    const view = renderProviderApp({ fixtures: [pooling, quarters], role: 'admin' });
    await settle();
    fireEvent.click(tabButton(view, 'Admin'));
    await settle();
    const entries = window.history.length;

    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();
    expect(window.history.length).toBe(entries + 1);
    expect(window.location.search).toBe(`?t=${quarters.id}`);

    await traverseHistory(-1);
    expect(isCurrent(view, 'Admin')).toBe(true);
    expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);
    expect(view.getByRole('button', { name: /Ffa37 Quarters/ })).toBeTruthy();
    expect(window.location.search).toBe('');
  });

  it("deleting the loaded tournament replaces the question's entry: nothing is pushed on top of it", async () => {
    const draftCup = { ...pooling, status: 'draft' } as unknown as FixtureTournament;
    const view = renderProviderApp({ fixtures: [draftCup], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    const entries = window.history.length;

    fireEvent.click(view.getByRole('button', { name: 'Delete tournament' }));
    expect(window.history.length).toBe(entries + 1);
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await settle();

    expect(headingOf(view, 'Ffa37 Pooling')).toHaveLength(0);
    expect(window.location.search).toBe('');
    expect(window.history.length).toBe(entries + 1);
  });

  it('Back to another tournament opens it at its top, not where its entry was left', async () => {
    const view = renderProviderApp({
      fixtures: [pooling, quarters],
      role: 'admin',
      address: `?t=${pooling.id}`,
    });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    simulateScrolling(640);
    fireEvent.click(view.getAllByRole('button', { name: 'Exit tournament view' })[0]);
    await settle();
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();

    await traverseHistory(-1, 2);

    expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
    expect(isCurrent(view, 'Info')).toBe(true);
    expect(vi.mocked(window.scrollTo)).toHaveBeenLastCalledWith(0, 0);
  });

  it('Back within the loaded tournament does not wait for a push in flight', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    view.sync.update.mockImplementationOnce(() => new Promise<PatchOutcome>(() => {}));
    typeScore(emptyScoreBox(view), '4');
    await afterSyncDelay();
    expect(view.sync.update).toHaveBeenCalledTimes(1);
    fireEvent.click(tabButton(view, 'Info'));
    await settle();

    await traverseHistory(-1);

    expect(isCurrent(view, 'Bracket')).toBe(true);
  });

  describe('when the page cannot be told from the list', () => {
    it('opens another tournament as it is while the list is not ready, with no notice', async () => {
      vi.spyOn(firebaseClient, 'subscribeTournamentIndex').mockImplementation((_onChange, onError) => {
        onError(new Error('The list cannot be read.'));
        return () => {};
      });
      const view = renderProviderApp({
        fixtures: [pooling, quarters],
        role: 'admin',
        address: `?t=${pooling.id}`,
      });
      await settle();
      expect(headingOf(view, 'Ffa37 Pooling').length).toBeGreaterThan(0);
      window.history.pushState(
        writePageEntry(window.history.state, { tournamentId: quarters.id, tab: 'info', scrollY: 0 }),
        '',
        `?t=${quarters.id}`,
      );
      await traverseHistory(-1);
      expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);

      await traverseHistory(1);

      expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
      expect(view.queryByText(UNAVAILABLE_NOTICE)).toBeNull();
    });

    it('reads the address for a history entry that is not ours: Info of its tournament', async () => {
      const view = renderProviderApp({
        fixtures: [pooling, quarters],
        role: 'admin',
        address: `?t=${pooling.id}`,
      });
      await settle();
      window.history.pushState(null, '', `?t=${quarters.id}`);
      await traverseHistory(-1);
      expect(headingOf(view, 'Ffa37 Quarters')).toHaveLength(0);

      await traverseHistory(1);

      expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
      expect(isCurrent(view, 'Info')).toBe(true);
    });
  });
});

describe('the page width', () => {
  it('<main> and the header use the shared classes, and the box is the content width plus the side margins', async () => {
    const view = renderProviderApp({ fixtures: [pooling], role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    const hasAll = (element: Element | null, classes: string) =>
      classes.split(' ').every((name) => element?.classList.contains(name));
    expect(hasAll(view.container.querySelector('main'), PAGE_BOX)).toBe(true);
    expect(hasAll(view.container.querySelector('header > div'), PAGE_WIDTH)).toBe(true);

    // 80 rem (max-w-7xl) = 77 rem (max-w-308, a quarter of a rem per unit) + the 3 rem of the two side margins (px-6).
    const unit = (pattern: RegExp, classes: string) => Number(pattern.exec(classes)?.[1]) / 4;
    expect(PAGE_BOX).toContain('max-w-7xl');
    expect(80).toBe(unit(/\bmax-w-(\d+)\b/, PAGE_WIDTH) + 2 * unit(/\bpx-(\d+)\b/, PAGE_BOX));
  });

  it('no tab sets a width of its own', async () => {
    const draftCup = { ...pooling, status: 'draft' } as unknown as FixtureTournament;
    const view = renderProviderApp({ fixtures: [draftCup], role: 'admin' });
    await settle();
    const rootOf = (section: string) => view.container.querySelector(`#${section} > *`);
    const noWidthOf = (section: string) => {
      expect(rootOf(section), section).not.toBeNull();
      expect(rootOf(section)?.className, section).not.toMatch(/\bmax-w-/);
    };
    noWidthOf('view-tournaments');
    fireEvent.click(tabButton(view, 'Admin'));
    await settle();
    noWidthOf('view-admin');
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Pooling/ }));
    await settle();
    noWidthOf('view-admin');
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    noWidthOf('view-info');
    noWidthOf('view-bracket');
  });
});
