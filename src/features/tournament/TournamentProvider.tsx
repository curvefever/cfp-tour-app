import { createContext, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { createTournamentRuntime, type TournamentRuntime } from '../../domain/tournament/runtime';
import type { ActiveTab, PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { useAuth } from '../auth/AuthProvider';
import { useFlushAfterSignInAgain } from '../auth/useFlushAfterSignInAgain';
import type { SyncStatus } from '../sync/live-sync';
import type { TournamentSummary } from '../tournaments/tournament-summary';
import { useTournamentIndex, type TournamentIndexState } from '../tournaments/useTournamentIndex';
import { useAdminLock } from './useAdminLock';
import { useBackAndForward } from './useBackAndForward';
import { useBrowserSave } from './useBrowserSave';
import type { NotSavedSection } from './not-saved-text';
import { usePageHistory } from './usePageHistory';
import { usePageScroll } from './usePageScroll';
import { useRememberLastView } from './useRememberLastView';
import { useShowPage } from './useShowPage';
import { useStatusActions, type StatusAction } from './useStatusActions';
import { useStoreUpdates } from './useStoreUpdates';
import { useTournamentNavigation } from './useTournamentNavigation';
import { useTournamentSync } from './useTournamentSync';
import { useTournamentStore } from './useTournamentStore';
import { useTournamentTransfer, type ExportOutcome, type ImportStatus } from './useTournamentTransfer';
import { useTrimPictureCache } from './useTrimPictureCache';
import { useVisitMemory } from './useVisitMemory';

export interface TournamentAppContext {
  state: TournamentState;
  setup: PersistedSetup;
  activeTab: ActiveTab;
  hydrated: boolean;
  /** What the screens read as an admin: false while an admin looks at the spectator view. */
  unlocked: boolean;
  /** What the screens read as a viewer: true while an admin looks at the spectator view. */
  isViewer: boolean;
  /** An admin is looking at the pages as a viewer sees them (display only: sync and saving stay the admin's). */
  spectating: boolean;
  setSpectating(on: boolean): void;
  /** The tournaments of this site, as the index lists them. */
  tournaments: TournamentIndexState;
  /** False until the first visit has been resolved: until then nothing is loaded yet. */
  visitResolved: boolean;
  /** Why a link opened the Tournaments tab instead of a tournament, if it did. */
  visitNotice: string | null;
  dismissVisitNotice(): void;
  runtime: TournamentRuntime;
  syncStatus: SyncStatus;
  /** What was not saved because another admin changed the tournament; empty once dismissed. */
  notSaved: NotSavedSection[];
  dismissNotSaved(): void;
  /** A score box went with a typed score still in it: `next` is `typedOn` with that score. */
  reportLostBox(typedOn: TournamentState, next: TournamentState): void;
  setActiveTab(tab: ActiveTab): void;
  updateState(updater: TournamentState | ((current: TournamentState) => TournamentState)): void;
  updateSetup(updater: PersistedSetup | ((current: PersistedSetup) => PersistedSetup)): void;
  unlockAdmin(): void;
  lockAdmin(): void;
  /** Loads the tournament with this id (its state and Setup form follow from the database) and puts its id in the address. */
  loadTournament(tournamentId: string): Promise<void>;
  /** Unloads the tournament, after sending what is still waiting. */
  unloadTournament(): Promise<void>;
  /** Opens a tournament from the list, on the tab its phase calls for. */
  openTournament(summary: TournamentSummary): Promise<void>;
  /** Unloads the tournament and remembers it, so a visit without a link does not load it again. */
  exitTournament(): Promise<void>;
  /** Creates a draft tournament in the database and loads it; resolves with an error message, or null on success. */
  createTournamentRecord(testRun: boolean): Promise<string | null>;
  /** Saves the loaded tournament as a file on this device; resolves with what to tell the admin. */
  exportTournament(): Promise<ExportOutcome>;
  /** The import that is running, or what the last one had to say. */
  importStatus: ImportStatus;
  /** Makes a new copy from an exported file and loads it; `importStatus` says how it goes. */
  importTournament(file: File, testRun: boolean): Promise<void>;
  dismissImportMessage(): void;
  /** Starts the loaded tournament (generated rounds included); resolves with an error message, or null on success. */
  startTournamentNow(): Promise<string | null>;
  /** Sends the loaded tournament back to draft, clearing what was played; resolves with an error message, or null. */
  backToDraft(): Promise<string | null>;
  /** Changes the loaded tournament's status; resolves with the server's refusal or an error message, or null on success. */
  changeStatus(action: StatusAction): Promise<string | null>;
  /** True once the tournament is finished: everything but annotations is then read-only. */
  readOnly: boolean;
}

export const TournamentContext = createContext<TournamentAppContext | null>(null);

/**
 * The loaded tournament and what the screens can do with it: one hook per job, and the context value built from them.
 * The hooks that have effects must stay in this order: React runs the effects in the order they are declared.
 */
export function TournamentProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const runtime = useMemo(() => createTournamentRuntime(), []);
  const [visitResolved, setVisitResolved] = useState(false);
  const [visitNotice, setVisitNotice] = useState<string | null>(null);
  const tournaments = useTournamentIndex();
  const tournamentsRef = useRef(tournaments);
  tournamentsRef.current = tournaments;
  const { hydrated, initialUrlId, memory } = useVisitMemory();
  const { state, setState, setup, setSetup, activeTab, setActiveTabState, stateRef, setupRef, activeTabRef } =
    useTournamentStore();
  // The sign-in decides saving and sync; the display reads `access`, which the spectator view can turn into a viewer's.
  const signedInViewer = !auth.canAdmin;
  const { persist, isViewerRef } = useBrowserSave(signedInViewer);

  const { syncStatus, notSaved, dismissNotSaved, reportLostBox, sync, setupSync, flushPending } =
    useTournamentSync({
      auth,
      hydrated,
      runtime,
      state,
      setState,
      setSetup,
      stateRef,
      setupRef,
      activeTabRef,
      isViewerRef,
    });
  useRememberLastView(hydrated, visitResolved, state.tournamentId, activeTab);
  const { record } = usePageHistory(visitResolved);
  const scrollToAfterChange = usePageScroll();
  const { updateState, updateSetup } = useStoreUpdates({
    setState,
    setSetup,
    persist,
    state,
    setup,
    activeTab,
    sync,
    setupSync,
  });

  // Signing in again after an expired session sends what the tab kept meanwhile, without another keystroke.
  useFlushAfterSignInAgain(auth.sessionExpired, auth.canAdmin, () => void flushPending());

  const { show, latestChange } = useShowPage({
    canAdmin: auth.canAdmin,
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
  });
  const {
    setActiveTab,
    loadTournament,
    unloadTournament,
    unloadDeletedTournament,
    leaveTournament,
    openTournament,
    exitTournament,
    createTournamentRecord,
  } = useTournamentNavigation({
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
  });
  const { exportTournament, importStatus, importTournament, dismissImportMessage } = useTournamentTransfer({
    runtime,
    stateRef,
    setupRef,
    setupSync,
    flushPending,
    loadTournament,
  });
  useBackAndForward({
    visitResolved,
    canAdmin: auth.canAdmin,
    tournamentsRef,
    stateRef,
    flushPending,
    show,
    latestChange,
    setVisitNotice,
  });

  const { startTournamentNow, backToDraft, changeStatus } = useStatusActions({
    stateRef,
    sync,
    updateState,
    flushPending,
    unloadDeletedTournament,
  });
  const { access, setSpectating, unlockAdmin, lockAdmin } = useAdminLock(auth, leaveTournament, setActiveTab);
  useTrimPictureCache(state);

  const value = useMemo<TournamentAppContext>(
    () => ({
      state,
      setup,
      activeTab,
      hydrated,
      unlocked: access.unlocked,
      isViewer: access.isViewer,
      spectating: access.spectating,
      setSpectating,
      tournaments,
      visitResolved,
      visitNotice,
      dismissVisitNotice: () => setVisitNotice(null),
      runtime,
      syncStatus,
      notSaved,
      dismissNotSaved,
      reportLostBox,
      setActiveTab,
      updateState,
      updateSetup,
      unlockAdmin,
      lockAdmin,
      loadTournament,
      unloadTournament,
      openTournament,
      exitTournament,
      createTournamentRecord,
      exportTournament,
      importStatus,
      importTournament,
      dismissImportMessage,
      startTournamentNow,
      backToDraft,
      changeStatus,
      readOnly: state.lifecycle?.status === 'finished',
    }),
    [
      activeTab,
      backToDraft,
      changeStatus,
      createTournamentRecord,
      exitTournament,
      exportTournament,
      hydrated,
      importStatus,
      importTournament,
      dismissImportMessage,
      access.isViewer,
      access.spectating,
      access.unlocked,
      loadTournament,
      lockAdmin,
      openTournament,
      runtime,
      tournaments,
      visitNotice,
      visitResolved,
      startTournamentNow,
      unloadTournament,
      syncStatus,
      notSaved,
      dismissNotSaved,
      reportLostBox,
      setActiveTab,
      setup,
      state,
      unlockAdmin,
      setSpectating,
      updateSetup,
      updateState,
    ],
  );
  return <TournamentContext.Provider value={value}>{children}</TournamentContext.Provider>;
}

export function useTournamentApp(): TournamentAppContext {
  const value = useContext(TournamentContext);
  if (!value) throw new Error('useTournamentApp requires TournamentProvider.');
  return value;
}
