import { withoutAbsenceAnswer } from './absences';
import { getAllColumnTies, isTieResolved } from './advancement';
import { MAX_ANONYMOUS_FINALISTS, withFinalistAliasesForLineup } from './anonymous-finalists';
import { isPlainFinalFullyScored, progressGrandFinalRace } from './finals';
import { getGameFormat } from './formats';
import { isMatchRound } from './match-format';
import { isPoolingRound } from './pooling';
import { detectTieBreaks, invalidateStaleTieResolutions } from './room-ties';
import {
  getFinalUnitScore,
  heldTieDecision,
  sameTieDecision,
  type TieDecision,
  tieDecisionList,
} from './scoring';
import type { TournamentState } from './types';

/** What the organiser enters while a round is played: a room or Final score, the anonymous Final's games and the picks on a tie. */

// Scores must be non-negative integers. Rejects (rather than truncates)
// decimals so "5.7" doesn't silently become "5", and rejects negatives --
// 0 is a real, complete score. Number(), not parseInt, so a fractional
// part is actually detected instead of silently dropped by truncation.
function isValidNonNegativeInteger(value: string): boolean {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric >= 0;
}

export function setRoundScore(
  state: TournamentState,
  key: string,
  value: string | number | null,
  roundIndex: number,
  room: number,
): TournamentState {
  const raw = value === '' || value === null ? null : String(value);
  const parsed = raw !== null && isValidNonNegativeInteger(raw) ? Number.parseInt(raw, 10) : null;
  let next = {
    ...state,
    scores: { ...state.scores, [key]: parsed },
    // A corrected 0 is asked again, and a score above 0 is no absence.
    ...(state.scores[key] === parsed ? {} : { absences: withoutAbsenceAnswer(state.absences, key) }),
  };
  next = invalidateStaleTieResolutions(next, roundIndex, room);
  return next;
}

export function setFinalScore(
  state: TournamentState,
  key: string,
  value: string | number | null,
): TournamentState {
  const raw = value === '' || value === null ? null : String(value);
  const parsed = raw !== null && isValidNonNegativeInteger(raw) ? Number.parseInt(raw, 10) : '';
  const updated: TournamentState = {
    ...state,
    finalScores: { ...state.finalScores, [key]: parsed },
  };
  return progressGrandFinalRace(updated).state;
}

// Anonymous Finals matches (v1, individual formats only -- a team-format
// alias would need its own fabricated TournamentTeam/member list, since
// getFinalUnitScore's team branch reads real roster data via buildTeamMap()
// that an alias never has; out of scope, guarded below rather than half-built).

function findFinalRoundIndex(state: TournamentState): number {
  return state.rounds.findIndex((round) => round.isFinal);
}

export function flagFinalGameAnonymous(state: TournamentState, gameNumber: number): TournamentState {
  if (getGameFormat(state.gameFormat)?.teamSize) return state;
  const roundIndex = findFinalRoundIndex(state);
  const round = state.rounds[roundIndex];
  // Grand-final race progression (progressGrandFinalRace) decides whether to
  // open the next game by reading the two real finalists' own keys directly
  // -- an anonymous game's score living under its alias instead would stall
  // the race forever. Out of scope for v1, not a half-built workaround.
  // A Best-of or WINS Final reads its games' scores the same way, by the finalists' real keys.
  if (!round || round.bracket === 'grand-final' || isMatchRound(round)) return state;
  const numGames = round.numGames ?? 0;
  if (!Number.isInteger(gameNumber) || gameNumber < 1 || gameNumber > numGames) return state;
  if (round.anonymousGames?.includes(gameNumber)) return state;
  const assignments = state.assignments[roundIndex] ?? [];
  const alreadyScored = assignments.some(
    (assignment) => getFinalUnitScore(state, assignment.name, gameNumber, null) !== null,
  );
  if (alreadyScored) return state;

  if (assignments.length === 0 || assignments.length > MAX_ANONYMOUS_FINALISTS) return state;

  const rounds = state.rounds.map((entry, index) =>
    index === roundIndex
      ? { ...entry, anonymousGames: [...(entry.anonymousGames ?? []), gameNumber] }
      : entry,
  );
  return withFinalistAliasesForLineup({ ...state, rounds });
}

export function unflagFinalGameAnonymous(state: TournamentState, gameNumber: number): TournamentState {
  const roundIndex = findFinalRoundIndex(state);
  const round = state.rounds[roundIndex];
  if (!round?.anonymousGames?.includes(gameNumber)) return state;
  const alreadyScored = state.anonymousFinalists.some(
    (finalist) => getFinalUnitScore(state, finalist.alias, gameNumber, null) !== null,
  );
  if (alreadyScored) return state;
  const rounds = state.rounds.map((entry, index) =>
    index === roundIndex
      ? { ...entry, anonymousGames: (entry.anonymousGames ?? []).filter((game) => game !== gameNumber) }
      : entry,
  );
  return { ...state, rounds };
}

