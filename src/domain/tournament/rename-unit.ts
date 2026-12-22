import { renamePointsByHand } from './hand-points';
import { roomPairKey } from './room-history';
import { mappingRoundsAsSentNames } from './round-as-sent';
import type {
  RoundAssignment,
  TieBreakNote,
  TournamentRound,
  TournamentStanding,
  TournamentState,
} from './types';

export type Rename = (name: string) => string;

function renameKeys<T>(record: Record<string, T>, rename: Rename): Record<string, T> {
  return Object.fromEntries(Object.entries(record).map(([key, value]) => [rename(key), value]));
}

/** Room history is keyed by pairs ("a|b", sorted), so a renamed name is re-paired and re-sorted. */
function renamePairKeys(history: Record<string, number>, rename: Rename): Record<string, number> {
  return Object.fromEntries(
    Object.entries(history).map(([key, value]) => {
      const [first = '', second = ''] = key.split('|');
      return [roomPairKey(rename(first), rename(second)), value];
    }),
  );
}

export function renameAssignments(entries: RoundAssignment[], rename: Rename): RoundAssignment[] {
  return entries.map((entry) => ({ ...entry, name: rename(entry.name) }));
}

/** A table's note on how a unit was placed names the units it was level with. */
function renameTieBreak(note: TieBreakNote, rename: Rename): TieBreakNote {
  const renameNamed = <T extends { name: string }>(entries: T[]): T[] =>
    entries.map((entry) => ({ ...entry, name: rename(entry.name) }));
  return {
    ...note,
    // The database drops an empty list.
    ...(note.level && { level: note.level.map(rename) }),
    ...(note.meetings && {
      meetings: note.meetings.map((meeting) => ({ ...meeting, opponent: rename(meeting.opponent) })),
    }),
    ...(note.miniTable && { miniTable: renameNamed(note.miniTable) }),
    ...(note.block && { block: note.block.map(rename) }),
    ...(note.swept && { swept: renameNamed(note.swept) }),
  };
}

function renameStandings(table: TournamentStanding[], rename: Rename): TournamentStanding[] {
  return table.map((entry) => ({
    ...entry,
    name: rename(entry.name),
    ...(entry.tieBreak && { tieBreak: renameTieBreak(entry.tieBreak, rename) }),
  }));
}

/**
 * The names a round itself holds: a fixed draw's future rooms, a group stage's matches and byes, the exit order of the
 * last pooling round and the Grand Final's unit from the winners bracket.
 */
export function renameRound(round: TournamentRound, rename: Rename): TournamentRound {
  return {
    ...round,
    ...(round.fixedRoomAssignments && {
      fixedRoomAssignments: renameAssignments(round.fixedRoomAssignments, rename),
    }),
    ...(round.matches && {
      matches: round.matches.map((match) => ({
        ...match,
        pair: [rename(match.pair[0]), rename(match.pair[1])] as [string, string],
      })),
    }),
    ...(round.groupByes && { groupByes: round.groupByes.map(rename) }),
    ...(round.standingsExitOrder && {
      standingsExitOrder: round.standingsExitOrder.map((entry) => ({ ...entry, name: rename(entry.name) })),
    }),
    ...(round.wbFinalistName !== undefined && { wbFinalistName: rename(round.wbFinalistName) }),
  };
}

/**
 * Every place the schedule stores a unit's name, renamed: rounds, assignments, byes, bracket seats waiting for a
 * later round, groups, room history, anonymous finalists and the unit a withdrawal record says took the seat
 * (`withdrawnUnits[].replacedBy`; the withdrawn unit's own name stays, it is not on the roster) and the tie decisions
 * a corrected round keeps (`roundsAsSent`). A name left behind in any of them comes back as a
 * player who is no longer on the roster, so a rename must reach all of them. What a removal keeps for its undo is
 * renamed apart (`renameInRemovalRecords`): it needs the renamed tournament.
 */
export function renameInSchedule(
  state: TournamentState,
  rename: Rename,
): Pick<
  TournamentState,
  | 'rounds'
  | 'assignments'
  | 'byes'
  | 'poolingByeCounts'
  | 'roomHistory'
  | 'pendingBracketSeeds'
  | 'qualTable'
  | 'groups'
  | 'groupStandings'
  | 'luckyLosers'
  | 'anonymousFinalists'
  | 'withdrawnUnits'
  | 'returnedUnits'
  | 'missedGroupMatches'
  | 'roundsAsSent'
  | 'pointsByHand'
> {
  return {
    rounds: state.rounds.map((round) => renameRound(round, rename)),
    assignments: state.assignments.map((round) => renameAssignments(round, rename)),
    byes: state.byes.map((round) => round.map(rename)),
    poolingByeCounts: renameKeys(state.poolingByeCounts, rename),
    roomHistory: renamePairKeys(state.roomHistory, rename),
    pendingBracketSeeds: Object.fromEntries(
      Object.entries(state.pendingBracketSeeds).map(([key, seeds]) => [
        key,
        seeds.map((seed) => ({ ...seed, name: rename(seed.name) })),
      ]),
    ),
    qualTable: renameStandings(state.qualTable, rename),
    groups: state.groups.map((group) => ({ ...group, members: group.members.map(rename) })),
    groupStandings: Object.fromEntries(
      Object.entries(state.groupStandings).map(([group, standings]) => [
        group,
        renameStandings(standings, rename),
      ]),
    ),
    luckyLosers: state.luckyLosers.map((round) => round.map(rename)),
    anonymousFinalists: state.anonymousFinalists.map((finalist) => ({
      ...finalist,
      realKey: rename(finalist.realKey),
    })),
    withdrawnUnits: state.withdrawnUnits.map((unit) =>
      unit.replacedBy === undefined ? unit : { ...unit, replacedBy: rename(unit.replacedBy) },
    ),
    // A unit that came back is on the roster again: its own name follows the rename, and its label when that is its name.
    returnedUnits: state.returnedUnits.map((unit) => ({
      ...unit,
      name: rename(unit.name),
      label: unit.label === unit.name ? rename(unit.name) : unit.label,
      ...(unit.replacedBy === undefined ? {} : { replacedBy: rename(unit.replacedBy) }),
    })),
    // The missed matches of a joiner of a group stage are kept under its name.
    ...(state.missedGroupMatches && { missedGroupMatches: renameKeys(state.missedGroupMatches, rename) }),
    // The tie decisions kept with a corrected round name units too.
    ...(state.roundsAsSent && { roundsAsSent: mappingRoundsAsSentNames(state, { rename }).roundsAsSent }),
    // The points set by hand are kept under the unit's name.
    ...renamePointsByHand(state, rename),
  };
}
