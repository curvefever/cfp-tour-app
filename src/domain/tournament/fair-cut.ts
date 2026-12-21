import { absentInRoom, unitsAwaitingAnswer } from './absences';
import { presentUnitCount, relativeRoomShare, roundLineUps, scoreRoom } from './room-results';
import { isStandingsCutoffRound } from './cutoff-rounds';
import {
  comparableRoomTotal,
  heldTieDecision,
  isRoomScored,
  orderRoomByScore,
  withPicksFirst,
} from './scoring';
import { sameRoomShare } from './standing-compare';
import type { TournamentRound, TournamentState } from './types';
import { customCutPoolRounds, customFairCut, type CustomFairCut } from './waterfall-fair-cut';

/**
 * The fair elimination cut (`gamemodeConfig.cutVersion` 2): a round that mixes room sizes makes each size of
 * room lose its fair share of the eliminations, instead of every room advancing the same number. The units
 * of one size are ranked together, and an elimination that does not divide evenly (a spare cut) falls on the
 * size whose next in line ranks lowest against every room of that size so far. A room's winner always advances
 * while the round keeps at least one unit per room. Rule and reasoning: `docs/rules.md`, "Lucky losers".
 */

/** A place that only some of a group's units get through from: the lucky chances ("★"). */
export interface FairCutChancePlace {
  place: number;
  /** Fewest units of the group's rooms that advance from this place. */
  minSpots: number;
  maxSpots: number;
}

/** The rooms of one line-up size in a round, and what the cut asks of them. Needs no scores. */
export interface FairCutGroup {
  size: number;
  /** Room numbers, ascending. */
  rooms: number[];
  /** The group's fair share of the eliminations (after the winners' cap). */
  whole: number;
  /** The share has a fractional part, so the group is first in line for a spare cut. */
  mayTakeSpare: boolean;
  /** Places 1…direct of every room always advance. */
  direct: number;
  /** Fewest and most units the group keeps over the spare cuts it may take. */
  minKeep: number;
  maxKeep: number;
  chancePlaces: FairCutChancePlace[];
  /** Spots over all chance places: how many of the group's units are lucky losers. */
  minSpots: number;
  maxSpots: number;
}

export interface FairCutShape {
  groups: FairCutGroup[];
  /** Eliminations left after every group took its whole share. */
  spare: number;
  /** A room's winner is guaranteed to advance (the round keeps at least one unit per room). */
  winnersSafe: boolean;
}

interface GroupPlan {
  size: number;
  rooms: number[];
  units: number;
  whole: number;
  remainder: number;
}

interface CutPlan {
  groups: GroupPlan[];
  spare: number;
  winnersSafe: boolean;
}

/** The group among `eligible` that takes the spare cut, given the cuts each group has taken so far. */
type SpareChoice = (eligible: number[], taken: readonly number[]) => number;

interface SpareCutTaken {
  eligible: number[];
  loser: number;
  /** The cuts each group has taken before this one. */
  taken: readonly number[];
}

function roomsBySize(lineUps: readonly number[]): Map<number, number[]> {
  const bySize = new Map<number, number[]>();
  lineUps.forEach((size, index) => {
    if (size < 2) return;
    bySize.set(size, [...(bySize.get(size) ?? []), index + 1]);
  });
  return bySize;
}

/** Each size's whole share, capped so a room keeps its winner while `survivors` allows it, and the cuts left over. */
function planCut(lineUps: readonly number[], survivors: number): CutPlan {
  const bySize = roomsBySize(lineUps);
  const total = [...bySize].reduce((sum, [size, rooms]) => sum + size * rooms.length, 0);
  const contested = [...bySize.values()].reduce((sum, rooms) => sum + rooms.length, 0);
  const eliminations = Math.max(0, total - survivors);
  const winnersSafe = survivors >= contested;
  const groups = [...bySize]
    .sort(([first], [second]) => second - first)
    .map(([size, rooms]): GroupPlan => {
      const units = size * rooms.length;
      const whole = Math.floor((eliminations * units) / total);
      const capped = winnersSafe ? Math.min(whole, units - rooms.length) : whole;
      return { size, rooms, units, whole: capped, remainder: (eliminations * units) % total };
    });
  const spare = eliminations - groups.reduce((sum, group) => sum + group.whole, 0);
  return { groups, spare, winnersSafe };
}

