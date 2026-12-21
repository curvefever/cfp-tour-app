import { useCallback, useRef } from 'react';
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
 * the scroll position in the entry it leaves, so Back can return to it. A push over an entry that a window pushed
 * (`useCloseOnBack`) replaces it instead: the window goes with the page it was opened over. Until the visit is resolved only the visit's own
 * `replace` is written: a click made before it must not add an entry, or Back from the first page would not leave the site.
 */
export function usePageHistory(visitResolved: boolean) {
  const resolved = useRef(visitResolved);
  resolved.current = visitResolved;
  const record = useCallback((view: PageView, how: HistoryWrite) => {
    if (how === 'push' && !resolved.current) return;
    const current = readPageEntry(window.history.state);
    if (how === 'push' && current && samePage(current, view)) return;
    const pushes = how === 'push' && !current?.window;
    if (pushes && current) {
      window.history.replaceState(
        writePageEntry(window.history.state, { ...current, scrollY: window.scrollY }),
        '',
      );
    }
    const write = pushes ? window.history.pushState : window.history.replaceState;
    write.call(
      window.history,
      writePageEntry(window.history.state, { ...view, scrollY: 0 }),
      '',
      addressOf(view.tournamentId),
    );
  }, []);

  return { record };
}
