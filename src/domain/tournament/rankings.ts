import { absentInRoom } from './absences';
import { pendingTieNames } from './advancement';
import { fairCutOutOrder } from './fair-cut';
import { groupOutOrder } from './group-out-order';
import { isUncontestedRoom, isWalkoverRoom, relativeRoomShare, scoreRoom } from './room-results';
import { isStandingsCutoffRound } from './cutoff-rounds';
import { compareStandings, sameRoomShare, sameStanding, sameTableStanding } from './standing-compare';
import {
  describeStandings,
  isStandingsRowOut,
  type StandingsDisplay,
  tableCutoffPicks,
} from './standings-display';
import { type RoomExitBand, roundExitRule } from './room-exits';
import { raceOutlook } from './race-outlook';
import { roomRowResult } from './room-row-result';
import { roomRows } from './room-rows';
import { computeGrandFinalRaceState, type GrandFinalRaceState } from './finals';
import { lateJoinersOf } from './late-joiners';
import { isMatchRound, isWinsRound, roomMatch } from './match-format';
import { compareRankScores, getFinalUnitScore, isRoomScored } from './scoring';
import { rosterKeys, unitDisplay } from './roster';
import { comparesBySize, isLadderBracket } from './rule-versions';
import { roundDestinations } from './waterfall-best';
import type {
  RoundAssignment,
  TournamentRound,
  TournamentStanding,
  TournamentState,
  WithdrawnUnit,
} from './types';
import {
  isCurrentRound,
  isRoundDone,
  isRoundReached,
  lastAssignedRound,
  reopenedRounds,
  roundColumn,
  roundsInPlay,
  usesDependencyPlay,
} from './round-columns';

interface RankingDisplay {
  name: string;
  label: string;
  members: string[] | null;
}

export interface ActiveRanking extends RankingDisplay {
  room: number | null;
  isLucky: boolean;
  poolRank: { rank: number; fp: number | null; groupLabel?: string } | null;
  /** Index of the round this unit is routed to but not drawn into yet (it waits in that round's pending pool); `room` is null then. */
  waitingFor?: number;
  /** A unit added while a pooling round was in play: no room yet, drawn in by the round `waitingFor`. */
  joining?: true;
  /** The round the unit is drawn into: one of the rounds of the last drawn column (a column can hold several). Absent while it waits. */
  ri?: number;
}

export interface FinalistRanking extends RankingDisplay {
  total: number;
  rank: number;
  /** The wins this finalist needed, in a WINS Final (`total` is the wins it won); absent elsewhere. */
  needed?: number;
}

export interface EliminatedRanking extends RankingDisplay {
  ri: number;
  round: TournamentRound;
  /** The Kings Valley room, or in a ladder the room's place in its column (the ranking orders by it); undefined in every other round. */
  room?: number;
  /** Null while the round that eliminated it is still in play: other rooms may still be playing. */
  rank: number | null;
  /** The room (1-based) it played the round that eliminated it in. */
  seat: number;
  /** Its place in that room by score; units with level scores share a place. */
  place: number;
  /** It was absent from the room that eliminated it: it ranks last of that round, below every present unit eliminated in it. */
  absent: boolean;
  /** A standings cut eliminated it (the last pooling round), so its standing says more than its room. */
  atCut: boolean;
  /** Its place in the pooling standings (in its group's table, for a Group Stage); null when it has none. */
  poolRank: { rank: number; groupLabel?: string } | null;
}

interface TournamentRankings {
  stillActive: ActiveRanking[];
  finalComplete: boolean;
  finalists: FinalistRanking[];
  eliminatedList: EliminatedRanking[];
  dnfList: WithdrawnUnit[];
  absentFromStart: WithdrawnUnit[];
  lastRound: TournamentRound;
  lastRi: number;
}

/**
 * Whether the Final, the last drawn round, is complete: the race Grand Final decided, or every game of the plain
 * Final scored for every finalist (real keys only). False while the last drawn round is not a Final.
 */
export function isFinalComplete(state: TournamentState): boolean {
  const lastRi = lastAssignedRound(state);
  const round = state.rounds[lastRi];
  if (!round?.isFinal) return false;
  if (round.bracket === 'grand-final')
    return Boolean(computeGrandFinalRaceState(state, lastRi, round)?.decided);
  if (isMatchRound(round)) return Boolean(roomMatch(state, lastRi, 1)?.complete);
  const games = Array.from({ length: round.numGames ?? 0 }, (_, index) => index + 1);
  const assignments = state.assignments[lastRi] ?? [];
  return (
    assignments.length > 0 &&
    assignments.every((assignment) =>
      games.every((game) => getFinalUnitScore(state, assignment.name, game, null) !== null),
    )
  );
}

