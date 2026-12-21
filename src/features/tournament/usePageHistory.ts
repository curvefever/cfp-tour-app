import { useCallback } from 'react';
import type { ActiveTab } from '../../domain/tournament/types';
import { pageOfAddress, readPageEntry, samePage, writePageEntry, type PageEntry } from './page-entry';

/** The tournament and tab a page shows. */
export interface PageView {
  tournamentId: string | null;
  tab: ActiveTab;
}

export type HistoryWrite = 'push' | 'replace';

/** The page the browser's current history entry shows (from the address, for an entry that is not ours). */
export function currentPage(): PageEntry {
  return readPageEntry(window.history.state) ?? pageOfAddress(window.location.search);
}

function addressOf(tournamentId: string | null): string {
  return tournamentId
    ? `${window.location.pathname}?t=${encodeURIComponent(tournamentId)}`
    : window.location.pathname;
}

/**
 * Writes the page being shown into the browser's history: every page change is one entry, with `?t=<id>` in the
 * address while a tournament is loaded. Pushing the page that is already the entry adds nothing; a push first stores
 * the scroll position in the entry it leaves, so Back can return to it.
 */
export function usePageHistory() {
  const record = useCallback((view: PageView, how: HistoryWrite) => {
    const current = readPageEntry(window.history.state);
    if (how === 'push') {
      if (current && samePage(current, view)) return;
      if (current) {
        window.history.replaceState(
          writePageEntry(window.history.state, { ...current, scrollY: window.scrollY }),
          '',
        );
      }
    }
    const write = how === 'push' ? window.history.pushState : window.history.replaceState;
    write.call(
      window.history,
      writePageEntry(window.history.state, { ...view, scrollY: 0 }),
      '',
      addressOf(view.tournamentId),
    );
  }, []);

  return { record };
}
