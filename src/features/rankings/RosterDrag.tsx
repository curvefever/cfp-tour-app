import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import type { TournamentState } from '../../domain/tournament/types';
import { cn } from '../../components/ui';
import { dropAction, type DragSource, type DropTarget } from './roster-drop';
import { applyAttempt } from './roster-swaps';
import { useRosterApp } from './useRosterApp';

/**
 * Drag and drop from RESERVES onto the roster (native HTML5 events). `dragover` cannot read what is dragged, so the
 * source is kept here from `dragstart` to `dragend`, and one refusal line, cleared by the next action, for a drop the
 * engine refused.
 */
interface RosterDragValue {
  source: DragSource | null;
  setSource: (source: DragSource | null) => void;
  refusal: string | null;
  setRefusal: (refusal: string | null) => void;
}

const NO_DRAG: RosterDragValue = { source: null, setSource: () => {}, refusal: null, setRefusal: () => {} };
const RosterDragContext = createContext<RosterDragValue>(NO_DRAG);

export function RosterDragScope({ children, state }: { children: ReactNode; state: TournamentState }) {
  const [source, setSource] = useState<DragSource | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  // Any change of the roster is the next action: the refusal of an earlier drop goes.
  useEffect(() => setRefusal(null), [state]);
  const value = useMemo(() => ({ source, setSource, refusal, setRefusal }), [source, refusal]);
  return <RosterDragContext.Provider value={value}>{children}</RosterDragContext.Provider>;
}

/** The danger line at the top of a MANAGE panel: why the last drop was refused. */
export function DropRefusal() {
  const { refusal } = useContext(RosterDragContext);
  return refusal ? (
    <div className='px-4.5 pt-2 text-sm text-danger' role='alert'>
      {refusal}
    </div>
  ) : null;
}

/** The props that make a reserve chip draggable, with the grip's look; `label` is what the browser carries along. */
export function useDragSource(source: DragSource, label: string) {
  const drag = useContext(RosterDragContext);
  return {
    draggable: true,
    onDragStart: (event: DragEvent) => {
      drag.setRefusal(null);
      event.dataTransfer?.setData('text/plain', label);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      drag.setSource(source);
    },
    onDragEnd: () => drag.setSource(null),
  };
}

/**
 * A row, card or slot a reserve can be dropped on. While a reserve that goes with it is over it, a dashed outline and
 * the hint ("Zoe takes Ann's place") show; any other drag shows nothing and the drop is not accepted.
 */
export function DropZone({
  children,
  className,
  state,
  target,
}: {
  children: ReactNode;
  className?: string;
  state: TournamentState;
  target: DropTarget;
}) {
  const drag = useContext(RosterDragContext);
  const app = useRosterApp();
  const [over, setOver] = useState(false);
  const action = drag.source ? dropAction(state, drag.source, target, app.runtime.ids) : null;
  return (
    <div
      className={cn(
        className,
        over && action && 'outline-2 -outline-offset-2 outline-primary outline-dashed',
      )}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDragOver={(event) => {
        if (!action) return;
        event.preventDefault();
        setOver(true);
      }}
      onDrop={(event) => {
        if (!action) return;
        event.preventDefault();
        setOver(false);
        drag.setSource(null);
        drag.setRefusal(applyAttempt(action.attempt(), app.updateState));
      }}
    >
      {children}
      {over && action ? <div className='px-2 pb-1 text-xs text-primary'>{action.hint}</div> : null}
    </div>
  );
}
