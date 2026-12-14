import type { StandingsDisplay, StandingsDisplayTable } from '../../domain/tournament/standings-display';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { TournamentUnit } from '../../components/tournament/TournamentUnit';
import { TableCell, TableHeadCell, TableRow, cn } from '../../components/ui';
import { HandPointsMark } from '../bracket/HandPointsMark';
import { handPointsLines } from '../tournament/components/hand-points-text';
import { ResultStripe } from '../tournament/components/ResultStripe';
import type { GroupSwapPicking } from './GroupSwap';
import { rowSurfaceClasses, standingsRowResult } from '../tournament/components/result-row';
import { standingsTableParts, tieMarksOf, type StandingsTableProps } from './standings-table-parts';
import {
  formatTieBreak,
  formatTieBreakPrecise,
  missedRoundOf,
  pointsCell,
  roundCells,
  standingsHeads,
  standingsRoundLabel,
  type TieBreakTone,
  tieBreakCell,
} from '../tournament/components/standings-text';

type Entry = StandingsDisplayTable['entries'][number];

/** The cells of a round's three columns are right-aligned numbers, 60 px wide. */
const NUMBER_CELL = 'w-15 px-2 text-right tabular-nums';
/** A team's cell keeps one width, so its members take two lines of average names; a name without spaces breaks rather than overflow. */
const TEAM_CELL = 'w-60 max-w-60 min-w-60 wrap-break-word';
const HEAD_CELL = 'bg-cfp-game-frame px-2 py-0 text-xs text-cfp-text-soft';
/** The Tie-break cell's words by what placed the unit: results against each other in sky, the organiser in gold. */
const TIE_BREAK_TONES: Record<TieBreakTone, string> = {
  dim: 'text-cfp-text-dim',
  results: 'font-semibold text-cfp-sky',
  'room-share': 'text-muted',
  organiser: 'font-semibold text-cfp-gold',
};

export function TieMark({ placed, pending }: { placed: boolean; pending: boolean }) {
  if (placed)
    return (
      <span className='ml-1.5' title='Placed by a cut-off tie-break'>
        ⚖
      </span>
    );
  if (pending)
    return (
      <span className='ml-1.5 text-warning' title='Tied at the cut-off: tie-break needed'>
        ⚠ TB?
      </span>
    );
  return null;
}

/** The header: a "Round N" head with a brand underline over its three columns, then the column heads. */
function StandingsHead({
  state,
  display,
  roundIndexes,
  unitLabel,
}: {
  state: TournamentState;
  display: StandingsDisplay;
  roundIndexes: number[];
  unitLabel: string;
}) {
  const heads = standingsHeads(state, display);
  return (
    <thead>
      <TableRow>
        <TableHeadCell className={cn(HEAD_CELL, 'w-14 pl-4 align-bottom')} rowSpan={2}>
          Pos
        </TableHeadCell>
        <TableHeadCell className={cn(HEAD_CELL, 'min-w-42.5 align-bottom')} rowSpan={2}>
          {unitLabel}
        </TableHeadCell>
        {roundIndexes.map((roundIndex) => (
          <TableHeadCell className={cn(HEAD_CELL, 'px-1.5 pt-3 text-center')} colSpan={3} key={roundIndex}>
            <span className='block border-b-2 border-primary pb-1.25 text-[13px] text-foreground'>
              {standingsRoundLabel(state, roundIndex)}
            </span>
          </TableHeadCell>
        ))}
        <TableHeadCell className={cn(HEAD_CELL, 'w-21 text-right text-foreground align-bottom')} rowSpan={2}>
          {heads.points}
        </TableHeadCell>
        <TableHeadCell
          className={cn(
            HEAD_CELL,
            'w-28 pr-4 text-right align-bottom',
            heads.tieBreakTitle && 'cursor-help underline decoration-dotted',
          )}
          rowSpan={2}
          title={heads.tieBreakTitle}
        >
          {heads.tieBreak}
        </TableHeadCell>
      </TableRow>
      <TableRow className='h-9'>
        {roundIndexes.flatMap((roundIndex) =>
          ['Score', heads.rank, 'Pts'].map((head) => (
            <TableHeadCell className={cn(HEAD_CELL, 'text-right')} key={`${roundIndex}-${head}`}>
              {head}
            </TableHeadCell>
          )),
        )}
      </TableRow>
    </thead>
  );
}

function RoundResultCells({
  entry,
  roundIndex,
  bestOf,
}: {
  entry: Entry;
  roundIndex: number;
  bestOf?: number;
}) {
  const cells = roundCells(
    entry.rounds?.find((result) => result.roundIndex === roundIndex),
    entry.absentRounds?.includes(roundIndex),
    bestOf,
    missedRoundOf(entry, roundIndex),
  );
  return (
    <>
      <TableCell className={cn(NUMBER_CELL, 'border-0 py-0 text-sm text-muted')} title={cells.title}>
        {cells.score}
      </TableCell>
      <TableCell className={cn(NUMBER_CELL, 'border-0 py-0 text-sm text-muted')}>{cells.rank}</TableCell>
      <TableCell className={cn(NUMBER_CELL, 'border-0 py-0 text-base font-bold')}>{cells.points}</TableCell>
    </>
  );
}

