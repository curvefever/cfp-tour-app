import { walkoverNames } from '../../src/domain/tournament/advancement';
import { lateJoinersOf } from '../../src/domain/tournament/late-joiners';
import { likelyAbsentees } from '../../src/domain/tournament/likely-absentees';
import { isAbsentBye } from '../../src/domain/tournament/room-results';
import type { TournamentState } from '../../src/domain/tournament/types';

/**
 * The walkover rule for the bye (D5; decided by the organiser on 2026-12-10, the chess Swiss rule: a unit that has had a
 * free point is skipped for the bye while a unit with none is eligible).
 *
 * Today (`pickBye`, `swiss-pairing.ts`): of the units of an odd field the bye can go to (the field without the likely
 * absentees paired apart), those with the fewest byes so far are kept, `state.poolingByeCounts` (every bye the unit was
 * given, one it took while likely absent included), and the lowest ranked of them takes it.
 *
 * The rule: the same pick on a different count, the unit's free wins so far:
 *   - a bye it was given and took part in (a bye taken while likely absent, `absentBye`, is no win: it earned nothing),
 *   - a walkover win: a room of two in which its opponent was absent (or removed) and it was present. A room in which
 *     both were absent is a win for neither: nobody was present.
 * Of the units with the fewest free wins the lowest ranked takes the bye. So a unit with a walkover win or a bye is
 * skipped while a unit with neither is eligible; when every eligible unit has some, the fewest goes first, a walkover
 * win and a bye counting alike.
 *
 * The scripts cannot change `src/`: `swissPair` reads `poolingByeCounts` of the state it is given, so the harness
 * gives it the free wins in their place for that one press (`freeWinCounts`) and writes the engine's own counts back
 * afterwards (`ownByeCounts`). Counted Swiss rounds and uncounted ones alike: a free win is a free win.
 */

/** Per unit, the free wins of every Swiss round through `through` (default: the one just played, `state.curRound`). */
export function freeWinCounts(
  state: TournamentState,
  through: number = state.curRound,
): Record<string, number> {
  const counts: Record<string, number> = {};
  const add = (name: string) => {
    counts[name] = (counts[name] ?? 0) + 1;
  };
  state.rounds.forEach((round, roundIndex) => {
    if (!round.isSwiss || roundIndex > through) return;
    for (const name of state.byes[roundIndex] ?? []) {
      if (!isAbsentBye(state, roundIndex, name)) add(name);
    }
    for (const name of walkoverNames(state, roundIndex, round).lone) add(name);
  });
  return counts;
}

/** The engine's own counts after a press: what they were, and a bye given in the round it drew. */
export function ownByeCounts(
  before: Record<string, number>,
  drawnByes: readonly string[],
): Record<string, number> {
  const counts = { ...before };
  for (const name of drawnByes) counts[name] = (counts[name] ?? 0) + 1;
  return counts;
}

/**
 * The units that took a walkover win and then a bye (a bye they were present for), per round order: the cost the rule
 * removes. Read from a finished state; `points` is what the later byes gave them.
 */
export function walkoverThenBye(state: TournamentState): Array<{ name: string; byeRounds: number[] }> {
  const walkovers = new Map<string, number>();
  const found = new Map<string, number[]>();
  state.rounds.forEach((round, roundIndex) => {
    if (!round.isSwiss || round.excludeFromStandings) return;
    for (const name of state.byes[roundIndex] ?? []) {
      if (isAbsentBye(state, roundIndex, name)) continue;
      if ((walkovers.get(name) ?? 0) > 0) found.set(name, [...(found.get(name) ?? []), roundIndex]);
    }
    for (const name of walkoverNames(state, roundIndex, round).lone) {
      walkovers.set(name, (walkovers.get(name) ?? 0) + 1);
    }
  });
  return [...found].map(([name, byeRounds]) => ({ name, byeRounds }));
}

/** The walkover rooms of a finished state: rooms of two with one unit present, in every Swiss round. */
export function walkoverRoomCount(state: TournamentState): number {
  return state.rounds.reduce(
    (total, round, roundIndex) =>
      total + (round.isSwiss ? walkoverNames(state, roundIndex, round).lone.size : 0),
    0,
  );
}

/**
 * The rule's breaches: rounds in which a unit that already had a free win was given a bye it was present for while a
 * unit the bye could go to had none. Eligible: seated in the round (a room or the bye), not a likely absentee (paired
 * apart, as `swissPair` does) and not a late joiner (it takes the bye only when nobody else is left).
 */
export function ruleBreaches(state: TournamentState): number {
  let breaches = 0;
  state.rounds.forEach((round, roundIndex) => {
    if (!round.isSwiss || roundIndex === 0) return;
    const before = freeWinCounts(state, roundIndex - 1);
    const left = new Set([...likelyAbsentees(state, roundIndex), ...lateJoinersOf(state, roundIndex - 1)]);
    const eligible = [...new Set((state.assignments[roundIndex] ?? []).map((entry) => entry.name))].filter(
      (name) => !left.has(name),
    );
    for (const taker of state.byes[roundIndex] ?? []) {
      if (isAbsentBye(state, roundIndex, taker) || (before[taker] ?? 0) === 0) continue;
      if (eligible.some((name) => (before[name] ?? 0) === 0)) breaches += 1;
    }
  });
  return breaches;
}