/** A finalist before ranking: the value shown (`total`), what ranks the finalist (`score`, which is `total` unless a WINS Final ranks by the wins still needed) and its tiebreak. */
interface FinalistValue {
  name: string;
  total: number;
  tiebreak?: number;
  score?: number;
  needed?: number;
}

/** The finalists of a decided Best-of or WINS Final, best first: the value shown is the wins, the rank score (wins, or the wins still needed) orders them, the total score ranks the rest. */
function bestOfFinalists(state: TournamentState, roundIndex: number): FinalistValue[] {
  return (roomMatch(state, roundIndex, 1)?.units ?? [])
    .map((unit) => ({
      name: unit.name,
      total: unit.wins,
      tiebreak: unit.total,
      score: unit.rank.score,
      ...(isWinsRound(state.rounds[roundIndex]) ? { needed: unit.needed } : {}),
    }))
    .sort((first, second) => compareRankScores(first, second));
}

/** Where an eliminated unit stood in the table that decided its standings cut. */
interface CutPlacement {
  /** Position in its table (its group's table, for a Group Stage). */
  place: number;
  standing: TournamentStanding;
  /** The organiser picked this unit in a cut-off tie, so it never shares a rank. */
  resolved: boolean;
  /** Out at a group stage, in a marked tournament: its level in the group out order (`groupOutOrder`), which ranks it before its place does. */
  sizeOrder?: number;
}

/** Each unit's placement in the standings tables, for ordering the units a standings cut eliminates. */
function cutPlacements(state: TournamentState, display: StandingsDisplay | null): Map<string, CutPlacement> {
  const placements = new Map<string, CutPlacement>();
  const tables = display?.tables ?? [];
  for (const table of tables) {
    const resolved = tableCutoffPicks(state, tables, table).get(table.key) ?? [];
    for (const [place, standing] of table.entries.entries()) {
      placements.set(standing.name, { place, standing, resolved: resolved.includes(standing.name) });
    }
  }
  return placements;
}

/** What the round that eliminated a unit says about it: its place and relative share in its room, and the Kings Valley room. */
interface RoundElimination {
  ri: number;
  round: TournamentRound;
  /** Place in its room by score: 1 + the units with a strictly higher score, so level scores share a place. */
  place: number;
  /** Score relative to the room average (1 = average); an all-zero room gives everyone 1. */
  share: number;
  room?: number;
  /** The room it played in, 1-based, whatever the round. */
  seat: number;
  /** It was absent from that room: it ranks below every present unit eliminated in the same round (the Kings Valley room first). */
  absent?: true;
  /** Its group's position in the fair cut's out order of the round (`fairCutOutOrder`), in a marked tournament: it ranks by that, not by place. */
  cutOrder?: number;
}

interface EliminatedEntry extends RoundElimination {
  name: string;
  /** Set when a standings cut eliminated the unit: its placement in the table that decided the cut. */
  cut?: CutPlacement;
  /** The unit's pooling placement, whatever eliminated it: the last tie-break between units level in the room. */
  standing?: CutPlacement;
}

/** By the group out order's level when both have one, else by place (a Group Stage: then by standing). */
function compareCutPlacement(first: CutPlacement, second: CutPlacement, perGroup: boolean): number {
  const byPlace = first.place - second.place;
  if (first.sizeOrder !== undefined && second.sizeOrder !== undefined) {
    return first.sizeOrder - second.sizeOrder || byPlace;
  }
  return perGroup && byPlace === 0 ? compareStandings(first.standing, second.standing) : byPlace;
}

/**
 * Level: the same group out order level when both have one, else the same standing: in a Group Stage at the same place
 * of different groups (`sameStanding`, no head to head across groups), in one Swiss or qualification table level in it
 * (`sameTableStanding`); never a unit the organiser picked.
 */
function sameCutPlacement(first: CutPlacement, second: CutPlacement, perGroup: boolean): boolean {
  if (first.resolved || second.resolved) return false;
  if (first.sizeOrder !== undefined && second.sizeOrder !== undefined)
    return first.sizeOrder === second.sizeOrder;
  if (perGroup) return first.place === second.place && sameStanding(first.standing, second.standing);
  return sameTableStanding(first.standing, second.standing);
}

/** The earlier pooling placement, compared the way the cut compares it; a unit with a placement comes before one without, and neither having one is level. */
function compareStandingFallback(first: EliminatedEntry, second: EliminatedEntry, perGroup: boolean): number {
  if (first.standing && second.standing)
    return compareCutPlacement(first.standing, second.standing, perGroup);
  if (first.standing || second.standing) return first.standing ? -1 : 1;
  return 0;
}

