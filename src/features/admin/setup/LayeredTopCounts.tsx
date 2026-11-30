import { Button, Input, Select } from '../../../components/ui';
import { withTopCount, type TopCountLine } from '../../../domain/tournament/layered-form';
import type { SemiOthersRow, TopCountRow } from './layered-summary';
import { NoLongerApplies, TypedLinesToClear } from './PlanParts';

/** What the first semi-final's other half do, as the select words it. */
const SEMI_OTHERS_WORDS = {
  'play-on': 'Play on in the level below',
  wait: 'Wait for Semi-Final B',
  'last-semi': 'Go to Semi-Final B (it is in the last round)',
} as const;

/** The top places of each room per round and level, each empty with the app's number as placeholder, and the other half of Semi-Final A. */
export function LayeredTopCounts({
  rows,
  noLongerApply,
  semiOthers,
  topCountsText,
  onTopCounts,
  onSemiOthers,
}: {
  rows: TopCountRow[];
  noLongerApply: TopCountLine[];
  semiOthers: SemiOthersRow;
  /** The field's text and what changes it: Setup's form, or the card's draft. */
  topCountsText: string;
  onTopCounts: (text: string) => void;
  onSemiOthers: (value: '' | 'play-on' | 'wait') => void;
}) {
  const setTop = (name: string, top: string) => onTopCounts(withTopCount(topCountsText, name, top));
  const setSemi = onSemiOthers;
  return (
    <div className='flex flex-col gap-2' id='layered-top-counts'>
      <b className='text-sm'>Top places of each room</b>
      <p className='text-xs text-muted'>
        Empty, the app works the number out. A number you type is kept, and the app plans the rest around it.
      </p>
      <ul className='flex flex-col gap-1.5'>
        {rows.map((row) => (
          <li className='flex flex-wrap items-center gap-2 text-sm' key={row.name}>
            <label className='min-w-40' htmlFor={`layered-top-${row.name}`}>
              {row.name}
            </label>
            <Input
              aria-label={`The top places of each room in ${row.name}`}
              className='!h-8 !w-20'
              id={`layered-top-${row.name}`}
              min='1'
              placeholder={`${row.top}`}
              type='number'
              value={row.typed}
              onChange={(event) => setTop(row.name, event.target.value)}
            />
            <span className='text-xs text-muted'>{row.typed ? 'yours' : "the app's"}</span>
          </li>
        ))}
        {noLongerApply.map((line) => (
          <NoLongerApplies
            key={line.name}
            name={line.name}
            onClear={(name) => setTop(name, '')}
            what={`the top ${line.top}`}
          />
        ))}
      </ul>
      <div className='flex flex-wrap items-center gap-2 text-sm'>
        <label className='min-w-40' htmlFor='layered-semi-others'>
          The other half of Semi-Final A
        </label>
        <Select
          className='!h-8 !w-auto'
          id='layered-semi-others'
          value={semiOthers.typed}
          onChange={(event) => setSemi(event.target.value as '' | 'play-on' | 'wait')}
        >
          <option value=''>{`Automatic: ${SEMI_OTHERS_WORDS[semiOthers.value]}`}</option>
          <option value='play-on'>{SEMI_OTHERS_WORDS['play-on']}</option>
          <option value='wait'>{SEMI_OTHERS_WORDS.wait}</option>
        </Select>
        {semiOthers.noLongerApplies ? (
          <>
            <span className='text-warning' data-no-longer-applies='semi-others'>
              no longer applies
            </span>
            <Button onClick={() => setSemi('')}>Clear</Button>
          </>
        ) : (
          <span className='text-xs text-muted'>{semiOthers.typed ? 'yours' : "the app's"}</span>
        )}
      </div>
    </div>
  );
}

/** While the bracket is refused: what was typed for the top places, so that a number can be cleared and the plan tried again. */
export function TypedTopCounts({
  lines,
  topCountsText,
  onTopCounts,
}: {
  lines: TopCountLine[];
  topCountsText: string;
  onTopCounts: (text: string) => void;
}) {
  return (
    <TypedLinesToClear
      id='layered-typed-top-counts'
      lines={lines.map((line) => ({ name: line.name, what: `the top ${line.top}` }))}
      onClear={(name) => onTopCounts(withTopCount(topCountsText, name, ''))}
    />
  );
}