/**
 * Hands the spare cuts out one at a time, to the group `choose` picks among the eligible: first the groups with a
 * fractional share that have not taken one and keep more than their rooms need, then, only when there are none, any
 * group that can still lose a unit. Returns the cuts each group took.
 */
function allocateSpares(plan: CutPlan, choose: SpareChoice, onCut?: (cut: SpareCutTaken) => void): number[] {
  const taken = plan.groups.map(() => 0);
  const canLose = (index: number): boolean => {
    const group = plan.groups[index];
    return group.units - group.whole - taken[index] > (plan.winnersSafe ? group.rooms.length : 0);
  };
  const indices = plan.groups.map((_, index) => index);
  for (let cut = 0; cut < plan.spare; cut += 1) {
    const first = indices.filter(
      (index) => plan.groups[index].remainder > 0 && taken[index] === 0 && canLose(index),
    );
    const eligible = first.length > 0 ? first : indices.filter(canLose);
    if (eligible.length === 0) break;
    const loser = choose(eligible, taken);
    onCut?.({ eligible, loser, taken });
    taken[loser] += 1;
  }
  return taken;
}

/** The spare cuts a group takes when its next in line always ranks lowest (`lowest`) or highest. */
function spareCutsTaken(plan: CutPlan, target: number, lowest: boolean): number {
  // Between the other groups, the later one takes the cut.
  const choose: SpareChoice = (eligible) => {
    const others = eligible.filter((index) => index !== target);
    if (others.length === 0 || (lowest && eligible.includes(target))) return target;
    return Math.max(...others);
  };
  return allocateSpares(plan, choose)[target];
}

function chancePlaces(rooms: number, minKeep: number, maxKeep: number, direct: number): FairCutChancePlace[] {
  const places: FairCutChancePlace[] = [];
  const spotsAt = (keep: number, place: number) => Math.min(rooms, Math.max(0, keep - (place - 1) * rooms));
  for (let place = direct + 1; (place - 1) * rooms < maxKeep; place += 1) {
    places.push({ place, minSpots: spotsAt(minKeep, place), maxSpots: spotsAt(maxKeep, place) });
  }
  return places;
}

function describeGroup(plan: CutPlan, index: number): FairCutGroup {
  const group = plan.groups[index];
  const roomCount = group.rooms.length;
  const keepBase = group.units - group.whole;
  const minKeep = keepBase - spareCutsTaken(plan, index, true);
  const maxKeep = keepBase - spareCutsTaken(plan, index, false);
  const direct = Math.floor(minKeep / roomCount);
  const places = chancePlaces(roomCount, minKeep, maxKeep, direct);
  return {
    size: group.size,
    rooms: group.rooms,
    whole: group.whole,
    mayTakeSpare: group.remainder > 0,
    direct,
    minKeep,
    maxKeep,
    chancePlaces: places,
    minSpots: places.reduce((sum, place) => sum + place.minSpots, 0),
    maxSpots: places.reduce((sum, place) => sum + place.maxSpots, 0),
  };
}

/**
 * What the cut asks of each room size, before any score is in. `lineUps` is the units placed in each room (room
 * number = index + 1; a room of fewer than 2 units is not part of the cut); `survivors` is how many of the
 * contested rooms' units advance.
 */
export function fairCutShape(lineUps: readonly number[], survivors: number): FairCutShape {
  const plan = planCut(lineUps, survivors);
  return {
    groups: plan.groups.map((_, index) => describeGroup(plan, index)),
    spare: plan.spare,
    winnersSafe: plan.winnersSafe,
  };
}

/** The units of a round's contested rooms that advance, once its byes and lone units are taken off its target. */
export function fairCutSurvivors(round: TournamentRound, lineUps: readonly number[]): number {
  const lone = lineUps.filter((size) => size === 1).length;
  return Math.max(0, round.advTotal - round.byeCount - lone);
}

/** The units of a Custom bracket round's contested rooms that go on: the cut's target less the lone units. */
function customFairCutSurvivors(cut: CustomFairCut, lineUps: readonly number[]): number {
  const lone = lineUps.filter((size) => size === 1).length;
  return Math.max(0, cut.target - lone);
}

/**
 * The cut's shape for a round (a covered round, or a Custom bracket round the cut shares): from the real line-ups once
 * drawn, from the planned sizes before.
 */
