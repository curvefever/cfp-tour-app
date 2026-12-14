import { absentInRoom } from './absences';
import { routesAbsenteesByLastPlace, seedsBestLosersLast } from './rule-versions';
import { bestPlaceChoice } from './best-place';
import { customFairCutAdvancement } from './fair-cut';
import {
  buildAdvancementTiers,
  computeGroupStandings,
  doubleEliminationComputeAdvancement,
  orderedGroupExit,
  orderedQualificationTable,
} from './advancement';
import { asSent } from './round-as-sent';
import { roomUnitCount } from './room-results';
import { rosterKeys } from './roster';
import { swapChain } from './swap-chain';
import type { PendingBracketSeed, TournamentRound, TournamentStanding, TournamentState } from './types';
import { roundDestinations } from './waterfall-best';
import { absenteeDestination, waterfallDestination } from './waterfall-bracket';
import { customFairCut } from './waterfall-fair-cut';

/**
 * Where the units of the bracket rounds already advanced from sit now, rebuilt from the recorded results:
 * the pools `state.pendingBracketSeeds` holds for rounds not drawn yet, and the double elimination lucky
 * losers waiting for them. A bracket round sends each of its units to one destination (or out), computed
 * from its stored scores, byes and routing, so the pools are a pure function of those rounds.
 */

/**
 * Maps a name from a recorded line-up to the unit that is in the tournament now: itself if still registered,
 * the unit that replaced it if it was swapped out (followed through further swaps), else null (a withdrawal).
 */
export function currentUnit(state: TournamentState, roster: Set<string>, name: string): string | null {
  const successorOf = (unit: string) => state.withdrawnUnits.find((entry) => entry.name === unit)?.replacedBy;
  for (const holder of swapChain(successorOf, name, state.withdrawnUnits.length)) {
    if (roster.has(holder)) return holder;
  }
  return null;
}

/** What the checks of the recorded draws read: a recorded name as the unit now holding it (nothing once it has left), and a round's recorded line-up. */
export function recordedUnits(state: TournamentState): {
  current: (names: string[]) => string[];
  lineUp: (index: number) => string[];
} {
  const roster = new Set(rosterKeys(state.players));
  return {
    current: (names) => names.flatMap((name) => currentUnit(state, roster, name) ?? []),
    lineUp: (index) => (state.assignments[index] ?? []).map((entry) => entry.name),
  };
}

/** Whether two lists hold the same names, each as often (the order does not matter). */
export function sameNames(first: readonly string[], second: readonly string[]): boolean {
  return JSON.stringify([...first].sort()) === JSON.stringify([...second].sort());
}

interface DoubleEliminationContributions {
  /** What the round sends to each destination, keyed by `winnersTo` and `losersTo`. */
  additions: Map<number, PendingBracketSeed[]>;
  /** The lucky losers the round sends to its winners destination. */
  lucky: Map<number, string[]>;
}

/**
 * What a double elimination round sends where: the winners (the round's byes first, then the room winners
 * and lucky losers) to `winnersTo`, the rest to `losersTo`. Every unit is tagged with its room-rank tier and
 * in-tier pct at the moment it is pushed -- buildAdvancementTiers ranks EVERY occupant of a room (not just
 * advancers), so a "loser" lands at its own actual room-rank position and a carried-over bye folds to rank 0
 * with the round's largest relative score, exactly like the generic reseeding path. Captured here, not at
 * finalize time, because a target round's pool can accumulate from more than one source round.
 */
