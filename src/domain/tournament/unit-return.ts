import { bracketReached } from './after-exit';
import { markUnitPresent } from './confirmations';
import { getGameFormat } from './formats';
import { pointsByHandKey, pointsByHandOf } from './hand-points';
import { joinerGroup, restSeatsLeft } from './group-joiner';
import { unitNameInUse } from './member-swaps';
import { withHand } from './points-by-hand';
import {
  addReserveUnit,
  drawCannotTakeNewcomer,
  type BenchReason,
  type ReserveAddOptions,
  type ReserveAddResult,
} from './reserves';
import { listOf } from './removal-record';
import { findUnit, isTournamentTeam, withUnit } from './roster';
import { nextColumnStart, roundsInPlay } from './round-columns';
import { createTournamentRuntime, type TournamentRuntime } from './runtime';
import type { ReturnedUnit, TeamMember, TournamentState, TournamentTeam, WithdrawnUnit } from './types';

/**
 * A unit that left (a removal or a swap) comes back under its own name while the pooling phase is open (`reserveOpen`),
 * as a late joiner: it is drawn in at the next advance, and the rounds it missed count 0. Its earlier results are kept:
 * the past rounds hold its line-up and scores, and the standings read every unit on the roster. Its withdrawal moves to
 * `returnedUnits`, so every reader of `withdrawnUnits` keeps reading "left and not here" without a filter.
 */

/** The points of the round it left in that a removal took with the seat, as the reason beside them reads. */
export const KEPT_POINTS_REASON = 'Played before leaving';

/** Why a unit that left can't come back now. */
export type ReturnRefusal =
  /** Not a unit that left, or it is on the roster already. */
  | { reason: 'not-left' }
  /** The reserve window is closed: eliminations have started. */
  | { reason: 'closed' }
  /** The draw can't take a newcomer after the start (a group stage with no free match, a Custom bracket with no pooling phase). */
  | { reason: Exclude<BenchReason, 'group-stage'> }
  /** A group stage: its group has no resting member in any round left, so no match is free for it. */
  | { reason: 'group-no-rest' }
  /** A group stage: it left by a swap, and its replacement holds its group seat. */
  | { reason: 'group-replaced' }
  /** Its name, or the name of one of its members, is registered again. */
  | { reason: 'name-in-use'; name: string }
  /** A team stored without its unit (a swap recorded before the unit was kept): its slots are unknown. */
  | { reason: 'unit-unknown' };

export type ReturnResult =
  Exclude<ReserveAddResult, { status: 'benched' }> | { status: 'refused'; refusal: ReturnRefusal };

/** The unit's latest withdrawal, or undefined when it never left or is on a roster list now. */
function withdrawalToReverse(state: TournamentState, name: string): WithdrawnUnit | undefined {
  const entry = [...state.withdrawnUnits].reverse().find((unit) => unit.name === name);
  const onRoster =
    findUnit(state.players, name) !== undefined || findUnit(state.reserves, name) !== undefined;
  return onRoster ? undefined : entry;
}

/** What a stored team has lost to the database: nulls, so a vacant slot is missing or the list is shorter. */
function withAllSlots(team: TournamentTeam, teamSize: number): TournamentTeam {
  const slotOf = (slot: number): TeamMember | null =>
    (team.members as unknown as Record<number, TeamMember | null | undefined> | undefined)?.[slot] ?? null;
  return { ...team, members: Array.from({ length: teamSize }, (_, slot) => slotOf(slot)) };
}

/**
 * The unit as it left: a removal keeps it in its undo record, a swap on the withdrawal. A player of a tournament stored
 * before either is its name; a team stored without its unit is undefined.
 */
function unitAsItLeft(state: TournamentState, entry: WithdrawnUnit): string | TournamentTeam | undefined {
  const teamSize = getGameFormat(state.gameFormat)?.teamSize;
  const stored = entry.undo?.unit ?? entry.unit;
  if (stored === undefined) return teamSize ? undefined : entry.name;
  if (!isTournamentTeam(stored)) return stored;
  return teamSize ? withAllSlots(stored, teamSize) : undefined;
}

/**
 * Why the unit can't come back now, or null when it can: it did not leave (or is back on the roster), the reserve
 * window is closed, after the start the draw can't take a newcomer (the unit would be seated twice in past rounds, so
 * it isn't put on the bench either), a name of it is registered again, or a team was stored without its unit. In a
 * group stage the unit's own group needs a resting member in a round left, and a unit swapped out can't come back.
 */
export function returnRefusal(state: TournamentState, name: string): ReturnRefusal | null {
  const entry = withdrawalToReverse(state, name);
  if (!entry) return { reason: 'not-left' };
  if (!state.reserveOpen) return { reason: 'closed' };
  const unavailable = state.started ? drawCannotTakeNewcomer(state) : null;
  if (unavailable && unavailable !== 'group-stage') return { reason: unavailable };
  const groupRefusal = groupReturnRefusal(state, entry);
  if (groupRefusal) return groupRefusal;
  const unit = unitAsItLeft(state, entry);
  if (unit === undefined) return { reason: 'unit-unknown' };
  const taken = unitNameInUse(state, unit, entry.sharedNames);
  return taken === undefined ? null : { reason: 'name-in-use', name: taken };
}

/** The group a unit that left goes back to: its own, as the removal recorded it. Undefined for a unit that was in none (a reserve), which joins like a newcomer. */
function ownGroupOf(entry: WithdrawnUnit): number | undefined {
  return listOf(entry.undo?.inPlay?.groups)[0]?.group;
}

