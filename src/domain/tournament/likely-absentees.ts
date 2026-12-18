/**
 * Likely absentees (`absenceVersion` 3, `tracksLikelyAbsentees`): the units the draws and the confirmation mark treat as
 * probably missing from the next round. A unit is one when it was **absent from the last round it was drawn into and
 * played**, and nobody has marked it back since. A unit that played counts as present, whatever it was before; a bye is
 * not a round played, so the unit's round before it counts. A team is absent when the absentee rules say so (every
 * member absent, or its one score absent) and is back as soon as any of its members is.
 *
 * Marking back is stored by player name (`state.backFromAbsence`: name -> the round index of the absence it answers),
 * so it follows a rename and a team's members, and a later absence (a later round index) never reads an old mark.
 */
import { absentInRoom, seatHasPlayed } from './absences';
import { declaredRoundOfUnit, partlyDeclared, withdrawDeclaration } from './declared-absences';
import { isRoundDone } from './round-columns';
import { pairsLikelyAbsentees, tracksLikelyAbsentees } from './rule-versions';
import { buildTeamMap } from './roster';
import { playersOfUnit, seatIn, unitsOfPlayer } from './unit-seat';
import type { TournamentState } from './types';

export { unitsOfPlayer };

/**
 * The units that took over an absent seat of the round at a swap: the absence is the swapped-out unit's, not theirs.
 * The swapped-out unit may have come back since (`returnedUnits`): the replacement keeps the seat and the absence is
 * still not its own.
 */
export function inheritedAbsences(
  state: Pick<TournamentState, 'withdrawnUnits' | 'returnedUnits'>,
  roundIndex: number,
): Set<string> {
  return new Set(
    [...state.withdrawnUnits, ...state.returnedUnits].flatMap((unit) =>
      unit.absentRound === roundIndex && unit.replacedBy !== undefined ? [unit.replacedBy] : [],
    ),
  );
}

/**
 * The round index of the unit's latest absence that nothing has followed: scanning back from the round before
 * `beforeRound`, the first round that holds the unit in a room and either has it absent (that round) or has it play (null).
 * A round it is seated in but has no score in yet is skipped, as is a bye. Null when no such round exists.
 *
 * A declaration (`declared-absences.ts`, every player of the unit declared) acts as an absence from its round on: the
 * scan stops at that round, and when no play or answered absence of a round from it on comes first, the declaration's
 * round is the latest absence. A declaration of a later round than `beforeRound` does not apply yet.
 */
export function latestAbsenceRound(
  state: TournamentState,
  unit: string,
  beforeRound: number = state.rounds.length,
): number | null {
  const declared = declaredRoundOfUnit(state, unit);
  const from = declared !== null && declared <= beforeRound ? declared : null;
  for (
    let roundIndex = Math.min(beforeRound, state.rounds.length) - 1;
    roundIndex >= (from ?? 0);
    roundIndex -= 1
  ) {
    const seat = seatIn(state, roundIndex, unit);
    if (!seat) continue;
    if (inheritedAbsences(state, roundIndex).has(unit)) continue;
    if (absentInRoom(state, roundIndex, seat.room).includes(unit)) return roundIndex;
    if (seatHasPlayed(state, roundIndex, seat.room, seat.position)) return null;
  }
  return from;
}

/** Whether one of the unit's players was marked back from the absence of round `absenceRound`. */
function isBackFrom(state: TournamentState, unit: string, absenceRound: number): boolean {
  return playersOfUnit(buildTeamMap(state), unit).some(
    (name) => state.backFromAbsence?.[name] === absenceRound,
  );
}

/**
 * Whether the unit is likely to be absent from the round `beforeRound` (default: any round that follows the rounds so
 * far): its latest absence is not answered by a back mark. Always false before `absenceVersion` 3.
 */
export function isLikelyAbsent(
  state: TournamentState,
  unit: string,
  beforeRound: number = state.rounds.length,
): boolean {
  if (!tracksLikelyAbsentees(state)) return false;
  const absenceRound = latestAbsenceRound(state, unit, beforeRound);
  return absenceRound !== null && !isBackFrom(state, unit, absenceRound);
}

