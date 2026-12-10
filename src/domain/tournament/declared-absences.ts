/**
 * Declared absences (`absenceVersion` 3, `tracksLikelyAbsentees`): the organiser marks a player, or a team's every
 * player, absent from the next round from the Players / Rankings tab, before any score of 0 says so. A declaration is
 * `state.declaredAbsent`: player name -> the round index it starts from (`declarationRound`). It acts like an absence
 * of that round in `latestAbsenceRound`, so the draws pair and place the unit as a likely absentee until it is marked
 * back (the declaration is deleted) or plays. Nothing is written into the round in play, and no score changes.
 *
 * A team is declared absent only when every one of its players has a declaration that still stands: a team with some
 * of its players declared is present, in the draws and in the schedule, and only those players' toggles read "?".
 * A declaration no longer stands once the unit played in a round from the declaration's round on.
 */
import { seatHasPlayed } from './absences';
import { buildTeamMap } from './roster';
import { tracksLikelyAbsentees } from './rule-versions';
import { playersOfUnit, seatIn, unitsOfPlayer } from './unit-seat';
import type { TournamentState } from './types';

/** Whether declaring is possible: after Confirm & Start, in a tournament that tracks likely absentees. */
export function canDeclare(state: TournamentState): boolean {
  return state.started && tracksLikelyAbsentees(state);
}

/** Whether the unit played (a score of play in its seat) in a round from `fromRound` on. */
function unitPlayedSince(state: TournamentState, unit: string, fromRound: number): boolean {
  for (let roundIndex = fromRound; roundIndex < state.rounds.length; roundIndex += 1) {
    const seat = seatIn(state, roundIndex, unit);
    if (seat && seatHasPlayed(state, roundIndex, seat.room, seat.position)) return true;
  }
  return false;
}

/** The round a player's declaration starts from while it still stands for the unit, else null. */
function standingDeclaration(state: TournamentState, unit: string, player: string): number | null {
  const round = state.declaredAbsent?.[player];
  return round === undefined || unitPlayedSince(state, unit, round) ? null : round;
}

const hasDeclarations = (state: TournamentState): boolean =>
  Object.keys(state.declaredAbsent ?? {}).length > 0;

/** The round the unit's declaration starts from: every one of its players declared (the latest of their rounds), else null. */
export function declaredRoundOfUnit(state: TournamentState, unit: string): number | null {
  if (!hasDeclarations(state)) return null;
  const players = playersOfUnit(buildTeamMap(state), unit);
  const rounds = players.map((player) => standingDeclaration(state, unit, player));
  if (players.length === 0 || rounds.some((round) => round === null)) return null;
  return Math.max(...(rounds as number[]));
}

/** The players of a unit that are declared while the unit as a whole is not: a team with only some players declared. */
export function partlyDeclared(state: TournamentState, unit: string): Map<string, number> {
  const declared = new Map<string, number>();
  if (!hasDeclarations(state)) return declared;
  const players = playersOfUnit(buildTeamMap(state), unit);
  for (const player of players) {
    const round = standingDeclaration(state, unit, player);
    if (round !== null) declared.set(player, round);
  }
  return declared.size === players.length ? new Map() : declared;
}

/**
 * The round a declaration made now starts from: the round in play when the unit has not played in it (it is not seated,
 * or its seat has no score of play), else the next round.
 */
export function declarationRound(state: TournamentState, unit: string): number {
  const roundIndex = state.curRound;
  const seat = seatIn(state, roundIndex, unit);
  return seat && seatHasPlayed(state, roundIndex, seat.room, seat.position) ? roundIndex + 1 : roundIndex;
}

/** The state without the declarations of `players` that no longer stand for `unit`, and without their back marks of `round` (a back mark must not answer the new declaration). */
function withoutOutdated(state: TournamentState, unit: string, players: string[], round: number) {
  const declared = Object.fromEntries(
    Object.entries(state.declaredAbsent ?? {}).filter(
      ([player]) => !players.includes(player) || standingDeclaration(state, unit, player) !== null,
    ),
  );
  const back = Object.fromEntries(
    Object.entries(state.backFromAbsence ?? {}).filter(
      ([player, backRound]) => !players.includes(player) || backRound !== round,
    ),
  );
  return { ...state, declaredAbsent: declared, backFromAbsence: back };
}

/** Declares the players of a unit absent from the next round (each from the same round); the same state when nothing can be declared. */
function declareUnit(state: TournamentState, unit: string, names: string[]): TournamentState {
  if (!canDeclare(state) || names.length === 0) return state;
  const round = declarationRound(state, unit);
  const cleaned = withoutOutdated(state, unit, playersOfUnit(buildTeamMap(state), unit), round);
  return {
    ...cleaned,
    declaredAbsent: { ...cleaned.declaredAbsent, ...Object.fromEntries(names.map((name) => [name, round])) },
  };
}

/** Declares one player absent from the next round. A team stays present until every one of its players is declared. */
export function declareAbsent(state: TournamentState, playerName: string): TournamentState {
  const [unit] = unitsOfPlayer(state, playerName);
  return unit === undefined ? state : declareUnit(state, unit, [playerName]);
}

/** Declares every player of a team absent from the next round. */
export function declareTeamAbsent(state: TournamentState, teamId: string): TournamentState {
  return declareUnit(state, teamId, playersOfUnit(buildTeamMap(state), teamId));
}

/** Takes a player's declaration away; the same state comes back when it has none. */
export function withdrawDeclaration(state: TournamentState, playerName: string): TournamentState {
  if (state.declaredAbsent?.[playerName] === undefined) return state;
  const { [playerName]: _removed, ...rest } = state.declaredAbsent;
  return { ...state, declaredAbsent: rest };
}

/** A rename keeps the person, so their declaration follows the new spelling. */
export function moveDeclaration(state: TournamentState, oldName: string, newName: string): TournamentState {
  const round = state.declaredAbsent?.[oldName];
  if (round === undefined) return state;
  const { [oldName]: _removed, ...rest } = state.declaredAbsent;
  return { ...state, declaredAbsent: { ...rest, [newName]: round } };
}
