import { useCallback, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { TournamentRuntime } from '../../domain/tournament/runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { ActiveTab, PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { loadLiveEnvelope } from '../../lib/persistence/storage';
import type { SetupSync } from '../sync/setup-sync';
import type { useBrowserSave } from './useBrowserSave';
import type { HistoryWrite, PageView } from './usePageHistory';

/**
 * The one way the page changes: which tournament is loaded, which tab shows, the history entry and the scroll position,
 * all in one synchronous block. Every path (a tab, the list, Back and Forward, the first visit) ends here, after any
 * flush of unsent edits. `how` writes the page into the history; null (a Back or Forward) writes nothing, because
 * the browser has already moved. `latestChange` counts the changes, so a Back that waits for a flush can tell that a
 * later one has taken over.
 */
export function useShowPage({
  canAdmin,
  runtime,
  stateRef,
  setupRef,
  activeTabRef,
  setupSync,
  setState,
  setSetup,
  setActiveTabState,
  persist,
  record,
  scrollToAfterChange,
  setVisitNotice,
}: {
  canAdmin: boolean;
  runtime: TournamentRuntime;
  stateRef: RefObject<TournamentState>;
  setupRef: RefObject<PersistedSetup>;
  activeTabRef: RefObject<ActiveTab>;
  setupSync: RefObject<SetupSync | null>;
  setState: Dispatch<SetStateAction<TournamentState>>;
  setSetup: Dispatch<SetStateAction<PersistedSetup>>;
  setActiveTabState: Dispatch<SetStateAction<ActiveTab>>;
  persist: ReturnType<typeof useBrowserSave>['persist'];
  record: (view: PageView, how: HistoryWrite) => void;
  scrollToAfterChange: (scrollY: number) => void;
  setVisitNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const latestChange = useRef(0);

  /** Makes `tournamentId` (or none) the loaded tournament; its state and Setup form follow from the database. */
  const swapTournament = useCallback(
    (tournamentId: string | null, tab: ActiveTab) => {
      const cached = tournamentId && canAdmin ? loadLiveEnvelope(window.localStorage, runtime.ids) : null;
      const useCache = cached?.status === 'loaded' && cached.envelope.T.tournamentId === tournamentId;
      const next = useCache ? cached.envelope.T : { ...createDefaultTournamentState(), tournamentId };
      const nextSetup = useCache ? cached.envelope.setup : createDefaultSetup();
      stateRef.current = next;
      setupRef.current = nextSetup;
      setupSync.current?.reset(nextSetup);
      setState(next);
      setSetup(nextSetup);
      persist(next, nextSetup, tab);
    },
    [canAdmin, persist, runtime, setSetup, setState, setupRef, setupSync, stateRef],
  );

  const show = useCallback(
    (view: PageView, how: HistoryWrite | null, scrollY = 0) => {
      latestChange.current += 1;
      // A tournament on screen ends the "isn't available" line left by a refused Back or a first visit.
      if (view.tournamentId) setVisitNotice(null);
      if (view.tournamentId !== stateRef.current.tournamentId) swapTournament(view.tournamentId, view.tab);
      else if (view.tab !== activeTabRef.current) persist(stateRef.current, setupRef.current, view.tab);
      setActiveTabState(view.tab);
      if (how) record(view, how);
      scrollToAfterChange(scrollY);
    },
    [
      activeTabRef,
      persist,
      record,
      scrollToAfterChange,
      setActiveTabState,
      setVisitNotice,
      setupRef,
      stateRef,
      swapTournament,
    ],
  );

  return { show, latestChange };
}
