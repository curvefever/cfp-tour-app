import { unmarkOneScoreTeamMemberAbsent } from './absence-answers';
import { hasPlayedAnyMatch } from './absences';
import { getGameFormat } from './formats';
import { memberChangeRound, withMemberChangeRecorded } from './member-history';
import { setTeamDefender, updateTeam } from './roster-edits';
import { findUnit, findUnstorableNames, rosterNames, unstorableNamesMessage, withoutUnit } from './roster';
import { roundInPlayOf, roundsInPlay } from './round-columns';
import { getDefenderIndex } from './scoring';
import { teamMemberPlayed } from './players-who-played';
import type { TeamMember, TournamentState, TournamentTeam } from './types';

/**
 * Individual reserves and member swaps of a team format. They change no schedule and no draw (a team's rooms and
 * scores are stored by seat and slot), so no reserve window applies: they work before the start and in any round.
 */

/** The names in use across the roster, lower-cased; the outgoing member and one reserve entry do not count. */
function namesInUse(state: TournamentState, outgoing?: string, ignoredReserve?: number): string[] {
  const names = [
    ...rosterNames(state.players),
    ...rosterNames(state.reserves),
    ...state.reserveIndividuals.filter((_, index) => index !== ignoredReserve).map((member) => member.name),
  ];
  const at = outgoing === undefined ? -1 : names.indexOf(outgoing);
  return names.filter((_, index) => index !== at).map((name) => name.trim().toLowerCase());
}

/**
 * The first name of a unit (a player's name, or a team's name and its members') that is registered already as another
 * unit, a team's member or an individual reserve, ignoring case; undefined when all are free. For a unit that left and
 * wants its place back: the names it had may have been taken since.
 */
export function unitNameInUse(
  state: TournamentState,
  unit: string | TournamentTeam,
  shared: readonly string[] = [],
): string | undefined {
  const taken = new Set(namesInUse(state));
  const ignored = new Set(shared.map((name) => name.trim().toLowerCase()));
  return rosterNames([unit]).find((name) => {
    const lower = name.trim().toLowerCase();
    return taken.has(lower) && !ignored.has(lower);
  });
}

/**
 * The names of the unit on the roster (its own, a team's members') that another unit, member or individual reserve
 * uses too, ignoring case: the roster accepts "Ann" and "ann". Recorded when the unit leaves, so that taking its names
 * back later is not refused for a clash that was already there.
 */
export function namesSharedWithOthers(state: TournamentState, key: string): string[] {
  const unit = findUnit(state.players, key) ?? findUnit(state.reserves, key);
  if (unit === undefined) return [];
  const others = new Set(
    [
      ...rosterNames(withoutUnit(state.players, key) as Array<string | TournamentTeam>),
      ...rosterNames(withoutUnit(state.reserves, key) as Array<string | TournamentTeam>),
      ...state.reserveIndividuals.map((member) => member.name),
    ].map((name) => name.trim().toLowerCase()),
  );
  return rosterNames([unit]).filter((name) => others.has(name.trim().toLowerCase()));
}

/** Why a name can't be added or swapped in, or null when it is free to use. */
function nameRefusal(state: TournamentState, name: string, outgoing?: string, ignoredReserve?: number) {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a name.';
  const unstorable = findUnstorableNames([trimmed]);
  if (unstorable.length) return unstorableNamesMessage(unstorable);
  if (namesInUse(state, outgoing, ignoredReserve).includes(trimmed.toLowerCase())) {
    return `"${trimmed}" is already registered — pick a different name.`;
  }
  return null;
}

const isTeamFormat = (state: TournamentState) => Boolean(getGameFormat(state.gameFormat)?.teamSize);

/** Why an individual reserve can't be added, or null. Team formats only. */
export function reserveIndividualRefusal(state: TournamentState, member: TeamMember): string | null {
  if (!isTeamFormat(state)) return 'Individual reserves are only for team formats.';
  return nameRefusal(state, member.name);
}