export function doubleEliminationContributions(
  state: TournamentState,
  roundIndex: number,
): DoubleEliminationContributions {
  const round = state.rounds[roundIndex];
  const result = doubleEliminationComputeAdvancement(state, roundIndex);
  if (state.byes[roundIndex]?.length) {
    result.winners = [...state.byes[roundIndex].map((name) => ({ name })), ...result.winners];
  }

  const tierByName = new Map(
    buildAdvancementTiers(state, roundIndex, [
      ...result.winners.map(({ name }) => name),
      ...result.losers.map(({ name }) => name),
    ]).flatMap((tier) =>
      tier.members.map((member) => [member.name, { tierRank: tier.rank, pct: member.pct }] as const),
    ),
  );
  const seedsFor = (entries: Array<{ name: string }>): PendingBracketSeed[] =>
    entries.map(({ name }) => ({
      name,
      isLucky: false,
      ...(tierByName.get(name) ?? { tierRank: 0, pct: 1 }),
    }));

  const additions = new Map<number, PendingBracketSeed[]>();
  const lucky = new Map<number, string[]>();
  if (round.winnersTo != null) {
    additions.set(round.winnersTo, seedsFor(result.winners));
    if (result.luckyNames.length) lucky.set(round.winnersTo, result.luckyNames);
  }
  if (round.losersTo != null) additions.set(round.losersTo, seedsFor(result.losers));
  return { additions, lucky };
}

/**
 * Where a unit of `room` at `rank` goes: its rank's destination, or the fair cut's in a round it shares; for an absentee
 * of a v2 tournament `absenteeDestination`, so the rest's round never receives more than its seats.
 */
function memberDestination(
  state: TournamentState,
  roundIndex: number,
  round: TournamentRound,
): MemberDestination {
  const presentDestination: MemberDestination =
    fairCutDestination(state, roundIndex, round) ??
    ((_name, room, rank) => waterfallDestination(round, room, rank));
  if (!routesAbsenteesByLastPlace(state)) return presentDestination;
  const absentByRoom = new Map<number, Set<string>>();
  const absentIn = (room: number): Set<string> => {
    const absent = absentByRoom.get(room) ?? new Set(absentInRoom(state, roundIndex, room));
    absentByRoom.set(room, absent);
    return absent;
  };
  return (name, room, rank) =>
    absentIn(room).has(name)
      ? absenteeDestination(round, room, roomUnitCount(state, roundIndex, room), rank)
      : presentDestination(name, room, rank);
}

type MemberDestination = (name: string, room: number, rank: number) => number | null;

/**
 * Where a present unit goes from a round the fair cut shares (`customFairCut`, read through `round`): the units it keeps
 * to the boundary's `on`, every other one to its `rest`. Null for any other round.
 */
function fairCutDestination(
  state: TournamentState,
  roundIndex: number,
  round: TournamentRound,
): MemberDestination | null {
  const cut = customFairCut(state, roundIndex, round);
  if (!cut) return null;
  const kept = new Set(
    customFairCutAdvancement(state, roundIndex, cut, round).advancing.map(({ name }) => name),
  );
  return (name) => (kept.has(name) ? cut.on : cut.rest);
}

/**
 * A room's seed in a round: the best (lowest) seed of the seats drawn into it that have one, or null when none has (a
 * round drawn before seeds were stored, or from a pool without them). A unit placed into the room by hand has no seed
 * and does not cancel the others'. A pick (`RoundAssignment.pick`) counts only when no other unit of the room has a
 * seed: it is seeded after the units that came by a line, so it never gives its room a better line than they do. The
 * seed every arrival from that room carries on.
 */
function roomSeeds(state: TournamentState, roundIndex: number): (room: number) => number | null {
  const seedsByRoom = new Map<number, { lines: number[]; picks: number[] }>();
  for (const entry of state.assignments[roundIndex] ?? []) {
    if (entry.room === null || entry.seed === undefined) continue;
    const seeds = seedsByRoom.get(entry.room) ?? { lines: [], picks: [] };
    (entry.pick === undefined ? seeds.lines : seeds.picks).push(entry.seed);
    seedsByRoom.set(entry.room, seeds);
  }
  return (room) => {
    const seeds = seedsByRoom.get(room);
    if (!seeds) return null;
    const counted = seeds.lines.length > 0 ? seeds.lines : seeds.picks;
    return Math.min(...counted);
  };
}

