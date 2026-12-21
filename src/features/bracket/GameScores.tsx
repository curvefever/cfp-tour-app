import { cn } from '../../components/ui';
import { type GameColumn, gameColumnLabel } from '../../domain/tournament/game-columns';
import { type RowLayout, pointsColumnClass, resultColumnClass, rowLayoutClasses } from './game-columns';

const cellClassName = 'w-9.5 shrink-0 text-right whitespace-nowrap';

/** A room row's game scores: `—` for a game not typed yet. */
function scoreText(score: number | null): string {
  return score === null ? '—' : String(score);
}

/**
 * The header of a room that shows its game cells: one column per game (viewers: the games not played in one; an admin's
 * score boxes: every game), then the result, then the points. Over a phone's grid of boxes only the game labels show.
 */
export function GamesHeader({
  columns,
  label,
  layout = 'viewer',
  points,
  widePoints = false,
}: {
  columns: GameColumn[];
  label: 'WINS' | 'TOTAL' | 'SCORE';
  layout?: RowLayout;
  points: boolean;
  /** The points column is wide enough for result codes, as the rows' is. */
  widePoints?: boolean;
}) {
  const classes = rowLayoutClasses(layout);
  const labels = columns.map((column) => (
    <span className={layout === 'viewer' ? cellClassName : classes.label} key={gameColumnLabel(column)}>
      {gameColumnLabel(column)}
    </span>
  ));
  return (
    <div className={classes.header}>
      <span className={cn('flex self-stretch', classes.lead, classes.offGrid)} />
      {layout === 'viewer' ? labels : <div className={classes.cells}>{labels}</div>}
      <span className={cn('flex items-center justify-end gap-2', classes.end, classes.offGrid)}>
        <span className={cn('text-right', resultColumnClass(points))}>{label}</span>
        {points ? <span className={cn('text-right', pointsColumnClass(widePoints))}>PTS</span> : null}
      </span>
    </div>
  );
}

/** The cell of the games not played: a dash once the match is decided (they never will be), empty while it is still being played. */
export function GameCells({
  columns,
  scores,
}: {
  columns: GameColumn[];
  /** The unit's score in each game, null for one not typed yet; null itself for an absentee, whose cells stay blank so the columns keep their place. */
  scores: Array<number | null> | null;
}) {
  return columns.map((column) => (
    <span className={cn(cellClassName, 'text-sm text-muted')} key={gameColumnLabel(column)}>
      {scores === null
        ? null
        : column.kind === 'game'
          ? scoreText(scores[column.game - 1] ?? null)
          : column.decided
            ? '–'
            : null}
    </span>
  ));
}
