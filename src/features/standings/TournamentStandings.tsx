import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { getGameFormat } from '../../domain/tournament/formats';
import type {
  CutTieMarks,
  StandingsDisplay,
  StandingsDisplayTable,
} from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import { columnTitleClassName } from '../../components/ui';
import { ExitIcon } from '../tournament/components/ExitIcon';
import { standingsExitLines } from '../tournament/components/exit-lines';
import { CORRECTED_AFTER_EXIT_LINE } from '../tournament/components/hand-points-text';
import { PhaseBadge } from '../tournament/components/PhaseBadge';
import type { GroupSwapPicking } from './GroupSwap';
import { StandingsCompactList } from './StandingsCompactList';
import { StandingsTable } from './StandingsTable';

/** A table's title row: its name, TEMPORARY or FINAL, and the exit icon saying where each run of standings goes. */
function TableTitle({
  display,
  labels,
  table,
}: {
  display: StandingsDisplay;
  labels: ReturnType<typeof bracketRoundLabels>;
  table: StandingsDisplayTable;
}) {
  return (
    <div className='flex min-h-8 items-center gap-2.5'>
      <h2 className={columnTitleClassName}>{table.label}</h2>
      <PhaseBadge phase={display.phase} />
      <div className='relative'>
        <ExitIcon
          iconClassName='rounded-xs bg-foreground/10'
          label={`Where players go from ${table.label}`}
          lines={standingsExitLines(table, display, labels)}
          popupClassName='top-9 right-auto left-0'
        />
      </div>
    </div>
  );
}

export function TournamentStandings({
  state,
  display,
  followKey,
  marks,
  swap = null,
}: {
  state: TournamentState;
  display: StandingsDisplay;
  followKey: string | null;
  marks: Record<string, CutTieMarks>;
  swap?: GroupSwapPicking | null;
}) {
  const unitLabel = getGameFormat(state.gameFormat)?.unitLabel ?? 'Player';
  const labels = bracketRoundLabels(state);
  return (
    <div className='flex flex-col gap-6'>
      {display.tables.map((table) => (
        <section className='flex min-w-0 flex-col gap-3' key={table.key}>
          <TableTitle display={display} labels={labels} table={table} />
          <StandingsTable
            className='max-[700px]:hidden'
            display={display}
            followKey={followKey}
            marks={marks[table.key]}
            state={state}
            swap={swap}
            table={table}
            unitLabel={unitLabel}
          />
          <StandingsCompactList
            className='min-[701px]:hidden'
            display={display}
            followKey={followKey}
            marks={marks[table.key]}
            state={state}
            swap={swap}
            table={table}
            unitLabel={unitLabel}
          />
        </section>
      ))}
      {display.correctedAfterExit ? (
        <p className='m-0 text-sm text-muted'>{CORRECTED_AFTER_EXIT_LINE}</p>
      ) : null}
    </div>
  );
}