/**
 * Ranks every occupant of a waterfall round within their own room
 * (buildAdvancementTiers, called once over the WHOLE room, not a pre-split
 * winners/losers list) and looks up each occupant's own band via
 * `round.waterfallRoutes[room-1][rank]` (tier.rank is already 0-indexed, the
 * same convention waterfallRoutes itself uses for "rank - 1"). Returns the
 * additions grouped by destination round index -- NOT yet folded into
 * `state.pendingBracketSeeds`, so a replay (waterfall-live-edit.ts) can
 * inspect a round's outcome against a hypothetical routing without mutating
 * any pool. `round` is passed separately from `state.rounds[roundIndex]` so
 * a caller can rank against the live scores while routing through an edited
 * (not-yet-committed) round object. The ranking and the destinations read the recorded line-up (scores and absences are
 * stored by seat), but each addition carries the unit that holds the seat now (`currentUnit`): a unit removed since is
 * dropped (nobody moves up into its slot), a swapped-out one is its replacement with the seat's `tierRank` and `pct`, so a
 * round sent on again never brings a unit that left back. With `routesAbsenteesByLastPlace`, an absentee goes through
 * `absenteeDestination` (it keeps its rank's seat only where the room's last place goes), not its bare rank. A round the
 * fair cut shares (`customFairCut`) sends the present units the cut keeps on and every other present unit to the rest's
 * round; its arrivals keep their place's `tierRank` and `pct`, and none is lucky.
 */
export function routeWaterfallRound(
  state: TournamentState,
  roundIndex: number,
  round: TournamentRound,
): Map<number, PendingBracketSeed[]> {
  const names = (state.assignments[roundIndex] ?? []).map((entry) => entry.name);
  const tiers = buildAdvancementTiers(state, roundIndex, names);
  const destinationOf = memberDestination(state, roundIndex, round);
  const roster = new Set(rosterKeys(state.players));
  const bestChosen = new Map(
    (bestPlaceChoice(state, roundIndex, round)?.chosen ?? []).map((name, place) => [name, place + 1]),
  );
  const marksPicks = seedsBestLosersLast(state);

  const roomSeedOf = roomSeeds(state, roundIndex);
  const additionsByDestination = new Map<number, PendingBracketSeed[]>();
  for (const tier of tiers) {
    for (const member of tier.members) {
      const pick = marksPicks ? bestChosen.get(member.name) : undefined;
      const destination = bestChosen.has(member.name)
        ? (round.waterfallBest?.destination ?? null)
        : destinationOf(member.name, member.sourceRoom, tier.rank);
      const name = currentUnit(state, roster, member.name);
      if (destination === null || name === null) continue;
      const additions = additionsByDestination.get(destination) ?? [];
      const seed = roomSeedOf(member.sourceRoom);
      additions.push({
        name,
        isLucky: false,
        tierRank: tier.rank,
        pct: member.pct,
        ...(seed === null ? {} : { seed }),
        from: roundIndex,
        ...(pick === undefined ? {} : { pick }),
      });
      additionsByDestination.set(destination, additions);
    }
  }
  return additionsByDestination;
}

/**
 * Sends the qualification table's final standings through the last
 * qualification round's `standingsRoutes` (the Qual source of a waterfall
 * graph): position i of the ordered table goes to `standingsRoutes[i]`, and a
 * position routed 'eliminated' or past the end of the routing goes nowhere.
 * `ordered` is the table with every cut-off tie resolution applied
 * (orderedQualificationTable). Each destination's arrivals are numbered in
 * standings order (`tierRank`), with the standing's room share as `pct`, so a
 * round fed only by Qual is seeded in standings order. Each arrival also carries its `seed` (its place in the table,
 * from 1) and `from` (`fromIndex`, the pooling round holding the routing). Same shape as
 * routeWaterfallRound: additions only, no pool is touched.
 */
