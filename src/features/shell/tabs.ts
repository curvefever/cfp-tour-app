import { standingsKind } from '../../domain/tournament/standings-display';
import type { ActiveTab, TournamentPhase, TournamentState } from '../../domain/tournament/types';
import { standingsNames } from '../tournament/components/standings-names';
import { tournamentPhase } from '../tournaments/tournament-lifecycle';
import type { TournamentSummary } from '../tournaments/tournament-summary';

const TABS: Array<{ key: ActiveTab; label: string }> = [
  { key: 'tournaments', label: 'Tournaments' },
  { key: 'info', label: 'Info' },
  { key: 'admin', label: 'Admin' },
  { key: 'bracket', label: 'Bracket' },
  { key: 'standings', label: 'Standings' },
  { key: 'rankings', label: 'Rankings' },
];

export interface TabContext {
  canAdmin: boolean;
  /** The phase of the loaded tournament; null when none is loaded. */
  phase: TournamentPhase | null;
  /** Whether the loaded tournament has started; an imported draft may have. */
  started: boolean;
  /** The name of the standings tab ("Qualification", "Swiss", "Groups"); null without a standings phase. */
  standingsTitle: string | null;
  /** Whether the loaded tournament's schedule has been generated (it has rounds). */
  scheduleDrawn: boolean;
}

/**
 * Whether the draw (the standings tab, and the Bracket with names) is shown: to everyone once the tournament has
 * started, and to an admin as soon as the schedule is generated, to check it before Confirm & Start. A viewer never
 * sees a draw before the start.
 */
function showsDraw({ canAdmin, phase, started, scheduleDrawn }: TabContext): boolean {
  return started || (canAdmin && phase !== null && scheduleDrawn);
}

/**
 * Whether a viewer sees the Bracket's shape, without names, before the start: a published tournament (upcoming or
 * starting soon, never a draft) whose schedule is generated.
 */
function showsBracketPreview({ phase, scheduleDrawn }: TabContext): boolean {
  return (phase === 'upcoming' || phase === 'starting-soon') && scheduleDrawn;
}

function isAvailable(tab: ActiveTab, context: TabContext): boolean {
  switch (tab) {
    case 'tournaments':
      return true;
    case 'admin':
      return context.canAdmin;
    case 'info':
    case 'rankings':
      return context.phase !== null;
    case 'bracket':
      return showsDraw(context) || showsBracketPreview(context);
    case 'standings':
      return showsDraw(context) && context.standingsTitle !== null;
  }
}

/**
 * The name of the rankings tab and its page heading. An admin always works the roster there, so reads "Players"; a
 * viewer reads the players before Confirm & Start and the rankings from then on.
 */
export function rankingsTabLabel({ started, canAdmin }: { started: boolean; canAdmin: boolean }): string {
  return canAdmin || !started ? 'Players' : 'Rankings';
}

/** The standings tab is named after the pooling phase; the rankings tab follows `rankingsTabLabel`. */
function labelFor(
  tab: { key: ActiveTab; label: string },
  { canAdmin, started, standingsTitle }: TabContext,
): string {
  if (tab.key === 'rankings') return rankingsTabLabel({ started, canAdmin });
  if (tab.key === 'standings') return standingsTitle ?? tab.label;
  return tab.label;
}

export function visibleTabs(context: TabContext): Array<{ key: ActiveTab; label: string }> {
  return TABS.filter((tab) => isAvailable(tab.key, context)).map((tab) => ({
    key: tab.key,
    label: labelFor(tab, context),
  }));
}

/** The tab to display for a stored one. Nothing is written back, so a stored tab that is unavailable now shows a fallback. */
export function effectiveTab(activeTab: ActiveTab, context: TabContext): ActiveTab {
  if (isAvailable(activeTab, context)) return activeTab;
  // A stored Standings tab with no standings phase shows Bracket; anything else shows the tournament's Info, or the list.
  if (activeTab === 'standings' && isAvailable('bracket', context)) return 'bracket';
  return context.phase === null ? 'tournaments' : 'info';
}

type LoadedInput = {
  state: Pick<TournamentState, 'tournamentId' | 'lifecycle' | 'started' | 'info'>;
  summary: TournamentSummary | undefined;
  stateReceived: boolean;
};

/**
 * What the tab rules read about the loaded tournament; null when none is loaded. Until its stored state has arrived
 * the state is only a blank one, so its list entry decides; once it is there the state wins.
 */
function loadedTournament({
  state,
  summary,
  stateReceived,
}: LoadedInput): Pick<TournamentSummary, 'status' | 'started' | 'scheduledAt'> | null {
  if (!state.tournamentId) return null;
  if (!stateReceived && summary) return summary;
  return {
    status: state.lifecycle?.status ?? 'published',
    started: state.started,
    scheduledAt: state.info?.scheduledAt ?? null,
  };
}

/** The phase of the loaded tournament; null when none is loaded. */
export function loadedPhase(input: LoadedInput & { nowMs: number }): TournamentPhase | null {
  const loaded = loadedTournament(input);
  return loaded === null ? null : tournamentPhase(loaded, input.nowMs);
}

/** What the tab rules read about the app: the loaded tournament, whether the viewer is an admin, and how far its state has arrived. */
export function tabContextFor(input: {
  state: TournamentState;
  summary: TournamentSummary | undefined;
  canAdmin: boolean;
  stateReceived: boolean;
  nowMs: number;
}): TabContext {
  const { state, summary, canAdmin, stateReceived, nowMs } = input;
  const kind = standingsKind(state);
  return {
    canAdmin,
    phase: loadedPhase({ state, summary, stateReceived, nowMs }),
    started: loadedTournament({ state, summary, stateReceived })?.started ?? false,
    standingsTitle: kind === null ? null : standingsNames(kind).title,
    scheduleDrawn: state.rounds.length > 0,
  };
}
