import { useCallback, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { ActiveTab, PersistedSetup, TournamentState } from '../../domain/tournament/types';
import type { SyncCoordinator } from '../sync/live-sync';
import type { SetupSync } from '../sync/setup-sync';
import type { useBrowserSave } from './useBrowserSave';

/**
 * The two changes the screens make to the loaded tournament: its state and the Setup form. Each is saved in this
 * browser; a change of the state or the form also goes to the database.
 */
export function useStoreUpdates({
  setState,
  setSetup,
  persist,
  state,
  setup,
  activeTab,
  sync,
  setupSync,
}: {
  setState: Dispatch<SetStateAction<TournamentState>>;
  setSetup: Dispatch<SetStateAction<PersistedSetup>>;
  persist: ReturnType<typeof useBrowserSave>['persist'];
  state: TournamentState;
  setup: PersistedSetup;
  activeTab: ActiveTab;
  sync: RefObject<SyncCoordinator | null>;
  setupSync: RefObject<SetupSync | null>;
}) {
  const updateState = useCallback(
    (updater: TournamentState | ((current: TournamentState) => TournamentState)) => {
      setState((current) => {
        const redo = typeof updater === 'function' ? updater : undefined;
        const next = typeof updater === 'function' ? updater(current) : updater;
        persist(next, setup, activeTab);
        sync.current?.updateLocal(current, next, redo);
        return next;
      });
    },
    [activeTab, persist, setState, setup, sync],
  );
  const updateSetup = useCallback(
    (updater: PersistedSetup | ((current: PersistedSetup) => PersistedSetup)) => {
      setSetup((current) => {
        const next = typeof updater === 'function' ? updater(current) : updater;
        persist(state, next, activeTab);
        setupSync.current?.updateLocal(current, next);
        return next;
      });
    },
    [activeTab, persist, setSetup, setupSync, state],
  );
  return { updateState, updateSetup };
}
