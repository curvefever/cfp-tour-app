import { isUncontestedRoom } from './room-results';
import { isStandingsCutoffRound } from './cutoff-rounds';
import { roundExitGroups } from './exit-groups';
import { groupExitIsTotal } from './group-exit';
import { roundFairCutShape, usesFairCut, type FairCutGroup } from './fair-cut';
import { kingsValleyRoundMoves, type KingsValleyRoomBandCounts } from './kings-valley';
import type { RoundAssignment, TournamentRound, TournamentState } from './types';
import { waterfallDestination } from './waterfall-bracket';
import { customFairCut, type CustomFairCut } from './waterfall-fair-cut';

/**
 * One structural description of "what happens to this rank in this room,"
 * shared by the exit chips, the row colours and the row destination tags
 * (BracketView.tsx) -- built once here so all three always agree, instead of
 * each re-deriving its own version of the same cutoff maths (the recurring
 * bug class this exists to close, see HANDOFF_LOG.md "Fix: Bracket showed
 * every player in a waterfall round as eliminated" and the sibling
 * double-elimination WB-drop bug it shares a root cause with). Ranks are
 * 1-indexed and inclusive; `destination`/`targetRoom` values describe where
 * a band goes, never why -- this file never re-decides advancement, only
 * describes what the real transition (transitions.ts) and advancement
 * (advancement.ts) already compute.
 */
/** A Custom bracket destination as an advance band carries it: the round, its exit group and its ranking-round flag. */
export interface ExitAdvance {
  advance: number;
  group?: number;
  placement?: true;
}

export type RoomExitBand =
  | {
      kind: 'advance';
      fromRank: number;
      toRank: number;
      destination: number; // absolute round index
      /** The destination's group in its round (`exit-groups.ts`): 0, the first, when absent. Only waterfall rounds stamp one. */
      group?: number;
      /** True when the destination is a ranking round: the units play for places there (no colour group). */
      placement?: true;
    }
  | { kind: 'drop'; fromRank: number; toRank: number; destination: number } // double-elim: to the losers bracket
  | {
      /** A Custom bracket round's "best of a place": the best `spots` units of the place, over `rooms` rooms, go to `destination`. */
      kind: 'best-place';
      rank: number;
      spots: number;
      /** The rooms of the round that have this place. */
      rooms: number;
      destination: number;
      /** `destination`'s exit group and ranking-round flag, as an advance band carries them. */
      group?: number;
      placement?: true;
      /** Where the other units of the place go: out, or the round their own room's line names. */
      otherwise: 'eliminate' | ExitAdvance;
    }
  | {
      kind: 'lucky-chance';
      rank: number;
      /** The most units that can advance from this place, over all rooms of the group (today's `luckyCount` without the fair cut). */
      spots: number;
      /** Where the units not taken go: out, the losers bracket (double elimination), or a Custom bracket round's rest. */
      otherwise: FairCutRest;
      /** A Custom bracket round only: where the lucky losers go, with its exit group and ranking flag (their row's colour). */
      to?: ExitAdvance;
      /** The fair cut with two or more room sizes only: the fewest spots, and the group of rooms the spots are shared over. */
      minSpots?: number;
      size?: number;
      rooms?: number;
    }
  | {
      kind: 'eliminate';
      fromRank: number;
      toRank: number;
      /** True in a ranking round: its units are out but play for places, which the Bracket shows (a neutral stripe, the place Rankings gives). */
      placement?: true;
    }
  // Kings Valley -- three separate members (not one `'promote' | 'stay' | 'demote'` kind field)
  // so a consumer's `band.kind === 'promote'` check discriminates cleanly via Extract<>,
  // which a single merged member with a union `kind` can't do (Extract needs the whole
  // member, not just its `kind` field, assignable to the filter). `targetRoom` is always
  // present on a real promote/demote band -- the one case with no real target (the top
  // room's own promote count) never becomes a 'promote' band at all; see kingsValleyRoomBands.
  | { kind: 'promote'; fromRank: number; toRank: number; targetRoom: number }
  | { kind: 'stay'; fromRank: number; toRank: number }
  | { kind: 'demote'; fromRank: number; toRank: number; targetRoom: number };

export type RoundExitRule =
  | { kind: 'per-room'; rooms: RoomExitBand[][] } // index-aligned with round.rooms
  | { kind: 'all-advance' } // no-elim warm-up round
  | { kind: 'standings'; counted: boolean } // a non-final qual/Swiss/group round
  | {
      kind: 'standings-cutoff';
      /** What goes through: per group for a group stage that sends so many per group, else the total. */
      advancing: number;
      perGroup: boolean;
      destination: number;
      /** Only with a waterfall Qual source: where each run of final standings goes. */
      bands?: StandingsExitBand[];
    }
  | { kind: 'none' }; // Final, grand final

