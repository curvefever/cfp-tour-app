// @vitest-environment jsdom
import { cleanup, fireEvent, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { corrected, placesOf, swapPlaces } from '../../domain/tournament/__tests__/past-room-fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { redrawAfterCorrection } from '../../domain/tournament/past-room-corrections';
import { SHARED_TIE_MARK } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { unfoldEverything } from '../../test-support/bracket-rows';
import { renderApp } from '../../test-support/test-app';

vi.mock('../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/firebase-client')>()),
  subscribePresence: () => () => {},
  subscribeServerClockOffset: () => () => {},
}));
vi.mock('../presence/presence.server-fns', () => ({ setSetupPresence: () => Promise.resolve(null) }));
vi.mock('../auth/server/session-check.server-fns', () => ({ checkSession: () => Promise.resolve('valid') }));
vi.mock('../version/build-id.server-fns', async () => {
  const { TOUR_BUILD_ID } = await import('../version/build-id');
  return { getLiveBuild: () => Promise.resolve(TOUR_BUILD_ID) };
});

window.matchMedia ??= (query) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(cleanup);

function bracketOf(shown: TournamentState, role: 'admin' | 'viewer', updates: TournamentState[] = []) {
  const view = renderApp(
    {
      id: 'room-correction',
      state: { ...shown, tournamentId: 'room-correction' },
      status: 'published',
      tabs: ['Bracket'],
    },
    {
      role,
      tab: 'bracket',
      context: {
        updateState: (value) => updates.push(typeof value === 'function' ? value(shown) : value),
      },
    },
  );
  unfoldEverything(view.container);
  return view;
}

/** FFA of 37 through a qualification table, its Round 1 played and Round 2 in play. */
function afterFirstRound(): TournamentState {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { poolingPhase: 'qual-table', qualRoundsOverride: '4', nonCountingRounds: '0', qualAdv: '24' },
  }) as TournamentState;
  return pressNextRound(scoreCurrentRound(built, 0));
}

function typeScore(view: ReturnType<typeof bracketOf>, key: string, value: string) {
  const input = view.container.querySelector<HTMLInputElement>(
    `input[data-key="${key}"]`,
  ) as HTMLInputElement;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('the ✎ button on a past room', () => {
  const state = afterFirstRound();

  it('is there for an admin on every room of a round that was played, and not on the round in play', () => {
    const view = bracketOf(state, 'admin');
    const buttons = view.getAllByRole('button', { name: /^Correct Room [A-Z] of / });
    expect(buttons).toHaveLength(state.rounds[0].rooms.length);
    expect(buttons[0].getAttribute('aria-label')).toBe('Correct Room A of Round 1');
  });

  it('is not shown to a viewer', () => {
    const view = bracketOf(state, 'viewer');
    expect(view.queryAllByRole('button', { name: /^Correct / })).toHaveLength(0);
  });
});

describe('the correction box', () => {
  const state = afterFirstRound();
  const open = (updates: TournamentState[]) => {
    const view = bracketOf(state, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    return view;
  };

  it('changes nothing until Save: a typed score is a draft, and Cancel drops it', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    expect(view.getByRole('button', { name: 'Save' })).toBeTruthy();
    typeScore(view, 'r0-rm1-p0', '77777');
    expect(view.container.querySelector<HTMLInputElement>('input[data-key="r0-rm1-p0"]')?.value).toBe(
      '77777',
    );
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(view.container.querySelector('input[data-key="r0-rm1-p0"]')).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it('keeps the rows where they were while a score is corrected, and their places follow it', () => {
    const view = open([]);
    const rowsOf = () =>
      [...view.container.querySelectorAll<HTMLInputElement>('input[data-key^="r0-rm1-"]')].map((input) => {
        const row = input.closest('div.min-h-8') as HTMLElement;
        return { key: input.dataset.key, place: row.querySelector('span.font-bold')?.textContent };
      });
    const before = rowsOf();
    expect(before.map((row) => row.place)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    typeScore(view, before[0].key as string, '1');
    const after = rowsOf();
    expect(after.map((row) => row.key)).toEqual(before.map((row) => row.key));
    expect(after[0].place).toBe('8');
    expect(after[1].place).toBe('1');
  });

  it('Save writes the corrected score and one record of it', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', '77777');
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(updates[0].scores['r0-rm1-p0']).toBe(77777);
    expect(updates[0].scoreCorrections).toHaveLength(1);
    expect(updates[0].scoreCorrections?.[0]).toMatchObject({ round: 0, room: 1 });
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('a score typed level with another leaves a tie, which Save will not keep until it is decided', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    const second = state.scores['r0-rm1-p1'];
    typeScore(view, 'r0-rm1-p0', String(second));
    expect(view.getByText(/^Tied on /)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Share points' }));
    expect(view.queryByText(/^Tied on /)).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    const shared = (Object.values(updates[0].tieResolutions) as string[][]).find((names) =>
      names.includes(SHARED_TIE_MARK),
    );
    expect(new Set(shared?.filter((name) => !name.startsWith('#'))).size).toBe(2);
  });

  it('a room with two ties asks for both, and Save keeps both decisions', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', String(state.scores['r0-rm1-p1']));
    typeScore(view, 'r0-rm1-p2', String(state.scores['r0-rm1-p3']));
    expect(view.getAllByText(/^Tied on /)).toHaveLength(2);
    fireEvent.click(view.getAllByRole('button', { name: 'Share points' })[0]);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Share points' }));
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0].tieResolutions)).toHaveLength(2);
  });

  it('a tie can be settled by picking who ranks next', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', String(state.scores['r0-rm1-p1']));
    fireEvent.click(view.getAllByRole('button', { name: / ranks next$/ })[0]);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(Object.values(updates[0].tieResolutions).some((names) => names.length === 1)).toBe(true);
  });
});

