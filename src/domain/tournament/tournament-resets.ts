import { emptySchedule } from './empty-schedule';
import { loadedUnitCount } from './roster';
import type { GameFormatKey, TournamentState } from './types';

/** The edits that start over: a loaded roster stored with its format, the roster cleared, the drawn schedule or all play removed. */

/** Stores a loaded roster together with the format it was parsed for, so the two never disagree. */
export function withLoadedRoster(
  state: TournamentState,
  gameFormat: GameFormatKey,
  loaded: Pick<TournamentState, 'players' | 'reserves' | 'reserveIndividuals'>,
): TournamentState {
  return {
    ...state,
    gameFormat,
    players: loaded.players,
    reserves: loaded.reserves,
    reserveIndividuals: loaded.reserveIndividuals,
    confirmedCount: loaded.players.length,
  };
}

/**
 * Clears just the registered roster (players/reserves/individual reserves)
 * plus anything derived from it that would otherwise go stale -- the
 * generated schedule, if "Generate Schedule" was already clicked
 * pre-start -- and the withdrawals and confirmations that belong to the
 * roster. Deliberately preserves title/gameFormat/scheduleLogic (the Setup
 * configuration itself) -- the complement of resetTournamentState() below,
 * which preserves the roster but clears the schedule.
 */
export function resetRoster(state: TournamentState): TournamentState {
  return {
    ...withoutDrawnSchedule(state),
    players: [],
    reserves: [],
    reserveIndividuals: [],
    confirmations: {},
    confirmedCount: null,
    withdrawnUnits: [],
    membersWhoLeftAfterPlaying: [],
  };
}

/**
 * Clears everything a generated schedule put in the state (`emptySchedule`: the rounds, who is seated where,
 * standings, scores, the room history, the Setup as generated -- `cfg` -- and the reserve window) and the snapshot of
 * the form it was generated from (`settings`), keeping the roster, the withdrawals and the confirmations. A state with
 * nothing generated yet.
 */
export function withoutDrawnSchedule(state: TournamentState): TournamentState {
  const { settings: _settings, redrawOffer: _offer, ...rest } = { ...state, ...emptySchedule() };
  return rest;
}

/**
 * Back to draft: the state as it is before the first Generate. The drawn schedule goes (the rounds, the groups, the
 * room history, everything played), and the organiser generates again from the Setup, which stays. The roster, the
 * reserves and the withdrawals stay: a unit removed during play stays removed and stays listed in ABSENT, as a removal
 * before the start does. The stored count of a loaded roster is taken from the roster again: players may have been
 * removed or admitted during play.
 */
export function resetTournamentState(state: TournamentState): TournamentState {
  return { ...withoutDrawnSchedule(state), confirmedCount: loadedUnitCount(state) };
}