function sameStandingFallback(first: EliminatedEntry, second: EliminatedEntry, perGroup: boolean): boolean {
  if (first.standing && second.standing) return sameCutPlacement(first.standing, second.standing, perGroup);
  return !first.standing && !second.standing;
}

/**
 * Two units eliminated in the same round, neither at a standings cut: lower Kings Valley room, a present unit before an
 * absentee, then the fair cut's out order where it has one (else lower place in the room, then higher room share), then
 * the pooling standings. Absentees of a round have no place or share to compare: they follow the pooling standings.
 */
function compareWithinRound(first: EliminatedEntry, second: EliminatedEntry, perGroup: boolean): number {
  if (first.room !== undefined && second.room !== undefined && first.room !== second.room) {
    return first.room - second.room; // lower room number (closer to the top) ranks higher
  }
  if (Boolean(first.absent) !== Boolean(second.absent)) return first.absent ? 1 : -1;
  if (first.absent) return compareStandingFallback(first, second, perGroup);
  return compareInRoom(first, second) || compareStandingFallback(first, second, perGroup);
}

/** Two present units out of one round, by the fair cut's out order when both have a place in it, else by place then room share. 0: level. */
function compareInRoom(first: RoundElimination, second: RoundElimination): number {
  if (first.cutOrder !== undefined && second.cutOrder !== undefined) return first.cutOrder - second.cutOrder;
  if (first.place !== second.place) return first.place - second.place;
  return sameRoomShare(first.share, second.share) ? 0 : second.share - first.share;
}

/**
 * Later elimination first; at a standings cut by place in the table (a Group Stage: by place in the group, then by
 * standing; a marked Group Stage by the group out order, place first only within a group size); else see compareWithinRound.
 * `eliminatedIn` says when a round's units went out: the round itself, or in a ladder its column, whose rooms then
 * rank top first (`ladderRoomOf`).
 */
function compareEliminated(perGroup: boolean, eliminatedIn: (roundIndex: number) => number) {
  return (first: EliminatedEntry, second: EliminatedEntry): number => {
    const later = eliminatedIn(second.ri) - eliminatedIn(first.ri);
    if (later !== 0) return later;
    if (first.cut && second.cut) return compareCutPlacement(first.cut, second.cut, perGroup);
    if (first.cut || second.cut) return first.cut ? -1 : 1;
    return compareWithinRound(first, second, perGroup);
  };
}

/** Neighbours in the eliminated order share a rank when nothing separates them: the same standing at a cut (a marked Group Stage: the same level of the group out order), else the same Kings Valley room, place and room share (or group of the fair cut's out order) and pooling standing. */
function sharesRank(previous: EliminatedEntry, current: EliminatedEntry, perGroup: boolean): boolean {
  if (previous.ri !== current.ri) return false;
  if (previous.cut && current.cut) return sameCutPlacement(previous.cut, current.cut, perGroup);
  if (previous.cut || current.cut) return false;
  return (
    previous.room === current.room &&
    Boolean(previous.absent) === Boolean(current.absent) &&
    (previous.absent || compareInRoom(previous, current) === 0) &&
    sameStandingFallback(previous, current, perGroup)
  );
}

/** A unit seated in two rounds in play (a reopened press and the rounds it drew) is shown in the later one. */
function latestSeats<Seat extends RoundAssignment & { ri: number }>(seats: Seat[]): Seat[] {
  const latest = new Map<string, Seat>();
  for (const seat of seats) {
    const known = latest.get(seat.name);
    if (!known || seat.ri > known.ri) latest.set(seat.name, seat);
  }
  return seats.filter((seat) => latest.get(seat.name) === seat);
}

function assignmentsByRoom(assignments: RoundAssignment[]) {
  const rooms = new Map<string, RoundAssignment[]>();
  for (const assignment of assignments) {
    const key = String(assignment.room);
    rooms.set(key, [...(rooms.get(key) ?? []), assignment]);
  }
  return rooms;
}

/**
 * Names of the units a round sent on. A bracket or waterfall round's own routing can send occupants to
 * several rounds (exactly [winnersTo, losersTo] for a double-elimination round, every distinct
 * non-'eliminated' index in waterfallRoutes for a waterfall round, which can be more than 2; a
 * qualification round feeding a waterfall graph routes its standings the same way through
 * standingsRoutes), so its survivors are the union over those rounds; any other round sends its units to
 * the next one. A unit waiting in a destination's pendingBracketSeeds (not drawn into it yet) is still a
 * survivor.
 */