/** Adds an individual reserve (a player who can fill a vacant slot or replace a member), at any time. */
export function addReserveIndividual(state: TournamentState, member: TeamMember): TournamentState {
  if (reserveIndividualRefusal(state, member)) return state;
  const name = member.name.trim();
  const added: TeamMember = member.userId ? { name, userId: member.userId } : { name };
  return { ...state, reserveIndividuals: [...state.reserveIndividuals, added] };
}

export function removeReserveIndividual(state: TournamentState, index: number): TournamentState {
  if (!state.reserveIndividuals[index]) return state;
  return { ...state, reserveIndividuals: state.reserveIndividuals.filter((_, at) => at !== index) };
}

function teamOf(state: TournamentState, teamId: string): TournamentTeam | undefined {
  const unit = isTeamFormat(state) ? findUnit(state.players, teamId) : undefined;
  return typeof unit === 'object' ? unit : undefined;
}

/** Why a member swap is refused, or null when it can go ahead. `reserveIndex` says the newcomer is that individual reserve. */
export function memberSwapRefusal(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  incoming: TeamMember,
  reserveIndex?: number,
): string | null {
  const team = teamOf(state, teamId);
  if (!team) return "That team isn't in the tournament.";
  const outgoing = team.members[memberIndex];
  if (!outgoing) return 'That slot is vacant — fill it instead of swapping.';
  if (reserveIndex !== undefined && state.reserveIndividuals[reserveIndex]?.name !== incoming.name) {
    return "That reserve isn't on the list any more.";
  }
  if (incoming.name.trim().toLowerCase() === outgoing.name.trim().toLowerCase()) {
    return `"${outgoing.name}" is already in that slot.`;
  }
  return nameRefusal(state, incoming.name, outgoing.name, reserveIndex);
}

/**
 * Takes a team's hand absent mark (One score per team) on this slot back in the rounds in play from `fromRound` on: the
 * newcomer is not the person who was absent. A round the leaver already scored in (`memberChangeRound`) keeps its
 * mark, because it belongs to the leaver. Answers to scored 0s are left alone.
 */
function withoutSlotMarks(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  fromRound: number,
): TournamentState {
  let next = state;
  for (const roundIndex of roundsInPlay(state)) {
    if (roundIndex < fromRound) continue;
    const seated = state.assignments[roundIndex] ?? [];
    for (const entry of seated) {
      if (entry.name !== teamId || entry.room === null) continue;
      const position = seated.filter((other) => other.room === entry.room).indexOf(entry);
      next = unmarkOneScoreTeamMemberAbsent(next, roundIndex, entry.room, position, memberIndex);
    }
  }
  return next;
}

/**
 * Records a member who is leaving a team's slot, when that slot played (the same reading as Copy players), so Copy
 * players still lists them once the slot holds someone else or nobody. Read before the slot changes.
 */
function withLeaverRecorded(state: TournamentState, teamId: string, memberIndex: number): TournamentState {
  const leaving = teamOf(state, teamId)?.members[memberIndex];
  if (!leaving || state.membersWhoLeftAfterPlaying.includes(leaving.name)) return state;
  if (!hasPlayedAnyMatch(state, teamId) || !teamMemberPlayed(state, teamId, leaving.name)) return state;
  return { ...state, membersWhoLeftAfterPlaying: [...state.membersWhoLeftAfterPlaying, leaving.name] };
}

/**
 * Puts `incoming` in the slot of a team member, in any round and before the start. The member who goes out becomes
 * an individual reserve (and can be swapped back); the newcomer leaves the individual reserves when they came from
 * there. Scores, confirmations and the defender stay with the slot and the names they were stored under.
 */
