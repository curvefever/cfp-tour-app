import { undoRemovalBeforeStart } from '../../domain/tournament/pre-start-edits';
import { undoRemoval } from '../../domain/tournament/removal-undo';
import type { TournamentState } from '../../domain/tournament/types';
import { Button } from '../../components/ui';
import {
  generalRefusalOf,
  isGeneralRefusal,
  returnRefusalText,
  type BackRow,
  type LeftRow,
} from './left-units';
import { bringBackUnit } from './RankingsRoster';
import { ToolRow } from './ToolPanel';
import { useRosterApp } from './useRosterApp';

type App = ReturnType<typeof useRosterApp>;

/**
 * Takes a removal back exactly as it was. Before Confirm & Start the draw is redone for the larger roster; when it
 * can't be, nothing changes and the organiser is told why.
 */
function undo(state: TournamentState, row: LeftRow, app: App) {
  if (state.started) {
    app.updateState((current) => undoRemoval(current, row.name));
    return;
  }
  const { state: next, redrawRefusal } = undoRemovalBeforeStart(state, row.name, app.runtime);
  if (next === state) {
    window.alert(
      `"${row.label}" could not be put back: ${redrawRefusal ?? 'the removal can no longer be undone.'}`,
    );
    return;
  }
  app.updateState(next);
}

/** ↺ Undo while the removal can be taken back as it was; ＋ Bring back once only a return is left; nothing when neither. */
function LeftControls({ app, row, state }: { app: App; row: LeftRow; state: TournamentState }) {
  if (row.canUndo) {
    return (
      <Button
        aria-label={`Undo the removal of ${row.label}`}
        onClick={() => undo(state, row, app)}
        size='sm'
        variant='ghost'
      >
        ↺ Undo
      </Button>
    );
  }
  if (row.refusal) return null;
  return (
    <Button
      aria-label={`Bring back ${row.label}`}
      onClick={() => bringBackUnit(state, row, app)}
      size='sm'
      variant='warning'
    >
      ＋ Bring back
    </Button>
  );
}

/** The name and its muted words; they wrap over several lines instead of being cut, since a row can say a lot ("swapped out in Round 3 for Sub21"). */
function RowText({ detail, label }: { detail: string; label: string }) {
  return (
    <span className='block whitespace-normal'>
      {label}
      <span className='font-normal text-muted'> · {detail}</span>
    </span>
  );
}

/** What stops this unit alone from coming back (its name is taken again), after its muted words. */
function ownRefusal(row: LeftRow): string {
  return row.canUndo || !row.refusal || isGeneralRefusal(row.refusal)
    ? ''
    : ` · ${returnRefusalText(row.refusal)}`;
}

/**
 * The units that left (newest first, each with ↺ Undo or ＋ Bring back) and then the units that came back, as rows of
 * the ABSENT panel. When nobody can come back (the window is closed, the draw is fixed) one muted line says so
 * instead of a button on each row.
 */
export function UnitReturnRows({
  back,
  left,
  state,
}: {
  back: BackRow[];
  left: LeftRow[];
  state: TournamentState;
}) {
  const app = useRosterApp();
  const general = generalRefusalOf(left);
  return (
    <>
      {left.map((row) => (
        <ToolRow controls={<LeftControls app={app} row={row} state={state} />} key={`left-${row.name}`}>
          <RowText detail={`${row.detail}${ownRefusal(row)}`} label={row.label} />
        </ToolRow>
      ))}
      {general ? (
        <div className='border-b border-surface-hover px-4.5 py-2 text-sm text-muted'>
          {returnRefusalText(general)}
        </div>
      ) : null}
      {back.map((row) => (
        <ToolRow key={`back-${row.name}`}>
          <RowText detail={row.detail} label={row.label} />
        </ToolRow>
      ))}
    </>
  );
}
