import {
  findDuplicateDisplayNames,
  findUnit,
  findUnstorableNames,
  isTournamentTeam,
  rosterNames,
  unstorableNamesMessage,
} from './roster';
import type { TournamentRoster, TournamentState, TournamentTeam } from './types';

/**
 * A player is listed once: in a team, in a reserve team or as an individual reserve (an individual format's entries
 * are its players). Only an identical spelling is the same player: "Ann" and "ann" are two. Player names are compared
 * with player names; team names are their own matter (`isDisplayNameTaken`, roster.ts).
 */

type ListedRoster = Pick<TournamentState, 'players' | 'reserves' | 'reserveIndividuals'>;

/** Where a player is listed. */
export type PlayerPlace =
  | { kind: 'entry'; unitKey: string }
  | { kind: 'team' | 'reserve-team'; unitKey: string; teamName: string }
  | { kind: 'individual-reserve'; index: number };

interface PlayerListing {
  name: string;
  place: PlayerPlace;
}

/** What doesn't count as listing a player: the units with these keys and one individual reserve. */
export interface Leaving {
  unitKeys?: readonly string[];
  reserveIndex?: number;
}

/** A unit's players: a team's members (vacant slots left out), or the player an individual format's entry is. */
function unitListings(unit: string | TournamentTeam, kind: 'team' | 'reserve-team'): PlayerListing[] {
  if (!isTournamentTeam(unit)) return [{ name: unit.trim(), place: { kind: 'entry', unitKey: unit } }];
  const place: PlayerPlace = { kind, unitKey: unit.teamId, teamName: unit.teamName };
  return unit.members.flatMap((member) => (member ? [{ name: member.name.trim(), place }] : []));
}

function rosterListings(roster: TournamentRoster, kind: 'team' | 'reserve-team'): PlayerListing[] {
  return (roster as Array<string | TournamentTeam>).flatMap((unit) => unitListings(unit, kind));
}

function playerListings({ players, reserves, reserveIndividuals }: ListedRoster): PlayerListing[] {
  return [
    ...rosterListings(players, 'team'),
    ...rosterListings(reserves, 'reserve-team'),
    ...reserveIndividuals.map((member, index): PlayerListing => ({
      name: member.name.trim(),
      place: { kind: 'individual-reserve', index },
    })),
  ];
}

function isLeaving(place: PlayerPlace, { unitKeys = [], reserveIndex }: Leaving): boolean {
  return place.kind === 'individual-reserve'
    ? place.index === reserveIndex
    : unitKeys.includes(place.unitKey);
}

/** Where the player is listed already, or undefined. An empty name is never listed. */
export function playerNameTaken(
  state: ListedRoster,
  name: string,
  leaving: Leaving = {},
): PlayerPlace | undefined {
  const trimmed = name.trim();
  if (!trimmed) return undefined;
  return playerListings(state).find(
    (listing) => listing.name === trimmed && !isLeaving(listing.place, leaving),
  )?.place;
}

function whereText(place: PlayerPlace): string {
  if (place.kind === 'entry') return '';
  if (place.kind === 'individual-reserve') return ' as an individual reserve';
  return place.kind === 'team' ? ` in team ${place.teamName}` : ` in reserve team ${place.teamName}`;
}

/** What the organiser is told when the player is listed already, or null when the name is free. */
export function playerNameRefusal(state: ListedRoster, name: string, leaving?: Leaving): string | null {
  const place = playerNameTaken(state, name, leaving);
  return place ? `"${name.trim()}" is already registered${whereText(place)} — pick a different name.` : null;
}

/**
 * Why a typed team can't come in because of a player, or null: its first member who is in it twice or listed already.
 * `leavingTeamId` is the team it replaces. A team already on the bench is not checked again, so a repeat stored before
 * never blocks it.
 */
export function typedTeamPlayerRefusal(
  state: ListedRoster,
  team: TournamentTeam,
  leavingTeamId?: string,
): string | null {
  if (findUnit(state.reserves, team.teamId) !== undefined) return null;
  const leaving: Leaving = { unitKeys: leavingTeamId === undefined ? [] : [leavingTeamId] };
  const names = unitListings(team, 'team').map((listing) => listing.name);
  for (const name of names) {
    if (names.indexOf(name) !== names.lastIndexOf(name)) {
      return `"${name}" is listed twice in team ${team.teamName} — every player can be listed only once.`;
    }
    const refusal = playerNameRefusal(state, name, leaving);
    if (refusal) return refusal;
  }
  return null;
}

/** A player's place in the list of a refused load. */
function loadPlaceText(place: Exclude<PlayerPlace, { kind: 'entry' }>): string {
  if (place.kind === 'individual-reserve') return 'individual reserves';
  return place.kind === 'team' ? place.teamName : `${place.teamName} (reserve team)`;
}

/** "Red (2 times), Blue": each place once, in the order given. */
function countedPlaces(places: readonly string[]): string {
  return [...new Set(places)]
    .map((place) => {
      const times = places.filter((other) => other === place).length;
      return times > 1 ? `${place} (${times} times)` : place;
    })
    .join(', ');
}

/** The players of teams and individual reserves listed more than once, as text, or null. */
function repeatedPlayersProblem(typed: ListedRoster): string | null {
  const places = new Map<string, string[]>();
  for (const { name, place } of playerListings(typed)) {
    if (!name || place.kind === 'entry') continue;
    places.set(name, [...(places.get(name) ?? []), loadPlaceText(place)]);
  }
  const lines = [...places]
    .filter(([, listed]) => listed.length > 1)
    .map(([name, listed]) => `${name} — ${countedPlaces(listed)}`);
  if (!lines.length) return null;
  return `These player(s) are listed more than once across the roster and reserves — every player can be listed only once:\n\n${lines.join('\n')}`;
}

/**
 * The first problem with a typed roster, its reserves and individual reserves, as the text to tell the organiser, or
 * null when it can be loaded: a name the database can't store, a team with no player listed, a team name (an individual
 * format: a name) used twice, a player of a team format listed twice. Checked in that order.
 */
export function typedRosterProblem(typed: ListedRoster): string | null {
  const units: Array<string | TournamentTeam> = [...typed.players, ...typed.reserves];
  const unstorable = findUnstorableNames([
    ...rosterNames(units),
    ...typed.reserveIndividuals.map((member) => member.name),
  ]);
  if (unstorable.length) return unstorableNamesMessage(unstorable);
  const teams = units.filter(isTournamentTeam);
  const empty = teams.filter((team) => team.members.every((member) => !member));
  if (empty.length) {
    return `These team(s) have no players listed at all — add at least one "TeamName, Player1, ..." member, or remove the line:\n\n${empty.map((team) => team.teamName).join('\n')}`;
  }
  const duplicates = findDuplicateDisplayNames(units);
  if (!duplicates.length) return repeatedPlayersProblem(typed);
  return teams.length
    ? `These team name(s) are used more than once across the roster and reserves — every team needs a unique name:\n\n${duplicates.join('\n')}`
    : `These name(s) are used more than once across the roster and reserves — every player needs a unique name:\n\n${duplicates.join('\n')}`;
}