export function roundFairCutShape(state: TournamentState, roundIndex: number): FairCutShape {
  const lineUps = roundLineUps(state, roundIndex);
  const custom = customFairCut(state, roundIndex);
  return fairCutShape(
    lineUps,
    custom ? customFairCutSurvivors(custom, lineUps) : fairCutSurvivors(state.rounds[roundIndex], lineUps),
  );
}

/**
 * The one switch for the fair cut: the round is one that cuts by "so many per room plus lucky losers" (single
 * elimination, Semis, a double elimination winners or losers round), not a standings cut-off, the Final, the grand
 * final, Kings Valley or a waterfall. Every tournament is read this way.
 */
export function usesFairCut(state: TournamentState, roundIndex: number): boolean {
  const round = state.rounds[roundIndex];
  if (!round) return false;
  return roundCoversFairCut(round) && !isStandingsCutoffRound(state, roundIndex);
}

/** The kind of round the fair cut covers (a standings cut-off is a Qual, Swiss or group-stage round, which this leaves out). */
export function roundCoversFairCut(round: TournamentRound): boolean {
  if (round.isFinal || round.isNoElim) return false;
  if (round.bracket) return round.bracket === 'winners' || round.bracket === 'losers';
  return !(
    round.isQual ||
    round.isSwiss ||
    round.isGroupStage ||
    round.isKingsValley ||
    round.isWaterfall ||
    round.standingsRoutes
  );
}

/** Share of the pool strictly below `value`, equal values counting half. */
function percentileOf(pool: readonly number[], value: number): number {
  const below = pool.filter((other) => other < value).length;
  const equal = pool.filter((other) => other === value).length;
  return (below + equal / 2) / pool.length;
}

/**
 * The relative scores of every room of each line-up size that a round's cut compares against: the rounds from the first
 * up to and including `roundIndex`, or for a Custom bracket round the cut shares, only the rounds surely played when it
 * is sent on (`customCutPoolRounds`), so dependency play, column play and a replay all read the same pool.
 */
export function sizePools(state: TournamentState, roundIndex: number): Map<number, number[]> {
  if (customFairCut(state, roundIndex)) return customCutPools(state, roundIndex);
  return poolsOver(
    state,
    Array.from({ length: roundIndex + 1 }, (_, index) => index),
  );
}

/** The pool of a Custom bracket round the fair cut shares: its `customCutPoolRounds` only. */
function customCutPools(state: TournamentState, roundIndex: number): Map<number, number[]> {
  return poolsOver(state, customCutPoolRounds(state.rounds, roundIndex));
}

/** The relative scores of every room of each line-up size, in the `rounds` given. */
function poolsOver(state: TournamentState, rounds: readonly number[]): Map<number, number[]> {
  const pools = new Map<number, number[]>();
  for (const index of rounds) {
    const rooms = new Set(
      (state.assignments[index] ?? []).flatMap((entry) => (entry.room === null ? [] : [entry.room])),
    );
    for (const room of rooms) {
      const size = presentUnitCount(state, index, room);
      const scored = scoreRoom(state, index, room, 0);
      if (size < 2 || comparableRoomTotal(scored) <= 0) continue;
      const pool = pools.get(size) ?? [];
      pool.push(...scored.map((entry) => relativeRoomShare(entry, scored)));
      pools.set(size, pool);
    }
  }
  return pools;
}

/** One unit of a contested room, with where it finished. */
export interface FairCutUnit {
  name: string;
  room: number;
  /** Place in its room, manual tie-breaks included. */
  place: number;
  /** Score relative to the room average (1 = average). */
  relative: number;
  /** The room has a score above 0. An all-zero room's units rank after every scored unit at their place. */
  roomScored: boolean;
}

interface FairCutGroupResult extends FairCutGroup {
  /** The group's units best first: place, then relative score, then room number; an all-zero room's units last of their place. */
  ranked: FairCutUnit[];
  /** How many units the rank keeps once the spare cuts the group took are counted. */
  keep: number;
  /** The units at the group's chance places, place first and best first within a place: the group's lucky-loser race. Empty when the group has no chance place. */
  candidates: FairCutUnit[];
}

export interface SpareCutContender {
  size: number;
  unit: FairCutUnit;
  /** Share of the same-size rooms' relative scores below this unit's, so far (0 to 1; -1 for an all-zero room). */
  percentile: number;
}

/** One spare cut: the groups it was contested between, and the unit that goes out. */
export interface SpareCutResult {
  contenders: SpareCutContender[];
  out: SpareCutContender;
}

