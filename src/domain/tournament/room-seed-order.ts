import {
  buildAdvancementTiers,
  computeGroupStandings,
  computeQualificationStandings,
  orderedGroupExit,
  orderedQualificationTable,
  rankStandings,
} from './advancement';
import { isStandingsCutoffRound } from './cutoff-rounds';
import { lateJoinersOf } from './late-joiners';
import type { TournamentStanding, TournamentState } from './types';

/**
 * The order a room's rows are listed in before its scores are in: best seed first (`docs/views.md`, "Room cards").
 * Display only: the draws, the stored seats and the score keys are untouched.
 */

/** A unit's value on one key, lower first and compared entry by entry; undefined when the unit lacks the key. */
type SeedKey = (name: string) => readonly number[] | undefined;

/**
 * The names of one room (or the Final's units) of a round, best seed first, by these keys in turn: a pick last, the stored seed,
 * the table going into the round, the bracket side, the last result. A key that some of the units lack is skipped for
 * them all; units level on every key keep the order they are given in (their seats).
 */
export function seedOrder(state: TournamentState, roundIndex: number, names: readonly string[]): string[] {
  const sources = new Map(names.map((name) => [name, sourceRoundOf(state, roundIndex, name)]));
  const keys = [
    pickKey(state, roundIndex),
    storedSeedKey(state, roundIndex),
    tableKey(state, roundIndex),
    bracketSideKey(state, roundIndex, sources),
    lastResultKey(state, sources),
  ].filter((key) => names.every((name) => key(name) !== undefined));
  return names
    .map((name, seat) => ({ name, seat, values: keys.map((key) => key(name) ?? []) }))
    .sort((first, second) => compareValues(first.values, second.values) || first.seat - second.seat)
    .map(({ name }) => name);
}

function compareValues(
  first: ReadonlyArray<readonly number[]>,
  second: ReadonlyArray<readonly number[]>,
): number {
  const flatFirst = first.flat();
  const flatSecond = second.flat();
  for (const [index, value] of flatFirst.entries()) {
    const difference = value - (flatSecond[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

const NO_KEY: SeedKey = () => undefined;

/**
 * Key 1: whether the unit is a pick. A unit a BEST line sent on (`pick`, `bestPickSeedVersion` 1) comes after every unit that
 * came by its room's line, the picks among themselves by their rank in the race. Every unit has this key, so a room with a
 * unit that has no stored seed still lists its picks last. Without the mark no unit has a pick and the key is level.
 */
function pickKey(state: TournamentState, roundIndex: number): SeedKey {
  const picks = new Map(
    (state.assignments[roundIndex] ?? []).flatMap((entry) =>
      entry.pick === undefined ? [] : [[entry.name, entry.pick] as const],
    ),
  );
  return (name) => {
    const pick = picks.get(name);
    return pick === undefined ? [0, 0] : [1, pick];
  };
}

/** Key 2: the seed a Custom bracket round stored on the unit's assignment. */
function storedSeedKey(state: TournamentState, roundIndex: number): SeedKey {
  const seeds = new Map(
    (state.assignments[roundIndex] ?? []).flatMap((entry) =>
      entry.seed === undefined ? [] : [[entry.name, [entry.seed]] as const],
    ),
  );
  return (name) => seeds.get(name);
}

/**
 * Key 3: the table going into the round. A qualification or Swiss round reads the table of the rounds before it, a
 * group round its group's table of the group rounds before it, the first round after a pooling exit the exit order the
 * draw used. Units level in a table share its place; a unit with no counted round lacks the key.
 */
function tableKey(state: TournamentState, roundIndex: number): SeedKey {
  const round = state.rounds[roundIndex];
  if (!round) return NO_KEY;
  if (round.isQual || round.isSwiss) {
    return placeKey(rankStandings(computeQualificationStandings(state, { beforeRound: roundIndex })));
  }
  if (round.isGroupStage) {
    const tables = Object.values(computeGroupStandings(state, { beforeRound: roundIndex }));
    return placeKey(tables.flatMap((table) => rankStandings(table)));
  }
  if (roundIndex > 0 && isStandingsCutoffRound(state, roundIndex - 1)) {
    const exitRound = state.rounds[roundIndex - 1];
    const exitOrder = exitRound.isGroupStage
      ? orderedGroupExit(state, computeGroupStandings(state))
      : orderedQualificationTable(state).ordered;
    return placeKey(exitOrder.map((entry, index) => ({ ...entry, rank: index + 1 })));
  }
  return NO_KEY;
}

function placeKey(ranked: ReadonlyArray<TournamentStanding & { rank: number | null }>): SeedKey {
  const places = new Map(
    ranked.flatMap((entry) => (entry.rank === null ? [] : [[entry.name, entry.rank] as const])),
  );
  return (name) => {
    const place = places.get(name);
    return place === undefined ? undefined : [place];
  };
}

/**
 * Key 4: the bracket side. Outside a losers-bracket round, a unit whose latest round was a winners-bracket round ranks
 * above one whose latest round was a losers-bracket round (where the two sides meet: a Grand Final, a shared Final).
 */
function bracketSideKey(
  state: TournamentState,
  roundIndex: number,
  sources: ReadonlyMap<string, number | undefined>,
): SeedKey {
  if (state.rounds[roundIndex]?.bracket === 'losers') return NO_KEY;
  const sides: Partial<Record<string, number>> = { winners: 0, losers: 1 };
  return (name) => {
    const source = sources.get(name);
    const side = source === undefined ? undefined : sides[state.rounds[source]?.bracket ?? ''];
    return side === undefined ? undefined : [side];
  };
}

/**
 * Key 5: the last result, the unit's tier and relative share in its latest round, as the draws read them
 * (`buildAdvancementTiers`: a bye is a win, an absentee comes after its room, a late joiner is the average unit).
 */
function lastResultKey(state: TournamentState, sources: ReadonlyMap<string, number | undefined>): SeedKey {
  const bySource = new Map<number, string[]>();
  for (const [name, source] of sources) {
    if (source !== undefined) bySource.set(source, [...(bySource.get(source) ?? []), name]);
  }
  const results = new Map<string, readonly number[]>();
  for (const [source, names] of bySource) {
    for (const tier of buildAdvancementTiers(state, source, names)) {
      for (const member of tier.members) results.set(member.name, [tier.rank, -member.pct]);
    }
  }
  return (name) => results.get(name);
}

/**
 * The round before when the unit joined late there (it sat that round out, and the draw read it as an average unit,
 * even if it had earlier rooms: a unit that came back); else the latest round before this one in which the unit had a
 * room or a bye. Undefined for a unit with no earlier round.
 */
function sourceRoundOf(state: TournamentState, roundIndex: number, name: string): number | undefined {
  const previous = roundIndex - 1;
  if (previous >= 0 && lateJoinersOf(state, previous).includes(name)) return previous;
  for (let source = previous; source >= 0; source -= 1) {
    if (hadRoundIn(state, source, name)) return source;
  }
  return undefined;
}

function hadRoundIn(state: TournamentState, roundIndex: number, name: string): boolean {
  return (
    (state.assignments[roundIndex] ?? []).some((entry) => entry.name === name) ||
    (state.byes[roundIndex] ?? []).includes(name)
  );
}
