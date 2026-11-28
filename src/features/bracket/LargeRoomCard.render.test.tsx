// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
  indexOf,
  playToBracketEntry,
  scoreRound,
} from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { buildQualWaterfall } from '../../domain/tournament/__tests__/qual-waterfall';
import { roomRowsOnPage, unfoldEverything } from '../../test-support/bracket-rows';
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

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
});

/** FFA 31: R1 has a room of 10 and a room of 9. */
const GRAPH = `ROUNDS:
R1 = 10+9
Low = 5+4
Semi = 9
Final = 8 FINAL

ROUTES:
Qual: 1-19->R1, 20-28->Low
R1.A: 1-2->Final, 3-6->Semi
R1.B: 1-2->Final, 3-5->Semi
Low.A: 1->Semi
Low.B: 1->Semi
Semi: 1-4->Final`;

describe('a room card of a room of 10', () => {
  it('draws all ten rows, numbered to 10, once the room is scored', () => {
    const entered = playToBracketEntry(buildQualWaterfall(31, GRAPH, {}, { columns: true }));
    const state = scoreRound(entered, indexOf(entered, 'R1'));
    const view = renderApp(
      { id: 'large-rooms-31', state, status: 'published', tabs: ['Bracket'] },
      { role: 'admin', tab: 'bracket' },
    );
    unfoldEverything(view.container);
    const sizes = roomRowsOnPage(view.container).map((card) => card.split('\n').slice(1).length);
    expect(sizes).toContain(10);
    expect(sizes).toContain(9);
    const tenRows = roomRowsOnPage(view.container).find((card) => card.split('\n').length === 11);
    // A card reads as its title, then one line per row that starts with the place.
    expect(tenRows?.split('\n').map((line) => line.split(' | ')[0])).toEqual([
      'Room A',
      ...Array.from({ length: 10 }, (_, index) => String(index + 1)),
    ]);
    expect(consoleError).not.toHaveBeenCalled();
  });
});
