import { getGameFormat } from './formats';
import type { IdSource } from './runtime';
import type { GameFormatKey, TeamMember, TournamentRoster, TournamentState, TournamentTeam } from './types';

export function isTournamentTeam(entry: string | TournamentTeam): entry is TournamentTeam {
  return typeof entry === 'object' && entry !== null;
}

export function rosterKey(entry: string | TournamentTeam): string {
  return isTournamentTeam(entry) ? entry.teamId : entry;
}

export function rosterKeys(players: TournamentRoster): string[] {
  return players.map(rosterKey);
}

/**
 * How many units a loaded roster has, as generation counts them; null before a roster is loaded. `confirmedCount` says
 * that one was loaded: its number is not kept up while the tournament runs (going back to draft takes it from the roster
 * again).
 */
export function loadedUnitCount(state: Pick<TournamentState, 'players' | 'confirmedCount'>): number | null {
  return (state.confirmedCount ?? null) === null ? null : rosterKeys(state.players).length;
}

/**
 * A roster is a list of names in a players' format and a list of teams in a team format; the three functions below
 * hide which. A unit's key is its name or its team's id, read from the entries themselves (an empty list has no
 * shape, and needs none). Each answer is a new list, never the one given.
 */
const entriesOf = (roster: TournamentRoster) => roster as Array<string | TournamentTeam>;

/** The unit with this key (the name, or the team's id), or undefined. */
export function findUnit(roster: TournamentRoster, key: string): string | TournamentTeam | undefined {
  return entriesOf(roster).find((entry) => rosterKey(entry) === key);
}

/** The roster without the unit with this key (a new list, whether or not the unit was there). */
export function withoutUnit(roster: TournamentRoster, key: string): TournamentRoster {
  return entriesOf(roster).filter((entry) => rosterKey(entry) !== key) as TournamentRoster;
}

/** The roster with the unit added at the end. */
export function withUnit(roster: TournamentRoster, unit: string | TournamentTeam): TournamentRoster {
  return [...entriesOf(roster), unit] as TournamentRoster;
}

/** The roster with the unit added at `index` (at the end when the roster is shorter). */
export function insertingUnit(
  roster: TournamentRoster,
  index: number,
  unit: string | TournamentTeam,
): TournamentRoster {
  const entries = entriesOf(roster);
  return [...entries.slice(0, index), unit, ...entries.slice(index)] as TournamentRoster;
}

/** The roster with the unit with key `oldKey` replaced by `unit`, in the same place (unchanged if `oldKey` is not there). */
export function replacingUnit(
  roster: TournamentRoster,
  oldKey: string,
  unit: string | TournamentTeam,
): TournamentRoster {
  return entriesOf(roster).map((entry) => (rosterKey(entry) === oldKey ? unit : entry)) as TournamentRoster;
}

/**
 * True if `name` (trimmed) already matches an existing player/team display
 * name in `state.players` or `state.reserves` -- excluding the units
 * identified by `excludeKeys` (their own current keys), so renaming/swapping a
 * unit using its own current name/id isn't flagged as colliding with itself,
 * and a swap doesn't collide with the reserve it takes the replacement from.
 */
export function isDisplayNameTaken(
  state: Pick<TournamentState, 'players' | 'reserves'>,
  name: string,
  excludeKeys: readonly string[] = [],
): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const entries: Array<string | TournamentTeam> = [...state.players, ...state.reserves];
  return entries.some((entry) => {
    if (excludeKeys.includes(rosterKey(entry))) return false;
    const display = isTournamentTeam(entry) ? entry.teamName : entry;
    return display === trimmed;
  });
}

/** True when `name` (trimmed) is the name of a unit that left the tournament (a removal or a swap): a new unit may not reuse it. */
export function isWithdrawnName(state: Pick<TournamentState, 'withdrawnUnits'>, name: string): boolean {
  const trimmed = name.trim();
  return state.withdrawnUnits.some((unit) => unit.name === trimmed);
}

