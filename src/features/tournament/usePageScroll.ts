import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * Where the page is scrolled after a page change. The router's own restoration is off (`src/router.tsx`): it keys a
 * position by address, and two tabs of one tournament share an address. `scrollToAfterChange(y)` is called with the
 * rest of a page change; the scroll happens once the new page is on screen. Nothing else scrolls the page: a database
 * update or a typed score never calls it.
 */
export function usePageScroll() {
  const [changes, setChanges] = useState(0);
  const wantedY = useRef(0);

  useEffect(() => {
    window.history.scrollRestoration = 'manual';
  }, []);

  useLayoutEffect(() => {
    if (changes > 0 && window.scrollY !== wantedY.current) window.scrollTo(0, wantedY.current);
  }, [changes]);

  return useCallback((scrollY: number) => {
    wantedY.current = scrollY;
    setChanges((count) => count + 1);
  }, []);
}