export interface FairCutResult {
  /** Lone units and the units the cut keeps: places up to `direct` in room order, then the lucky losers (`isLucky`). */
  advancing: Array<{ name: string; isLucky: boolean }>;
  luckyNames: string[];
  /** Every other unit placed in the round's rooms, in room order. */
  eliminated: string[];
  groups: FairCutGroupResult[];
  spareCuts: SpareCutResult[];
  /** Units exactly level where the cut decides who goes on: the organiser's cards, settled or not. */
  ties: FairCutTie[];
}

/**
 * Units exactly level where the cut decides who goes on: within a size, the run at the keep boundary; in a spare cut,
 * the contenders level on percentile and relative score. The organiser picks `spots` of them to go on.
 */
export interface FairCutTie {
  kind: 'fair-cut';
  key: string;
  roundIndex: number;
  players: Array<{ name: string; room: number }>;
  rm: null;
  spots: number;
}

/** The key of the decision on a round's tie within one room size. */
export function fairCutTieKey(roundIndex: number, size: number): string {
  return `r${roundIndex}-fair-cut-${size}`;
}

/** The key of the decision on a round's `cutIndex`-th spare cut (from 0). */
export function fairCutSpareTieKey(roundIndex: number, cutIndex: number): string {
  return `r${roundIndex}-fair-cut-spare-${cutIndex}`;
}

/** Whether `key` is one of the round's fair-cut tie keys. */
export function isFairCutTieKey(roundIndex: number, key: string): boolean {
  return key.startsWith(`r${roundIndex}-fair-cut-`);
}

function rankKey(unit: FairCutUnit): number {
  return unit.roomScored ? unit.relative : -1;
}

/** Best first: place, then relative score, then the lower room number (the fallback until a tie is decided). */
function compareRanked(first: FairCutUnit, second: FairCutUnit): number {
  return first.place - second.place || rankKey(second) - rankKey(first) || first.room - second.room;
}

/** The same relative score, or both from rooms that scored all zeros. */
function sameRank(first: FairCutUnit, second: FairCutUnit): boolean {
  if (first.roomScored !== second.roomScored) return false;
  return !first.roomScored || sameRoomShare(first.relative, second.relative);
}

/** How a unit stands against another of the same place and size: ahead, behind, or level (the same relative score, or both from all-zero rooms). */
export function standsAgainstUnit(unit: FairCutUnit, other: FairCutUnit): 'ahead' | 'behind' | 'level' {
  if (sameRank(unit, other)) return 'level';
  return rankKey(unit) > rankKey(other) ? 'ahead' : 'behind';
}

/** Two units of a size the rank cannot separate: the same place and the same relative score. */
function levelInSize(first: FairCutUnit, second: FairCutUnit): boolean {
  return first.place === second.place && sameRank(first, second);
}

function tiePlayers(units: readonly FairCutUnit[]): FairCutTie['players'] {
  return units.map(({ name, room }) => ({ name, room }));
}

/**
 * A size's ranked units with its tie at the keep boundary decided: the run level with the last unit kept, when it
 * reaches past it, has the organiser's picks first (else the room order stays). The tie is added to `ties`.
 */
function decideBoundaryRun(
  state: TournamentState,
  roundIndex: number,
  size: number,
  ranked: FairCutUnit[],
  keep: number,
  ties: FairCutTie[],
): FairCutUnit[] {
  const last = ranked[keep - 1];
  const next = ranked[keep];
  if (!last || !next || !levelInSize(last, next)) return ranked;
  let start = keep - 1;
  while (start > 0 && levelInSize(ranked[start - 1], last)) start -= 1;
  let end = keep + 1;
  while (end < ranked.length && levelInSize(ranked[end], last)) end += 1;
  const run = ranked.slice(start, end);
  const key = fairCutTieKey(roundIndex, size);
  const players = tiePlayers(run);
  ties.push({ kind: 'fair-cut', key, roundIndex, players, rm: null, spots: keep - start });
  const decided = withPicksFirst(run, heldTieDecision(state, key, { players }).ranked);
  return [...ranked.slice(0, start), ...decided, ...ranked.slice(end)];
}

