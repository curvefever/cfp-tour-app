import { useCallback, useEffect, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { TournamentRuntime } from '../../domain/tournament/runtime';
import { createDefaultTournamentState, newTournamentSetup } from '../../domain/tournament/state-defaults';
import type { ActiveTab, TournamentState } from '../../domain/tournament/types';
import { saveExited } from '../../lib/persistence/storage';
import type { useAuth } from '../auth/AuthProvider';
import { loadedPhase } from '../shell/tabs';
import { getTourEnvironment } from '../sync/firebase-paths';
import { createTournament } from '../tournaments/tournament-lifecycle.server-fns';
import { tournamentPhase } from '../tournaments/tournament-lifecycle';
import type { TournamentSummary } from '../tournaments/tournament-summary';
import type { TournamentIndexState } from '../tournaments/useTournamentIndex';
import { landingTab, resolveVisit } from '../tournaments/visit';
import { errorText } from './error-text';
import type { HistoryWrite, PageView } from './usePageHistory';
import type { useVisitMemory } from './useVisitMemory';

/**
 * Which tournament is loaded and which tab shows: the first visit of the page, then the tabs, loading, opening,
 * leaving and creating a tournament. Each one flushes what is unsent when a tournament is left, then ends in `show`.
 */
export function useTournamentNavigation({
  auth,
  runtime,
  hydrated,
  visitResolved,
  setVisitResolved,
  setVisitNotice,
  initialUrlId,
  memory,
  tournaments,
  tournamentsRef,
  flushPending,
  stateRef,
  activeTabRef,
  show,
}: {
  auth: ReturnType<typeof useAuth>;
  runtime: TournamentRuntime;
  hydrated: boolean;
  visitResolved: boolean;
  setVisitResolved: Dispatch<SetStateAction<boolean>>;
  setVisitNotice: Dispatch<SetStateAction<string | null>>;
  initialUrlId: ReturnType<typeof useVisitMemory>['initialUrlId'];
  memory: ReturnType<typeof useVisitMemory>['memory'];
  tournaments: TournamentIndexState;
  tournamentsRef: RefObject<TournamentIndexState>;
  flushPending: () => Promise<void>;
  stateRef: RefObject<TournamentState>;
  activeTabRef: RefObject<ActiveTab>;
  show: (view: PageView, how: HistoryWrite | null, scrollY?: number) => void;
}) {
  useEffect(() => {
    if (!hydrated || visitResolved) return;
    if (auth.status === 'checking' || tournaments.status === 'loading') return;
    const urlId = initialUrlId.current;
    const result =
      tournaments.status === 'ready'
        ? resolveVisit({
            urlId,
            summaries: tournaments.summaries,
            env: getTourEnvironment(window.location.hostname),
            nowMs: Date.now(),
            memory: memory.current,
            isAdmin: auth.canAdmin,
          })
        : // The list cannot be read: a link is opened as it is.
          { tournamentId: urlId, tab: urlId ? ('info' as const) : ('tournaments' as const) };
    if ('forgetExited' in result && result.forgetExited) saveExited(window.localStorage, null);
    // The first page of a visit is the entry the browser opened with: Back from it leaves the site.
    show({ tournamentId: result.tournamentId, tab: result.tab }, 'replace');
    setVisitNotice('notice' in result ? (result.notice ?? null) : null);
    setVisitResolved(true);
  }, [
    auth.canAdmin,
    auth.status,
    hydrated,
    initialUrlId,
    memory,
    setVisitNotice,
    setVisitResolved,
    show,
    tournaments,
    visitResolved,
  ]);

  /** A tab of the loaded tournament (or of the list): one history entry, opened at its top. No flush: nothing is left. */
  const setActiveTab = useCallback(
    (tab: ActiveTab) => show({ tournamentId: stateRef.current.tournamentId, tab }, 'push'),
    [show, stateRef],
  );

  /** Loads the tournament, on the tab shown now unless another is named (a list's "Open", a new or imported one). */
  const loadTournament = useCallback(
    async (tournamentId: string, tab?: ActiveTab) => {
      await flushPending();
      show({ tournamentId, tab: tab ?? activeTabRef.current }, 'push');
    },
    [activeTabRef, flushPending, show],
  );

  /** Unloads the tournament, after sending what is still waiting; `how` is `replace` when its page is gone. */
  const leaveTournament = useCallback(
    async (tab: ActiveTab, how: HistoryWrite = 'push') => {
      await flushPending();
      show({ tournamentId: null, tab }, how);
    },
    [flushPending, show],
  );

  const unloadTournament = useCallback(
    () => leaveTournament(activeTabRef.current),
    [activeTabRef, leaveTournament],
  );

  /** For a tournament that was just deleted: the current entry is replaced (the delete question's own, if it was open), so no entry is added. The entry before still names the tournament: Back to it shows Tournaments with "isn't available". */
  const unloadDeletedTournament = useCallback(
    () => leaveTournament(activeTabRef.current, 'replace'),
    [activeTabRef, leaveTournament],
  );

  const openTournament = useCallback(
    async (summary: TournamentSummary) => {
      await flushPending();
      show({ tournamentId: summary.id, tab: landingTab(tournamentPhase(summary, Date.now())) }, 'push');
    },
    [flushPending, show],
  );

  const exitTournament = useCallback(async () => {
    const { tournamentId } = stateRef.current;
    const phase = loadedPhase({
      state: stateRef.current,
      summary: tournamentsRef.current.summaries.find((entry) => entry.id === tournamentId),
      stateReceived: true,
      nowMs: Date.now(),
    });
    await leaveTournament('tournaments');
    if (tournamentId && phase) saveExited(window.localStorage, { tournamentId, phase });
  }, [leaveTournament, stateRef, tournamentsRef]);

  const createTournamentRecord = useCallback(
    async (testRun: boolean) => {
      const tournamentId = runtime.ids.tournamentId();
      try {
        await createTournament({
          data: {
            tournamentId,
            state: { ...createDefaultTournamentState(), tournamentId },
            setup: newTournamentSetup(),
            testRun,
          },
        });
      } catch (error) {
        return errorText(error);
      }
      await loadTournament(tournamentId);
      return null;
    },
    [loadTournament, runtime],
  );

  return {
    setActiveTab,
    loadTournament,
    unloadTournament,
    unloadDeletedTournament,
    leaveTournament,
    openTournament,
    exitTournament,
    createTournamentRecord,
  };
}
