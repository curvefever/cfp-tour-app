import { absentInRoom } from './absences';
import {
  activeGroupByes,
  type RoundOutcome,
  type WalkoverKind,
  walkoverOutcome,
  playedOutcomes,
  roundHasBegun,
} from './room-results';
import { rankingPoints, sameRoomShare, samePoints } from './standing-compare';
import { levelRuns } from './level-runs';
import { swapChain } from './swap-chain';
import type { TournamentStanding, TournamentState } from './types';

type NamedOutcome = RoundOutcome & { name: string };

/** Who holds a seat now, and whether its unit was removed: the two questions a group's past matches ask of the names recorded in their rooms. */
export interface GroupSeats {
  holderOf: (name: string) => string;
  isRemoved: (name: string) => boolean;
}

/**
 * A room of a past round still names the unit that played it. A swap hands that seat's line to the replacement
 * (`WithdrawnUnit.replacedBy`, followed through further swaps); a removal during the group stage takes the unit, and
 * so its matches, out of the group. One made after the last group round (a qualifier leaving the bracket) leaves the
 * group's results as they were.
 */
export function groupSeats(state: Pick<TournamentState, 'withdrawnUnits' | 'rounds'>): GroupSeats {
  const lastGroupRound = state.rounds.reduce((last, round, index) => (round.isGroupStage ? index : last), -1);
  const successors = new Map<string, string>();
  const removed = new Set<string>();
  for (const unit of state.withdrawnUnits) {
    if (unit.reason === 'swapped' && unit.replacedBy !== undefined)
      successors.set(unit.name, unit.replacedBy);
    else if (unit.reason === 'removed' && (unit.round === undefined || unit.round <= lastGroupRound)) {
      removed.add(unit.name);
    }
  }
  const holderOf = (name: string) => {
    let holder = name;
    for (const unit of swapChain((seat) => successors.get(seat), name, successors.size + 1)) holder = unit;
    return holder;
  };
  return { holderOf, isRemoved: (name) => removed.has(holderOf(name)) };
}

/** A match played in a group (or in a Swiss or qualification table): the points each of its two units took. Voided matches, no-shows and byes are not matches played. */
export interface GroupMatchPoints {
  group: string;
  points: Record<string, number>;
}

/** The match a group room's outcomes record, if it was played by two units that both have a place. */
export function playedMatchOf(group: string, outcomes: readonly NamedOutcome[]): GroupMatchPoints | null {
  if (outcomes.length !== 2 || outcomes.some((outcome) => outcome.rank === null)) return null;
  return { group, points: Object.fromEntries(outcomes.map((outcome) => [outcome.name, outcome.points])) };
}

/** The points each unit of a run took from the matches among the run's units only. */
function miniTable(
  run: readonly { name: string }[],
  matches: readonly GroupMatchPoints[],
): Map<string, number> {
  const names = new Set(run.map((entry) => entry.name));
  const between = matches.filter((match) => Object.keys(match.points).every((name) => names.has(name)));
  return new Map(
    run.map((entry) => [
      entry.name,
      between.reduce((total, match) => total + (match.points[entry.name] ?? 0), 0),
    ]),
  );
}

/**
 * A run of level units split into levels, best first: ordered by its mini-table, then each smaller group still level on
 * it ordered again by the matches among only its members, until a group is the whole run it was cut from (a cycle) and
 * stays level.
 */
function splitIntoLevels<T extends { name: string }>(run: T[], matches: readonly GroupMatchPoints[]): T[][] {
  const points = miniTable(run, matches);
  const pointsOf = (entry: T) => points.get(entry.name) ?? 0;
  const sorted = [...run].sort((first, second) =>
    samePoints(pointsOf(first), pointsOf(second)) ? 0 : pointsOf(second) - pointsOf(first),
  );
  const groups: T[][] = [];
  for (const entry of sorted) {
    const group = groups.at(-1);
    if (group && samePoints(pointsOf(group[0]), pointsOf(entry))) group.push(entry);
    else groups.push([entry]);
  }
  if (groups.length === 1) return groups;
  return groups.flatMap((group) => (group.length < 2 ? [group] : splitIntoLevels(group, matches)));
}

/**
 * One run of units level on points per match, best first: by head to head, and units still level on it by room share.
 * Each carries the points it took from the run's matches (`headToHead`, the first mini-table, for display) and the
 * position its final head-to-head level starts at (`headToHeadLevel`): units still level after every split share it.
 * `firstPosition` is where the run starts inside the level run it was cut from (after units Sweep placed first).
 */