describe('a corrected room', () => {
  const entry = atEntry(43, UPPER_LOWER_GRAPH);
  const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
  const sent = pressNextRound(scoreRound(scoreRound(entry, r4u), r4l));
  const result = corrected(sent, swapPlaces(sent, r4u, 1, 4, 5));
  const order = placesOf(sent, r4u, 1);

  it('shows everyone the mark with its details, and the line of where its units were sent', () => {
    for (const role of ['viewer', 'admin'] as const) {
      const view = bracketOf(result, role);
      const mark = view.getAllByText('✎ corrected');
      expect(mark.length).toBeGreaterThan(0);
      expect(view.container.textContent).toContain('As sent before this correction:');
      expect(view.container.textContent).toMatch(
        new RegExp(`As sent before this correction: .*${order[3]} (to|out)`),
      );
      expect(view.container.textContent).toMatch(
        new RegExp(`As sent before this correction: .*${order[4]} (to|out)`),
      );
    }
    expect(within(bracketOf(sent, 'admin').container).queryByText('✎ corrected')).toBeNull();
  });

  it('shows the details in a pop-up from the mark', () => {
    const view = bracketOf(result, 'viewer');
    fireEvent.focus(view.getByRole('button', { name: 'Details of the corrections made to this room' }));
    expect(view.getByRole('tooltip').textContent).toMatch(/^Corrected \d+ \w+, \d\d:\d\d: .+ → /);
  });

  it('on a phone the pop-up opens on tap and keeps its text clear of the close button', () => {
    const real = window.matchMedia;
    window.matchMedia = (query) => ({ ...real(query), matches: query === '(hover: none)' });
    try {
      const view = bracketOf(result, 'viewer');
      fireEvent.click(view.getByRole('button', { name: 'Details of the corrections made to this room' }));
      const text = view.getByRole('tooltip').querySelector('p');
      expect(text?.className).toContain('pr-8');
      expect(view.getByRole('button', { name: 'Close' })).toBeTruthy();
    } finally {
      window.matchMedia = real;
    }
  });

  it('gives the admin the re-draw note, and not the viewer', () => {
    expect(bracketOf(result, 'viewer').queryByText(/was drawn before/)).toBeNull();
    const view = bracketOf(result, 'admin');
    expect(view.getByText(/ (was|were) drawn before .+ was corrected\.$/)).toBeTruthy();
    expect(view.getByRole('button', { name: /^Re-draw / })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Keep the draw' })).toBeTruthy();
  });

  it('Re-draw presses Previous and Next Round, and Keep the draw only drops the offer', () => {
    const updates: TournamentState[] = [];
    const redrawn = redrawAfterCorrection(result);
    expect(redrawn.status).toBe('redrawn');
    fireEvent.click(bracketOf(result, 'admin', updates).getByRole('button', { name: /^Re-draw / }));
    expect(updates).toHaveLength(1);
    expect(updates[0].curRound).toBe(redrawn.state.curRound);
    expect(updates[0].roundsAsSent?.[`r${r4u}`]).toBeUndefined();
    expect(updates[0].redrawOffer).toBeUndefined();
    expect(updates[0].assignments).toEqual(redrawn.state.assignments);

    cleanup();
    const kept: TournamentState[] = [];
    fireEvent.click(bracketOf(result, 'admin', kept).getByRole('button', { name: 'Keep the draw' }));
    expect(kept).toHaveLength(1);
    expect(kept[0].redrawOffer).toBeUndefined();
    expect(kept[0].scores).toEqual(result.scores);
  });
});
