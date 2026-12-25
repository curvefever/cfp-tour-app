import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomLetter } from '../../domain/tournament/room-letter';
import { roundExitGroups } from '../../domain/tournament/exit-groups';
import { pickedBeyond, raceFates, raceIsRecord, type RaceFate } from '../../domain/tournament/race-record';
import { destinationGroupResult, type RowResult } from '../../domain/tournament/room-row-result';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { Stripe } from '../tournament/components/ResultStripe';
import { stripeTone } from '../tournament/components/result-row';

/**
 * The record form of a race box, once its round is sent on: what became of each candidate (`race-record.ts`), as a line
 * under its name in the colour of its exit.
 */

/** The fate of each candidate of the round's race, or null while the round is in play (the box shows the live race). */
export function fatesOf(state: TournamentState, roundIndex: number): ((name: string) => RaceFate) | null {
  return raceIsRecord(state, roundIndex) ? raceFates(state, roundIndex) : null;
}

function resultOf(state: TournamentState, roundIndex: number, fate: RaceFate): RowResult {
  if (fate.kind === 'out') return 'eliminate';
  if (state.rounds[fate.destination]?.waterfallRanking) return 'advance-placement';
  if (!state.rounds[roundIndex].isWaterfall) return fate.kind === 'on' ? 'advance' : 'drop';
  return destinationGroupResult(roundExitGroups(state, roundIndex).get(fate.destination));
}

function textOf(state: TournamentState, fate: RaceFate): string {
  if (fate.kind === 'out') return 'out';
  const label = bracketRoundLabels(state)[fate.destination]?.label ?? `Round ${fate.destination + 1}`;
  return `${fate.kind === 'on' ? '✓ ' : ''}→ ${label}`;
}

/** "✓ → Round 6 Lower", "→ Round 7" or "out", behind a stripe of the exit's colour. */
export function FateLine({
  state,
  roundIndex,
  fate,
}: {
  state: TournamentState;
  roundIndex: number;
  fate: RaceFate;
}) {
  return (
    <span className='mt-0.5 flex items-center gap-1.5 text-[13px] font-bold text-muted'>
      <Stripe compact tone={stripeTone(resultOf(state, roundIndex, fate)) ?? 'neutral'} />
      <span className='min-w-0 wrap-break-word'>{textOf(state, fate)}</span>
    </span>
  );
}

/** A unit the round sent on by its race that the recomputed candidates no longer list, as the record still names it. */
export function RecordedPickRow({
  state,
  roundIndex,
  name,
  fate,
}: {
  state: TournamentState;
  roundIndex: number;
  name: string;
  fate: RaceFate;
}) {
  const room = (state.assignments[roundIndex] ?? []).find((entry) => entry.name === name)?.room ?? null;
  return (
    <div className='flex items-center gap-2 text-[15px]'>
      <span className='w-4 shrink-0 font-bold text-muted'>–</span>
      <span className='min-w-0 flex-1'>
        <span className='wrap-break-word font-bold'>{unitDisplay(state, name).label}</span>
        <FateLine state={state} roundIndex={roundIndex} fate={fate} />
      </span>
      {room === null ? null : <span className='shrink-0 text-muted'>Room {roomLetter(room)}</span>}
    </div>
  );
}

/** The units the round sent on by its race that `candidates` no longer list, in the record form; nothing while the round is in play. */
export function RecordedPicks({
  state,
  roundIndex,
  candidates,
  fateOf,
}: {
  state: TournamentState;
  roundIndex: number;
  candidates: readonly string[];
  fateOf: ((name: string) => RaceFate) | null;
}) {
  if (!fateOf) return null;
  return pickedBeyond(state, roundIndex, new Set(candidates)).map((name) => (
    <RecordedPickRow key={name} state={state} roundIndex={roundIndex} name={name} fate={fateOf(name)} />
  ));
}