function contestedRoomUnits(state: TournamentState, roundIndex: number, room: number): FairCutUnit[] {
  const ordered = orderRoomByScore(scoreRoom(state, roundIndex, room, 0), roundIndex, room, state);
  const roomScored = comparableRoomTotal(ordered) > 0;
  return ordered.map((entry, index) => ({
    name: entry.name,
    room,
    place: index + 1,
    relative: relativeRoomShare(entry, ordered),
    roomScored,
  }));
}

function contender(unit: FairCutUnit, size: number, pools: Map<number, number[]>): SpareCutContender {
  const percentile = unit.roomScored ? percentileOf(pools.get(size) ?? [], unit.relative) : -1;
  return { size, unit, percentile };
}

/** Negative when the first contender ranks lower: lower percentile, then lower relative score. */
function compareContenders(first: SpareCutContender, second: SpareCutContender): number {
  return first.percentile - second.percentile || rankKey(first.unit) - rankKey(second.unit);
}

/** Contenders the spare cut cannot separate: the same percentile and the same relative score. */
function levelContenders(first: SpareCutContender, second: SpareCutContender): boolean {
  return sameRoomShare(first.percentile, second.percentile) && sameRank(first.unit, second.unit);
}

/**
 * The group whose contender goes out in the `cutIndex`-th spare cut: the lowest ranked. Contenders level with it are a
 * tie, added to `ties`: the organiser's picks stay, then the lower room, and the last goes out.
 */
function spareCutLoser(
  state: TournamentState,
  roundIndex: number,
  cutIndex: number,
  contenders: Array<{ index: number; contender: SpareCutContender }>,
  ties: FairCutTie[],
): number {
  const lowest = contenders.reduce((low, entry) =>
    compareContenders(entry.contender, low.contender) < 0 ? entry : low,
  );
  const level = contenders.filter((entry) => levelContenders(entry.contender, lowest.contender));
  if (level.length < 2) return lowest.index;
  const key = fairCutSpareTieKey(roundIndex, cutIndex);
  const players = tiePlayers(level.map(({ contender: { unit } }) => unit));
  ties.push({ kind: 'fair-cut', key, roundIndex, players, rm: null, spots: level.length - 1 });
  const byRoom = level
    .map(({ index, contender: { unit } }) => ({ name: unit.name, room: unit.room, index }))
    .sort((first, second) => first.room - second.room);
  const staying = withPicksFirst(byRoom, heldTieDecision(state, key, { players }).ranked);
  return staying[staying.length - 1].index;
}

/**
 * Who advances from a covered round (`usesFairCut`), from the scores so far. A unit with no score counts as a last
 * place, as today, so the result is live while a round is being played. Percentiles read the rounds up to this one only.
 */
export function fairCutAdvancement(state: TournamentState, roundIndex: number): FairCutResult {
  const lineUps = roundLineUps(state, roundIndex);
  return cutWithSurvivors(state, roundIndex, {
    lineUps,
    survivors: fairCutSurvivors(state.rounds[roundIndex], lineUps),
    pools: sizePools(state, roundIndex),
  });
}

/**
 * Who goes on from a Custom bracket round the fair cut shares (`customFairCut`, of the same `round`): the cut's target,
 * less the lone units, is what its contested rooms send on. `round` is the round as passed (an edited one, in the live
 * edit's replay), so the line-ups and the pool never read a stored round the edit replaces.
 */
export function customFairCutAdvancement(
  state: TournamentState,
  roundIndex: number,
  cut: CustomFairCut,
  round: TournamentRound = state.rounds[roundIndex],
): FairCutResult {
  const lineUps = roundLineUps(state, roundIndex, round);
  return cutWithSurvivors(state, roundIndex, {
    lineUps,
    survivors: customFairCutSurvivors(cut, lineUps),
    pools: customCutPools(state, roundIndex),
  });
}

/** Whether the fair cut decides who goes on from the round: a covered round (`usesFairCut`), or a Custom bracket round it shares (`customFairCut`). */
export function decidedByFairCut(state: TournamentState, roundIndex: number): boolean {
  return usesFairCut(state, roundIndex) || customFairCut(state, roundIndex) !== null;
}

/** The fair cut's result for any round it decides (`decidedByFairCut`). Null for any other round. */
export function fairCutResultOf(state: TournamentState, roundIndex: number): FairCutResult | null {
  const custom = customFairCut(state, roundIndex);
  if (custom) return customFairCutAdvancement(state, roundIndex, custom);
  return usesFairCut(state, roundIndex) ? fairCutAdvancement(state, roundIndex) : null;
}

