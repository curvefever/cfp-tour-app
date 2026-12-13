/**
 * The people who showed up (Rankings' "Copy players"): each player that played a match, once, in natural alphabetical
 * order. Individual formats list the players, a team format its members, never the team names.
 */
import { hasPlayedAnyMatch, membersPresentAtSeat, playedTheFinal } from './absences';
import { getGameFormat } from './formats';
import { teamMembersInRound } from './member-history';
import { rosterKeys } from './roster';
import type { TournamentState, TournamentTeam, WithdrawnUnit } from './types';

/** The slots of a unit's members that showed up at any seat of the unit in a room round (the Final is read apart). */
function slotsPresentInRooms(state: TournamentState, unit: string): Set<number> {
  const slots = new Set<number>();
  state.assignments.forEach((entries, roundIndex) => {
    if (state.rounds[roundIndex]?.isFinal) return;
    for (const slot of slotsPresentInRound(state, unit, roundIndex, entries)) slots.add(slot);
  });
  return slots;
}

/** The slots of a unit's members that showed up at its seats of one room round. */
function slotsPresentInRound(
  state: TournamentState,
  unit: string,
  roundIndex: number,
  entries: TournamentState['assignments'][number],
): number[] {
  const seated = entries.filter((entry) => entry.room !== null);
  return seated.flatMap((entry, index) => {
    if (entry.name !== unit || entry.room === null) return [];
    const position = seated.slice(0, index).filter((other) => other.room === entry.room).length;
    return membersPresentAtSeat(state, roundIndex, entry.room, position);
  });
}

/**
 * The members of a team that played, by name: in every room round the team sat in, the people who held the slots that
 * showed up (the line-up of that round, so a newcomer who took a played slot is not listed for it), and the whole
 * line-up of the Final when the team played it. A team without a record of changes reads its current members in every
 * round.
 */
export function namesWhoPlayed(state: TournamentState, teamId: string): string[] {
  const names = new Set<string>();
  state.assignments.forEach((entries, roundIndex) => {
    const lineUp = teamMembersInRound(state, teamId, roundIndex);
    if (state.rounds[roundIndex]?.isFinal) {
      if (entries.some((entry) => entry.name === teamId) && playedTheFinal(state, teamId)) {
        for (const member of lineUp) if (member) names.add(member.name);
      }
      return;
    }
    for (const slot of slotsPresentInRound(state, teamId, roundIndex, entries)) {
      const member = lineUp[slot];
      if (member) names.add(member.name);
    }
  });
  return [...names];
}

/** Whether the member of this name played for the team (`namesWhoPlayed`); the reading of a member who is leaving it. */
export function teamMemberPlayed(state: TournamentState, teamId: string, name: string): boolean {
  return namesWhoPlayed(state, teamId).includes(name);
}

/**
 * The members of a team that left the roster, by slot, for a team stored without `playedMembers`: every slot when it
 * played the Final, else a slot that showed up at a seat of the team. `members` are the slots in order (a vacant slot is null).
 */
function membersWhoPlayedBySlot(
  state: TournamentState,
  unit: string,
  members: Array<string | null>,
): string[] {
  const inRooms = slotsPresentInRooms(state, unit);
  const finalPlayed = playedTheFinal(state, unit);
  return members.flatMap((name, slot) => (name !== null && (finalPlayed || inRooms.has(slot)) ? [name] : []));
}

function teamWhoPlayed(state: TournamentState, team: TournamentTeam): string[] {
  return hasPlayedAnyMatch(state, team.teamId) ? namesWhoPlayed(state, team.teamId) : [];
}

/**
 * The members of a team that left the roster after playing: the ones recorded as it went. A team stored without that
 * record (an older tournament) keeps its members as they were, a vacant slot dropped, so slot numbers are theirs.
 */
function withdrawnTeamWhoPlayed(state: TournamentState, unit: WithdrawnUnit): string[] {
  return unit.playedMembers ?? membersWhoPlayedBySlot(state, unit.name, unit.members ?? []);
}

/** The people who played, from the roster and from the units that left it after playing (removed or swapped out). */
function unsortedPlayers(state: TournamentState): string[] {
  const teamSize = getGameFormat(state.gameFormat)?.teamSize ?? 0;
  const left = state.withdrawnUnits.filter((unit) => unit.playedAnyMatch);
  if (!teamSize) {
    const current = rosterKeys(state.players).filter((name) => hasPlayedAnyMatch(state, name));
    return [...current, ...left.map((unit) => unit.name)];
  }
  const current = (state.players as TournamentTeam[]).flatMap((team) => teamWhoPlayed(state, team));
  // A member who left a staying team after playing was recorded as they went.
  const leftSlots = state.membersWhoLeftAfterPlaying;
  return [...current, ...leftSlots, ...left.flatMap((unit) => withdrawnTeamWhoPlayed(state, unit))];
}

/** The names of the people who played, no duplicates, in natural alphabetical order ("Player 9" before "Player 10"). */
export function playersWhoPlayed(state: TournamentState): string[] {
  return [...new Set(unsortedPlayers(state))].sort((first, second) =>
    first.localeCompare(second, undefined, { numeric: true }),
  );
}