/** Where a fair cut sends the units it does not keep: out, the losers bracket, or a Custom bracket round's rest. */
export type FairCutRest = 'eliminate' | { drop: number } | ExitAdvance;

/** The round a band's `otherwise` sends its units to, or null when they are out. */
export function otherwiseDestination(otherwise: FairCutRest): number | null {
  if (otherwise === 'eliminate') return null;
  return 'drop' in otherwise ? otherwise.drop : otherwise.advance;
}

/** A run of final standings (1-based ranks, inclusive) that share a destination; `to: null` is the open-ended tail past the last routed rank. */
interface StandingsExitBand {
  from: number;
  to: number | null;
  destination: number | 'eliminated';
}

/** The runs of equal destination in a Qual source's `standingsRoutes`, then the eliminated tail beyond the last routed rank. */
function standingsExitBands(routes: NonNullable<TournamentRound['standingsRoutes']>): StandingsExitBand[] {
  const bands: StandingsExitBand[] = [];
  routes.forEach((destination, index) => {
    const rank = index + 1;
    const last = bands.at(-1);
    if (last && last.destination === destination) last.to = rank;
    else bands.push({ from: rank, to: rank, destination });
  });
  return [...bands, { from: routes.length + 1, to: null, destination: 'eliminated' }];
}

/**
 * The number of units actually occupying a room, once the round has real
 * assignments (a removal can shrink a room below its declared size) -- the
 * declared `round.rooms[roomIndex]` otherwise (a future round, or one whose
 * assignments haven't been generated yet). Mirrors the "assignments present
 * = this round has been reached" convention documented on
 * TournamentRound.fixedRoomAssignments/matches.
 */
function actualRoomSize(
  assignments: RoundAssignment[] | undefined,
  roomIndex: number,
  declaredSize: number,
): number {
  if (!assignments || assignments.length === 0) return declaredSize;
  return assignments.filter((entry) => entry.room === roomIndex + 1).length;
}

/**
 * The shared shape behind every "N-1..advPerRoom advance, one more rank gets
 * a lucky-loser chance, the rest drop or are eliminated" room -- used for
 * both ordinary elimination rounds (single-elimination, Semis: `rest` is
 * always 'eliminate') and double-elimination WB/LB rounds (`rest` is
 * `{ drop: losersTo }` when the round has a losers-bracket target, else
 * 'eliminate' -- an LB round's own losers, which have nowhere left to go).
 * Mirrors roomBasedComputeAdvancement/doubleEliminationComputeAdvancement's
 * shared shape: exactly one lucky-loser-eligible rank, immediately after the
 * direct-advance cut, never further down the room.
 */
function cutRoomBands(
  actualSize: number,
  advPerRoom: number,
  luckyCount: number,
  advanceDestination: number,
  rest: 'eliminate' | { drop: number },
): RoomExitBand[] {
  const bands: RoomExitBand[] = [];
  const advanceTo = Math.min(Math.max(advPerRoom, 0), actualSize);
  if (advanceTo > 0) {
    bands.push({ kind: 'advance', fromRank: 1, toRank: advanceTo, destination: advanceDestination });
  }
  let rank = advanceTo + 1;
  if (rank > actualSize) return bands;

  if (luckyCount > 0) {
    bands.push({ kind: 'lucky-chance', rank, spots: luckyCount, otherwise: rest });
    rank += 1;
    if (rank > actualSize) return bands;
  }

  bands.push(
    rest === 'eliminate'
      ? { kind: 'eliminate', fromRank: rank, toRank: actualSize }
      : { kind: 'drop', fromRank: rank, toRank: actualSize, destination: rest.drop },
  );
  return bands;
}

/** The band of the ranks a fair cut does not keep: out, dropped to the losers bracket, or on to a Custom bracket round's rest. */
function restBand(rest: FairCutRest, fromRank: number, toRank: number): RoomExitBand {
  if (rest === 'eliminate') return { kind: 'eliminate', fromRank, toRank };
  if ('drop' in rest) return { kind: 'drop', fromRank, toRank, destination: rest.drop };
  const { advance, ...stamps } = rest;
  return { kind: 'advance', fromRank, toRank, destination: advance, ...stamps };
}

