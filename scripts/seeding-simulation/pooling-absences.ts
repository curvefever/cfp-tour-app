import { answerAbsence } from '../../src/domain/tournament/absence-answers';
import { zeroScoresInPlay } from '../../src/domain/tournament/absences';
import { markBack } from '../../src/domain/tournament/likely-absentees';
import { buildTeamMap } from '../../src/domain/tournament/roster';
import { removeRosterUnit } from '../../src/domain/tournament/unit-removal';
import type { TournamentState } from '../../src/domain/tournament/types';
import { scenarioSeed, seededRandom, shuffled } from './random';

/** Who is absent in a run, and the organiser's clicks about them, all through the engine's own paths. */

export interface AbsencePlan {
  /** Absent from round 1. */
  roundOne: Set<string>;
  /** Of those, present from round 2: marked back before it is drawn. */
  late: Set<string>;
  /** Of those, absent every round. */
  noShows: Set<string>;
}

/**
 * `rate` of the units, chosen at random whatever their strength, miss round 1; half of them (rounded down) come late.
 * The same units in every system of a run, and a lower rate's absentees are among a higher rate's.
 */
export function planAbsences(field: string, names: string[], rate: number, run: number): AbsencePlan {
  const random = seededRandom(scenarioSeed(`A1-absent-${field}`, 'any', 'matched', run));
  // The caller's order is a system's own seating: the pick starts from the roster's order, the same in every system.
  const roster = [...names].sort((first, second) => first.localeCompare(second, 'en', { numeric: true }));
  const chosen = shuffled(roster, random).slice(0, Math.round(rate * roster.length));
  const lateCount = Math.floor(chosen.length / 2);
  return {
    roundOne: new Set(chosen),
    late: new Set(chosen.slice(0, lateCount)),
    noShows: new Set(chosen.slice(lateCount)),
  };
}

/**
 * Answers every typed 0 of the round in play: "absent" for the units in `absent`, "played" for a unit that played and
 * scored 0 (counted).
 */
export function answerZeros(
  state: TournamentState,
  absent: ReadonlySet<string>,
): { state: TournamentState; playedZeros: number } {
  const questions = zeroScoresInPlay(state).flatMap((room) => room.questions);
  const keys = (wanted: boolean) =>
    questions.filter((question) => absent.has(question.unit) === wanted).map((question) => question.key);
  const played = keys(false);
  const answered = answerAbsence(answerAbsence(state, keys(true), 'absent'), played, 'played');
  return { state: answered, playedZeros: played.length };
}

/** The organiser marks each late arrival back (for a team, one of its members, which brings the team back). */
export function markLateBack(state: TournamentState, late: ReadonlySet<string>): TournamentState {
  const teams = buildTeamMap(state);
  return [...late].reduce((marked, unit) => {
    const member = teams[unit]?.members.find((slot) => slot !== null);
    return markBack(marked, member?.name ?? unit);
  }, state);
}

export function removeUnits(state: TournamentState, units: ReadonlySet<string>): TournamentState {
  return [...units].reduce(removeRosterUnit, state);
}
