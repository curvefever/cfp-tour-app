import type { ReactNode } from 'react';
import {
  type ProjectedSlotLabel,
  bracketRoundLabels,
  projectedSlotLabelText,
} from '../../domain/tournament/bracket';
import type { ExpectedRound } from '../../domain/tournament/expected-draw';
import { roundExitRule } from '../../domain/tournament/room-exits';
import { unitDisplay } from '../../domain/tournament/roster';
import type { RoundAssignment, TournamentRound, TournamentState } from '../../domain/tournament/types';
import { cn } from '../../components/ui';
import { ResultStripe } from '../tournament/components/ResultStripe';
import { bracketRowBase, rowSurfaceClasses } from '../tournament/components/result-row';
import { ByeCard } from './ByeCard';
import { RoomFrame } from './RoomCard';
import { type ExitLine, poolingExitLines, roomExitLines } from '../tournament/components/exit-lines';
import { roundMatchTag } from '../tournament/components/match-format-tag';
import { namesItsRooms, roomTitle } from '../tournament/components/room-title';

/** One slot of a room that is not drawn yet: an empty dashed stripe, and what will fill it (or the unit already known). */
function SlotRow({ index, known, label }: { index: number; known: boolean; label: string }) {
  return (
    <div className={cn(bracketRowBase, 'flex min-h-8 items-center gap-2', rowSurfaceClasses(index, false))}>
      <span className='w-4.5 shrink-0' />
      {/* The stripe grows with the text (18 px beside one 20 px line), not with the row's minimum height. */}
      <span className='flex min-w-0 flex-1 items-center gap-2'>
        <ResultStripe className='my-px' compact result='undecided' stretch />
        <span
          className={cn(
            'min-w-0 wrap-break-word',
            known ? 'text-[15px] font-semibold' : 'text-sm text-muted',
          )}
        >
          {label}
        </span>
      </span>
    </div>
  );
}

/** A room of a round that is not played yet: a lighter header, then one row per slot. */
function FutureRoom({
  children,
  lines,
  matchTag,
  round,
  roomIndex,
}: {
  children: ReactNode;
  lines: ExitLine[];
  matchTag?: string;
  round: TournamentRound;
  roomIndex: number;
}) {
  return (
    <RoomFrame
      future
      lines={lines}
      matchTag={matchTag}
      title={namesItsRooms(round) ? roomTitle(round, roomIndex) : null}
    >
      {children}
    </RoomFrame>
  );
}

/** Splits a line-up into the units of each room (1-based room number) and the units sitting the round out. */
function unitsByRoom(lineUp: RoundAssignment[], byes: string[] = []) {
  const byRoom = new Map<number, string[]>();
  const sittingOut = [...byes];
  for (const entry of lineUp) {
    if (entry.room === null) {
      if (!sittingOut.includes(entry.name)) sittingOut.push(entry.name);
    } else {
      byRoom.set(entry.room, [...(byRoom.get(entry.room) ?? []), entry.name]);
    }
  }
  return { byRoom, byes: sittingOut };
}

export function PlaceholderRound({
  round: plannedRound,
  roundIndex,
  state,
  projected,
  labels,
  expected = null,
}: {
  round: TournamentRound;
  roundIndex: number;
  state: TournamentState;
  projected: ProjectedSlotLabel[][] | null;
  labels: ReturnType<typeof bracketRoundLabels>;
  /** The draw Next Round would make from the results so far: shown as known units in its rooms. */
  expected?: ExpectedRound | null;
}) {
  // The expected draw can be shaped differently from the plan (a round re-fitted to the units arriving).
  const round = expected ? { ...plannedRound, rooms: expected.rooms } : plannedRound;
  if (!round.rooms.length) return <div className='text-sm text-muted'>Not yet seeded</div>;
  const rule = roundExitRule(state, roundIndex);
  // Where the places of a room go: its bands for a bracket round, what a place earns for a pooling round.
  const linesOf = (roomIndex: number) =>
    rule.kind === 'per-room'
      ? roomExitLines(rule.rooms[roomIndex] ?? [], labels)
      : poolingExitLines(state, roundIndex, round.rooms[roomIndex]);
  const knownRow = (name: string, index: number) => (
    <SlotRow index={index} key={name} known label={unitDisplay(state, name).label} />
  );
  const knownLineUp = expected
    ? { lineUp: expected.assignments, byes: expected.byes }
    : round.fixedRoomAssignments
      ? { lineUp: round.fixedRoomAssignments, byes: [] }
      : null;
  if (knownLineUp) {
    // The real room assignment is already decided (a pre-published fixed draw, see fixed-draws.ts and
    // docs/seeding.md) or fully determined by the results (the expected draw), so show it directly
    // instead of a projected/TBD placeholder.
    const { byRoom, byes } = unitsByRoom(knownLineUp.lineUp, knownLineUp.byes);
    return (
      <>
        {round.rooms.map((_, roomIndex) => (
          <FutureRoom
            key={roomIndex}
            lines={linesOf(roomIndex)}
            matchTag={roundMatchTag(state, roundIndex)}
            round={round}
            roomIndex={roomIndex}
          >
            {(byRoom.get(roomIndex + 1) ?? []).map(knownRow)}
          </FutureRoom>
        ))}
        {byes.map((name) => (
          <ByeCard key={name} name={unitDisplay(state, name).label} />
        ))}
      </>
    );
  }
  if (round.isGroupStage && round.matches) {
    return (
      <>
        {(round.matches ?? []).map((match, roomIndex) => (
          <FutureRoom
            key={roomIndex}
            lines={linesOf(roomIndex)}
            matchTag={roundMatchTag(state, roundIndex)}
            round={round}
            roomIndex={roomIndex}
          >
            {match.pair.map(knownRow)}
          </FutureRoom>
        ))}
        {(round.groupByes ?? []).map((name) => (
          <ByeCard key={name} name={unitDisplay(state, name).label} />
        ))}
      </>
    );
  }
  return (
    <>
      {round.rooms.map((slots, roomIndex) => {
        const roomLabels = projected?.[roomIndex] ?? null;
        return (
          <FutureRoom
            key={roomIndex}
            lines={linesOf(roomIndex)}
            matchTag={roundMatchTag(state, roundIndex)}
            round={round}
            roomIndex={roomIndex}
          >
            {Array.from({ length: slots }, (_, slot) => (
              <SlotRow
                index={slot}
                key={slot}
                known={false}
                label={roomLabels?.[slot] ? projectedSlotLabelText(roomLabels[slot]) : '—'}
              />
            ))}
          </FutureRoom>
        );
      })}
      {round.pairingTBD ? <div className='text-[0.68rem] text-muted'>Pairings determined live</div> : null}
    </>
  );
}
