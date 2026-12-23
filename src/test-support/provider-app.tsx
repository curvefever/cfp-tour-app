import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, vi, type MockInstance } from 'vitest';
import { AuthProvider } from '../features/auth/AuthProvider';
import { checkSession } from '../features/auth/server/session-check.server-fns';
import { AppShell } from '../features/shell/AppShell';
import { setSetupPresence } from '../features/presence/presence.server-fns';
import type { SyncTransport } from '../features/sync/live-sync';
import type { SetupTransport } from '../features/sync/setup-sync';
import type { PatchOutcome } from '../features/sync/tournament-write.shared';
import { TournamentProvider } from '../features/tournament/TournamentProvider';
import { TOUR_BUILD_ID } from '../features/version/build-id';
import { getLiveBuild } from '../features/version/build-id.server-fns';
import { fixtureIndexEntry, setupOf, storedState, type FixtureTournament } from '../../e2e/screens/fixtures';
import { authOf, settle, type AppRole } from './test-app';

/**
 * Test helpers: render the real `TournamentProvider` and `AppShell`, with the database replaced by two recording
 * fakes (the live tournament and the Setup form) and a tournament list built from fixtures. A test file that imports
 * this one must import it before any module that reaches the sync code, so that the mocks below are in place.
 */

/** The state of the two fakes, which the mocked `firebase-client` hands to the provider. */
const hooks = vi.hoisted(() => ({
  setupTransport: null as import('../features/sync/setup-sync').SetupTransport | null,
  presence: null as ((presence: import('../features/presence/presence.shared').PresenceMap) => void) | null,
}));

vi.mock('../features/sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../features/sync/firebase-client')>()),
  getFirebaseSetupTransport: () => hooks.setupTransport,
  subscribePresence: (_tournamentId: string, receive: NonNullable<typeof hooks.presence>) => {
    hooks.presence = receive;
    return () => {
      hooks.presence = null;
    };
  },
  subscribeServerClockOffset: () => () => {},
  fetchTournamentOnce: () => Promise.reject(new Error('The test has no database to read.')),
  fetchSetupOnce: vi.fn(() => Promise.reject(new Error('The test has no database to read.'))),
  fetchScreenshotOnce: vi.fn(() => Promise.reject(new Error('The test has no database to read.'))),
}));
vi.mock('../features/tournaments/tournament-lifecycle.server-fns', () => ({
  createTournament: vi.fn(),
  importTournament: vi.fn(),
  publishTournament: vi.fn(),
  unpublishTournament: vi.fn(),
  finishTournament: vi.fn(),
  reopenTournament: vi.fn(),
  returnTournamentToDraft: vi.fn(),
  deleteTournament: vi.fn(),
  startTournament: vi.fn(),
}));
vi.mock('../features/tournaments/screenshots.server-fns', () => ({
  uploadScreenshot: vi.fn(),
  deleteScreenshot: vi.fn(),
  copyScreenshots: vi.fn(),
}));
vi.mock('../features/tournaments/note-pictures.server-fns', () => ({
  uploadNotePicture: vi.fn(),
  reuseNotePicture: vi.fn(),
  deleteNotePicture: vi.fn(),
  renameNotePictureRounds: vi.fn(),
  copyNotePictures: vi.fn(),
}));
vi.mock('../features/sync/tournament-write.server-fns', () => ({
  writeTournamentPatch: vi.fn(),
  writeSetupPatch: vi.fn(),
}));
vi.mock('../features/presence/presence.server-fns', () => ({ setSetupPresence: vi.fn() }));
vi.mock('../features/auth/server/session-check.server-fns', () => ({ checkSession: vi.fn() }));
vi.mock('../features/version/build-id.server-fns', () => ({ getLiveBuild: vi.fn() }));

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

/** Whether the app has asked to be told who else is in which field. */
export function presenceSubscribed(): boolean {
  return hooks.presence !== null;
}

/** Puts these admins in these fields, as their announcements arriving now would. */
export function pushPresence(admins: Array<[name: string, field: string]>): void {
  const receive = hooks.presence;
  if (!receive) throw new Error('Presence is not subscribed.');
  const at = Date.now();
  act(() => receive(Object.fromEntries(admins.map(([name, field]) => [name, { name, field, at }]))));
}

/** How long the sync coordinator waits after a change before it sends the patch (`delayMs` in `live-sync.ts`). */
const SYNC_DELAY_MS = 400;

type SyncUpdate = Parameters<SyncTransport['update']>;

/** The write id and the stamps each patch of the live tournament goes with, in an expectation of `sync.update`. */
export const STAMP = expect.objectContaining({ writeId: expect.any(String) }) as unknown;