function survivorNames(state: TournamentState, roundIndex: number, round: TournamentRound): Set<string> {
  if (!round.bracket && !round.isWaterfall && !round.standingsRoutes) {
    return new Set((state.assignments[roundIndex + 1] ?? []).map(({ name }) => name));
  }
  const destinations = round.bracket
    ? [round.winnersTo, round.losersTo].filter(
        (index): index is number => index !== null && index !== undefined,
      )
    : [
        ...new Set(
          [...roundDestinations(round), ...(round.standingsRoutes ?? [])].filter(
            (destination): destination is number => destination !== 'eliminated',
          ),
        ),
      ];
  return new Set(
    destinations.flatMap((index) => [
      ...(state.assignments[index] ?? []).map(({ name }) => name),
      ...(state.pendingBracketSeeds[index] ?? []).map(({ name }) => name),
    ]),
  );
}

/** Each present unit's group position in the round's fair-cut out order, in a marked tournament (`comparesBySize`); empty otherwise. */
function cutOutPositions(state: TournamentState, roundIndex: number): Map<string, number> {
  const order = comparesBySize(state) ? fairCutOutOrder(state, roundIndex) : null;
  return new Map((order ?? []).flatMap((group, position) => group.map((name) => [name, position] as const)));
}

/**
 * In a tournament with the ladder mark, a bracket round's place in its column, the top room first: a head-to-head ladder
 * sends units out of two rooms of one column, and the loser of the higher room ranks higher. Undefined elsewhere.
 */
function ladderRoomOf(state: TournamentState, roundIndex: number): number | undefined {
  if (!isLadderBracket(state) || !state.rounds[roundIndex].isWaterfall) return undefined;
  return roundIndex - roundColumn(state.rounds, roundIndex).start + 1;
}

/** When a round's units went out, for the order of Rankings: in a ladder its column, else the round itself. */
function eliminatedInOf(state: TournamentState): (roundIndex: number) => number {
  return isLadderBracket(state)
    ? (roundIndex) => roundColumn(state.rounds, roundIndex).start
    : (roundIndex) => roundIndex;
}

/** The units of a round that `isOut` names, each with its place and relative share in its room. */
function eliminationsInRound(
  state: TournamentState,
  roundIndex: number,
  isOut: (name: string) => boolean,
): Array<[string, RoundElimination]> {
  const round = state.rounds[roundIndex];
  const cutPositions = cutOutPositions(state, roundIndex);
  const eliminations: Array<[string, RoundElimination]> = [];
  for (const [roomKey, roomAssignments] of assignmentsByRoom(state.assignments[roundIndex] ?? [])) {
    const room = Number(roomKey);
    // The units that were present, then the absentees, who rank below every present unit of the round.
    const scored = Number.isInteger(room)
      ? scoreRoom(state, roundIndex, room, 0)
      : roomAssignments.map(({ name }) => ({ name, score: 0, players: 1 }));
    const absent = Number.isInteger(room) ? absentInRoom(state, roundIndex, room) : [];
    const entry = {
      ri: roundIndex,
      round,
      room: round.isKingsValley ? room : ladderRoomOf(state, roundIndex),
      seat: room,
    };
    for (const unit of scored) {
      const { name } = unit;
      if (!isOut(name)) continue;
      const cutOrder = cutPositions.get(name);
      eliminations.push([
        name,
        {
          ...entry,
          place: 1 + scored.filter((other) => compareRankScores(other, unit) < 0).length,
          share: relativeRoomShare(unit, scored),
          ...(cutOrder === undefined ? {} : { cutOrder }),
        },
      ]);
    }
    for (const name of absent.filter(isOut)) {
      eliminations.push([name, { ...entry, place: scored.length + 1, share: 0, absent: true }]);
    }
  }
  return eliminations;
}

/** The units an advanced round eliminated: every unit it did not send on. */
function eliminatedByPastRound(
  state: TournamentState,
  roundIndex: number,
): Array<[string, RoundElimination]> {
  const survived = survivorNames(state, roundIndex, state.rounds[roundIndex]);
  return eliminationsInRound(state, roundIndex, (name) => !survived.has(name));
}

/**
 * The units a complete room of a per-room round counts out: the rows of `roomRows`, each read by `roomRowResult` as the
 * Bracket reads it before the round is sent on (a best place or a lucky chance is a candidate until its race says it is
 * beaten, `raceOutlook`): a row that reads red (eliminate) or as a place in a ranking room (out of the bracket, playing for places).
 * A room with one present unit is a walkover: nobody there is placed, only its absentees are read.
 */
