// @vitest-environment jsdom
import { act, fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { downloadBlob } from '../../lib/browser-download';
import { readExited, readLastView } from '../../lib/persistence/storage';
import { afterSyncDelay, renderProviderApp, STAMP } from '../../test-support/provider-app';
import { IMAGE_DATA_URL } from '../../test-support/server-test-data';
import { renderApp, settle } from '../../test-support/test-app';
import {
  fixtureTournaments,
  loadedState,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { parseScoreKey } from '../../domain/tournament/scoring';
import { swapSeats } from '../../domain/tournament/seat-swap';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { signalSessionExpired } from '../auth/session-expired-signal';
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

describe('what was not saved because another admin changed the tournament', () => {
  const stored = () => loadedState(pooling);
  /** A snapshot of another admin's write: the stamps it set have changed. */
  const theirs = (state: TournamentState, stamps: ('draw' | 'scores')[] = ['draw', 'scores']) => ({
    ...(JSON.parse(JSON.stringify(state)) as TournamentState),
    revision: Object.fromEntries(stamps.map((stamp) => [stamp, 'another1'])),
  });
  const nextRoundOf = (state: TournamentState) => {
    const result = advanceTournamentRound(scoreCurrentRound(state, 0));
    if (result.status !== 'advanced') throw new Error('could not move on');
    return result.state;
  };
  const notice = (view: RenderResult) =>
    view.queryAllByRole('alert').find((alert) => alert.textContent?.includes('ot saved'));

  async function open(fixtures = [pooling]) {
    const view = renderProviderApp({ fixtures, role: 'admin', address: `?t=${pooling.id}` });
    await settle();
    return view;
  }

  /** A score typed in an empty box of the round in play, the box not left. */
  function typeAndStay(view: RenderResult) {
    const box = emptyScoreBox(view);
    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '7' } });
    return box;
  }

  it('names a score still in its box when its round closes', async () => {
    const view = await open();
    const box = typeAndStay(view);
    expect(box.dataset.key).toBeDefined();

    view.sync.pushRemote(theirs(nextRoundOf(stored())));

    expect(notice(view)?.textContent).toContain('is no longer in play');
    expect(notice(view)?.textContent).toMatch(/Room [A-Z], Player \d+: 7/);
    expect(notice(view)?.textContent).toContain('Use ✎ on the room to correct it.');
    await afterSyncDelay();
    expect(view.sync.update).not.toHaveBeenCalled();
  });

  it('keeps a score in its box, without a word, while its round stays in play', async () => {
    const view = await open();
    const box = typeAndStay(view);

    view.sync.pushRemote(theirs({ ...stored(), title: 'Renamed Elsewhere Cup' }, []));

    expect(box.isConnected).toBe(true);
    expect(box.value).toBe('7');
    expect(notice(view)).toBeUndefined();
  });

  it('says who plays where changed when the box goes with its player', async () => {
    const view = await open();
    const box = typeAndStay(view);
    const state = stored();
    const { roundIndex, room, position } = parseScoreKey(box.dataset.key!)!;
    const seatedIn = (number: number) =>
      state.assignments[roundIndex].filter((entry) => entry.room === number);
    const swapped = swapSeats(
      state,
      roundIndex,
      seatedIn(room)[position].name,
      seatedIn(room === 1 ? 2 : 1)[0].name,
    );
    if (!swapped.ok) throw new Error(swapped.error);

    view.sync.pushRemote(theirs(swapped.state));

    expect(notice(view)?.textContent).toContain('another admin changed who plays where');
    expect(notice(view)?.textContent).toContain(`${seatedIn(room)[position].name}: 7`);
  });

  it('names a score that was waiting to be sent when its round closed', async () => {
    const view = await open();
    fireEvent.blur(typeAndStay(view));

    view.sync.pushRemote(theirs(nextRoundOf(stored())));

    expect(notice(view)?.textContent).toMatch(/Room [A-Z], Player \d+: 7/);
  });

  const BOX_CLOSED = 'Not saved: the box closed before the score was saved.';

  /** Who sits where `box` is, in the round's order. */
  function unitAt(box: HTMLInputElement) {
    const { roundIndex, room, position } = parseScoreKey(box.dataset.key!)!;
    return stored().assignments[roundIndex].filter((entry) => entry.room === room)[position].name;
  }

  it('names a score whose box closed when its player was renamed, by the new name', async () => {
    const view = await open();
    const unit = unitAt(typeAndStay(view));

    view.sync.pushRemote(theirs(renameIndividual(stored(), unit, 'Renamed Elsewhere')));

    expect(notice(view)?.textContent).toContain(BOX_CLOSED);
    expect(notice(view)?.textContent).toContain('Renamed Elsewhere: 7');
  });

  const finished = () => {
    const state = stored();
    return theirs({ ...state, lifecycle: { ...state.lifecycle!, status: 'finished' } }, []);
  };

  it('names a score still in its box when the tournament is finished', async () => {
    const view = await open();
    const unit = unitAt(typeAndStay(view));

    view.sync.pushRemote(finished());

    expect(notice(view)?.textContent).toContain('the tournament was finished');
    expect(notice(view)?.textContent).toContain(`${unit}: 7`);
    await afterSyncDelay();
    expect(view.sync.update).not.toHaveBeenCalled();
  });

  it('says nothing about a box that was entered and not typed in', async () => {
    const view = await open();
    const box = emptyScoreBox(view);
    fireEvent.focus(box);

    view.sync.pushRemote(finished());

    expect(box.isConnected).toBe(false);
    expect(notice(view)).toBeUndefined();
  });

  it('lists a score typed in a round that only a dropped Next Round had opened', async () => {
    const view = await open();
    const scored = scoreCurrentRound(stored(), 0);
    view.sync.pushRemote(theirs(scored, ['scores']));
    fireEvent.click(view.getByRole('button', { name: 'Next Round →' }));
    typeAndStay(view);

    view.sync.pushRemote(theirs(scored, ['draw']));

    expect(notice(view)?.textContent).toContain('Your last change was not saved');
    expect(notice(view)?.textContent).toMatch(/: 7/);
    expect(notice(view)?.textContent).not.toContain('is no longer in play');
  });

  it('is not shown to a viewer', () => {
    // The real provider gives a viewer nothing to list, so the list is handed to the shell.
    const view = renderApp(pooling, {
      role: 'viewer',
      tab: 'bracket',
      context: { notSaved: [{ heading: BOX_CLOSED, lines: ['Room A, Player 1: 7'] }] },
    });

    expect(notice(view)).toBeUndefined();
  });

  it('stays for an admin whose login has expired', async () => {
    const view = await open();
    typeAndStay(view);
    view.sync.pushRemote(theirs(nextRoundOf(stored())));

    act(() => signalSessionExpired(Date.now()));

    expect(view.queryByText(/Your CFP session has expired —/)).not.toBeNull();
    expect(view.getByText(/is no longer in play/)).toBeDefined();
  });

  it('stays under the header, with Dismiss outside the part that scrolls', async () => {
    const view = await open();
    typeAndStay(view);
    view.sync.pushRemote(theirs(nextRoundOf(stored())));
    act(() => signalSessionExpired(Date.now()));

    const shown = notice(view)!;
    const stuck = shown.closest('.sticky') as HTMLElement;
    const header = view.getByRole('banner');
    expect(stuck.contains(header)).toBe(true);
    expect(header.className).not.toContain('sticky');
    const scrolls = within(shown).getByRole('region', { name: 'What was not saved' });
    expect(scrolls.className).toContain('overflow-y-auto');
    expect(scrolls.tabIndex).toBe(0);
    expect(scrolls.contains(within(shown).getByRole('button', { name: 'Dismiss' }))).toBe(false);
    // The other banners scroll with the page, below the notice.
    const banner = view.getByText(/Your CFP session has expired —/);
    expect(stuck.contains(banner)).toBe(false);
    expect(stuck.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('is gone once dismissed', async () => {
    const view = await open();
    typeAndStay(view);
    view.sync.pushRemote(theirs(nextRoundOf(stored())));

    fireEvent.click(within(notice(view)!).getByRole('button', { name: 'Dismiss' }));

    expect(notice(view)).toBeUndefined();
  });

  it('is gone once another tournament is loaded', async () => {
    const view = await open([pooling, quarters]);
    typeAndStay(view);
    view.sync.pushRemote(theirs(nextRoundOf(stored())));
    expect(notice(view)).toBeDefined();

    fireEvent.click(tabButton(view, 'Tournaments'));
    fireEvent.click(view.getByRole('button', { name: /Ffa37 Quarters/ }));
    await settle();

    expect(headingOf(view, 'Ffa37 Quarters').length).toBeGreaterThan(0);
    expect(notice(view)).toBeUndefined();
  });

  describe('a Next Round waiting to be sent', () => {
    /** The round in play fully scored but for its last score, and Next Round pressed. */
    async function press() {
      vi.spyOn(window, 'confirm').mockReturnValue(true);
      const view = await open();
      const scored = scoreCurrentRound(stored(), 0);
      const [key] = Object.keys(scored.scores).slice(-1);
      const { [key]: _last, ...scores } = scored.scores;
      view.sync.pushRemote(theirs({ ...scored, scores }, ['scores']));
      fireEvent.click(view.getByRole('button', { name: 'Next Round →' }));
      return { view, scored };
    }

    it("is drawn from another admin's last score, without a word", async () => {
      const { view, scored } = await press();

      view.sync.pushRemote({
        ...theirs(scored, []),
        revision: { scores: 'another2' },
      });
      await afterSyncDelay();

      const patch = view.sync.update.mock.calls[0][1];
      const next = scored.curRound + 1;
      expect(patch.curRound).toBe(next);
      expect(patch[`assignments/${next}`]).toEqual(nextRoundOf(scored).assignments[next]);
      expect(notice(view)).toBeUndefined();
    });

    it('is told as dropped when another admin changed the draw', async () => {
      const { view, scored } = await press();

      view.sync.pushRemote(theirs(scored, ['draw']));

      expect(notice(view)?.textContent).toContain('Your last change was not saved');
      await afterSyncDelay();
      expect(view.sync.update).not.toHaveBeenCalled();
    });
  });
});
