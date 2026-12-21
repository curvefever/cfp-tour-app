import { useEffect, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { TournamentState } from '../../domain/tournament/types';
import { canOpenByLink, UNAVAILABLE_NOTICE } from '../tournaments/visit';
import type { TournamentIndexState } from '../tournaments/useTournamentIndex';
import { currentPage } from '../../lib/page-entry';
import type { HistoryWrite, PageView } from './usePageHistory';

/**
 * The browser's Back and Forward: the page of the history entry is shown again. Within the loaded tournament the tab
 * changes at once and the page returns to where it was; another tournament (or none) is shown after unsent edits are
 * flushed, unless a later change has taken over by then. A tournament that can no longer be opened (deleted, or a
 * draft after signing out) gives Tournaments and the "isn't available" notice, replacing the entry.
 */
export function useBackAndForward({
  visitResolved,
  canAdmin,
  tournamentsRef,
  stateRef,
  flushPending,
  show,
  latestChange,
  setVisitNotice,
}: {
  visitResolved: boolean;
  canAdmin: boolean;
  tournamentsRef: RefObject<TournamentIndexState>;
  stateRef: RefObject<TournamentState>;
  flushPending: () => Promise<void>;
  show: (view: PageView, how: HistoryWrite | null, scrollY?: number) => void;
  latestChange: RefObject<number>;
  setVisitNotice: Dispatch<SetStateAction<string | null>>;
}) {
  const onPop = async () => {
    const target = currentPage();
    if (target.tournamentId === stateRef.current.tournamentId) {
      show(target, null, target.scrollY);
      return;
    }
    latestChange.current += 1;
    const mine = latestChange.current;
    await flushPending();
    if (latestChange.current !== mine) return;
    const { status, summaries } = tournamentsRef.current;
    const linked = summaries.find((summary) => summary.id === target.tournamentId);
    if (target.tournamentId && status === 'ready' && !canOpenByLink(linked, canAdmin)) {
      setVisitNotice(UNAVAILABLE_NOTICE);
      show({ tournamentId: null, tab: 'tournaments' }, 'replace');
      return;
    }
    show(target, null);
  };

  // The listener is added once; it calls the latest handler, which reads the current sign-in.
  const latestHandler = useRef(onPop);
  latestHandler.current = onPop;
  useEffect(() => {
    if (!visitResolved) return;
    const listener = () => void latestHandler.current();
    window.addEventListener('popstate', listener);
    return () => window.removeEventListener('popstate', listener);
  }, [visitResolved]);
}