function outOfCompleteRooms(
  state: TournamentState,
  roundIndex: number,
  rooms: RoomExitBand[][],
): Set<string> {
  const pending = pendingTieNames(state, roundIndex);
  const outlook = raceOutlook(state, roundIndex);
  const out = new Set<string>();
  for (const [roomKey] of assignmentsByRoom(state.assignments[roundIndex] ?? [])) {
    const room = Number(roomKey);
    if (!Number.isInteger(room) || isUncontestedRoom(state, roundIndex, room)) continue;
    if (!isRoomScored(state, roundIndex, room)) continue;
    const walkover = isWalkoverRoom(state, roundIndex, room);
    for (const row of roomRows(state, roundIndex, room).rows) {
      if (walkover && !row.absent) continue;
      const { result } = roomRowResult({
        rule: { kind: 'per-room', rooms },
        bands: rooms[room - 1] ?? [],
        rank: row.rank,
        absentee: row.fate,
        lucky: false,
        outlook: outlook.get(row.name),
        pendingTie: pending.has(row.name),
        roomComplete: true,
        roundDecided: false,
      });
      if (result === 'eliminate' || result === 'place') out.add(row.name);
    }
  }
  return out;
}

/** The rows the standings tables draw red once every room of the cut-off round is scored (`isStandingsRowOut`). */
function outAtCompleteCut(state: TournamentState, roundIndex: number): Set<string> {
  const rooms = new Set(
    (state.assignments[roundIndex] ?? []).flatMap(({ room }) => (room === null ? [] : [room])),
  );
  const complete = [...rooms].every(
    (room) => isWalkoverRoom(state, roundIndex, room) || isRoomScored(state, roundIndex, room),
  );
  if (!complete) return new Set();
  const pending = pendingTieNames(state, roundIndex);
  const out = new Set<string>();
  for (const table of describeStandings(state)?.tables ?? []) {
    table.entries.forEach((entry, index) => {
      if (entry.rank !== null && isStandingsRowOut(table, index) && !pending.has(entry.name))
        out.add(entry.name);
    });
  }
  return out;
}

/**
 * The units of a round still in play that are already certainly out: exactly the rows the Bracket draws red in a
 * complete room, or the rows the standings tables draw red at a complete cut. Never a unit in a tie the organiser has
 * not resolved, nor a lucky-loser candidate its race has not beaten; nobody in a round whose standings or Final decide later.
 */
function outInPlay(state: TournamentState, roundIndex: number): Set<string> {
  const rule = roundExitRule(state, roundIndex);
  if (rule.kind === 'per-room') return outOfCompleteRooms(state, roundIndex, rule.rooms);
  if (rule.kind === 'standings-cutoff') return outAtCompleteCut(state, roundIndex);
  return new Set();
}

/**
 * Units routed to a round that is not drawn yet: they wait in that round's pending pool (a waterfall band
 * sent several rounds ahead, a double-elimination loser waiting for a deferred losers round). They are
 * still in the tournament, so they are listed with the round they wait for, once.
 */
function waitingUnits(
  state: TournamentState,
  isNotDrawn: (roundIndex: number) => boolean,
  roster: ReadonlySet<string>,
  active: RoundAssignment[],
): Array<{ name: string; isLucky: boolean; waitingFor: number }> {
  const seen = new Set(active.map(({ name }) => name));
  const waiting: Array<{ name: string; isLucky: boolean; waitingFor: number }> = [];
  for (const [key, seeds] of Object.entries(state.pendingBracketSeeds)) {
    const waitingFor = Number(key);
    if (!isNotDrawn(waitingFor)) continue;
    for (const seed of seeds) {
      if (!roster.has(seed.name) || seen.has(seed.name)) continue;
      seen.add(seed.name);
      waiting.push({ name: seed.name, isLucky: Boolean(seed.isLucky), waitingFor });
    }
  }
  return waiting;
}

/**
 * Units added to the roster while a pooling round is in play: the round stays as drawn, so they sit it
 * out and are drawn in by the next round. Still in the tournament, listed as waiting for that round.
 */
function undrawnJoiners(
  state: TournamentState,
  pooled: ReadonlySet<string>,
): Array<{ name: string; isLucky: boolean; waitingFor: number; joining?: true }> {
  return lateJoinersOf(state, state.curRound)
    .filter((name) => !pooled.has(name))
    .map((name) => ({ name, isLucky: false, waitingFor: state.curRound + 1, joining: true as const }));
}

/**
 * Which rounds are past and which are in play for the ranking. Column play: the last drawn column is in play and
 * every round before it is past (not a prefix test in dependency play, where a later round can be in play while an
 * earlier one is not drawn). Dependency play: past is done, in play is drawn and not sent on, and a round is "not
 * drawn" until it is reached.
 */
interface RankingPhases {
  past: number[];
  inPlay: number[];
  isNotDrawn: (roundIndex: number) => boolean;
  /** Whether the round that eliminated a unit is still being played: its rank is unknown until it is sent on. */
  isStillPlayed: (roundIndex: number) => boolean;
}

