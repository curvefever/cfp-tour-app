import { useEffect, useRef } from 'react';
import { readPageEntry, writePageEntry } from '../../features/tournament/page-entry';
import { currentPage } from '../../features/tournament/usePageHistory';

function newWindowId(): string {
  return `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** The browser's current history entry is the one this window pushed. */
function isOwnEntry(windowId: string | null): boolean {
  return windowId !== null && readPageEntry(window.history.state)?.window === windowId;
}

/** Pushes a copy of the page's entry with a window id, after saving the scroll position in the entry it leaves. */
function pushWindowEntry(): string {
  const windowId = newWindowId();
  const page = { ...currentPage(), scrollY: window.scrollY };
  window.history.replaceState(writePageEntry(window.history.state, page), '');
  window.history.pushState(writePageEntry(window.history.state, { ...page, window: windowId }), '');
  return windowId;
}

/**
 * Makes the browser's Back close a window that covers the page: opening the window adds a history entry, and Back to
 * the entry before calls `onClose`. A window closed another way (its Close button, Escape, or going away) removes its
 * entry with `history.back()` if it is still the current one, so no dead Back press stays behind. Use it in a component
 * that exists only while the window is open. A page change made from the window (`record` in `usePageHistory`)
 * replaces the window's entry, so it is not left behind either.
 */
export function useCloseOnBack(onClose: () => void): void {
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  const windowId = useRef<string | null>(null);
  const leaving = useRef<number | null>(null);

  useEffect(() => {
    // StrictMode runs the effect, its clean-up and the effect again: the second run finds the entry still there.
    if (leaving.current !== null) {
      window.clearTimeout(leaving.current);
      leaving.current = null;
    } else {
      windowId.current = pushWindowEntry();
    }
    const closeOnBack = () => {
      if (!isOwnEntry(windowId.current)) latestClose.current();
    };
    window.addEventListener('popstate', closeOnBack);
    return () => {
      window.removeEventListener('popstate', closeOnBack);
      // A timer, so that the StrictMode re-run can cancel it; it also checks that nothing has taken the entry's place.
      leaving.current = window.setTimeout(() => {
        leaving.current = null;
        if (isOwnEntry(windowId.current)) window.history.back();
      }, 0);
    };
  }, []);
}