function orderByHeadToHead(
  run: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  firstPosition = 0,
): TournamentStanding[] {
  const points = miniTable(run, matches);
  let position = firstPosition;
  return splitIntoLevels(run, matches).flatMap((level) => {
    const start = position;
    position += level.length;
    return [...level]
      .sort((first, second) =>
        sameRoomShare(first.roomShare ?? null, second.roomShare ?? null)
          ? 0
          : (second.roomShare ?? 0) - (first.roomShare ?? 0),
      )
      .map((entry) => ({ ...entry, headToHead: points.get(entry.name) ?? 0, headToHeadLevel: start }));
  });
}

/** One key for a pair of units, whichever comes first (a unit name never holds a line break). */
const pairKey = (first: string, second: string) => [first, second].sort().join('\n');

/** Whether every two units of a run played a match against each other. */
function everyPairMet(run: readonly { name: string }[], matches: readonly GroupMatchPoints[]): boolean {
  const met = new Set(
    matches.map((match) => {
      const [first, second] = Object.keys(match.points);
      return pairKey(first, second);
    }),
  );
  return run.every((first, index) =>
    run.slice(index + 1).every((second) => met.has(pairKey(first.name, second.name))),
  );
}

/** The points each of two units took in their meetings, summed, by pair. */
type Meetings = Map<string, Record<string, number>>;

function meetingsOf(matches: readonly GroupMatchPoints[]): Meetings {
  const meetings: Meetings = new Map();
  for (const { points } of matches) {
    const [first, second] = Object.keys(points);
    const key = pairKey(first, second);
    const total = meetings.get(key) ?? { [first]: 0, [second]: 0 };
    total[first] += points[first];
    total[second] += points[second];
    meetings.set(key, total);
  }
  return meetings;
}

/** Whether a unit took more points than another in the meetings they had (two meetings are added up; a level meeting, or none, is nobody's win). */
function beats(meetings: Meetings, unit: string, other: string): boolean {
  const total = meetings.get(pairKey(unit, other));
  return total !== undefined && !samePoints(total[unit], total[other]) && total[unit] > total[other];
}

/**
 * A run of units level on points in which not every two met, ordered by Sweep: a unit that beat every other goes
 * first, else a unit that lost to every other goes last, and the units left start again (all met: head to head; else
 * Sweep; else room share). Units no placement reaches keep the room-share order the run came in, level with each other
 * for the organiser if their room share is level too. The placed units each have their own level; the units left share
 * the block's. A run Sweep places nobody of comes back as it is.
 */
function orderWithSweep(
  run: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  meetings: Meetings,
): TournamentStanding[] {
  const top: TournamentStanding[] = [];
  const bottom: TournamentStanding[] = [];
  let rest = run;
  let middle: TournamentStanding[] | null = null;
  while (rest.length >= 2 && middle === null) {
    if (everyPairMet(rest, matches)) {
      middle = orderByHeadToHead(rest, matches, top.length);
      break;
    }
    const sweeper = rest.find((unit) =>
      rest.every((other) => other === unit || beats(meetings, unit.name, other.name)),
    );
    const loser = sweeper
      ? undefined
      : rest.find((unit) => rest.every((other) => other === unit || beats(meetings, other.name, unit.name)));
    if (sweeper) top.push(sweeper);
    else if (loser) bottom.unshift(loser);
    else break;
    rest = rest.filter((unit) => unit !== (sweeper ?? loser));
  }
  if (top.length === 0 && bottom.length === 0) return run;
  const block = middle ?? rest.map((unit) => ({ ...unit, headToHeadLevel: top.length }));
  return [
    ...top.map((unit, index) => ({ ...unit, headToHeadLevel: index })),
    ...block,
    ...bottom.map((unit, index) => ({ ...unit, headToHeadLevel: run.length - bottom.length + index })),
  ];
}

export interface HeadToHeadOptions {
  /**
   * A run of level units is split by head to head only when every two of its units played each other (a Swiss or a
   * qualification table); otherwise it keeps its room-share order, with no head-to-head points or level. A smaller
   * group of such a run met in full too, so the splits inside it need no check of their own.
   */
  everyPairMet?: boolean;
  /**
   * With `everyPairMet`: a run in which not every two met is ordered by Sweep (`orderWithSweep`) before room share
   * (`pointsVersion` 7, `sweepsHeadToHead`).
   */
  sweep?: boolean;
}

/**
 * A table (ordered by its points: per match in a group) with each run of units level on them ordered by the
 * head-to-head points of the matches they played against each other: two units by their own match, three or more by a
 * mini-table of only those matches (both legs of a double round robin, every meeting summed), and a smaller group still
 * level on it by a mini-table of only its own matches, and so on. Units still level on head to head are ordered by
 * room share; units level on that too stay level, for the organiser. `matches` are the table's played matches.
 */