/** A group stage after the start: why this unit can't take a free match back, or null. */
function groupReturnRefusal(state: TournamentState, entry: WithdrawnUnit): ReturnRefusal | null {
  if (!state.started || state.cfg.poolingPhase !== 'group-stage') return null;
  if (entry.reason === 'swapped') return { reason: 'group-replaced' };
  const own = ownGroupOf(entry);
  const hasFreeMatch = own === undefined ? joinerGroup(state) !== null : restSeatsLeft(state, own).length > 0;
  return hasFreeMatch ? null : { reason: 'group-no-rest' };
}

/** The points the seat had earned in the round it left in, set by hand unless the organiser set a value for it already. */
function withKeptPoints(state: TournamentState, entry: WithdrawnUnit): TournamentState {
  const play = entry.undo?.inPlay;
  const roundIndex = play?.seat?.roundIndex;
  if (!play?.points || roundIndex === undefined) return state;
  if (pointsByHandOf(state, roundIndex, entry.name) !== null) return state;
  const afterExit = bracketReached(state);
  return withHand(state, pointsByHandKey(roundIndex), entry.name, {
    points: play.points,
    reason: KEPT_POINTS_REASON,
    ...(afterExit ? { afterExit } : {}),
  });
}

/**
 * The byes the unit held up to the round it left in (a removal strips a unit from every round's byes, and from the
 * line-up of the round in play): put back at their place, so the bye's points count again and the bye counts as one it
 * was given. The seat is the stored entry, so a bye taken while absent (`absentBye`) stays worth 0.
 */
function withByesBack(state: TournamentState, entry: WithdrawnUnit): TournamentState {
  const play = entry.undo?.inPlay;
  if (!play) return state;
  const seat = play.seat;
  const leftIn = seat?.roundIndex ?? play.curRound;
  const places = listOf(play.byes).filter((place) => place.round <= leftIn);
  const byes = state.byes.map((names, round) =>
    places
      .filter((place) => place.round === round && !names.includes(entry.name))
      .reduce(
        (kept, place) => [...kept.slice(0, place.index), entry.name, ...kept.slice(place.index)],
        names,
      ),
  );
  if (seat?.room !== null || seat === undefined) return { ...state, byes };
  const assignments = state.assignments.map((list, round) =>
    round === seat.roundIndex && !list.some((other) => other.name === entry.name)
      ? [...list.slice(0, seat.assignmentIndex), seat.entry, ...list.slice(seat.assignmentIndex)]
      : list,
  );
  return { ...state, byes, assignments };
}

/** The round the returned unit is drawn into: the one in play when it was seated there (no pooling phase), else the next. */
function roundDrawnInto(state: TournamentState, name: string): number {
  const seated = roundsInPlay(state).find((index) =>
    (state.assignments[index] ?? []).some((entry) => entry.name === name),
  );
  return seated ?? nextColumnStart(state);
}

function returnedRecord(entry: WithdrawnUnit, returnedRound: number): ReturnedUnit {
  return {
    name: entry.name,
    label: entry.label,
    reason: entry.reason,
    ...(entry.round === undefined ? {} : { round: entry.round }),
    returnedRound,
    ...(entry.replacedBy === undefined ? {} : { replacedBy: entry.replacedBy }),
    ...(entry.absentRound === undefined ? {} : { absentRound: entry.absentRound }),
  };
}

/**
 * Brings the unit that left back as a joiner, through `addReserveUnit`, so the confirm for rounds it missed
 * (`confirm-late-join`) and the `strict-room` refusal work as for any joiner. After the start the unit's withdrawal
 * moves to `returnedUnits`, the points its seat had earned in the round it left in are kept by hand, and the unit is
 * marked back and confirmed (the click on its "?" does the same; it would otherwise return as likely absent). Before
 * the start the unit just joins the roster, the draw is redone, and no record is written. A result other than `added`
 * leaves the state as it was.
 */
export function returnUnit(
  state: TournamentState,
  name: string,
  options: ReserveAddOptions = {},
  runtime: TournamentRuntime = createTournamentRuntime(),
): ReturnResult {
  const refusal = returnRefusal(state, name);
  const entry = withdrawalToReverse(state, name);
  const unit = entry && unitAsItLeft(state, entry);
  if (refusal || !entry || unit === undefined) {
    return { status: 'refused', refusal: refusal ?? { reason: 'not-left' } };
  }
  const prepared = withKeptPoints(
    withByesBack(
      {
        ...state,
        withdrawnUnits: state.withdrawnUnits.filter((withdrawn) => withdrawn !== entry),
        reserves: withUnit(state.reserves, unit),
      },
      entry,
    ),
    entry,
  );
  const intoGroup = state.started && state.cfg.poolingPhase === 'group-stage' ? ownGroupOf(entry) : undefined;
  const result = addReserveUnit(
    prepared,
    name,
    intoGroup === undefined ? options : { ...options, intoGroup },
    runtime,
  );
  if (result.status === 'benched') return { status: 'blocked', reason: result.reason };
  if (result.status !== 'added' || !state.started) return result;
  const record = returnedRecord(entry, roundDrawnInto(result.state, name));
  const recorded = { ...result.state, returnedUnits: [...result.state.returnedUnits, record] };
  return { status: 'added', state: markUnitPresent(recorded, name) };
}