/** The units of the rounds before `targetRoundIndex` that are likely absent from it. */
export function likelyAbsentees(state: TournamentState, targetRoundIndex: number): Set<string> {
  const likely = new Set<string>();
  if (!tracksLikelyAbsentees(state)) return likely;
  const seen = new Set<string>();
  for (let roundIndex = 0; roundIndex < targetRoundIndex; roundIndex += 1) {
    for (const entry of state.assignments[roundIndex] ?? []) {
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      if (isLikelyAbsent(state, entry.name, targetRoundIndex)) likely.add(entry.name);
    }
  }
  return likely;
}

/**
 * The units seated in a room of the round that are still expected missing from it, which the Bracket marks "ABS?": the
 * unit is likely absent for the round (`isLikelyAbsent`), has not played in it yet (an unanswered 0 is not a play) and is
 * not answered absent in it. With `room`, only that room's seats are looked at. Empty before `absenceVersion` 3.
 */
export function likelyAbsentInRound(state: TournamentState, roundIndex: number, room?: number): Set<string> {
  const marked = new Set<string>();
  if (!tracksLikelyAbsentees(state)) return marked;
  const seated: Record<number, number> = {};
  const absentByRoom: Record<number, string[]> = {};
  for (const entry of state.assignments[roundIndex] ?? []) {
    if (entry.room === null) continue;
    const position = (seated[entry.room] = (seated[entry.room] ?? -1) + 1);
    if (room !== undefined && entry.room !== room) continue;
    // The seat checks are cheap; `isLikelyAbsent` scans the earlier rounds, so it comes last.
    if (seatHasPlayed(state, roundIndex, entry.room, position)) continue;
    const absent = (absentByRoom[entry.room] ??= absentInRoom(state, roundIndex, entry.room));
    if (absent.includes(entry.name)) continue;
    if (isLikelyAbsent(state, entry.name, roundIndex)) marked.add(entry.name);
  }
  return marked;
}

/** The rounds not sent on where the unit holds a bye taken while likely absent (`absentBye`). */
function openAbsentByeRounds(state: TournamentState, unit: string): number[] {
  return state.assignments.flatMap((assignments, roundIndex) =>
    !isRoundDone(state, roundIndex) &&
    assignments.some((entry) => entry.name === unit && entry.room === null && entry.absentBye === true)
      ? [roundIndex]
      : [],
  );
}

/** Whether a unit of the player holds a bye taken while likely absent, in a round not sent on. */
export function holdsAbsentBye(state: TournamentState, playerName: string): boolean {
  return unitsOfPlayer(state, playerName).some((unit) => openAbsentByeRounds(state, unit).length > 0);
}

/** The state with the unit's `absentBye` flags taken away in the rounds not sent on: the bye is a normal bye. */
function withoutAbsentBye(state: TournamentState, unit: string): TournamentState {
  const rounds = openAbsentByeRounds(state, unit);
  if (rounds.length === 0) return state;
  return {
    ...state,
    assignments: state.assignments.map((assignments, roundIndex) =>
      rounds.includes(roundIndex)
        ? assignments.map((entry) => {
            if (entry.name !== unit || entry.room !== null) return entry;
            const { absentBye: _flag, ...normal } = entry;
            return normal;
          })
        : assignments,
    ),
  };
}

/**
 * Marks a player back from the absence of its unit's latest round (a team is back once any member is). The same state
 * comes back when the unit is not likely absent, so there is nothing to answer. A bye the unit took while likely absent
 * in a round not sent on becomes a normal bye (`absentBye` is deleted); after the round is sent on nothing changes.
 * The player's declaration (`declared-absences.ts`) is deleted first: when it was the unit's latest absence, nothing
 * is written to `backFromAbsence`; an absence the unit has besides it (a real one) is answered as usual.
 */
export function markBack(state: TournamentState, playerName: string): TournamentState {
  if (!tracksLikelyAbsentees(state)) return state;
  const withdrawn = withdrawDeclaration(state, playerName);
  for (const unit of unitsOfPlayer(withdrawn, playerName)) {
    const absenceRound = latestAbsenceRound(withdrawn, unit);
    if (absenceRound === null || isBackFrom(withdrawn, unit, absenceRound)) continue;
    const marked = {
      ...withdrawn,
      backFromAbsence: { ...withdrawn.backFromAbsence, [playerName]: absenceRound },
    };
    return withoutAbsentBye(marked, unit);
  }
  return withdrawn === state
    ? state
    : unitsOfPlayer(withdrawn, playerName).reduce(withoutAbsentBye, withdrawn);
}

