import { useEffect } from 'react';
import type { ActiveTab } from '../../domain/tournament/types';
import { saveLastView } from '../../lib/persistence/storage';

/** Keeps the remembered last view (the loaded tournament and the tab) in step with the page. */
export function useRememberLastView(
  hydrated: boolean,
  visitResolved: boolean,
  tournamentId: string | null,
  activeTab: ActiveTab,
): void {
  useEffect(() => {
    if (!hydrated || !visitResolved || !tournamentId) return;
    saveLastView(window.localStorage, { tournamentId, tab: activeTab });
  }, [activeTab, hydrated, tournamentId, visitResolved]);
}