/** The live tournament as the provider sees the database: serves the fixtures, records every patch sent. */
export interface FakeSyncTransport extends SyncTransport {
  update: ReturnType<typeof vi.fn<(...args: SyncUpdate) => Promise<PatchOutcome>>>;
  /** Sends the loaded tournament's subscription a new stored value, as another admin's change would. */
  pushRemote(payload: unknown): void;
}

function fakeSyncTransport(fixtures: FixtureTournament[]): FakeSyncTransport {
  let onValue: ((payload: unknown) => void) | null = null;
  return {
    update: vi.fn((..._args: SyncUpdate) => Promise.resolve<PatchOutcome>({ status: 'saved' })),
    subscribe(tournamentId, receive) {
      onValue = receive;
      const known = fixtures.find((fixture) => fixture.id === tournamentId);
      if (known) receive(storedState(known));
      return () => {
        if (onValue === receive) onValue = null;
      };
    },
    pushRemote(payload) {
      if (!onValue) throw new Error('No tournament is subscribed.');
      const receive = onValue;
      act(() => receive(payload));
    },
  };
}

/** The Setup form as the provider sees the database: serves each fixture's Setup, records every patch sent. */
function fakeSetupTransport(fixtures: FixtureTournament[], answers: boolean): SetupTransport {
  return {
    update: vi.fn(() => Promise.resolve()),
    subscribe(tournamentId, receive) {
      const known = fixtures.find((fixture) => fixture.id === tournamentId);
      if (known && answers) receive(setupOf(known));
      return () => {};
    },
  };
}

export interface ProviderAppOptions {
  /** The tournaments the list holds, and the ones the fakes can serve. */
  fixtures: FixtureTournament[];
  role: AppRole;
  /** The address the visit starts from: `'?t=<id>'`, or none. */
  address?: string;
  /** A visit later in the same browser: what the earlier ones remembered (last view, exited tournament) stays. */
  keepBrowserMemory?: boolean;
  /** The stored Setup form never arrives, as on a connection that reads nothing. */
  setupNeverArrives?: boolean;
}

/** Renders the real provider and app shell for a visit; returns the testing-library result and the two fakes. */
export function renderProviderApp(options: ProviderAppOptions) {
  const { fixtures, role, address = '', keepBrowserMemory, setupNeverArrives } = options;
  if (!keepBrowserMemory) localStorage.clear();
  // The visit is the last entry of the history: earlier tests may have left the position in the middle of it.
  window.history.pushState(null, '', '/');
  window.history.replaceState(null, '', `/${address}`);
  const entriesAtStart = window.history.length;
  window.__CURVE_TOUR_INDEX__ = Object.fromEntries(
    fixtures.map((fixture) => [fixture.id, fixtureIndexEntry(fixture)]),
  );
  const sync = fakeSyncTransport(fixtures);
  const setup = fakeSetupTransport(fixtures, !setupNeverArrives);
  window.__CURVE_TOUR_SYNC_TRANSPORT__ = sync;
  hooks.setupTransport = setup;
  const view = render(
    <AuthProvider initialAuth={authOf(role)}>
      <TournamentProvider>
        <AppShell />
      </TournamentProvider>
    </AuthProvider>,
  );
  return { ...view, sync, setup, entriesAtStart };
}

/**
 * Presses the browser's Back (`delta` -1) or Forward (1) `times` over, and waits until the page has answered. jsdom
 * moves through its session history by itself and fires `popstate` for each step.
 */
export async function traverseHistory(delta: -1 | 1, times = 1): Promise<void> {
  await act(async () => {
    // One step at a time: jsdom works out where a step lands only when it runs, so steps queued together land together.
    for (let step = 0; step < times; step += 1) {
      const popped = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true }),
      );
      window.history.go(delta);
      await popped;
    }
  });
  await settle();
}

/** Lets the sync coordinator's delay pass, so what a change queued has been sent. */
export async function afterSyncDelay(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(SYNC_DELAY_MS + 100);
  });
}

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  // Real time keeps running, so `await`s settle; the coordinator's delay is passed with `afterSyncDelay`.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(setSetupPresence).mockResolvedValue(undefined);
  vi.mocked(checkSession).mockResolvedValue('valid');
  vi.mocked(getLiveBuild).mockResolvedValue(TOUR_BUILD_ID);
  // jsdom does not scroll; a page change asks the window to, and a test reads the calls.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

afterEach(() => {
  const logged = [...consoleError.mock.calls];
  cleanup();
  // A window the test left open must not close at the next test's entry (`useCloseOnBack`).
  window.history.replaceState(null, '', '/');
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  delete window.__CURVE_TOUR_INDEX__;
  delete window.__CURVE_TOUR_SYNC_TRANSPORT__;
  hooks.setupTransport = null;
  hooks.presence = null;
  // As in the render sweep: a page that logs an error fails its test. Last, so the cleanup always runs.
  expect(logged).toEqual([]);
});
