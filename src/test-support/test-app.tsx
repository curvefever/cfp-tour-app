import { act, cleanup, render } from '@testing-library/react';
import { afterEach, type Mock } from 'vitest';
import { createDefaultSetup } from '../domain/tournament/state-defaults';
import { createTournamentRuntime } from '../domain/tournament/runtime';
import type { ActiveTab, TournamentState } from '../domain/tournament/types';
import { getAnonymousAuthSnapshot, Role, type AuthSnapshot } from '../features/auth/auth.shared';
import { AuthProvider } from '../features/auth/AuthProvider';
import { TournamentContext, type TournamentAppContext } from '../features/tournament/TournamentProvider';
import type { TournamentSummary } from '../features/tournaments/tournament-summary';
import { fixtureIndexEntry, loadedState, setupOf, type FixtureTournament } from '../../e2e/screens/fixtures';
import { displayAccess } from '../features/tournament/display-access';
import { AppShell } from '../features/shell/AppShell';
import { tabContextFor, visibleTabs } from '../features/shell/tabs';

/** Test helpers: render the real `AppShell` for a fixture tournament, without Firebase, sync or server functions. */

export type AppRole = 'viewer' | 'admin';

// A window left open by a test (`useCloseOnBack`) has a timer and a history entry that must not reach the next test.
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

/** What the last change handed to a mocked `updateState` as a function makes of `state`. */
export function lastUpdate(updateState: Mock, state: TournamentState): TournamentState {
  const update = updateState.mock.calls.at(-1)?.[0] as (current: TournamentState) => TournamentState;
  return update(state);
}

/**
 * Lets every promise already in flight settle (a mock that resolves, and what its `.then` chains cause) and React
 * apply the updates they make. It waits for one turn of the event loop, never for a time limit, so a slow machine
 * cannot make it give up: use it instead of `waitFor` when the only thing awaited is mocked promises.
 */
export async function settle(): Promise<void> {
  await act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

const ADMIN_AUTH: AuthSnapshot = {
  roles: [Role.TOUR_HOST],
  status: 'authenticated',
  userId: 'test-host',
  username: 'Test Host',
};

export function authOf(role: AppRole): AuthSnapshot {
  return role === 'admin' ? ADMIN_AUTH : getAnonymousAuthSnapshot();
}

function summaryOf(fixture: FixtureTournament): TournamentSummary {
  return { id: fixture.id, ...fixtureIndexEntry(fixture) };
}

/** The tabs the app lists for this fixture and role: the same inputs `AppShell` gives the tab rules. */
export function tabsFor(fixture: FixtureTournament, role: AppRole): Array<{ key: ActiveTab; label: string }> {
  const context = tabContextFor({
    state: loadedState(fixture),
    summary: summaryOf(fixture),
    canAdmin: role === 'admin',
    stateReceived: true,
    nowMs: Date.now(),
  });
  return visibleTabs(context);
}

/** The app context for a fixture: its loaded state and Setup, the tab to show, and callbacks that do nothing. */
export function testAppContext(
  fixture: FixtureTournament,
  role: AppRole,
  tab: ActiveTab,
  spectating = false,
): TournamentAppContext {
  const state = loadedState(fixture);
  const nothing = () => {};
  const resolvesNull = () => Promise.resolve(null);
  return {
    state,
    setup: createDefaultSetup(setupOf(fixture)),
    activeTab: tab,
    hydrated: true,
    ...displayAccess(role === 'admin', spectating),
    setSpectating: nothing,
    tournaments: { status: 'ready', summaries: [summaryOf(fixture)] },
    visitResolved: true,
    visitNotice: null,
    dismissVisitNotice: nothing,
    runtime: createTournamentRuntime(),
    syncStatus: { kind: 'active' },
    notSaved: [],
    dismissNotSaved: () => {},
    reportLostBox: () => {},
    setActiveTab: nothing,
    updateState: nothing,
    updateSetup: nothing,
    unlockAdmin: nothing,
    lockAdmin: nothing,
    loadTournament: () => Promise.resolve(),
    unloadTournament: () => Promise.resolve(),
    openTournament: () => Promise.resolve(),
    exitTournament: () => Promise.resolve(),
    createTournamentRecord: resolvesNull,
    exportTournament: () => Promise.resolve({ tone: 'success', message: 'Exported.' }),
    importStatus: { progress: null, message: '' },
    importTournament: () => Promise.resolve(),
    dismissImportMessage: () => {},
    startTournamentNow: resolvesNull,
    backToDraft: resolvesNull,
    changeStatus: resolvesNull,
    readOnly: state.lifecycle?.status === 'finished',
  };
}

/** Renders the app shell on one tab of a fixture, as a signed-out viewer or as a Tour Host. */
export function renderApp(
  fixture: FixtureTournament,
  options: {
    role: AppRole;
    tab: ActiveTab;
    /** An admin looking at the pages as a viewer sees them (the context a real provider builds for it). */
    spectating?: boolean;
    context?: Partial<TournamentAppContext>;
  },
) {
  return render(
    <AuthProvider initialAuth={authOf(options.role)}>
      <TournamentContext.Provider
        value={{
          ...testAppContext(fixture, options.role, options.tab, options.spectating),
          ...options.context,
        }}
      >
        <AppShell />
      </TournamentContext.Provider>
    </AuthProvider>,
  );
}