export function routeStandings(
  ordered: Array<Pick<TournamentStanding, 'name' | 'roomShare'>>,
  round: TournamentRound,
  fromIndex: number,
): Map<number, PendingBracketSeed[]> {
  const additionsByDestination = new Map<number, PendingBracketSeed[]>();
  for (const [position, standing] of ordered.entries()) {
    const destination = round.standingsRoutes?.[position];
    if (typeof destination !== 'number') continue;
    const additions = additionsByDestination.get(destination) ?? [];
    additions.push({
      name: standing.name,
      isLucky: false,
      tierRank: additions.length,
      pct: standing.roomShare ?? 0,
      seed: position + 1,
      from: fromIndex,
    });
    additionsByDestination.set(destination, additions);
  }
  return additionsByDestination;
}

/**
 * True when every unit of a waterfall round comes from the pooling exit (the Qual or Groups source): the last
 * pooling round's `standingsRoutes` name it and no waterfall round routes into it. Such a round is drawn in exit
 * order; one that also takes units from another round keeps the wave fill.
 */
export function isFedOnlyByStandings(rounds: readonly TournamentRound[], roundIndex: number): boolean {
  const fromStandings = rounds.some((round) => round.standingsRoutes?.includes(roundIndex));
  const fromRounds = rounds.some((round) => roundDestinations(round).includes(roundIndex));
  return fromStandings && !fromRounds;
}

export interface BracketReplay {
  pools: Map<number, PendingBracketSeed[]>;
  lucky: Map<number, string[]>;
}

/**
 * Replays every advance of `rounds`, in round order: the Qual exit (the qualification round's stored
 * `standingsExitOrder` through its `standingsRoutes`) when that round is replayed, then each double elimination
 * or waterfall round. `rounds` is a round index (the rounds before it, column play) or the set of rounds to replay
 * (dependency play, where the rounds done are not a prefix). Each pool keeps the order a real advance builds it in
 * in column play. Every name goes through `currentUnit`, so a withdrawn unit is dropped (nobody moves up into its
 * seat) and a swapped-out one is its replacement. A table with no stored exit order is recomputed from the standings.
 * A round whose past room was corrected (`state.roundsAsSent`) is routed from the values it was sent on with
 * (`asSent`): the destinations are read from those, the pools are built from `state`, so the corrected scores are
 * never written back into a pool.
 */
export function replayBracketPools(
  state: TournamentState,
  rounds: number | ReadonlySet<number>,
): BracketReplay {
  const replays = (index: number) => (typeof rounds === 'number' ? index < rounds : rounds.has(index));
  const routed = asSent(state);
  const roster = new Set(rosterKeys(state.players));
  const pools = new Map<number, PendingBracketSeed[]>();
  const lucky = new Map<number, string[]>();
  const addToPools = (additions: Map<number, PendingBracketSeed[]>) => {
    for (const [destination, seeds] of additions) {
      const current = seeds.flatMap((seed) => {
        const name = currentUnit(state, roster, seed.name);
        return name === null ? [] : [{ ...seed, name }];
      });
      pools.set(destination, [...(pools.get(destination) ?? []), ...current]);
    }
  };
  const addToLucky = (additions: Map<number, string[]>) => {
    for (const [destination, names] of additions) {
      const current = names.flatMap((name) => currentUnit(state, roster, name) ?? []);
      lucky.set(destination, [...(lucky.get(destination) ?? []), ...current]);
    }
  };

  const qualIndex = state.rounds.findIndex((round) => round.standingsRoutes);
  if (qualIndex !== -1 && replays(qualIndex)) {
    const qualRound = state.rounds[qualIndex];
    const exitOrder =
      qualRound.standingsExitOrder ??
      (qualRound.isGroupStage
        ? orderedGroupExit(state, computeGroupStandings(state))
        : orderedQualificationTable(state).ordered);
    addToPools(routeStandings(exitOrder, qualRound, qualIndex));
  }
  for (let index = 0; index < state.rounds.length; index += 1) {
    if (!replays(index)) continue;
    const round = state.rounds[index];
    if (round.bracket) {
      const { additions, lucky: luckyNames } = doubleEliminationContributions(routed, index);
      addToPools(additions);
      addToLucky(luckyNames);
    } else if (round.isWaterfall) {
      addToPools(routeWaterfallRound(routed, index, round));
    }
  }
  return { pools, lucky };
}
