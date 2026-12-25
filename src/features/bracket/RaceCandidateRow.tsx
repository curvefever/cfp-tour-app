import type { ReactNode } from 'react';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomLetter } from '../../domain/tournament/room-letter';
import { pendingTieNames } from '../../domain/tournament/advancement';
import { raceOutlook, type RaceOutlook } from '../../domain/tournament/race-outlook';
import type { RaceFate } from '../../domain/tournament/race-record';
import { exitBandAtRank, otherwiseDestination, roundExitRule } from '../../domain/tournament/room-exits';
import { roomRowResult, type RowResult } from '../../domain/tournament/room-row-result';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { destinationLabel } from '../tournament/components/exit-text';
import { placeInRoom } from '../tournament/components/folded-round';
import { stripeTone } from '../tournament/components/result-row';
import { Stripe } from '../tournament/components/ResultStripe';
import { FateLine, fatesOf } from './RaceFate';

/**
 * One candidate of a race box (the lucky-loser race, the fair cut's race per room size, a best of a place): its number,
 * its name, its room and the cell the box's kind adds (a share, a pooling place). While the round is in play the
 * candidate has the stripe its row in the room has (`roomRowResult`, read from the same inputs) and a word after its
 * name: Through, Undecided, or Out (a beaten unit that plays on says where). Once the round is sent on, the record
 * line of what became of it (`RaceFate.tsx`) stands in their place.
 */

/** What the box reads once for all its candidates. */
export interface RaceView {
  /** What became of each candidate once the round is sent on; null while it is in play. */
  fateOf: ((name: string) => RaceFate) | null;
  outlook: Map<string, RaceOutlook>;
  pendingTies: Set<string>;
  labels: ReturnType<typeof bracketRoundLabels>;
}

export function raceViewOf(state: TournamentState, roundIndex: number): RaceView {
  return {
    fateOf: fatesOf(state, roundIndex),
    outlook: raceOutlook(state, roundIndex),
    pendingTies: pendingTieNames(state, roundIndex),
    labels: bracketRoundLabels(state),
  };
}

/** The candidate's stripe and word, from the same inputs as its row in its room. */
export function candidateStatus(
  state: TournamentState,
  roundIndex: number,
  race: RaceView,
  { name, room }: { name: string; room: number },
): { result: RowResult; word: string; open: boolean } {
  const outlook = race.outlook.get(name);
  const rule = roundExitRule(state, roundIndex);
  const bands = rule.kind === 'per-room' ? (rule.rooms[room - 1] ?? []) : [];
  const place = placeInRoom(state, roundIndex, room, name)?.place ?? null;
  const { result } = roomRowResult({
    rule,
    bands,
    rank: place ?? 1,
    lucky: false,
    outlook,
    pendingTie: race.pendingTies.has(name),
    roomComplete: place !== null,
    roundDecided: false,
  });
  const open = outlook !== 'through' && outlook !== 'beaten';
  if (outlook === 'through') return { result, word: 'Through', open };
  if (outlook !== 'beaten') return { result, word: 'Undecided', open };
  const band = place === null ? null : exitBandAtRank(bands, place);
  const rest =
    band?.kind === 'best-place' || band?.kind === 'lucky-chance'
      ? otherwiseDestination(band.otherwise)
      : null;
  return { result, word: rest === null ? 'Out' : `→ ${destinationLabel(rest, race.labels)}`, open };
}

export function RaceCandidateRow({
  state,
  roundIndex,
  race,
  number,
  name,
  room,
  spareCut = false,
  children,
}: {
  state: TournamentState;
  roundIndex: number;
  race: RaceView;
  number: number;
  name: string;
  room: number;
  /** The unit in line for a spare cut: tagged while its race is open. */
  spareCut?: boolean;
  /** The box's own cell after the room: a share, a pooling place. */
  children: ReactNode;
}) {
  const status = race.fateOf ? null : candidateStatus(state, roundIndex, race, { name, room });
  return (
    <div className='flex items-center gap-2 text-[15px]'>
      <span className='w-4 shrink-0 font-bold text-muted'>{number}</span>
      {status ? <Stripe compact tone={stripeTone(status.result) ?? 'dashed'} /> : null}
      <span className='min-w-0 flex-1'>
        <span className='wrap-break-word font-bold'>{unitDisplay(state, name).label}</span>
        {status ? <span className='ml-1.5 text-[13px] font-bold text-muted'>{status.word}</span> : null}
        {spareCut && (!status || status.open) ? (
          <span className='ml-1.5 text-[12px] font-bold text-cfp-green'>spare cut?</span>
        ) : null}
        {race.fateOf ? <FateLine state={state} roundIndex={roundIndex} fate={race.fateOf(name)} /> : null}
      </span>
      <span className='shrink-0 text-muted'>Room {roomLetter(room)}</span>
      {children}
    </div>
  );
}
