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

/**
 * The top places of each room per round and level, each empty with the app's number as placeholder, and the other half
 * of Semi-Final A. In head to head (`bestLosers` given) no top places are typed: one line says who stays, a line per
 * rest and per round with best losers, and with best losers what runs without them.
 */
export function LayeredTopCounts({
  rows,
  noLongerApply,
  semiOthers,
  bestLosers = null,
  rests = [],
  lastResort = null,
  topCountsText,
  onTopCounts,
  onSemiOthers,
}: {
  rows: TopCountRow[];
  noLongerApply: TopCountLine[];
  semiOthers: SemiOthersRow;
  bestLosers?: string[] | null;
  rests?: string[];
  lastResort?: string | null;
  /** The field's text and what changes it: Setup's form, or the card's draft. */
  topCountsText: string;
  onTopCounts: (text: string) => void;
  onSemiOthers: (value: '' | 'play-on' | 'wait') => void;
}) {
  const setTop = (name: string, top: string) => onTopCounts(withTopCount(topCountsText, name, top));
  const setSemi = onSemiOthers;
  return (
    <div className='flex flex-col gap-2' id='layered-top-counts'>
      {bestLosers ? (
        <HeadToHeadMoves bestLosers={bestLosers} lastResort={lastResort} rests={rests} />
      ) : (
        <TypedTopPlaces noLongerApply={noLongerApply} rows={rows} setTop={setTop} />
      )}
      <SemiOthersSelect semiOthers={semiOthers} setSemi={setSemi} />
    </div>
  );
}

/** A list of the lines about the rounds, or nothing with none. */
function RoundLines({ lines, id }: { lines: string[]; id: string }) {
  if (lines.length === 0) return null;
  return (
    <ul className='flex flex-col gap-1 text-sm' id={id}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

/**
 * Head to head: every match's winner stays in its level, the rounds the top level rests, the rounds whose best losers
 * go on with the winners, and with those the warning.
 */
function HeadToHeadMoves({
  bestLosers,
  rests,
  lastResort,
}: {
  bestLosers: string[];
  rests: string[];
  lastResort: string | null;
}) {
  return (
    <>
      <b className='text-sm'>Who goes on</b>
      <p className='text-sm' id='layered-head-to-head'>
        Every match&apos;s winner stays in its level, the loser drops one.
      </p>
      <RoundLines id='layered-rests' lines={rests} />
      <RoundLines id='layered-best-losers' lines={bestLosers} />
      {lastResort ? (
        <p className='text-sm text-warning' id='layered-last-resort'>
          {lastResort}
        </p>
      ) : null}
    </>
  );
}

function TypedTopPlaces({
  rows,
  noLongerApply,
  setTop,
}: {
  rows: TopCountRow[];
  noLongerApply: TopCountLine[];
  setTop: (name: string, top: string) => void;
}) {
  return (
    <>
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
    </>
  );
}

function SemiOthersSelect({
  semiOthers,
  setSemi,
}: {
  semiOthers: SemiOthersRow;
  setSemi: (value: '' | 'play-on' | 'wait') => void;
}) {
  return (
    <div className='flex flex-wrap items-center gap-2 text-sm'>
      <label className='min-w-40' htmlFor='layered-semi-others'>
        The rest of Semi-Final A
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
