import { useId, useState } from 'react';
import type { StandingsDisplayTable } from '../../domain/tournament/standings-display';
import { unitDisplay } from '../../domain/tournament/roster';
import { cn } from '../../components/ui';
import { handPointsLines } from '../tournament/components/hand-points-text';
import { ResultStripe } from '../tournament/components/ResultStripe';
import { rowSurfaceClasses, standingsRowResult } from '../tournament/components/result-row';
import { compactRoundPoints, standingsDetailLines } from './standings-compact';
import {
  pointsCell,
  standingsHeads,
  standingsRoundLabel,
  tieBreakCell,
} from '../tournament/components/standings-text';
import { standingsTableParts, tieMarksOf, type StandingsTableProps } from './standings-table-parts';
import { TieMark } from './StandingsTable';

type Entry = StandingsDisplayTable['entries'][number];

/** The unfolded detail of a row: a line per counted round, then the tie-break. */
function RowDetail({ id, lines }: { id: string; lines: string[] }) {
  return (
    <div
      className='flex flex-col gap-1.5 bg-cfp-game-fold py-2.5 pr-3 pl-12 text-sm text-cfp-text-soft'
      id={id}
    >
      {lines.map((line) => (
        <div key={line}>{line}</div>
      ))}
    </div>
  );
}

/**
 * One standings table as a phone list (the table is hidden there, and this is hidden above 700 px): place, result
 * stripe, name, the round points small, the total. A row is a button that unfolds its detail; several may be open.
 */
export function StandingsCompactList({
  className,
  display,
  followKey,
  marks,
  state,
  swap = null,
  table,
  unitLabel,
}: StandingsTableProps) {
  const listId = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { roundIndexes, groupStarts, sharesPercent } = standingsTableParts(state, table);
  const labels = roundIndexes.map((roundIndex) => standingsRoundLabel(state, roundIndex));
  const heads = standingsHeads(state, display);
  const toggle = (name: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(name)) next.add(name);
      return next;
    });

  function renderRow(entry: Entry, index: number) {
    const info = unitDisplay(state, entry.name);
    const handLines = handPointsLines(state, entry.rounds);
    const detailId = `${listId}-${index}`;
    const isOpen = !swap && open.has(entry.name);
    const picked = swap?.picked === entry.name;
    return (
      <div key={entry.name}>
        {groupStarts.includes(index) ? <div className='h-3' /> : null}
        <button
          aria-controls={isOpen ? detailId : undefined}
          // While swapping groups a row is picked, not unfolded.
          {...(swap ? { 'aria-pressed': picked } : { 'aria-expanded': isOpen })}
          className={cn(
            'flex min-h-11 w-full cursor-pointer items-center gap-1.75 px-3 py-0.75 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary',
            rowSurfaceClasses(index, followKey === entry.name || picked),
          )}
          onClick={() => (swap ? swap.pick(entry.name) : toggle(entry.name))}
          type='button'
        >
          <span className='w-6 shrink-0 text-right text-sm font-bold text-muted tabular-nums'>
            {entry.rank ?? '—'}
          </span>
          <ResultStripe
            className={info.members?.length ? 'my-2.5' : 'my-px'}
            compact
            result={standingsRowResult(index, table, display.phase, entry.rank !== null, entry.exitIndex)}
            stretch
          />
          <span className='flex min-w-0 flex-1 flex-col'>
            <span className='wrap-break-word text-[15px] font-bold'>
              {info.label}
              <TieMark {...tieMarksOf(marks, entry.name)} />
            </span>
            {info.members?.length ? (
              <span className='wrap-break-word text-[13px] leading-4.5 text-muted'>
                {info.members.join(' · ')}
              </span>
            ) : null}
          </span>
          <span className='shrink-0 text-xs text-muted tabular-nums'>
            {compactRoundPoints(entry, roundIndexes, state.rounds)}
          </span>
          <span className='min-w-9 shrink-0 text-right text-[15px] font-extrabold tabular-nums'>
            {pointsCell(entry).main}
            {handLines.length > 0 ? (
              <span aria-label='Points by hand' className='ml-0.5 text-[10px] text-cfp-gold'>
                ✎
              </span>
            ) : null}
          </span>
        </button>
        {isOpen ? (
          <RowDetail
            id={detailId}
            lines={[
              ...standingsDetailLines(
                entry,
                roundIndexes,
                labels,
                sharesPercent[index],
                state.rounds,
                heads,
                entry.tieBreak
                  ? tieBreakCell(entry, table, state, tieMarksOf(marks, entry.name).placed)
                  : null,
              ),
              ...handLines,
            ]}
          />
        ) : null}
      </div>
    );
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xs bg-cfp-game-deep outline-2 outline-cfp-game-frame',
        className,
      )}
    >
      <div className='flex h-7 items-center gap-1.75 bg-cfp-game-title px-3 text-[11px] font-extrabold tracking-[0.06em] text-muted uppercase'>
        <span className='w-6 shrink-0 text-right'>Pos</span>
        <span className='w-1 shrink-0' />
        <span className='flex-1'>{unitLabel}</span>
        <span>Rounds</span>
        <span className='w-9 text-right'>Pts</span>
      </div>
      {table.entries.map(renderRow)}
    </div>
  );
}