export function connectAnonymousFinalist(state: TournamentState, alias: string): TournamentState {
  const roundIndex = findFinalRoundIndex(state);
  const round = state.rounds[roundIndex];
  if (!round || !isPlainFinalFullyScored(state, roundIndex, round)) return state;
  const finalist = state.anonymousFinalists.find((entry) => entry.alias === alias);
  if (!finalist || finalist.connected) return state;
  const anonymousGames = round.anonymousGames ?? [];
  const finalScores = { ...state.finalScores };
  for (const gameNumber of anonymousGames) {
    const anonKey = `game${gameNumber}-${alias}`;
    const realKey = `game${gameNumber}-${finalist.realKey}`;
    if (finalScores[realKey] == null || finalScores[realKey] === '') {
      finalScores[realKey] = finalScores[anonKey] ?? null;
    }
  }
  const anonymousFinalists = state.anonymousFinalists.map((entry) =>
    entry.alias === alias ? { ...entry, connected: true } : entry,
  );
  return { ...state, finalScores, anonymousFinalists };
}

export function resolveTournamentTie(state: TournamentState, key: string, name: string): TournamentState {
  // A stored decision that no longer holds for the tie is replaced, not added to. A tie of a past pooling room (the
  // ✎ box) is not among the rounds in play: its own tie is found as `shareTiedPoints` finds it.
  const tie = getAllColumnTies(state)[key] ?? poolingRoomTie(state, key);
  const { ranked, shared } = tie ? heldTieDecision(state, key, tie) : { ranked: [], shared: [] };
  if (shared.length > 0) return state;
  const picks = ranked.includes(name) ? ranked : [...ranked, name];
  // With no such tie there are no tied units to record.
  const list = tie ? tieDecisionList({ ranked: picks, shared: [] }, tie) : picks;
  return {
    ...state,
    tieResolutions: { ...state.tieResolutions, [key]: list },
  };
}

/**
 * Takes a tie's decision back, whole: every pick and the shared place go, so the tie is asked again. Only a tie of the
 * rounds in play that holds a decision; any other key leaves the state as it is.
 */
export function takeBackTieDecision(state: TournamentState, key: string): TournamentState {
  const tie = getAllColumnTies(state)[key];
  if (!tie) return state;
  const { ranked, shared } = heldTieDecision(state, key, tie);
  if (ranked.length === 0 && shared.length === 0) return state;
  return withoutTieDecision(state, key);
}

function withoutTieDecision(state: TournamentState, key: string): TournamentState {
  return {
    ...state,
    tieResolutions: Object.fromEntries(Object.entries(state.tieResolutions).filter(([name]) => name !== key)),
  };
}

/** The room tie behind a tie key (`r{round}-rm{room}-s{score}`) when it is a current tie of a pooling round. */
function poolingRoomTie(state: TournamentState, key: string) {
  const roundIndex = Number(/^r(\d+)-rm\d+-s/u.exec(key)?.[1]);
  const round = state.rounds[roundIndex];
  if (!round || !isPoolingRound(round)) return null;
  return detectTieBreaks(roundIndex, round, state)[key] ?? null;
}

/**
 * Share the points of the places a room tie still covers: `names` must be exactly the tied units not yet ranked
 * (two or more). Stored as the ranked picks, the shared mark, the sharing units, then the units tied
 * (`tieDecisionList`). Pooling rounds only.
 */
export function shareTiedPoints(state: TournamentState, key: string, names: string[]): TournamentState {
  const tie = poolingRoomTie(state, key);
  if (!tie || isTieResolved(key, tie, state)) return state;
  const { ranked } = heldTieDecision(state, key, tie);
  const unranked = tie.players.map((player) => player.name).filter((name) => !ranked.includes(name));
  const exact = names.length === unranked.length && unranked.every((name) => names.includes(name));
  if (names.length < 2 || !exact) return state;
  const list = tieDecisionList({ ranked, shared: names }, tie);
  return {
    ...state,
    tieResolutions: { ...state.tieResolutions, [key]: list },
  };
}

/**
 * Makes `decision` the whole decision of a pooling room's tie, in place of the stored one; an empty one asks the tie
 * again. A decision equal to the stored one, or a key that is no tie of a pooling room, leaves the state as it is.
 */
export function setRoomTieDecision(
  state: TournamentState,
  key: string,
  { ranked, shared }: TieDecision,
): TournamentState {
  const tie = poolingRoomTie(state, key);
  if (!tie || sameTieDecision(tie, heldTieDecision(state, key, tie), { ranked, shared })) return state;
  const picked = ranked.reduce(
    (current, name) => resolveTournamentTie(current, key, name),
    withoutTieDecision(state, key),
  );
  return shared.length > 0 ? shareTiedPoints(picked, key, shared) : picked;
}
