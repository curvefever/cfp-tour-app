// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtLadder } from '../../domain/tournament/__tests__/ladder-test-support';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomLetter } from '../../domain/tournament/room-letter';
import type { TournamentState } from '../../domain/tournament/types';
import type { FixtureTournament } from '../../../e2e/screens/fixtures';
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

const fixture = (state: TournamentState): FixtureTournament => ({
  id: 'one-room-round',
  state: { ...state, tournamentId: 'one-room-round' },
  status: 'published',
  tabs: ['Bracket'],
});

/** The Bracket column under the title bar that reads `title`: the bar, then its round's room cards. */
function columnOf(container: HTMLElement, title: string): HTMLElement {
  const heading = [...container.querySelectorAll('h2')].find((found) => found.textContent === title);
  const column = heading?.parentElement?.parentElement;
  if (!column) throw new Error(`no column titled ${title}`);
  return column;
}

const roomHeadings = (column: HTMLElement) =>
  [...column.querySelectorAll('h3')].map((heading) => heading.textContent);

describe('the room letters of a Custom bracket on the Bracket', () => {
  // A ladder has both: a table of several rooms a round, then rounds of one room each, up to its Final.
  const state = builtLadder(31);
  const labels = bracketRoundLabels(state);
  const columns = (rooms: (count: number) => boolean) =>
    state.rounds.flatMap((round, index) =>
      rooms(round.rooms.length) ? [{ round, title: labels[index].label }] : [],
    );

  it('writes no room letter in a round of one room, and keeps its exit arrow on the title bar', () => {
    const view = renderApp(fixture(state), { role: 'viewer', tab: 'bracket' });
    const single = columns((count) => count === 1);
    expect(single.length).toBeGreaterThan(5);
    for (const { round, title } of single) {
      const column = columnOf(view.container, title);
      expect(roomHeadings(column), title).toEqual([]);
      expect(column.textContent, title).not.toMatch(/Room A/);
      const arrows = column.querySelectorAll(`[aria-label="Where players go from ${title}"]`);
      expect(arrows.length, title).toBe(round.isFinal ? 0 : 1);
    }
  });

  it('keeps A, B and so on in a round of two rooms or more', () => {
    const view = renderApp(fixture(state), { role: 'viewer', tab: 'bracket' });
    const several = columns((count) => count > 1);
    expect(several.length).toBeGreaterThan(0);
    for (const { round, title } of several) {
      expect(roomHeadings(columnOf(view.container, title)), title).toEqual(
        round.rooms.map((_, room) => `Room ${roomLetter(room + 1)}`),
      );
    }
  });
});