/** What a cut is made of: the round's line-ups, the contested rooms' units that go on, and the pools its percentiles read. */
interface CutInput {
  lineUps: readonly number[];
  survivors: number;
  pools: Map<number, number[]>;
}

/** The cut itself. */
function cutWithSurvivors(
  state: TournamentState,
  roundIndex: number,
  { lineUps, survivors, pools }: CutInput,
): FairCutResult {
  const plan = planCut(lineUps, survivors);
  const shapes = plan.groups.map((_, index) => describeGroup(plan, index));

  const unitsByRoom = new Map<number, FairCutUnit[]>();
  lineUps.forEach((size, index) => {
    if (size >= 1) unitsByRoom.set(index + 1, contestedRoomUnits(state, roundIndex, index + 1));
  });
  const ranked = plan.groups.map((group) =>
    group.rooms.flatMap((room) => unitsByRoom.get(room) ?? []).sort(compareRanked),
  );
  const nextInLine = (index: number, taken: readonly number[]): SpareCutContender => {
    const group = plan.groups[index];
    return contender(ranked[index][group.units - group.whole - taken[index] - 1], group.size, pools);
  };

  const spareCuts: SpareCutResult[] = [];
  const ties: FairCutTie[] = [];
  const choose: SpareChoice = (eligible, cuts) => {
    const cutIndex = cuts.reduce((sum, count) => sum + count, 0);
    const contenders = eligible.map((index) => ({ index, contender: nextInLine(index, cuts) }));
    return spareCutLoser(state, roundIndex, cutIndex, contenders, ties);
  };
  const taken = allocateSpares(plan, choose, (cut) => {
    spareCuts.push({
      contenders: cut.eligible.map((index) => nextInLine(index, cut.taken)),
      out: nextInLine(cut.loser, cut.taken),
    });
  });

  const advancingNames = new Set<string>();
  const luckyUnits: FairCutUnit[] = [];
  const groups = plan.groups.map((group, index): FairCutGroupResult => {
    const shape = shapes[index];
    const keep = group.units - group.whole - taken[index];
    const ordered = decideBoundaryRun(state, roundIndex, group.size, ranked[index], keep, ties);
    for (const unit of ordered.slice(0, keep)) {
      advancingNames.add(unit.name);
      // Beyond the places through, a kept unit is lucky, an all-zero room's too: it ranks after every scored one.
      if (unit.place > shape.direct) luckyUnits.push(unit);
    }
    const chancePlaces = new Set(shape.chancePlaces.map((place) => place.place));
    const candidates = ordered.filter((unit) => chancePlaces.has(unit.place));
    return { ...shape, ranked: ordered, keep, candidates };
  });
  const luckyNames = luckyUnits
    .sort((first, second) => rankKey(second) - rankKey(first) || first.room - second.room)
    .map((unit) => unit.name);
  const luckySet = new Set(luckyNames);

  const advancing: FairCutResult['advancing'] = [];
  const eliminated: string[] = [];
  for (const room of lineUps.keys()) {
    const units = unitsByRoom.get(room + 1) ?? [];
    for (const unit of units) {
      if (luckySet.has(unit.name)) continue;
      if (units.length === 1 || advancingNames.has(unit.name))
        advancing.push({ name: unit.name, isLucky: false });
      else eliminated.push(unit.name);
    }
    // The absentees were left out of the cut, which never gives them a spot.
    eliminated.push(...absentInRoom(state, roundIndex, room + 1));
  }
  advancing.push(...luckyNames.map((name) => ({ name, isLucky: true })));
  return { advancing, luckyNames, eliminated, groups, spareCuts, ties };
}

/**
 * The present units the fair cut leaves out of a round, best first, in groups of units nothing separates. Within a size,
 * the size's rank (place, then relative score) with its tie decided; across sizes, the next unit of each size compared as
 * the spare cut compares them (the higher percentile, then the higher relative score). Units level by that comparison,
 * or at the same place and score within a size, share a group. Applies to a covered round (`usesFairCut`) and to a
 * Custom bracket round the cut shares whose rest is out; null for any other round.
 */
