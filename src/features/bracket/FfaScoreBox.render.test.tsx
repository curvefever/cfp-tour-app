// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { loadedState, fixtureTournaments } from '../../../e2e/screens/fixtures';
import type { TournamentState } from '../../domain/tournament/types';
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
  const logged = [...consoleError.mock.calls];
  consoleError.mockRestore();
  cleanup();
  // As in the render sweep: a page that logs an error fails its test. Last, so the cleanup always runs.
  expect(logged).toEqual([]);
});

const fixture = fixtureTournaments().find((entry) => entry.id === 'ffa37-pooling')!;
const shown = loadedState(fixture);

/** The Bracket of the FFA of 37 as an admin sees it, with every update the page makes collected. */
function bracketOf(updates: TournamentState[]) {
  return renderApp(fixture, {
    role: 'admin',
    tab: 'bracket',
    context: { updateState: (value) => updates.push(typeof value === 'function' ? value(shown) : value) },
  });
}

/** An empty score box of the round in play. */
function emptyBox(container: HTMLElement): HTMLInputElement {
  return [...container.querySelectorAll<HTMLInputElement>('input[data-key]')].find(
    (input) => input.value === '' && !input.disabled,
  ) as HTMLInputElement;
}

describe('a score box of an FFA room', () => {
  it('stores a typed score under its own key, and no other score changes', () => {
    const updates: TournamentState[] = [];
    const view = bracketOf(updates);
    const box = emptyBox(view.container);
    const key = box.dataset.key as string;
    expect(shown.scores[key]).toBeUndefined();

    fireEvent.focus(box);
    fireEvent.change(box, { target: { value: '7' } });
    fireEvent.blur(box);

    expect(updates).toHaveLength(1);
    expect(updates[0].scores).toEqual({ ...shown.scores, [key]: 7 });
  });

  it('stores nothing when the box is left as it was', () => {
    const updates: TournamentState[] = [];
    const view = bracketOf(updates);
    const box = emptyBox(view.container);

    fireEvent.focus(box);
    fireEvent.blur(box);

    expect(updates).toHaveLength(0);
  });
});