function rankingPhases(state: TournamentState, lastRi: number): RankingPhases {
  if (usesDependencyPlay(state)) {
    const indices = state.rounds.map((_, index) => index);
    return {
      past: indices.filter((index) => isRoundDone(state, index)),
      inPlay: roundsInPlay(state),
      isNotDrawn: (roundIndex) => !isRoundReached(state, roundIndex),
      isStillPlayed: (roundIndex) => !isRoundDone(state, roundIndex),
    };
  }
  const lastColumn = roundColumn(state.rounds, lastRi);
  const range = (from: number, to: number) =>
    Array.from({ length: Math.max(to - from, 0) }, (_, offset) => from + offset);
  return {
    past: range(0, lastColumn.start),
    inPlay: range(lastColumn.start, lastColumn.end + 1),
    isNotDrawn: (roundIndex) => roundIndex > lastRi,
    isStillPlayed: (roundIndex) => roundIndex >= lastColumn.start,
  };
}

/** Who is out: every unit eliminated so far with the round that eliminated it, and those a round still in play has put out. */
function eliminationsSoFar(
  state: TournamentState,
  phases: RankingPhases,
): { eliminated: Map<string, RoundElimination>; outNow: Set<string> } {
  // The rounds in play: a unit in any of them is eliminated only once it is certainly out (outInPlay), and has no
  // rank number until its round is advanced. A round of a reopened press is read from where its units were sent.
  const eliminated = new Map<string, RoundElimination>();
  for (const roundIndex of phases.past) {
    if (state.rounds[roundIndex].isFinal) continue;
    for (const [name, info] of eliminatedByPastRound(state, roundIndex)) eliminated.set(name, info);
  }
  const outNow = new Set<string>();
  const reopened = new Set(reopenedRounds(state));
  for (const roundIndex of phases.inPlay) {
    if (state.rounds[roundIndex].isFinal) continue;
    if (reopened.has(roundIndex)) {
      // Its draws stand whatever a correction says: a unit is out when no round or pool it was sent to holds it.
      for (const [name, info] of eliminatedByPastRound(state, roundIndex)) {
        eliminated.set(name, info);
        outNow.add(name);
      }
      continue;
    }
    const out = outInPlay(state, roundIndex);
    for (const [name, info] of eliminationsInRound(state, roundIndex, (name) => out.has(name))) {
      eliminated.set(name, info);
      outNow.add(name);
    }
  }
  return { eliminated, outNow };
}

/** The two finalists of a decided race Grand Final, the winner first: the value shown is the games each won. */
function raceFinalists(race: GrandFinalRaceState): FinalistValue[] {
  const loser = race.winnerName === race.wbName ? race.lbName : race.wbName;
  return [
    {
      name: race.winnerName as string,
      total: race.winnerName === race.wbName ? race.wbWins : race.lbWins,
    },
    {
      name: loser,
      total: race.winnerName === race.wbName ? race.lbWins : race.wbWins,
    },
  ];
}

/** The finalists of a complete plain Final, best first: the value shown is the score over all its games. */
function plainFinalTotals(
  state: TournamentState,
  lastAssignments: RoundAssignment[],
  games: number,
): FinalistValue[] {
  return lastAssignments
    .map((assignment) => ({
      name: assignment.name,
      total: Array.from({ length: games }, (_, index) => index + 1).reduce(
        (sum, game) => sum + (getFinalUnitScore(state, assignment.name, game, 0) ?? 0),
        0,
      ),
    }))
    .sort((first, second) => second.total - first.total);
}

/**
 * The ranked finalists once the Final is complete; otherwise the seats still being played, the Final's own or those
 * of the rounds in play. One of the two is always empty.
 */
function finalistsOrSeats({
  state,
  lastRi,
  lastRound,
  phases,
  finalComplete,
}: {
  state: TournamentState;
  lastRi: number;
  lastRound: TournamentRound;
  phases: RankingPhases;
  finalComplete: boolean;
}): { active: Array<RoundAssignment & { ri?: number }>; finalistValues: FinalistValue[] } {
  const lastAssignments = state.assignments[lastRi] ?? [];
  let active: Array<RoundAssignment & { ri?: number }> = [];
  let finalistValues: FinalistValue[] = [];
  if (lastRound.isFinal && lastRound.bracket === 'grand-final') {
    const race = computeGrandFinalRaceState(state, lastRi, lastRound);
    if (race?.decided) {
      finalistValues = raceFinalists(race);
    } else active = [...lastAssignments];
  } else if (lastRound.isFinal) {
    const games = lastRound.numGames ?? 0;
    if (finalComplete && isMatchRound(lastRound)) {
      finalistValues = bestOfFinalists(state, lastRi);
    } else if (finalComplete) {
      finalistValues = plainFinalTotals(state, lastAssignments, games);
    } else active = [...lastAssignments];
  } else {
    const seats = phases.inPlay.flatMap((roundIndex) =>
      (state.assignments[roundIndex] ?? []).map((entry) => ({ ...entry, ri: roundIndex })),
    );
    active = usesDependencyPlay(state) ? latestSeats(seats) : seats;
  }
  return { active, finalistValues };
}