export function swapTeamMember(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  incoming: TeamMember,
  reserveIndex?: number,
): TournamentState {
  if (memberSwapRefusal(state, teamId, memberIndex, incoming, reserveIndex)) return state;
  const outgoing = teamOf(state, teamId)?.members[memberIndex];
  if (!outgoing) return state;
  const name = incoming.name.trim();
  const newcomer: TeamMember = incoming.userId ? { name, userId: incoming.userId } : { name };
  const fromRound = memberChangeRound(state, teamId, memberIndex);
  const recorded = withMemberChangeRecorded(
    withLeaverRecorded(state, teamId, memberIndex),
    teamId,
    memberIndex,
  );
  const swapped = updateTeam(recorded, teamId, (team) => ({
    ...team,
    members: team.members.map((member, index) => (index === memberIndex ? newcomer : member)),
  }));
  if (swapped === recorded) return state;
  return withoutSlotMarks(
    {
      ...swapped,
      reserveIndividuals: [
        ...swapped.reserveIndividuals.filter((_, index) => index !== reserveIndex),
        outgoing,
      ],
    },
    teamId,
    memberIndex,
    fromRound,
  );
}

/** Why a vacant slot can't be filled with this player, or null: the slot must be vacant and the name free (a reserve taken from the list does not count against itself). */
export function slotFillRefusal(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  member: TeamMember,
  reserveIndex?: number,
): string | null {
  const team = teamOf(state, teamId);
  if (!team) return "That team isn't in the tournament.";
  if (team.members[memberIndex]) return 'That slot is already filled — swap the member instead.';
  if (reserveIndex !== undefined && state.reserveIndividuals[reserveIndex]?.name !== member.name) {
    return "That reserve isn't on the list any more.";
  }
  return nameRefusal(state, member.name, undefined, reserveIndex);
}

/**
 * Fills a vacant slot of a team, at any time: like a member swap it changes no schedule, so no reserve window
 * applies. The player comes from the individual reserves (`reserveIndex`) or is a new name.
 */
export function fillTeamSlot(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  member: TeamMember,
  reserveIndex?: number,
): TournamentState {
  if (slotFillRefusal(state, teamId, memberIndex, member, reserveIndex)) return state;
  const name = member.name.trim();
  const newcomer: TeamMember = member.userId ? { name, userId: member.userId } : { name };
  const filled = updateTeam(withMemberChangeRecorded(state, teamId, memberIndex), teamId, (team) => ({
    ...team,
    members: team.members.map((entry, index) => (index === memberIndex ? newcomer : entry)),
  }));
  if (filled.players === state.players) return state;
  return {
    ...filled,
    reserveIndividuals: filled.reserveIndividuals.filter((_, index) => index !== reserveIndex),
  };
}

/** What `removeTeamMember` answers: the state and who the defender is now (null when it did not move), or why the slot can't be emptied. */
export type MemberRemoval = { state: TournamentState; newDefender: string | null } | string;

/**
 * The one place a team member is removed: the slot goes vacant (the scores typed under it stay stored, and are read
 * again with \`vacantSlotVersion\`). Under Save your Buddy, when it was the team's defender for the round in play, the
 * defender moves to the first filled slot (\`setTeamDefender\`: the score typed for the round in play moves with it)
 * and its name is returned; a defender never sits on a vacant slot. With no member left, the slot is just emptied.
 * Past rounds keep their own defender (\`defenderChanges\` is per round).
 */
export function removeTeamMember(state: TournamentState, teamId: string, memberIndex: number): MemberRemoval {
  const team = teamOf(state, teamId);
  if (!team) return "That team isn't in the tournament.";
  if (!team.members[memberIndex]) return 'That slot is already vacant.';
  const recorded = withMemberChangeRecorded(
    withLeaverRecorded(state, teamId, memberIndex),
    teamId,
    memberIndex,
  );
  const emptied = updateTeam(recorded, teamId, (entry) => ({
    ...entry,
    members: entry.members.map((member, index) => (index === memberIndex ? null : member)),
  }));
  if (state.gamemodeConfig.teamScoringRule !== 'designated-player')
    return { state: emptied, newDefender: null };
  if (getDefenderIndex(state, teamId, roundInPlayOf(state, teamId)) !== memberIndex) {
    return { state: emptied, newDefender: null };
  }
  const remaining = teamOf(emptied, teamId)?.members ?? [];
  const next = remaining.findIndex((member) => member !== null);
  if (next === -1) return { state: emptied, newDefender: null };
  return { state: setTeamDefender(emptied, teamId, next), newDefender: remaining[next]?.name ?? null };
}
