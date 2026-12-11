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
import {
  beats,
  everyPairMet,
  type Meetings,
  meetingsOf,
  roomShareNote,
  tieBreakNote,
  tieBreakRun,
  type TieBreakRun,
} from './tie-break-note';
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
  /** The round it was played in (an index into `state.rounds`), for the Tie-break column's words. */
  roundIndex?: number;
}

/** The match a group room's outcomes record, if it was played by two units that both have a place. */
export function playedMatchOf(group: string, outcomes: readonly NamedOutcome[]): GroupMatchPoints | null {
  if (outcomes.length !== 2 || outcomes.some((outcome) => outcome.rank === null)) return null;
  return {
    group,
    points: Object.fromEntries(outcomes.map((outcome) => [outcome.name, outcome.points])),
    roundIndex: outcomes[0].roundIndex,
  };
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

/** A level of units still level after a mini-table split, with the mini-table that last compared them. */
interface HeadToHeadLevel<T> {
  units: T[];
  table: Map<string, number>;
}

/**
 * A run of level units split into levels, best first: ordered by its mini-table, then each smaller group still level on
 * it ordered again by the matches among only its members, until a group is the whole run it was cut from (a cycle) and
 * stays level. Each level carries the mini-table that last compared its units.
 */
function splitIntoLevels<T extends { name: string }>(
  run: T[],
  matches: readonly GroupMatchPoints[],
): Array<HeadToHeadLevel<T>> {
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
  if (groups.length === 1) return [{ units: groups[0], table: points }];
  return groups.flatMap((group) =>
    group.length < 2 ? [{ units: group, table: points }] : splitIntoLevels(group, matches),
  );
}

/** The mini-table as the note keeps it: every unit of it with its points, best first. */
function miniTableRows(table: Map<string, number>): Array<{ name: string; points: number }> {
  return [...table]
    .map(([name, points]) => ({ name, points }))
    .sort((first, second) => second.points - first.points);
}

/** The units of a level in room-share order: best room share first, level units in the order they came. */
function byRoomShare<T extends { roomShare?: number | null }>(units: T[]): T[] {
  return [...units].sort((first, second) =>
    sameRoomShare(first.roomShare ?? null, second.roomShare ?? null)
      ? 0
      : (second.roomShare ?? 0) - (first.roomShare ?? 0),
  );
}

/**
 * One run of units level on points per match, best first: by head to head, and units still level on it by room share.
 * Each carries the points it took from the run's matches (`headToHead`, the first mini-table, for display) and the
 * position its final head-to-head level starts at (`headToHeadLevel`): units still level after every split share it,
 * and its note (`tieBreak`): head to head for a unit its own level placed, room share for the others.
 * `firstPosition` is where the run starts inside the level run it was cut from (after units Sweep placed first);
 * `note` holds what the notes of that level run share.
 */
function orderByHeadToHead(
  run: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  note: TieBreakRun,
  firstPosition = 0,
): TournamentStanding[] {
  const points = miniTable(run, matches);
  let position = firstPosition;
  return splitIntoLevels(run, matches).flatMap(({ units, table }) => {
    const start = position;
    position += units.length;
    const blockNames = units.map((entry) => entry.name);
    return byRoomShare(units).map((entry) => ({
      ...entry,
      headToHead: points.get(entry.name) ?? 0,
      headToHeadLevel: start,
      tieBreak:
        units.length === 1
          ? tieBreakNote(entry.name, 'head-to-head', note, { miniTable: miniTableRows(table) })
          : roomShareNote(entry.name, blockNames, note),
    }));
  });
}

/**
 * A run of units level on points in which not every two met, ordered by Sweep: a unit that beat every other goes
 * first, else a unit that lost to every other goes last, and the units left start again (all met: head to head; else
 * Sweep; else room share). Units no placement reaches keep the room-share order the run came in, level with each other
 * for the organiser if their room share is level too. The placed units each have their own level; the units left share
 * the block's. A run Sweep places nobody of comes back as room share's, with no levels.
 */
function orderWithSweep(
  run: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  meetings: Meetings,
): TournamentStanding[] {
  const top: Array<{ unit: TournamentStanding; over: number }> = [];
  const bottom: Array<{ unit: TournamentStanding; over: number }> = [];
  let rest = run;
  let allMet = false;
  while (rest.length >= 2 && !allMet) {
    allMet = everyPairMet(rest, meetings);
    if (allMet) break;
    const sweeper = rest.find((unit) =>
      rest.every((other) => other === unit || beats(meetings, unit.name, other.name)),
    );
    const loser = sweeper
      ? undefined
      : rest.find((unit) => rest.every((other) => other === unit || beats(meetings, other.name, unit.name)));
    // How many of the run it beat (or lost to): the units still level, and those already placed on the far side.
    if (sweeper) top.push({ unit: sweeper, over: rest.length - 1 + bottom.length });
    else if (loser) bottom.unshift({ unit: loser, over: rest.length - 1 + top.length });
    else break;
    rest = rest.filter((unit) => unit !== (sweeper ?? loser));
  }
  const swept = [
    ...top.map(({ unit, over }) => ({ name: unit.name, kind: 'beat-all' as const, over })),
    ...bottom.map(({ unit, over }) => ({ name: unit.name, kind: 'lost-to-all' as const, over })),
  ];
  const note = tieBreakRun(run, meetings, swept);
  if (swept.length === 0) {
    return run.map((unit) => ({ ...unit, tieBreak: roomShareNote(unit.name, note.names, note) }));
  }
  const restNames = rest.map((unit) => unit.name);
  const block = allMet
    ? orderByHeadToHead(rest, matches, note, top.length)
    : rest.map((unit) => ({
        ...unit,
        headToHeadLevel: top.length,
        tieBreak: roomShareNote(unit.name, restNames, note),
      }));
  return [
    ...top.map(({ unit, over }, index) => ({
      ...unit,
      headToHeadLevel: index,
      tieBreak: tieBreakNote(unit.name, 'beat-all', note, { over }),
    })),
    ...block,
    ...bottom.map(({ unit, over }, index) => ({
      ...unit,
      headToHeadLevel: run.length - bottom.length + index,
      tieBreak: tieBreakNote(unit.name, 'lost-to-all', note, { over }),
    })),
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
 * room share; units level on that too stay level, for the organiser. `matches` are the table's played matches. Every
 * unit with a result also carries a note of how it was placed (`TournamentStanding.tieBreak`), for the Tie-break column.
 */
export function withHeadToHead(
  table: TournamentStanding[],
  matches: readonly GroupMatchPoints[],
  options: HeadToHeadOptions = {},
): TournamentStanding[] {
  const output: TournamentStanding[] = [];
  const meetings = meetingsOf(matches);
  for (const { first, last } of levelRuns(table, (entry, start) =>
    samePoints(rankingPoints(entry), rankingPoints(start)),
  )) {
    const run = table.slice(first, last + 1);
    if (table[first].totalFP === null) output.push(...run);
    else if (run.length < 2)
      output.push({ ...run[0], tieBreak: tieBreakNote(run[0].name, 'none', tieBreakRun(run, meetings)) });
    else if (!options.everyPairMet || everyPairMet(run, meetings)) {
      output.push(...orderByHeadToHead(run, matches, tieBreakRun(run, meetings)));
    } else if (options.sweep) output.push(...orderWithSweep(run, matches, meetings));
    else {
      const note = tieBreakRun(run, meetings);
      output.push(...run.map((unit) => ({ ...unit, tieBreak: roomShareNote(unit.name, note.names, note) })));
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
