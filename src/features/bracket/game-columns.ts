import { roomGameColumns } from '../../domain/tournament/game-columns';
import { matchResultSettings } from '../../domain/tournament/match-results';
import { roundExitRule } from '../../domain/tournament/room-exits';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import type { TournamentRound, TournamentState } from '../../domain/tournament/types';

/** The width of a round column without game columns (and of every standings column): a place, a name, a result and perhaps points. */
export const ROUND_COLUMN_WIDTH = 330;

/** What a game column takes beside the others: its 38 px cell and the 8 px gap before it. */
const GAME_COLUMN_WIDTH = 46;

/** At most this many game columns (the shared one of the games not played included) are in view; a room with more scrolls sideways. */
export const MAX_GAME_COLUMNS_IN_VIEW = 4;

/** What a column of score boxes takes (an admin's round in play): its 52 px box and the 8 px gap before it. */
const BOX_COLUMN_WIDTH = 60;

/** At most this many columns of score boxes are in view; a round of more games scrolls sideways, the name and the result pinned. */
export const MAX_BOX_COLUMNS_IN_VIEW = 5;

/** What the row keeps for everything but the game columns: the pinned name (a name of 16 characters) and the pinned result. */
const ROW_BASE_WIDTH = 260;

/** The result column of a room row and of the header above it ("SCORE", "WINS", "TOTAL"): narrower beside a points column. */
export function resultColumnClass(hasPoints: boolean): string {
  return hasPoints ? 'w-11.5' : 'w-12';
}

/**
 * The points column of a room row, of a lone unit's row, of a bye and of the header above them: the one place its width
 * is set, so a header can't drift from its rows. Wide enough for a result code ("TW +2") under match results.
 */
export function pointsColumnClass(wide: boolean): string {
  return wide ? 'w-16' : 'w-9';
}

/** The points column beside the result of a pooling room, with the gap before it: its width as `pointsColumnClass` sets it (36 or 64 px). */
export function pointsWidth(wide: boolean): number {
  return 8 + (wide ? 64 : 36);
}

/** Whether the rooms of a round show the points each place earned: a pooling round that counts toward the standings. */
export function showsPoints(state: TournamentState, roundIndex: number): boolean {
  const rule = roundExitRule(state, roundIndex);
  return (
    (rule.kind === 'standings' && rule.counted) ||
    (rule.kind === 'standings-cutoff' && !state.rounds[roundIndex].excludeFromStandings)
  );
}

/** Whether a room card shows a column per game: its scores for viewers, a score box for an admin's round in play. Not the Final (its own view). */
export function roomShowsGameColumns(round: TournamentRound): boolean {
  return !round.isFinal && (round.numGames ?? 1) > 1;
}

/**
 * What the widest card of a round needs for its game cells, in px: nothing for a round not drawn yet (the expected and
 * projected rounds show names only) and for a round of one game; the score boxes of a round in play the admin edits
 * (at most `MAX_BOX_COLUMNS_IN_VIEW`); the game columns viewers see otherwise (at most `MAX_GAME_COLUMNS_IN_VIEW`); the
 * Final always shows its columns.
 */
function gameCellsWidth(state: TournamentState, roundIndex: number, editable: boolean): number {
  const round = state.rounds[roundIndex];
  if (!(state.assignments[roundIndex]?.length ?? 0)) return 0;
  const columnsOf = (cardColumns: (room: number) => number) =>
    Math.max(0, ...round.rooms.map((_, room) => cardColumns(room + 1)));
  const viewerColumns = (room: number) => roomGameColumns(state, roundIndex, room).length;
  if (round.isFinal) return Math.min(viewerColumns(1), MAX_GAME_COLUMNS_IN_VIEW) * GAME_COLUMN_WIDTH;
  if (!roomShowsGameColumns(round)) return 0;
  if (editable && isCurrentRound(state, roundIndex)) {
    return Math.min(round.numGames ?? 1, MAX_BOX_COLUMNS_IN_VIEW) * BOX_COLUMN_WIDTH;
  }
  return Math.min(columnsOf(viewerColumns), MAX_GAME_COLUMNS_IN_VIEW) * GAME_COLUMN_WIDTH;
}

/**
 * The width of a round column: 330 px, or wide enough for the game cells its cards show (at most 5 score boxes, or 4
 * game columns of scores; the rest scroll inside the card), the names keeping their room beside them.
 */
export function roundColumnWidth(state: TournamentState, roundIndexes: number[], editable: boolean): number {
  const cells = Math.max(0, ...roundIndexes.map((index) => gameCellsWidth(state, index, editable)));
  if (cells === 0) return ROUND_COLUMN_WIDTH;
  const points = roundIndexes.some((index) => showsPoints(state, index))
    ? pointsWidth(matchResultSettings(state) !== null)
    : 0;
  return Math.max(ROUND_COLUMN_WIDTH, ROW_BASE_WIDTH + points + cells);
}

/** A card with game columns scrolls sideways inside itself, on every screen width; the names stay on the left, the result on the right. */
export const scrollableCardClass = 'overflow-x-auto';

/** The rows of a scrollable card: as wide as the game columns need, at least the card's width. */
export const scrollableRowsClass = 'w-max min-w-full';