/** The Tie-break cell: what placed the unit among those on its points where the table ranks head to head, else its relative score as a percent. */
function TieBreakCell({
  entry,
  placed,
  sharesPercent,
  state,
  table,
}: {
  entry: Entry;
  placed: boolean;
  sharesPercent: boolean;
  state: TournamentState;
  table: StandingsDisplayTable;
}) {
  const cell = entry.tieBreak ? tieBreakCell(entry, table, state, placed) : null;
  if (!cell) {
    return (
      <TableCell
        className={cn(
          'w-28 border-0 py-0 pr-4 text-right text-sm text-muted tabular-nums',
          sharesPercent && 'cursor-help underline decoration-dotted',
        )}
        title={formatTieBreakPrecise(entry.roomShare)}
      >
        {formatTieBreak(entry.roomShare)}
      </TableCell>
    );
  }
  return (
    <TableCell
      className={cn(
        'w-28 border-0 py-0 pr-4 text-right text-sm whitespace-nowrap',
        TIE_BREAK_TONES[cell.tone],
        cell.title && 'cursor-help underline decoration-dotted',
      )}
      title={cell.title}
    >
      {cell.label}
    </TableCell>
  );
}

/** One unit's row: place and result stripe, name (and the cut-tie marks), each round, the total and the tie-break. */
function StandingsRow({
  index,
  table,
  entry,
  roundIndexes,
  display,
  state,
  followed,
  placed,
  pending,
  sharesPercent,
  swap,
}: {
  index: number;
  table: StandingsDisplayTable;
  entry: Entry;
  roundIndexes: number[];
  display: StandingsDisplay;
  state: TournamentState;
  followed: boolean;
  placed: boolean;
  pending: boolean;
  /** Another unit on the same points shows the same whole percent. */
  sharesPercent: boolean;
  /** Set while the admin swaps units between groups: the name becomes a button. */
  swap: GroupSwapPicking | null;
}) {
  const points = pointsCell(entry);
  const handLines = handPointsLines(state, entry.rounds);
  const isTeam = Boolean(unitDisplay(state, entry.name).members?.length);
  const unit = <TournamentUnit state={state} name={entry.name} wrapMembers />;
  const picked = swap?.picked === entry.name;
  return (
    <TableRow className={cn(points.detail ? 'h-12' : 'h-10', rowSurfaceClasses(index, followed || picked))}>
      <TableCell className='border-0 py-0 pl-4'>
        <div className='flex items-center gap-3'>
          <span className='w-5.5 text-right text-[15px] font-bold text-muted'>{entry.rank ?? '—'}</span>
          <span className='flex w-1 shrink-0'>
            <ResultStripe
              result={standingsRowResult(index, table, display.phase, entry.rank !== null, entry.exitIndex)}
            />
          </span>
        </div>
      </TableCell>
      <TableCell className={cn('border-0 py-0 pl-1 text-base', isTeam ? TEAM_CELL : 'whitespace-nowrap')}>
        {swap ? (
          <button
            aria-pressed={picked}
            className='cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
            onClick={() => swap.pick(entry.name)}
            type='button'
          >
            {unit}
          </button>
        ) : (
          unit
        )}
        <TieMark placed={placed} pending={pending} />
      </TableCell>
      {roundIndexes.map((roundIndex) => (
        <RoundResultCells
          bestOf={state.rounds[roundIndex]?.bestOf}
          entry={entry}
          key={roundIndex}
          roundIndex={roundIndex}
        />
      ))}
      <TableCell className='w-21 border-0 py-0 pr-2 text-right text-lg font-extrabold tabular-nums'>
        {points.main}
        {handLines.length > 0 ? (
          <HandPointsMark className='ml-1 align-middle' lines={handLines} subject={entry.name} />
        ) : null}
        {points.detail ? (
          <span className='block text-xs leading-3.5 font-normal whitespace-nowrap text-muted'>
            {points.detail}
          </span>
        ) : null}
      </TableCell>
      <TieBreakCell entry={entry} placed={placed} sharesPercent={sharesPercent} state={state} table={table} />
    </TableRow>
  );
}

/** The gap drawn where a new group of the table begins (the rows out after the rows through, a Qual band). */
function GroupGap({ columnCount }: { columnCount: number }) {
  return (
    <tr aria-hidden='true'>
      <td className='h-3.5 border-0 bg-cfp-game-frame p-0' colSpan={columnCount} />
    </tr>
  );
}

/**
 * One standings table in its frame: the header on the frame colour, flush alternating rows with the result stripe
 * beside the place, a gap between groups of rows instead of a cut line. It scrolls sideways inside its frame.
 */
export function StandingsTable({
  className,
  display,
  followKey,
  marks,
  state,
  swap = null,
  table,
  unitLabel,
}: StandingsTableProps) {
  const { roundIndexes, groupStarts, sharesPercent } = standingsTableParts(state, table);
  return (
    <div
      className={cn(
        'max-w-full overflow-x-auto rounded-xs bg-cfp-game-card outline-2 outline-cfp-game-frame',
        className,
      )}
    >
      <table className='w-full border-collapse'>
        <StandingsHead display={display} roundIndexes={roundIndexes} state={state} unitLabel={unitLabel} />
        <tbody>
          {table.entries.flatMap((entry, index) => [
            groupStarts.includes(index) ? (
              <GroupGap columnCount={roundIndexes.length * 3 + 4} key={`gap-${index}`} />
            ) : null,
            <StandingsRow
              display={display}
              entry={entry}
              followed={followKey === entry.name}
              index={index}
              key={entry.name}
              {...tieMarksOf(marks, entry.name)}
              roundIndexes={roundIndexes}
              sharesPercent={sharesPercent[index]}
              state={state}
              swap={swap}
              table={table}
            />,
          ])}
        </tbody>
      </table>
    </div>
  );
}