/**
 * What the organiser reads when a new player is given the name of one who left. When the unit can come back
 * (`canReturn`), the message says where.
 */
export function withdrawnNameMessage(name: string, canReturn = false): string {
  const trimmed = name.trim();
  const message = `"${trimmed}" left this tournament earlier — a new player needs a different name (for example "${trimmed} 2").`;
  return canReturn ? `${message} To bring them back instead, use the Absent panel.` : message;
}

/**
 * Names that appear more than once across `entries` (players/reserves
 * combined) -- for validating a freshly-parsed roster/reserves list before
 * it's ever written to state.
 */
export function findDuplicateDisplayNames(entries: ReadonlyArray<string | TournamentTeam>): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const entry of entries) {
    const display = (isTournamentTeam(entry) ? entry.teamName : entry).trim();
    if (seen.has(display)) duplicates.add(display);
    seen.add(display);
  }
  return [...duplicates];
}

/** Characters a Firebase key refuses (`. # $ [ ] /`) and ASCII control characters: names are used as keys. */
export const UNSTORABLE_NAME_CHARACTERS = /[.#$[\]/\u0000-\u001f\u007f]/;

/** The names (trimmed, each once, in input order) that contain a character the database can't store. */
export function findUnstorableNames(names: readonly string[]): string[] {
  const offenders = names.map((name) => name.trim()).filter((name) => UNSTORABLE_NAME_CHARACTERS.test(name));
  return [...new Set(offenders)];
}

/** What the organiser is told when typed names can't be stored; `names` is the non-empty result of findUnstorableNames. */
export function unstorableNamesMessage(names: readonly string[]): string {
  if (names.length === 1) {
    return `"${names[0]}" contains a character that can't be used (. # $ / [ ]) — pick a different name.`;
  }
  return `These name(s) contain a character that can't be used (. # $ / [ ]):\n\n${names.join('\n')}`;
}

/** A team's own name and its members' names; an unfilled slot has none. */
export function teamNames(team: TournamentTeam): string[] {
  return [
    team.teamName,
    ...team.members.filter((member): member is TeamMember => member !== null).map((member) => member.name),
  ];
}

/** Every name typed for a roster: an individual's name, or a team's name and its members'. */
export function rosterNames(entries: ReadonlyArray<string | TournamentTeam>): string[] {
  return entries.flatMap((entry) => (isTournamentTeam(entry) ? teamNames(entry) : [entry]));
}

/**
 * The first problem with a typed roster and its reserves, as the text to tell the organiser, or null when it can be
 * loaded: a name the database can't store, a team with no player listed, a name used twice. Checked in that order, for
 * teams and for players alike. `units` is the roster followed by the reserves.
 */
export function typedRosterProblem(
  units: ReadonlyArray<string | TournamentTeam>,
  individualReserves: readonly TeamMember[],
): string | null {
  const unstorable = findUnstorableNames([
    ...rosterNames(units),
    ...individualReserves.map((member) => member.name),
  ]);
  if (unstorable.length) return unstorableNamesMessage(unstorable);
  const teams = units.filter(isTournamentTeam);
  const empty = teams.filter((team) => team.members.every((member) => !member));
  if (empty.length) {
    return `These team(s) have no players listed at all — add at least one "TeamName, Player1, ..." member, or remove the line:\n\n${empty.map((team) => team.teamName).join('\n')}`;
  }
  const duplicates = findDuplicateDisplayNames(units);
  if (!duplicates.length) return null;
  return teams.length
    ? `These team name(s) are used more than once across the roster and reserves — every team needs a unique name:\n\n${duplicates.join('\n')}`
    : `These name(s) are used more than once across the roster and reserves — every player needs a unique name:\n\n${duplicates.join('\n')}`;
}

export function buildTeamMap(
  state: Pick<TournamentState, 'players' | 'reserves'>,
): Record<string, TournamentTeam> {
  const entries: Array<string | TournamentTeam> = [...state.players, ...state.reserves];
  return Object.fromEntries(entries.filter(isTournamentTeam).map((team) => [team.teamId, team] as const));
}

/**
 * Whether the loaded roster has the shape the format needs: teams of exactly
 * the format's size for a team format, plain names for an individual one. An
 * unknown format fits, because generation refuses that with its own message.
 */
export function rosterFitsFormat(
  roster: Pick<TournamentState, 'players' | 'reserves'>,
  gameFormat: GameFormatKey,
): boolean {
  const format = getGameFormat(gameFormat);
  if (!format) return true;
  const { teamSize } = format;
  return [...roster.players, ...roster.reserves].every((entry) =>
    teamSize ? isTournamentTeam(entry) && entry.members.length === teamSize : !isTournamentTeam(entry),
  );
}

export function unitDisplay(
  state: Pick<TournamentState, 'gameFormat' | 'players' | 'reserves'> &
    Partial<Pick<TournamentState, 'withdrawnUnits'>>,
  key: string,
): { label: string; members: string[] | null } {
  const format = getGameFormat(state.gameFormat);
  if (!format?.teamSize) return { label: key, members: null };
  const team = buildTeamMap(state)[key];
  if (!team) {
    // A team that left the roster still names the rooms it played: its name and members as they were at withdrawal.
    const left = state.withdrawnUnits?.find((unit) => unit.name === key);
    return left ? { label: left.label, members: left.members } : { label: key, members: null };
  }
  return {
    label: team.teamName,
    members: (team.members ?? [])
      .filter((member): member is TeamMember => member !== null)
      .map((member) => member.name),
  };
}

export function resolveUnitQuery(
  state: Pick<TournamentState, 'gameFormat' | 'players' | 'reserves'>,
  query: string,
): string | null {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;
  const keys = [...rosterKeys(state.players), ...rosterKeys(state.reserves)];
  const candidates = keys.map((key) => ({ key, info: unitDisplay(state, key) }));
  const exactLabel = candidates.find(({ info }) => info.label.toLowerCase() === normalized);
  if (exactLabel) return exactLabel.key;
  const exactMember = candidates.find(({ info }) =>
    info.members?.some((member) => member.toLowerCase() === normalized),
  );
  if (exactMember) return exactMember.key;
  const partialLabel = candidates.find(({ info }) => info.label.toLowerCase().includes(normalized));
  if (partialLabel) return partialLabel.key;
  const partialMember = candidates.find(({ info }) =>
    info.members?.some((member) => member.toLowerCase().includes(normalized)),
  );
  return partialMember?.key ?? null;
}

export function parseMemberLine(value: string): TeamMember {
  const match = value.trim().match(/^(.*?)(?:\s*\(([^)]*)\))?$/u);
  const name = (match?.[1] ?? value).trim();
  const userId = match?.[2]?.trim();
  return userId ? { name, userId } : { name };
}

export function parseIndividualLines(value: string): string[] {
  return value
    ? value
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
    : [];
}

export function parseTeamLines(options: {
  value: string;
  idPrefix: 'team' | 'reserveteam';
  teamSize: number;
  ids: IdSource;
}): TournamentTeam[] {
  const { value, idPrefix, teamSize, ids } = options;
  return parseIndividualLines(value).map((line, index) => {
    const parts = line.split(',').map((part) => part.trim());
    const teamName = parts[0] || `Unnamed Team ${index + 1}`;
    const parsedMembers = parts.slice(1).filter(Boolean).map(parseMemberLine);
    const members = Array.from({ length: teamSize }, (_, memberIndex) => parsedMembers[memberIndex] ?? null);
    return {
      teamId: ids.rosterUnitId(idPrefix, index),
      teamName,
      members,
    };
  });
}
