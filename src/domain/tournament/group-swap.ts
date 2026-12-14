import { refreshRoundStandings } from './advancement';
import { type ClearedRoom, roomsWithResults, withoutRoomResults } from './cleared-rooms';
import { recordRoomHistory, rewindRoomHistory } from './room-history';
import type { RoundAssignment, TournamentRound, TournamentState } from './types';

/**
 * Two units of different groups trade places, from the schedule's generation until Round 2 is drawn. A group
 * stage stores its whole round robin by name at generation (`state.groups`, and on every group round the
 * `matches`, `groupByes` and the units seated in `state.assignments`), so a swap exchanges the two names in all
 * of them. A seat stays in its group, so the group sizes, the round count and every match's place are unchanged
 * and the round robin stays complete. Scores are keyed by room and position, not by name, so once the first
 * round is in play the rooms of the two units are cleared: their results were played against the old opponents.
 */

export type GroupSwapResult = { ok: true; state: TournamentState } | { ok: false; error: string };

const GROUPS_FIXED = 'Round 2 is drawn — groups are fixed from here.';

/** Cutoff and band ties of the group stage are keyed by group and rank: they read the groups as they stood. */
const STANDINGS_TIE_PREFIX = 'group-';

/** Why no swap can be made now, or null when the window is open. The Standings tab and the mutation both ask. */
export function groupSwapWindow(state: TournamentState): string | null {
  if (state.cfg.poolingPhase !== 'group-stage') return 'This tournament has no group stage.';
  if (!state.groups.length) return 'The schedule has not been generated yet.';
  // Before the start the groups are always drawn with round 1: Back to draft clears them with the rounds.
  if (!state.started) return null;
  const firstGroupRound = state.rounds.findIndex((round) => round.isGroupStage);
  const laterDrawn = state.assignments.some((entries, index) => index > state.curRound && entries.length > 0);
  return state.curRound === firstGroupRound && !laterDrawn ? null : GROUPS_FIXED;
}

const groupLabelOf = (state: TournamentState, name: string) =>
  state.groups.find((group) => group.members.includes(name))?.label;

function swapNames(first: string, second: string) {
  return (name: string) => (name === first ? second : name === second ? first : name);
}

function exchangeInRound(round: TournamentRound, exchange: (name: string) => string): TournamentRound {
  if (!round.isGroupStage) return round;
  return {
    ...round,
    matches: round.matches?.map((match) => ({
      ...match,
      pair: [exchange(match.pair[0]), exchange(match.pair[1])] as [string, string],
    })),
    groupByes: round.groupByes?.map(exchange),
  };
}

/** A list of seats or table rows, each under its unit's name. */
const exchangeEntries = <T extends { name: string }>(entries: T[], exchange: (name: string) => string): T[] =>
  entries.map((entry) => ({ ...entry, name: exchange(entry.name) }));

/** The rooms of the round in play that hold `first` or `second`, before the swap (a unit on a bye has none). */
function roomsOfUnits(state: TournamentState, first: string, second: string): ClearedRoom[] {
  if (!state.started) return [];
  const entries = state.assignments[state.curRound] ?? [];
  const rooms = new Set(
    entries
      .filter((entry) => entry.room !== null && (entry.name === first || entry.name === second))
      .map((entry) => entry.room as number),
  );
  return [...rooms]
    .sort((left, right) => left - right)
    .map((room) => ({
      room,
      units: entries.filter((entry) => entry.room === room).map((entry) => entry.name),
    }));
}

/**
 * The rooms of the round in play where swapping `first` and `second` would clear something: their scores, the
 * absences or the room tie resolutions. Save your Buddy defender changes are not cleared: they are keyed by
 * team, not by room, so a team takes its chosen defender into its new room. Empty before the start, for a unit
 * on a bye, and for a room nothing has been entered in.
 */
export function groupSwapClears(state: TournamentState, first: string, second: string): ClearedRoom[] {
  return roomsWithResults(state, state.curRound, roomsOfUnits(state, first, second));
}

/** Group stage ties keyed by group and rank no longer describe the groups once a member changes. */
function withoutStandingsTies(ties: TournamentState['tieResolutions']): TournamentState['tieResolutions'] {
  return Object.fromEntries(Object.entries(ties).filter(([key]) => !key.startsWith(STANDINGS_TIE_PREFIX)));
}

/** The round in play's draw rewound and recorded again, so the pairs of the old line-up are not remembered. */
function roomHistoryAfter(state: TournamentState, assignments: RoundAssignment[][]) {
  const seated = assignments[state.curRound] ?? [];
  if (!seated.length) return state.roomHistory;
  return recordRoomHistory(
    rewindRoomHistory(state.roomHistory, assignments, state.curRound),
    seated,
    state.curRound,
  );
}

/**
 * `first` and `second` trade places: each takes the other's seat in the other's group, in every group round.
 * Refused with the window closed, in the same group, or for a name in no group (a reserve, a removed unit).
 */
export function swapBetweenGroups(state: TournamentState, first: string, second: string): GroupSwapResult {
  const refusal = groupSwapWindow(state);
  if (refusal) return { ok: false, error: refusal };
  for (const name of [first, second]) {
    if (groupLabelOf(state, name) === undefined) return { ok: false, error: `${name} isn't in a group.` };
  }
  if (groupLabelOf(state, first) === groupLabelOf(state, second)) {
    return { ok: false, error: `${first} and ${second} are in the same group.` };
  }

  const exchange = swapNames(first, second);
  const assignments = state.assignments.map((entries) => exchangeEntries(entries, exchange));
  const results = withoutRoomResults(state, state.curRound, groupSwapClears(state, first, second));
  const swapped: TournamentState = {
    ...state,
    ...results,
    groups: state.groups.map((group) => ({ ...group, members: group.members.map(exchange) })),
    groupStandings: Object.fromEntries(
      Object.entries(state.groupStandings).map(([label, entries]) => [
        label,
        exchangeEntries(entries, exchange),
      ]),
    ),
    rounds: state.rounds.map((round) => exchangeInRound(round, exchange)),
    assignments,
    byes: state.byes.map((names) => names.map(exchange)),
    tieResolutions: withoutStandingsTies(results.tieResolutions ?? state.tieResolutions),
    roomHistory: roomHistoryAfter(state, assignments),
  };
  return { ok: true, state: refreshRoundStandings(swapped, state.curRound) };
}
