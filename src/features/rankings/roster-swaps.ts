import { canRestore } from './left-units';
import { swapIndividualResult, swapTeamResult } from '../../domain/tournament/unit-swaps';
import {
  fillTeamSlot,
  memberSwapRefusal,
  slotFillRefusal,
  swapTeamMember,
} from '../../domain/tournament/member-swaps';
import { typedTeamPlayerRefusal } from '../../domain/tournament/player-names';
import type { RosterEditResult } from '../../domain/tournament/roster-edits';
import {
  findUnit,
  findUnstorableNames,
  isDisplayNameTaken,
  isWithdrawnName,
  teamNames,
  unstorableNamesMessage,
  withdrawnNameMessage,
} from '../../domain/tournament/roster';
import type { IdSource } from '../../domain/tournament/runtime';
import type { TeamMember, TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { parseWalkUpTeam } from './walk-up-team';

/**
 * The swaps the Players tab makes from a typed name or line, or a dropped reserve: what the engine will do, or the line
 * that says why not. One set of rules for the ⇄ box and for drag and drop (a drop is the reserve's name typed).
 */
export type SwapAttempt = { refusal: string } | { update: (current: TournamentState) => TournamentState };

const NOT_IN_PLAY = (label: string) =>
  `Can't swap "${label}" — it isn't in the current round or waiting for a later one.`;

/** Runs `swap` on the state shown to say whether the engine refuses it; the update runs it again on the latest state. */
function throughEngine(
  state: TournamentState,
  swap: (current: TournamentState) => RosterEditResult,
  unitLabel: string,
): SwapAttempt {
  if (swap(state).status === 'refused') return { refusal: NOT_IN_PLAY(unitLabel) };
  return {
    update: (current) => {
      const result = swap(current);
      return result.status === 'done' ? result.state : current;
    },
  };
}

/** Applies an attempt through `updateState`; returns the refusal line, or null once it is done. */
export function applyAttempt(
  attempt: SwapAttempt,
  updateState: (updater: (current: TournamentState) => TournamentState) => void,
): string | null {
  if ('refusal' in attempt) return attempt.refusal;
  updateState(attempt.update);
  return null;
}

/** A player swapped for a typed name; a waiting reserve's name promotes that reserve. */
export function playerSwapAttempt(state: TournamentState, name: string, text: string): SwapAttempt {
  const value = text.trim();
  if (!value) return { refusal: 'Enter a name.' };
  const unstorable = findUnstorableNames([value]);
  if (unstorable.length) return { refusal: unstorableNamesMessage(unstorable) };
  // Only the active roster is a real conflict: a name matching a reserve is consumed by the swap (it promotes it).
  if (findUnit(state.players, value) !== undefined) {
    return { refusal: `"${value}" is already registered — pick a different name.` };
  }
  if (isWithdrawnName(state, value)) {
    return { refusal: withdrawnNameMessage(value, canRestore(state, value)) };
  }
  return throughEngine(state, (current) => swapIndividualResult(current, name, value), name);
}

/** The reserve team a typed line names, when the line is only that name. */
function reserveTeamNamed(state: TournamentState, line: string): TournamentTeam | undefined {
  if (line.includes(',')) return undefined;
  const wanted = line.trim();
  return (state.reserves as TournamentTeam[]).find((team) => team.teamName === wanted);
}

/** A team swapped for a reserve team (its name typed) or a walk-up team ("Team name, Player1, Player2"). */
export function teamSwapAttempt(
  state: TournamentState,
  team: TournamentTeam,
  teamSize: number,
  line: string,
  ids: IdSource,
): SwapAttempt {
  let replacement = reserveTeamNamed(state, line);
  if (!replacement) {
    const parsed = parseWalkUpTeam(line, teamSize, ids);
    if (parsed.status === 'empty')
      return { refusal: 'Enter a team: a reserve team\'s name, or "Team name, Player1, …".' };
    if (parsed.status === 'no-members') return { refusal: parsed.message };
    replacement = parsed.team;
  }
  const unstorable = findUnstorableNames(teamNames(replacement));
  if (unstorable.length) return { refusal: unstorableNamesMessage(unstorable) };
  const taken = isDisplayNameTaken(state, replacement.teamName, [team.teamId, replacement.teamId]);
  if (taken)
    return {
      refusal: `A team called "${replacement.teamName}" is already registered — pick a different name.`,
    };
  const playerRefusal = typedTeamPlayerRefusal(state, replacement, team.teamId);
  if (playerRefusal) return { refusal: playerRefusal };
  const chosen = replacement;
  return throughEngine(state, (current) => swapTeamResult(current, team.teamId, chosen), team.teamName);
}

/** The individual reserve a typed name stands for, as the one to take the slot; a name not on the list is a new player. */
function incomingNamed(state: TournamentState, text: string): { member: TeamMember; reserveIndex?: number } {
  const name = text.trim();
  const index = state.reserveIndividuals.findIndex((reserve) => reserve.name === name);
  const reserve = state.reserveIndividuals[index];
  return reserve ? { member: reserve, reserveIndex: index } : { member: { name } };
}

/** A member of a team swapped for a typed name; an individual reserve's name takes that reserve. */
export function memberSwapAttempt(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  text: string,
): SwapAttempt {
  const { member, reserveIndex } = incomingNamed(state, text);
  const refusal = memberSwapRefusal(state, teamId, memberIndex, member, reserveIndex);
  if (refusal) return { refusal };
  return { update: (current) => swapTeamMember(current, teamId, memberIndex, member, reserveIndex) };
}

/** A vacant slot of a team filled with a typed name; an individual reserve's name takes that reserve. */
export function slotFillAttempt(
  state: TournamentState,
  teamId: string,
  memberIndex: number,
  text: string,
): SwapAttempt {
  const { member, reserveIndex } = incomingNamed(state, text);
  const refusal = slotFillRefusal(state, teamId, memberIndex, member, reserveIndex);
  if (refusal) return { refusal };
  return { update: (current) => fillTeamSlot(current, teamId, memberIndex, member, reserveIndex) };
}