/**
 * Who is still in the tournament: the seats of units still on the roster and not out, and the units waiting to be
 * drawn into a round, in a pending pool or as late joiners.
 */
function stillInOrWaiting({
  state,
  lastRi,
  seats,
  outNow,
  phases,
  finalComplete,
  roster,
}: {
  state: TournamentState;
  lastRi: number;
  seats: Array<RoundAssignment & { ri?: number }>;
  outNow: ReadonlySet<string>;
  phases: RankingPhases;
  finalComplete: boolean;
  roster: string[];
}): {
  active: Array<RoundAssignment & { ri?: number }>;
  waiting: Array<{ name: string; isLucky: boolean; waitingFor: number; joining?: true }>;
} {
  // A removed/swapped-out unit's old name can still linger in a round that
  // was fully pre-generated before the withdrawal (e.g. group-stage's whole
  // schedule is built upfront) -- exclude anyone no longer on the roster so
  // they never appear as "still in tournament".
  const rosterSet = new Set(roster);
  const active = seats.filter((entry) => rosterSet.has(entry.name) && !outNow.has(entry.name));
  const pooled = finalComplete ? [] : waitingUnits(state, phases.isNotDrawn, rosterSet, active);
  const waiting = [
    ...pooled,
    ...(isCurrentRound(state, lastRi) && !finalComplete
      ? undrawnJoiners(state, new Set(pooled.map(({ name }) => name)))
      : []),
  ];
  return { active, waiting };
}

/** In a marked tournament with per-group standings, each unit out at the group cut gets its level in the group out order (`groupOutOrder`). */
function withGroupOutOrder(
  state: TournamentState,
  standings: StandingsDisplay | null,
  entries: EliminatedEntry[],
): EliminatedEntry[] {
  if (!standings?.perGroup || !comparesBySize(state)) return entries;
  const out = new Set(entries.flatMap((entry) => (entry.cut ? [entry.name] : [])));
  const levels = groupOutOrder(
    standings.tables.map((table) => table.entries),
    state.groups.map((group) => group.members.length),
    out,
  );
  const levelOf = new Map(levels.flatMap((names, level) => names.map((name) => [name, level] as const)));
  return entries.map((entry) => {
    const sizeOrder = levelOf.get(entry.name);
    return entry.cut && sizeOrder !== undefined ? { ...entry, cut: { ...entry.cut, sizeOrder } } : entry;
  });
}

/** The eliminated units in ranking order, each with its rank: every unit neither still in or waiting nor a finalist. */
function rankEliminated({
  state,
  active,
  waiting,
  finalistValues,
  standings,
  eliminated,
  phases,
  roster,
}: {
  state: TournamentState;
  active: RoundAssignment[];
  waiting: Array<{ name: string }>;
  finalistValues: FinalistValue[];
  standings: StandingsDisplay | null;
  eliminated: ReadonlyMap<string, RoundElimination>;
  phases: RankingPhases;
  roster: string[];
}): Array<Omit<EliminatedRanking, 'label' | 'members' | 'poolRank'>> {
  const activeNames = new Set([...active.map(({ name }) => name), ...waiting.map(({ name }) => name)]);
  const finalistNames = new Set(finalistValues.map(({ name }) => name));
  const placements = cutPlacements(state, standings);
  const perGroup = Boolean(standings?.perGroup);
  const entries: EliminatedEntry[] = roster
    .filter((name) => !activeNames.has(name) && !finalistNames.has(name))
    .flatMap((name) => {
      const info = eliminated.get(name);
      if (!info) return [];
      const standing = placements.get(name);
      return [
        { name, ...info, standing, cut: isStandingsCutoffRound(state, info.ri) ? standing : undefined },
      ];
    });
  const eliminatedValues = withGroupOutOrder(state, standings, entries).sort(
    compareEliminated(perGroup, eliminatedInOf(state)),
  );

  // Eliminated units always rank below every unit that is not eliminated (still active, in the Final, finalists).
  const offset = roster.length - eliminatedValues.length;
  let rank = 0;
  const rankedEliminated = eliminatedValues.map((entry, index) => {
    const previous = eliminatedValues[index - 1];
    if (!previous || !sharesRank(previous, entry, perGroup)) rank = index + 1 + offset;
    return {
      name: entry.name,
      ri: entry.ri,
      round: entry.round,
      room: entry.room,
      rank: phases.isStillPlayed(entry.ri) ? null : rank,
      seat: entry.seat,
      place: entry.place,
      absent: Boolean(entry.absent),
      atCut: Boolean(entry.cut),
    };
  });
  return rankedEliminated;
}

