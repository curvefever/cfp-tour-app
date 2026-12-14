import { undoRemovalBeforeStart } from '../../domain/tournament/pre-start-edits';
import { canUndoRemoval, undoRemoval } from '../../domain/tournament/removal-undo';
import type { TournamentState, WithdrawnUnit } from '../../domain/tournament/types';
import { Button } from '../../components/ui';
import { ToolRow } from './ToolPanel';
import { useRosterApp } from './useRosterApp';

/** The removals that can still be taken back, newest first, one per unit. */
export function undoableRemovals(state: TournamentState): WithdrawnUnit[] {
  const seen = new Set<string>();
  return [...state.withdrawnUnits].reverse().filter((unit) => {
    if (seen.has(unit.name)) return false;
    seen.add(unit.name);
    return canUndoRemoval(state, unit.name);
  });
}

/** What the confirmation of a removal says about taking it back. */
export function undoHint(state: TournamentState): string {
  return state.started ? 'You can undo it while this round is in play.' : 'You can undo it until the start.';
}

/**
 * One line per removal that can be taken back ("Removed: P7 ↺ Undo") at the foot of a Manage panel. Before Confirm & Start
 * the draw is redone for the larger roster; when it can't be, nothing changes and the organiser is told why.
 */
export function RemovedLines({ state }: { state: TournamentState }) {
  const app = useRosterApp();
  const removals = undoableRemovals(state);
  if (!removals.length) return null;

  function undo(unit: WithdrawnUnit) {
    if (state.started) {
      app.updateState((current) => undoRemoval(current, unit.name));
      return;
    }
    const { state: next, redrawRefusal } = undoRemovalBeforeStart(state, unit.name, app.runtime);
    if (next === state) {
      window.alert(
        `"${unit.label}" could not be put back: ${redrawRefusal ?? 'the removal can no longer be undone.'}`,
      );
      return;
    }
    app.updateState(next);
  }

  return (
    <div aria-label='Removed' role='group'>
      {removals.map((unit) => (
        <ToolRow
          controls={
            <Button
              aria-label={`Undo the removal of ${unit.label}`}
              onClick={() => undo(unit)}
              size='sm'
              variant='ghost'
            >
              ↺ Undo
            </Button>
          }
          key={unit.name}
        >
          <span className='font-normal text-muted'>Removed:</span> {unit.label}
        </ToolRow>
      ))}
    </div>
  );
}
