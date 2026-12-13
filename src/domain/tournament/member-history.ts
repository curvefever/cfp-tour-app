import { buildTeamMap } from './roster';
import { roundInPlayOf } from './round-columns';
import { finalScoreKey, scoreKey, scoredTeamSize, scoreOrDefault } from './scoring';
import type { MemberChange, TeamMember, TournamentState, TournamentTeam } from './types';

/**
 * Who held a team's slots in each round. A member swap, a filled vacant slot or a member removal changes
 * `team.members` for every round, so the record keeps what the slot held until the change: a room of an earlier round
 * names who sat there, not whoever holds the slot now. A tournament with an empty record reads its current members in
 * every round.
 */

function teamOf(state: TournamentState, teamId: string): TournamentTeam | undefined {
  return buildTeamMap(state)[teamId];
}

const range = (size: number) => Array.from({ length: size }, (_, index) => index);

/**
 * Every score key that settles the team's seat in a round for the leaver of this slot: the slot's own score when
 * members score (Sum of members), any score of the seat otherwise (one score per team, Save your Buddy), in every
 * game of the round (a Best of N match counts any game).
 */
function seatScoreKeys(
  state: TournamentState,
  teamId: string,
  roundIndex: number,
  slot: number,
): Array<{ key: string; final: boolean }> {
  const round = state.rounds[roundIndex];
  const seated = state.assignments[roundIndex] ?? [];
  const entry = seated.find((candidate) => candidate.name === teamId);
  if (!round || !entry) return [];
  const teamSize = scoredTeamSize(state);
  const ownSlotOnly = Boolean(teamSize) && state.gamemodeConfig.teamScoringRule !== 'designated-player';
  const members: Array<number | undefined> = ownSlotOnly ? [slot] : teamSize ? range(teamSize) : [undefined];
  const numGames = Math.max(round.numGames ?? 1, 1);
  if (round.isFinal) {
    return range(numGames).flatMap((game) =>
      members.map((member) => ({ key: finalScoreKey(game + 1, teamId, member), final: true })),
    );
  }
  if (entry.room === null) return [];
  const position = seated.filter((other) => other.room === entry.room).indexOf(entry);
  return range(numGames).flatMap((game) =>
    members.map((member) => ({
      key: scoreKey(
        roundIndex,
        entry.room as number,
        position,
        numGames > 1 ? game + 1 : null,
        member ?? null,
      ),
      final: false,
    })),
  );
}

/**
 * The first round the next holder of a team's slot counts in: the team's round in play, unless the leaver already
 * has a score in that round's room, which then stays the leaver's (the newcomer starts in the next round).
 */
export function memberChangeRound(state: TournamentState, teamId: string, slot: number): number {
  const round = roundInPlayOf(state, teamId);
  const scored = seatScoreKeys(state, teamId, round, slot).some(
    ({ key, final }) => scoreOrDefault((final ? state.finalScores : state.scores)[key], null) !== null,
  );
  return scored ? round + 1 : round;
}

/** Records who holds the slot now and the round the next holder counts from. Read before the slot changes. */
export function withMemberChangeRecorded(
  state: TournamentState,
  teamId: string,
  slot: number,
): TournamentState {
  const before = teamOf(state, teamId)?.members[slot];
  const change: MemberChange = {
    round: memberChangeRound(state, teamId, slot),
    slot,
    // Absent when the slot was vacant: the database drops nulls and rejects undefined.
    ...(before ? { before } : {}),
  };
  return {
    ...state,
    memberChanges: { ...state.memberChanges, [teamId]: [...(state.memberChanges?.[teamId] ?? []), change] },
  };
}

/** The team's members as they were in a round: the current ones with every later change put back (newest first). */
export function teamMembersInRound(
  state: TournamentState,
  teamId: string,
  roundIndex: number,
): Array<TeamMember | null> {
  const members = [...(teamOf(state, teamId)?.members ?? [])];
  const changes = state.memberChanges?.[teamId] ?? [];
  for (let index = changes.length - 1; index >= 0; index -= 1) {
    const change = changes[index];
    if (change.round > roundIndex) members[change.slot] = change.before ?? null;
  }
  return members;
}

/**
 * The team as its round saw it: `members` are the round's line-up (`teamMembersInRound`). The team itself, untouched,
 * when no change is recorded for it; undefined when it is not on the roster (a team that left keeps its name and members in `withdrawnUnits`).
 */
export function teamInRound(
  state: TournamentState,
  teamId: string,
  roundIndex: number,
): TournamentTeam | undefined {
  const team = teamOf(state, teamId);
  if (!team || !state.memberChanges?.[teamId]?.length) return team;
  return { ...team, members: teamMembersInRound(state, teamId, roundIndex) };
}