/** The finalists with their ranks: level finalists share one, except in the race Grand Final, which has a winner. */
function rankFinalists(
  finalistValues: FinalistValue[],
  lastRound: TournamentRound,
): Array<Omit<FinalistValue, 'score'> & { rank: number }> {
  let finalRank = 0;
  let previousScore: number | null = null;
  let previousTiebreak: number | undefined;
  const rankedFinalists = finalistValues.map(({ score: rankScore, ...entry }, index) => {
    if (lastRound.bracket === 'grand-final') return { ...entry, rank: index + 1 };
    const score = rankScore ?? entry.total;
    if (score !== previousScore || entry.tiebreak !== previousTiebreak) {
      finalRank = index + 1;
      previousScore = score;
      previousTiebreak = entry.tiebreak;
    }
    return { ...entry, rank: finalRank };
  });
  return rankedFinalists;
}

/** Each unit's place in the pooling standings (in its group's table for a Group Stage), by name. */
function poolRanksOf(
  standings: StandingsDisplay | null,
): Map<string, NonNullable<ActiveRanking['poolRank']>> {
  const poolRanks = new Map<string, { rank: number; fp: number | null; groupLabel?: string }>();
  for (const table of standings?.tables ?? []) {
    for (const entry of table.entries) {
      if (entry.rank !== null)
        poolRanks.set(entry.name, { rank: entry.rank, fp: entry.totalFP, groupLabel: table.groupLabel });
    }
  }
  return poolRanks;
}

export function computeRankings(state: TournamentState): TournamentRankings | null {
  if (!state.rounds.length || !state.assignments.length) return null;
  const lastRi = lastAssignedRound(state);
  if (lastRi === -1) return null;

  const phases = rankingPhases(state, lastRi);
  const { eliminated, outNow } = eliminationsSoFar(state, phases);

  const lastRound = state.rounds[lastRi];
  const finalComplete = isFinalComplete(state);
  const { active: seats, finalistValues } = finalistsOrSeats({
    state,
    lastRi,
    lastRound,
    phases,
    finalComplete,
  });
  const roster = rosterKeys(state.players);
  const { active, waiting } = stillInOrWaiting({
    state,
    lastRi,
    seats,
    outNow,
    phases,
    finalComplete,
    roster,
  });

  const standings = describeStandings(state);
  const rankedEliminated = rankEliminated({
    state,
    active,
    waiting,
    finalistValues,
    standings,
    eliminated,
    phases,
    roster,
  });

  const rankedFinalists = rankFinalists(finalistValues, lastRound);
  const poolRanks = poolRanksOf(standings);

  const display = (name: string): RankingDisplay => ({
    name,
    ...unitDisplay(state, name),
  });
  const dnfList = state.withdrawnUnits.filter((unit) => unit.playedAnyMatch);
  const absentFromStart = state.withdrawnUnits.filter((unit) => !unit.playedAnyMatch);
  return {
    stillActive: [
      ...active.map((entry) => ({
        name: entry.name,
        room: entry.room,
        isLucky: Boolean(entry.isLucky),
        ri: 'ri' in entry ? (entry.ri as number) : lastRi,
      })),
      ...waiting.map((entry) => ({ ...entry, room: null })),
    ]
      .map(({ name, ...rest }) => ({
        ...display(name),
        ...rest,
        poolRank: poolRanks.get(name) ?? null,
      }))
      .sort((first, second) => first.label.localeCompare(second.label)),
    finalComplete,
    finalists: rankedFinalists.map((entry) => ({
      ...entry,
      ...display(entry.name),
    })),
    eliminatedList: rankedEliminated.map((entry) => ({
      ...entry,
      ...display(entry.name),
      poolRank: poolRanks.get(entry.name) ?? null,
    })),
    dnfList,
    absentFromStart,
    lastRound,
    lastRi,
  };
}

/** A tournament's winner, as the Tournaments list shows it: the name, with a team's members. */
export interface TournamentWinner {
  label: string;
  members: string[] | null;
}

/** The units ranked first once the Final is complete (a tie for first gives several); nobody before that. */
export function tournamentWinners(state: TournamentState): TournamentWinner[] {
  const rankings = computeRankings(state);
  if (!rankings?.finalComplete) return [];
  return rankings.finalists
    .filter((unit) => unit.rank === 1)
    .map((unit) => ({ label: unit.label, members: unit.members }));
}