/**
 * A room's bands under the fair cut: its group's always-through places, then a lucky-chance band for each place
 * with spots (two in a row only when the cap pushes several spare cuts onto one size), the rest out, dropped or on to
 * a Custom bracket round's rest. With several room sizes the lucky bands carry their range and group, which the
 * pop-up names. `on` is where the kept units go, with a Custom bracket destination's group and flag; `luckyTo`, given
 * in a Custom bracket round, is carried by the lucky bands (their lucky losers' colour).
 */
function fairCutRoomBands(
  group: FairCutGroup,
  sizes: number,
  actualSize: number,
  on: ExitAdvance,
  rest: FairCutRest,
  luckyTo?: ExitAdvance,
): RoomExitBand[] {
  const bands: RoomExitBand[] = [];
  const advanceTo = Math.min(group.direct, actualSize);
  if (advanceTo > 0) bands.push(restBand(on, 1, advanceTo));
  let rank = advanceTo + 1;
  for (const place of group.chancePlaces) {
    if (place.maxSpots <= 0 || place.place > actualSize) continue;
    bands.push({
      kind: 'lucky-chance',
      rank: place.place,
      spots: place.maxSpots,
      otherwise: rest,
      ...(luckyTo ? { to: luckyTo } : {}),
      ...(sizes > 1 ? { minSpots: place.minSpots, size: group.size, rooms: group.rooms.length } : {}),
    });
    rank = place.place + 1;
  }
  if (rank <= actualSize) bands.push(restBand(rest, rank, actualSize));
  return bands;
}

/**
 * Kings Valley's promote/stay/demote-or-eliminate split for one room, in
 * rank order -- mirrors kingsValleyComputeAdvancement's own band maths
 * exactly (advancement.ts). `band` is this room's own entry from
 * kingsValleyRoundMoves, computed once for the whole round from every
 * room's real size (see the roundExitRule call site) so a lone room and the
 * real effective bottom always agree with the real advance. Two edge cases:
 * the top room's own promote band has nowhere to go and folds into its stay
 * band (there's no room above room 1), and a room with `band.eliminates` cuts
 * via elimination, not a move to the room below -- not necessarily the
 * literal last room, since a lone (holding) room can sit below it.
 */
function kingsValleyRoomBands(
  band: KingsValleyRoomBandCounts,
  roomIndex: number,
  actualSize: number,
): RoomExitBand[] {
  const room = roomIndex + 1;
  const isTop = room === 1;

  const promoteCount = band.promote;
  const cutCount = band.cut;
  const stayCount = actualSize - promoteCount - cutCount;

  const bands: RoomExitBand[] = [];
  let rank = 1;
  if (!isTop && promoteCount > 0) {
    bands.push({ kind: 'promote', fromRank: rank, toRank: rank + promoteCount - 1, targetRoom: room - 1 });
    rank += promoteCount;
  }
  // The top room's own promote band never leaves -- it folds into the stay
  // band below instead of getting its own band, so `rank` stays at 1 and
  // the stay band below absorbs those ranks too.
  const combinedStayCount = isTop ? promoteCount + stayCount : stayCount;
  if (combinedStayCount > 0) {
    bands.push({ kind: 'stay', fromRank: rank, toRank: rank + combinedStayCount - 1 });
    rank += combinedStayCount;
  }

  if (cutCount > 0) {
    bands.push(
      band.eliminates
        ? { kind: 'eliminate', fromRank: rank, toRank: rank + cutCount - 1 }
        : { kind: 'demote', fromRank: rank, toRank: rank + cutCount - 1, targetRoom: room + 1 },
    );
  }
  return bands;
}

/**
 * A waterfall room's bands, read straight off `round.waterfallRoutes` via
 * `waterfallDestination` (the same lookup advanceWaterfallBracket and
 * Bracket's row colouring both already use) -- consecutive ranks routing to
 * the exact same destination (including consecutive eliminated ranks) merge
 * into one band; two ranks that happen to share a destination but aren't
 * adjacent (a real, deliberate shape -- e.g. "ranks 1 and 3 both go to
 * SemiA, but rank 2 goes elsewhere") stay as separate bands, never merged
 * across the gap. An advance band carries its destination's group in the round (only when it isn't the first).
 */
