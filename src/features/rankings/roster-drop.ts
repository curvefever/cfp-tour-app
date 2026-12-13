import { swapWindowOpen } from '../../domain/tournament/unit-swaps';
import { findUnit, rosterKeys } from '../../domain/tournament/roster';
import type { IdSource } from '../../domain/tournament/runtime';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import {
  memberSwapAttempt,
  playerSwapAttempt,
  slotFillAttempt,
  teamSwapAttempt,
  type SwapAttempt,
} from './roster-swaps';

/** What is dragged: a waiting reserve player, a reserve team, or an individual reserve of a team format (by its place in the list). */
export type DragSource =
  | { kind: 'reserve-player'; name: string }
  | { kind: 'reserve-team'; teamId: string }
  | { kind: 'reserve-individual'; index: number };

/** What it can be dropped on: a player, a team, a member of a team or a vacant slot of a team. */
export type DropTarget =
  | { kind: 'player'; name: string }
  | { kind: 'team'; teamId: string }
  | { kind: 'member'; teamId: string; memberIndex: number }
  | { kind: 'vacant'; teamId: string; memberIndex: number };

/** What a drop does: the hint shown on the target while the reserve is over it, and the swap the drop makes. */
export interface DropAction {
  hint: string;
  attempt(): SwapAttempt;
}

const teamIn = (units: TournamentState['players'], teamId: string): TournamentTeam | undefined => {
  const unit = findUnit(units, teamId);
  return typeof unit === 'object' ? unit : undefined;
};

/** The drop of a reserve player on a player: closed once eliminations have started, as the ⇄ is. */
function playerDrop(state: TournamentState, name: string, onto: string): DropAction | null {
  if (
    !swapWindowOpen(state) ||
    !rosterKeys(state.reserves).includes(name) ||
    findUnit(state.players, onto) === undefined
  ) {
    return null;
  }
  return { hint: `${name} takes ${onto}'s place`, attempt: () => playerSwapAttempt(state, onto, name) };
}

/** The drop of a reserve team on a team. */
function teamDrop(state: TournamentState, source: string, onto: string, ids: IdSource): DropAction | null {
  const incoming = teamIn(state.reserves, source);
  const outgoing = teamIn(state.players, onto);
  if (!swapWindowOpen(state) || !incoming || !outgoing) return null;
  return {
    hint: `${incoming.teamName} takes ${outgoing.teamName}'s place`,
    attempt: () => teamSwapAttempt(state, outgoing, outgoing.members.length, incoming.teamName, ids),
  };
}

/** The drop of an individual reserve on a member (takes the place) or a vacant slot (fills it): always open, as the member swaps are. */
function individualDrop(state: TournamentState, index: number, target: DropTarget): DropAction | null {
  const reserve = state.reserveIndividuals[index];
  if (!reserve || (target.kind !== 'member' && target.kind !== 'vacant')) return null;
  const team = teamIn(state.players, target.teamId);
  const slot = team?.members[target.memberIndex];
  if (!team || slot === undefined) return null;
  if (target.kind === 'member') {
    if (slot === null) return null;
    return {
      hint: `${reserve.name} takes ${slot.name}'s place`,
      attempt: () => memberSwapAttempt(state, team.teamId, target.memberIndex, reserve.name),
    };
  }
  if (slot !== null) return null;
  return {
    hint: `${reserve.name} fills the empty slot`,
    attempt: () => slotFillAttempt(state, team.teamId, target.memberIndex, reserve.name),
  };
}

/**
 * What dropping `source` on `target` would do, or null when the pair doesn't go together (a reserve player goes on a
 * player, a reserve team on a team, an individual reserve on a member or a vacant slot), the unit is no longer there,
 * or the window is closed (a player or team swap closes once eliminations start). Whether the engine accepts it is
 * only known at the drop: `attempt()` says.
 */
export function dropAction(
  state: TournamentState,
  source: DragSource,
  target: DropTarget,
  ids: IdSource,
): DropAction | null {
  if (source.kind === 'reserve-player') {
    return target.kind === 'player' ? playerDrop(state, source.name, target.name) : null;
  }
  if (source.kind === 'reserve-team') {
    return target.kind === 'team' ? teamDrop(state, source.teamId, target.teamId, ids) : null;
  }
  return individualDrop(state, source.index, target);
}