/** The lead of a row (place, stripe, name) and of the header above it: fixed on the left while the game columns scroll under it. */
export const stickyLeadClass = 'sticky left-0 z-1 -ml-3 w-48 shrink-0 grow bg-inherit pl-3 max-[700px]:w-40';

/** The end of a row (the result, the points) and of the header above it: fixed on the right. */
export const stickyEndClass = 'sticky right-0 z-1 -mr-3 shrink-0 bg-inherit pr-3';

/**
 * Where a room card's game cells stand. `viewer`: the scores in columns, the card scrolling sideways at every width, as
 * the Final's. `edit`: a score box per game, in columns beside the name on a computer (700 px and up) and in a grid
 * under the name on a phone. `edit-stacked`: the grid under the name at every width (the correction box, whose width
 * was sized for viewing).
 */
export type RowLayout = 'viewer' | 'edit' | 'edit-stacked';

/** The classes a row and the header above it take from their layout; one tree, the phone's switch is CSS (`docs/views.md`, "Phone layouts"). */
export interface RowLayoutClasses {
  /** The card's scroller, and the rows inside it. */
  card: string;
  rows: string;
  /** A line of a row: the lead (place, stripe, name), the cells, the end (result, points). */
  line: string;
  lead: string;
  cells: string;
  end: string;
  /** What hides a part that has no place in the phone's grid (the header's spacers, a member line's end). */
  offGrid: string;
  /** A score box among the cells. */
  box: string;
  /** What a member's line adds to a line: room above it, more than between its name and its boxes. */
  member: string;
  /** The header line, and a game's label in it. */
  header: string;
  label: string;
}

const VIEWER_CLASSES: RowLayoutClasses = {
  card: scrollableCardClass,
  rows: scrollableRowsClass,
  line: 'flex items-center gap-2 bg-inherit',
  lead: stickyLeadClass,
  cells: '',
  end: stickyEndClass,
  offGrid: '',
  box: '',
  member: '',
  header:
    'flex h-6 items-center gap-2 bg-surface px-3 text-[11px] font-extrabold tracking-[0.08em] text-cfp-text-dim',
  label: 'w-9.5 shrink-0 text-right whitespace-nowrap',
};

const BOX = 'px-1.5 text-right text-[15px] font-bold';

const EDIT_CLASSES: RowLayoutClasses = {
  card: 'min-[700px]:overflow-x-auto',
  rows: 'min-[700px]:w-max min-[700px]:min-w-full',
  line: 'flex items-center gap-2 bg-inherit max-[700px]:flex-wrap',
  lead: 'min-[700px]:sticky min-[700px]:self-stretch min-[700px]:left-0 min-[700px]:z-1 min-[700px]:-ml-3 min-[700px]:w-48 min-[700px]:shrink-0 min-[700px]:grow min-[700px]:bg-inherit min-[700px]:pl-3 max-[700px]:order-1 max-[700px]:flex-1',
  cells:
    'flex items-center gap-2 max-[700px]:order-3 max-[700px]:grid max-[700px]:w-full max-[700px]:grid-cols-5 max-[700px]:gap-1.5',
  end: 'shrink-0 min-[700px]:sticky min-[700px]:self-stretch min-[700px]:right-0 min-[700px]:z-1 min-[700px]:-mr-3 min-[700px]:bg-inherit min-[700px]:pr-3 max-[700px]:order-2',
  offGrid: 'max-[700px]:hidden',
  box: `h-8 w-13 shrink-0 ${BOX} max-[700px]:h-11 max-[700px]:w-full max-[700px]:min-w-0`,
  member: 'mt-1.5 max-[700px]:mt-3 max-[700px]:gap-y-1',
  header:
    'flex min-h-6 items-center gap-2 bg-surface px-3 text-[11px] font-extrabold tracking-[0.08em] text-cfp-text-dim max-[700px]:py-1',
  label: 'w-13 shrink-0 pr-1.5 text-right whitespace-nowrap max-[700px]:w-auto',
};

const STACKED_CLASSES: RowLayoutClasses = {
  card: '',
  rows: '',
  line: 'flex flex-wrap items-center gap-2',
  lead: 'order-1 flex-1',
  cells: 'order-3 grid w-full grid-cols-5 gap-1.5',
  end: 'order-2 shrink-0',
  offGrid: 'hidden',
  box: `h-11 w-full min-w-0 ${BOX}`,
  member: 'mt-3 gap-y-1',
  header: 'px-3 py-1 text-[11px] font-extrabold tracking-[0.08em] text-cfp-text-dim',
  label: 'pr-1.5 text-right whitespace-nowrap',
};

/** The classes of a layout, all in this one place so the rows and the header above them cannot drift apart. */
export function rowLayoutClasses(layout: RowLayout): RowLayoutClasses {
  return { viewer: VIEWER_CLASSES, edit: EDIT_CLASSES, 'edit-stacked': STACKED_CLASSES }[layout];
}

/**
 * The scroller's padding for the pinned name (192 px) and the pinned result (its column, 12 px of the card's edge and
 * the gap before it, and the points when there are any: `pointsWidth`), so a box reached with Tab is never under them.
 */
export function pinnedScrollPadding(points: number): {
  scrollPaddingLeft: number;
  scrollPaddingRight: number;
} {
  return { scrollPaddingLeft: 192, scrollPaddingRight: 68 + points };
}