function waterfallRoomBands(
  round: TournamentRound,
  rounds: readonly TournamentRound[],
  roomIndex: number,
  actualSize: number,
  groups: ReadonlyMap<number, number>,
  bestRooms: number,
): RoomExitBand[] {
  const room = roomIndex + 1;
  const bands: RoomExitBand[] = [];
  const bestAt =
    round.waterfallBest && actualSize >= round.waterfallBest.place ? round.waterfallBest.place - 1 : -1;
  let start = 0; // 0-indexed rank, matching waterfallDestination's own convention
  while (start < actualSize) {
    if (start === bestAt && round.waterfallBest) {
      bands.push(bestPlaceBand(round, rounds, room, round.waterfallBest, groups, bestRooms));
      start += 1;
      continue;
    }
    const destination = waterfallDestination(round, room, start);
    let end = start;
    while (
      end + 1 < actualSize &&
      end + 1 !== bestAt &&
      waterfallDestination(round, room, end + 1) === destination
    ) {
      end += 1;
    }
    bands.push(
      destination === null
        ? {
            kind: 'eliminate',
            fromRank: start + 1,
            toRank: end + 1,
            ...(round.waterfallRanking ? { placement: true as const } : {}),
          }
        : {
            kind: 'advance',
            fromRank: start + 1,
            toRank: end + 1,
            destination,
            ...stampedGroup(groups.get(destination)),
            ...(rounds[destination]?.waterfallRanking ? { placement: true as const } : {}),
          },
    );
    start = end + 1;
  }
  return bands;
}

/** The band of a room's best place: the chosen units' round, and where this room's own line sends the others. */
function bestPlaceBand(
  round: TournamentRound,
  rounds: readonly TournamentRound[],
  room: number,
  best: NonNullable<TournamentRound['waterfallBest']>,
  groups: ReadonlyMap<number, number>,
  bestRooms: number,
): RoomExitBand {
  const rest = waterfallDestination(round, room, best.place - 1);
  const placementOf = (destination: number) =>
    rounds[destination]?.waterfallRanking ? { placement: true as const } : {};
  return {
    kind: 'best-place',
    rank: best.place,
    spots: best.count,
    rooms: bestRooms,
    destination: best.destination,
    ...stampedGroup(groups.get(best.destination)),
    ...placementOf(best.destination),
    otherwise:
      rest === null
        ? 'eliminate'
        : { advance: rest, ...stampedGroup(groups.get(rest)), ...placementOf(rest) },
  };
}

/** `{ group }` for a destination outside the first group, else nothing: an absent group means the first. */
function stampedGroup(group: number | undefined): { group?: number } {
  return group ? { group } : {};
}

function perRoomRule(
  round: TournamentRound,
  assignments: RoundAssignment[] | undefined,
  bandsFor: (roomIndex: number, actualSize: number) => RoomExitBand[],
): RoundExitRule {
  return {
    kind: 'per-room',
    rooms: round.rooms.map((declaredSize, roomIndex) =>
      bandsFor(roomIndex, actualRoomSize(assignments, roomIndex, declaredSize)),
    ),
  };
}

/** A covered round under the fair cut: single elimination and Semis send the rest out, double elimination winners and losers rounds drop them (or eliminate them from a losers round). */
function fairCutRule(
  state: TournamentState,
  roundIndex: number,
  assignments: RoundAssignment[] | undefined,
): RoundExitRule {
  const round = state.rounds[roundIndex];
  const { groups } = roundFairCutShape(state, roundIndex);
  const doubleElimination = Boolean(round.bracket);
  const rest: 'eliminate' | { drop: number } =
    doubleElimination && round.losersTo != null ? { drop: round.losersTo } : 'eliminate';
  const advanceDestination = doubleElimination ? (round.winnersTo ?? roundIndex + 1) : roundIndex + 1;
  return perRoomRule(round, assignments, (roomIndex, actualSize) => {
    const group = groups.find((candidate) => candidate.rooms.includes(roomIndex + 1));
    if (!group) {
      // A room of one unit: it advances alone (a single-elimination room draws no bands, as before).
      return doubleElimination && actualSize === 1
        ? [{ kind: 'advance', fromRank: 1, toRank: 1, destination: advanceDestination }]
        : [];
    }
    return fairCutRoomBands(group, groups.length, actualSize, { advance: advanceDestination }, rest);
  });
}

/**
 * A Custom bracket round the fair cut shares (`customFairCut`): the fair cut's bands in every room of a size group, the
 * kept places to the boundary's round, the rest to its rest round or out, each with its exit group and ranking flag. A
 * room in no group (one present unit or none) keeps its own lines.
 */
function customFairCutRule(
  state: TournamentState,
  roundIndex: number,
  cut: CustomFairCut,
  fixedBands: (roomIndex: number, actualSize: number) => RoomExitBand[],
): RoundExitRule {
  const round = state.rounds[roundIndex];
  const groups = roundExitGroups(state, roundIndex);
  const { groups: sizes } = roundFairCutShape(state, roundIndex);
  const stamped = (destination: number): ExitAdvance => ({
    advance: destination,
    ...stampedGroup(groups.get(destination)),
    ...(state.rounds[destination]?.waterfallRanking ? { placement: true as const } : {}),
  });
  const rest: FairCutRest = cut.rest === null ? 'eliminate' : stamped(cut.rest);
  return perRoomRule(round, state.assignments[roundIndex], (roomIndex, actualSize) => {
    const group = sizes.find((candidate) => candidate.rooms.includes(roomIndex + 1));
    if (!group) return fixedBands(roomIndex, actualSize);
    const on = stamped(cut.on);
    return fairCutRoomBands(group, sizes.length, actualSize, on, rest, on);
  });
}

