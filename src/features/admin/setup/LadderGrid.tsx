import { Input } from '../../../components/ui';
import type { LadderBox, LadderGridModel } from './ladder-summary';

/** The number out of a ladder round, typed in the box of the room that loses them. */
function OutCountInput({
  out,
  onOutCount,
}: {
  out: NonNullable<LadderBox['out']>;
  onOutCount: (round: string, value: string) => void;
}) {
  const from = out.from ? ` of ${out.from}` : '';
  return (
    <label className='mt-1 flex flex-col gap-0.5 text-xs text-muted'>
      {`Out${from}, ${out.typed ? 'yours' : "the app's"}`}
      {/* As wide as its box allows: in a narrower one a click in the middle lands on the number arrows. */}
      <Input
        aria-label={`The number out of ${out.round}`}
        className='!h-8 !w-full max-w-24 !px-2'
        min={`${out.least}`}
        onChange={(event) => onOutCount(out.round, event.target.value)}
        placeholder={`${out.planned}`}
        type='number'
        value={out.typed}
      />
    </label>
  );
}

/** One room: its seats and who moves where. `hideName` drops the name the column's title already says. */
function Box({
  box,
  hideName,
  nameFromRow,
  onOutCount,
}: {
  box: LadderBox;
  hideName: boolean;
  /** The row says the name on a wide screen: the box says it on a phone only. */
  nameFromRow: boolean;
  onOutCount?: (round: string, value: string) => void;
}) {
  return (
    <div className='flex h-full flex-col rounded border border-surface-hover bg-surface-low px-2 py-1'>
      {hideName ? null : (
        <span className={`text-xs font-semibold ${nameFromRow ? 'md:hidden' : ''}`}>{box.name}</span>
      )}
      <span className='text-sm font-bold'>{box.seats}</span>
      <span className='text-xs text-muted'>{box.goes}</span>
      {box.ends ? <span className='text-xs font-semibold text-warning'>room ends</span> : null}
      {box.out && onOutCount ? <OutCountInput onOutCount={onOutCount} out={box.out} /> : null}
    </div>
  );
}

/** Where a cell sits in the wide grid; a phone stacks the cells in their order and ignores it. */
const cellAt = (column: number, row: number) => ({ gridColumn: column, gridRow: row });

/**
 * The rooms of a ladder by rounds: a column per round and a row per room on a wide screen, a block per round on a phone.
 * One element for both, so that each number typed in a box has one input. Without `onOutCount` the grid is read only.
 */
export function LadderGrids({
  grid,
  id,
  onOutCount,
}: {
  grid: LadderGridModel;
  id?: string;
  onOutCount?: (round: string, value: string) => void;
}) {
  const { rows, columns } = grid;
  const footerRow = rows.length + 2;
  const template = { gridTemplateColumns: `max-content repeat(${columns.length}, minmax(5.75rem, 1fr))` };
  return (
    <div className='overflow-x-auto' data-grid='ladder' id={id}>
      <div className='flex flex-col gap-3 md:grid md:gap-x-2 md:gap-y-2' style={template}>
        {rows.map((name, row) => (
          <span className='hidden pt-1 text-sm font-semibold md:block' key={name} style={cellAt(1, row + 2)}>
            {name}
          </span>
        ))}
        <span className='hidden text-sm font-semibold md:block' style={cellAt(1, footerRow)}>
          Out
        </span>
        {columns.map((column, index) => (
          <section
            className='flex flex-col gap-2 rounded border border-surface-hover p-2.5 md:contents'
            data-round={column.title}
            key={column.title}
          >
            <b className='text-sm' style={cellAt(index + 2, 1)}>
              {column.title}
            </b>
            {column.boxes.map((box, row) =>
              box ? (
                <div
                  data-box={`${column.title} · ${rows[row]}`}
                  key={rows[row]}
                  style={cellAt(index + 2, row + 2)}
                >
                  <Box
                    box={box}
                    hideName={box.name === column.title}
                    nameFromRow={box.name === rows[row]}
                    onOutCount={onOutCount}
                  />
                </div>
              ) : null,
            )}
            <span className='text-xs text-muted' style={cellAt(index + 2, footerRow)}>
              {column.out > 0 ? `${column.out} out` : '—'}
            </span>
          </section>
        ))}
      </div>
    </div>
  );
}
