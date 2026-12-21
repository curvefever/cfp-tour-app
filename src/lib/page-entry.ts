import type { ActiveTab } from '../domain/tournament/types';

/** What one history entry remembers of its page: the tournament and tab it shows, and where the page was scrolled to. */
export interface PageEntry {
  tournamentId: string | null;
  tab: ActiveTab;
  scrollY: number;
  /** Set on the entry a window over the page pushed (`useCloseOnBack`): the page is the one below, with the window open. */
  window?: string;
}

/** The page's own key in `history.state`, beside the router's keys. */
export const PAGE_ENTRY_KEY = 'tourPage';

const ACTIVE_TABS: readonly string[] = ['tournaments', 'info', 'admin', 'bracket', 'standings', 'rankings'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The entry held in a `history.state` value; null for anything that is not one. */
export function readPageEntry(historyState: unknown): PageEntry | null {
  if (!isRecord(historyState)) return null;
  const raw = historyState[PAGE_ENTRY_KEY];
  if (!isRecord(raw)) return null;
  const { tournamentId, tab, scrollY, window: windowId } = raw;
  if (tournamentId !== null && typeof tournamentId !== 'string') return null;
  if (typeof tab !== 'string' || !ACTIVE_TABS.includes(tab)) return null;
  if (typeof scrollY !== 'number' || !Number.isFinite(scrollY) || scrollY < 0) return null;
  if (windowId !== undefined && typeof windowId !== 'string') return null;
  const entry = { tournamentId, tab: tab as ActiveTab, scrollY };
  return windowId === undefined ? entry : { ...entry, window: windowId };
}

/** `historyState` with the entry set: every other key (the router's) is kept. */
export function writePageEntry(historyState: unknown, entry: PageEntry): Record<string, unknown> {
  return { ...(isRecord(historyState) ? historyState : {}), [PAGE_ENTRY_KEY]: entry };
}

/** Whether two entries show the same page: the same tournament on the same tab. */
export function samePage(
  a: Pick<PageEntry, 'tournamentId' | 'tab'>,
  b: Pick<PageEntry, 'tournamentId' | 'tab'>,
): boolean {
  return a.tournamentId === b.tournamentId && a.tab === b.tab;
}

/** The page the address names, for a history entry without one of ours: Info of the tournament in `?t`, or Tournaments. */
export function pageOfAddress(search: string): PageEntry {
  const tournamentId = new URLSearchParams(search).get('t');
  return tournamentId
    ? { tournamentId, tab: 'info', scrollY: 0 }
    : { tournamentId: null, tab: 'tournaments', scrollY: 0 };
}

/** The page the browser's current history entry shows (from the address, for an entry that is not ours). */
export function currentPage(): PageEntry {
  return readPageEntry(window.history.state) ?? pageOfAddress(window.location.search);
}