/**
 * The one structural description of how a round's occupants exit it --
 * never re-decides advancement, only describes what the real transition
 * (transitions.ts) and advancement (advancement.ts) already compute. See the
 * module doc comment above for why this exists, and docs/views.md (Bracket)
 * for how it's consumed.
 */
export function roundExitRule(state: TournamentState, roundIndex: number): RoundExitRule {
  const round = state.rounds[roundIndex];
  if (round.isFinal || round.bracket === 'grand-final') return { kind: 'none' };

  if (isStandingsCutoffRound(state, roundIndex)) {
    const perGroup = Boolean(round.isGroupStage);
    return {
      kind: 'standings-cutoff',
      advancing:
        perGroup && !groupExitIsTotal(state.cfg)
          ? (state.cfg.qualifiersPerGroup ?? 0)
          : (state.cfg.qualAdv ?? 0),
      perGroup,
      destination: roundIndex + 1,
      ...(round.standingsRoutes ? { bands: standingsExitBands(round.standingsRoutes) } : {}),
    };
  }

  if (round.isQual || round.isSwiss || round.isGroupStage) {
    return { kind: 'standings', counted: !round.excludeFromStandings };
  }

  if (round.isNoElim) return { kind: 'all-advance' };

  const assignments = state.assignments[roundIndex];

  if (round.isKingsValley) {
    // Bypasses perRoomRule -- kingsValleyRoundMoves needs every room's
    // real size up front to find the effective bottom, so actualSize is
    // already computed here; reusing it (instead of perRoomRule's own
    // per-room actualRoomSize call) avoids computing it twice per room.
    const actualSizes = round.rooms.map((size, index) => actualRoomSize(assignments, index, size));
    const { bands } = kingsValleyRoundMoves(actualSizes, state.gamemodeConfig.roomSize);
    return {
      kind: 'per-room',
      rooms: round.rooms.map((_, roomIndex) =>
        kingsValleyRoomBands(bands[roomIndex], roomIndex, actualSizes[roomIndex]),
      ),
    };
  }

  if (round.isWaterfall) {
    const groups = roundExitGroups(state, roundIndex);
    const place = round.waterfallBest?.place ?? Infinity;
    const bestRooms = round.rooms.filter(
      (size, index) => actualRoomSize(assignments, index, size) >= place,
    ).length;
    const fixedBands = (roomIndex: number, actualSize: number) =>
      waterfallRoomBands(round, state.rounds, roomIndex, actualSize, groups, bestRooms);
    const cut = customFairCut(state, roundIndex);
    if (cut) return customFairCutRule(state, roundIndex, cut, fixedBands);
    return perRoomRule(round, assignments, fixedBands);
  }

  if (usesFairCut(state, roundIndex)) {
    return fairCutRule(state, roundIndex, assignments);
  }

  if (round.bracket === 'winners' || round.bracket === 'losers') {
    const rest: 'eliminate' | { drop: number } =
      round.losersTo != null ? { drop: round.losersTo } : 'eliminate';
    return perRoomRule(round, assignments, (roomIndex, actualSize) =>
      cutRoomBands(
        actualSize,
        round.advPerRoom ?? 0,
        round.luckyCount,
        round.winnersTo ?? roundIndex + 1,
        rest,
      ),
    );
  }

  // Every other room-based round: single elimination, Semis.
  return perRoomRule(round, assignments, (roomIndex, actualSize) => {
    if (isUncontestedRoom(state, roundIndex, roomIndex + 1)) return [];
    return cutRoomBands(actualSize, round.advPerRoom ?? 0, round.luckyCount, roundIndex + 1, 'eliminate');
  });
}

/** The band covering `rank` (1-indexed) in one room's band list, or null if none does. */
export function exitBandAtRank(bands: RoomExitBand[], rank: number): RoomExitBand | null {
  for (const band of bands) {
    if (band.kind === 'lucky-chance' || band.kind === 'best-place') {
      if (band.rank === rank) return band;
      continue;
    }
    if (rank >= band.fromRank && rank <= band.toRank) return band;
  }
  return null;
}