export function fairCutOutOrder(state: TournamentState, roundIndex: number): string[][] | null {
  const custom = customFairCut(state, roundIndex);
  if (custom ? custom.rest !== null : !usesFairCut(state, roundIndex)) return null;
  const result = fairCutResultOf(state, roundIndex);
  if (!result) return null;
  const pools = sizePools(state, roundIndex);
  const queues = result.groups.map((group) =>
    group.ranked.slice(group.keep).map((unit) => contender(unit, group.size, pools)),
  );
  const order: SpareCutContender[][] = [];
  for (let next = nextOut(queues); next; next = nextOut(queues)) {
    const group = order.at(-1);
    const last = group?.at(-1);
    if (group && last && levelOut(last, next)) group.push(next);
    else order.push([next]);
  }
  return order.map((group) => group.map((entry) => entry.unit.name));
}

/** Takes the best next unit over the sizes' queues (the higher percentile, then the higher relative score), or null when all are empty. */
function nextOut(queues: SpareCutContender[][]): SpareCutContender | null {
  let best: SpareCutContender[] | null = null;
  for (const queue of queues) {
    if (queue.length > 0 && (!best || compareContenders(queue[0], best[0]) > 0)) best = queue;
  }
  return best?.shift() ?? null;
}

/** Two units of the out order nothing separates: within a size, the same place and score; across sizes, level contenders. */
function levelOut(first: SpareCutContender, second: SpareCutContender): boolean {
  return first.size === second.size ? levelInSize(first.unit, second.unit) : levelContenders(first, second);
}

/** Every contested room is scored and has no absence question open: the cut's ties can be settled. */
function contestedRoomsComplete(state: TournamentState, roundIndex: number): boolean {
  return roundLineUps(state, roundIndex).every(
    (size, index) =>
      size < 2 ||
      (isRoomScored(state, roundIndex, index + 1) &&
        unitsAwaitingAnswer(state, roundIndex, index + 1).size === 0),
  );
}

/**
 * The fair-cut ties of a round the organiser has to settle (a covered round, or a Custom bracket round the cut shares):
 * none for a round outside the fair cut, and none while a contested room is being scored (the room order stands in
 * until then, so no card flickers).
 */
export function fairCutTies(state: TournamentState, roundIndex: number): FairCutTie[] {
  if (!decidedByFairCut(state, roundIndex) || !contestedRoomsComplete(state, roundIndex)) return [];
  return fairCutResultOf(state, roundIndex)?.ties ?? [];
}

/** One unit in a group's lucky-loser race. */
interface FairCutRaceUnit {
  name: string;
  room: number;
  relative: number;
  /** The room has a score above 0; an all-zero room's unit has no share to show. */
  hasPoints: boolean;
  /** Among the lucky losers if the round ended now. */
  leading: boolean;
  /** Its group can still take a spare cut, and this unit is the one in line for it. */
  spareCut: boolean;
}

/** The lucky-loser race of one room size. */
interface FairCutRaceGroup {
  size: number;
  rooms: number;
  minSpots: number;
  maxSpots: number;
  units: FairCutRaceUnit[];
}

export interface FairCutRace {
  groups: FairCutRaceGroup[];
  spareCuts: SpareCutResult[];
}

/**
 * The live lucky-loser race of a round the fair cut decides (`decidedByFairCut`) with two or more room sizes: per size
 * that has lucky spots, its chance-place units of the scored rooms best first, and the spare-cut contests as they stand.
 * Null for any other round. Read from `fairCutResultOf`, so it can never disagree with the advance.
 */
export function fairCutRace(state: TournamentState, roundIndex: number): FairCutRace | null {
  const result = fairCutResultOf(state, roundIndex);
  if (!result || result.groups.length < 2) return null;
  const leading = new Set(result.luckyNames);
  const inLine = new Set(result.spareCuts.flatMap((cut) => cut.contenders.map((entry) => entry.unit.name)));
  const groups = result.groups
    .filter((group) => group.maxSpots > 0)
    .map((group): FairCutRaceGroup => ({
      size: group.size,
      rooms: group.rooms.length,
      minSpots: group.minSpots,
      maxSpots: group.maxSpots,
      // A room lists its candidate once every unit has a score (typed zeros count); "still playing" covers the rest.
      units: group.candidates
        .filter((unit) => isRoomScored(state, roundIndex, unit.room))
        .map((unit) => ({
          name: unit.name,
          room: unit.room,
          relative: unit.relative,
          hasPoints: unit.roomScored,
          leading: leading.has(unit.name),
          spareCut: group.mayTakeSpare && inLine.has(unit.name),
        })),
    }));
  return { groups, spareCuts: result.spareCuts };
}