/**
 * The state with `absentBye` back on the unit's bye in each round not sent on where the unit is likely absent again: a
 * likely absentee only holds a bye by the pairing rule (`absenceVersion` 4), so the flag is derivable, nothing is stored for it.
 */
function withAbsentBye(state: TournamentState, unit: string): TournamentState {
  if (!pairsLikelyAbsentees(state)) return state;
  return {
    ...state,
    assignments: state.assignments.map((assignments, roundIndex) =>
      !isRoundDone(state, roundIndex) &&
      assignments.some((entry) => entry.name === unit && entry.room === null && !entry.absentBye) &&
      isLikelyAbsent(state, unit, roundIndex)
        ? assignments.map((entry) =>
            entry.name === unit && entry.room === null ? { ...entry, absentBye: true as const } : entry,
          )
        : assignments,
    ),
  };
}

/**
 * The state with each bye the unit holds in a round not sent on flagged `absentBye` exactly when the unit is likely absent
 * from that round (`absenceVersion` 4 pairs likely absentees): after a past room's correction changed who was absent.
 * Byes of rounds sent on never change; nothing is drawn again.
 */
export function withAbsentByeFollowing(state: TournamentState, unit: string): TournamentState {
  if (!pairsLikelyAbsentees(state)) return state;
  const assignments = state.assignments.map((round, roundIndex) => {
    const bye = round.find((entry) => entry.name === unit && entry.room === null);
    if (!bye || isRoundDone(state, roundIndex)) return round;
    const absent = isLikelyAbsent(state, unit, roundIndex);
    if (absent === Boolean(bye.absentBye)) return round;
    return round.map((entry) => {
      if (entry !== bye) return entry;
      const { absentBye: _flag, ...normal } = entry;
      return absent ? { ...normal, absentBye: true as const } : normal;
    });
  });
  return assignments.every((round, index) => round === state.assignments[index])
    ? state
    : { ...state, assignments };
}

/**
 * Takes a player's back mark away (the organiser's undo); the same state comes back when it has none. A bye the unit
 * holds in a round not sent on, which it is likely absent for again, is an absent bye again (no points).
 */
export function unmarkBack(state: TournamentState, playerName: string): TournamentState {
  if (state.backFromAbsence?.[playerName] === undefined) return state;
  const { [playerName]: _removed, ...rest } = state.backFromAbsence;
  const unmarked = { ...state, backFromAbsence: rest };
  return unitsOfPlayer(unmarked, playerName).reduce(withAbsentBye, unmarked);
}

/** A rename keeps the person, so their back mark follows the new spelling. */
export function moveBackMark(state: TournamentState, oldName: string, newName: string): TournamentState {
  const round = state.backFromAbsence?.[oldName];
  if (round === undefined) return state;
  const { [oldName]: _removed, ...rest } = state.backFromAbsence;
  return { ...state, backFromAbsence: { ...rest, [newName]: round } };
}

export interface AbsenceMarks {
  /** Players likely absent since the round (the index): their toggle reads "?" and nothing confirms them. */
  absent: Map<string, number>;
  /** Players marked back from the absence of the round (the index): their toggle reads ✓. */
  back: Map<string, number>;
  /** Players declared absent while their team as a whole is not (some of its players declared): their toggle reads "?", the team is present. */
  declared: Map<string, number>;
}

/**
 * The confirmation marks the absences give every player, worked out once for a panel: a unit's players are absent
 * while the unit is likely absent, and the ones marked back from its latest absence are back (the others of a team
 * with a member back are neither). Empty before `absenceVersion` 3.
 */
export function absenceMarks(state: TournamentState): AbsenceMarks {
  const marks: AbsenceMarks = { absent: new Map(), back: new Map(), declared: new Map() };
  if (!tracksLikelyAbsentees(state)) return marks;
  const teams = buildTeamMap(state);
  const seen = new Set<string>();
  for (const round of state.assignments) {
    for (const { name } of round) {
      if (seen.has(name)) continue;
      seen.add(name);
      const absenceRound = latestAbsenceRound(state, name);
      if (absenceRound === null) {
        for (const [player, round] of partlyDeclared(state, name)) marks.declared.set(player, round);
        continue;
      }
      const players = playersOfUnit(teams, name);
      const back = players.filter((player) => state.backFromAbsence?.[player] === absenceRound);
      for (const player of back) marks.back.set(player, absenceRound);
      if (back.length === 0) for (const player of players) marks.absent.set(player, absenceRound);
    }
  }
  return marks;
}