export function withHeadToHead(
  table: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  options: HeadToHeadOptions = {},
): TournamentStanding[] {
  const output: TournamentStanding[] = [];
  const meetings = options.everyPairMet && options.sweep ? meetingsOf(matches) : null;
  for (const { first, last } of levelRuns(table, (entry, start) =>
    samePoints(rankingPoints(entry), rankingPoints(start)),
  )) {
    const run = table.slice(first, last + 1);
    const counted = run.length >= 2 && table[first].totalFP !== null;
    if (counted && (!options.everyPairMet || everyPairMet(run, matches))) {
      output.push(...orderByHeadToHead(run, matches));
    } else {
      output.push(...(counted && meetings ? orderWithSweep(run, matches, meetings) : run));
    }
  }
  return output;
}

/** The counted group rounds a unit sat out without a counted match: a match void for it, or a bye. `opponentAbsent` is the voided ones whose opponent was absent (not removed). */
export interface GroupRoundMisses {
  voided: number[];
  byes: number[];
  opponentAbsent: number[];
}

/**
 * Per unit (the seat's holder today), the group rounds that have begun in which it had no counted match: a bye, or a
 * match void for it (its opponent was removed, or absent). A unit absent itself is not listed: it has a counted 0.
 */
export function groupRoundMisses(state: TournamentState, seats: GroupSeats): Map<string, GroupRoundMisses> {
  const misses = new Map<string, GroupRoundMisses>();
  const note = (name: string, kind: keyof GroupRoundMisses, roundIndex: number) => {
    const holder = seats.holderOf(name);
    const entry = misses.get(holder) ?? { voided: [], byes: [], opponentAbsent: [] };
    entry[kind].push(roundIndex);
    misses.set(holder, entry);
  };
  state.rounds.forEach((round, roundIndex) => {
    if (!round.isGroupStage || !roundHasBegun(state, roundIndex)) return;
    for (const name of activeGroupByes(state, round)) note(name, 'byes', roundIndex);
    for (let room = 1; room <= round.rooms.length; room += 1) {
      const seated = (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room);
      const lostAUnit = seated.length < 2 || seated.some((entry) => seats.isRemoved(entry.name));
      const absent = lostAUnit ? [] : absentInRoom(state, roundIndex, room);
      if (!lostAUnit && absent.length === 0) continue;
      for (const { name } of seated) {
        if (seats.isRemoved(name) || absent.includes(name)) continue;
        note(name, 'voided', roundIndex);
        if (!lostAUnit) note(name, 'opponentAbsent', roundIndex);
      }
    }
  });
  return misses;
}

/**
 * The win a unit takes from a group match whose opponent did not turn up, when it has no other counted match: what a
 * played clean win gives it, the winner's points of a room of 2 (`walkoverOutcome`).
 */
const OPPONENT_ABSENT_WIN: WalkoverKind = { roomSize: 2, bye: false, walkover: true };

/** Per unit (the seat's holder today), the group rounds it won because its opponent was absent, to count if it has no other counted match. */
export function absentOpponentWins(state: TournamentState, seats: GroupSeats): Map<string, RoundOutcome[]> {
  const wins = new Map<string, RoundOutcome[]>();
  for (const [name, missed] of groupRoundMisses(state, seats)) {
    if (missed.opponentAbsent.length > 0) {
      wins.set(
        name,
        missed.opponentAbsent.map((roundIndex) => walkoverOutcome(state, roundIndex, OPPONENT_ABSENT_WIN)),
      );
    }
  }
  return wins;
}

/** A no-show's match: counted, worth nothing whatever the points table, with no score and no room share. */
function absenceOutcome(roundIndex: number, name: string): NamedOutcome {
  return { name, roundIndex, score: null, rank: null, points: 0, bye: false, share: null };
}

/**
 * What one group room gives each line, under the per-match rules. A room that lost a unit (a removal, in this round
 * or an earlier one) is void for the other unit, whatever was typed. A room with an absent unit is void for the unit
 * that turned up and a counted 0 for the one that did not (both, if both did not). Any other room is played as
 * usual. A bye is no room at all, so it gives nothing. Names are the seat's holder today.
 * `heldBack` is a live round's room not fully scored yet.
 */
export function groupRoomOutcomes(
  state: TournamentState,
  roundIndex: number,
  room: number,
  seats: GroupSeats,
  heldBack: boolean,
): NamedOutcome[] {
  const seated = (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room);
  if (seated.length < 2 || seated.some((entry) => seats.isRemoved(entry.name))) return [];
  const absent = roundHasBegun(state, roundIndex) ? absentInRoom(state, roundIndex, room) : [];
  if (absent.length > 0) return absent.map((name) => absenceOutcome(roundIndex, seats.holderOf(name)));
  if (heldBack) return [];
  const played = playedOutcomes(state, roundIndex, room);
  return played.map((outcome) => ({ ...outcome, name: seats.holderOf(outcome.name) }));
}
