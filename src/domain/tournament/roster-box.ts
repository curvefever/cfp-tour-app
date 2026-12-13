import { isTournamentTeam, parseIndividualLines, parseMemberLine, parseTeamLines, rosterKey } from './roster';
import type { IdSource } from './runtime';
import type { PersistedSetup, TeamMember, TournamentState, TournamentTeam } from './types';

/**
 * The roster in Setup's three text boxes: the texts the roster in use is shown as, and the comparison of the texts
 * typed with the roster in use (what Load stores). The inverse of `parseIndividualLines`, `parseTeamLines` and
 * `parseMemberLine`.
 */

type Unit = string | TournamentTeam;
type RosterLists = Pick<TournamentState, 'players' | 'reserves' | 'reserveIndividuals'>;
type RosterHistory = RosterLists & Pick<TournamentState, 'withdrawnUnits'>;
type IdPrefix = 'team' | 'reserveteam';

export interface RosterBoxTexts {
  roster: string;
  reserves: string;
  reserveIndividuals: string;
}

const named = (members: Array<TeamMember | null>): TeamMember[] =>
  members.filter((member): member is TeamMember => member !== null);

const memberText = (member: TeamMember) =>
  member.userId ? `${member.name} (${member.userId})` : member.name;

/** One line of a unit: a player's name, or "Team name, Member (userId), Member" (a vacant slot is left out). */
function unitLine(unit: Unit): string {
  if (!isTournamentTeam(unit)) return unit;
  return [unit.teamName, ...named(unit.members).map(memberText)].join(', ');
}

/** The three box texts for the roster in use, in roster order. */
export function rosterBoxTexts(state: RosterLists): RosterBoxTexts {
  const lines = (units: readonly Unit[]) => units.map(unitLine).join('\n');
  return {
    roster: lines(state.players),
    reserves: lines(state.reserves),
    reserveIndividuals: state.reserveIndividuals.map(memberText).join('\n'),
  };
}

type BoxTyped = Pick<PersistedSetup, 'roster' | 'reserves' | 'reserveIndividuals'>;

/** The roster the three box texts say, parsed for a format (`teamSize` undefined: players); new teams get ids from `ids`. */
export function parseTypedRoster(typed: BoxTyped, teamSize: number | undefined, ids: IdSource): RosterLists {
  if (!teamSize) {
    return {
      players: parseIndividualLines(typed.roster.trim()),
      reserves: parseIndividualLines(typed.reserves.trim()),
      reserveIndividuals: [],
    };
  }
  return {
    players: parseTeamLines({ value: typed.roster.trim(), idPrefix: 'team', teamSize, ids }),
    reserves: parseTeamLines({ value: typed.reserves.trim(), idPrefix: 'reserveteam', teamSize, ids }),
    reserveIndividuals: parseIndividualLines(typed.reserveIndividuals).map(parseMemberLine),
  };
}

const labelOf = (unit: Unit) => (isTournamentTeam(unit) ? unit.teamName : unit);

/** The name a typed line stands for: a player's name, or a team's name (before the first comma). */
const typedLabel = (line: string) => line.split(',')[0]?.trim() ?? '';

const joinedLines = (own: string, kept: string[]) => [...(own ? [own] : []), ...kept].join('\n');

/**
 * The box texts after a roster edit made on the Players tab: the new roster's own lines, then the lines typed in the
 * box and not loaded yet (a line whose unit was neither in the roster before the edit nor withdrawn).
 */
export function mirroredRosterBox(
  before: RosterHistory,
  after: RosterLists,
  typed: BoxTyped,
): RosterBoxTexts {
  const known = new Set([
    ...[...before.players, ...before.reserves].map(labelOf),
    ...before.withdrawnUnits.map((unit) => unit.label),
  ]);
  const knownMembers = new Set(before.reserveIndividuals.map((member) => member.name));
  const notLoaded = (text: string, isKnown: (line: string) => boolean) =>
    parseIndividualLines(text).filter((line) => !isKnown(line));
  const unitKnown = (line: string) => known.has(typedLabel(line));
  const own = rosterBoxTexts(after);
  return {
    roster: joinedLines(own.roster, notLoaded(typed.roster, unitKnown)),
    reserves: joinedLines(own.reserves, notLoaded(typed.reserves, unitKnown)),
    reserveIndividuals: joinedLines(
      own.reserveIndividuals,
      notLoaded(typed.reserveIndividuals, (line) => knownMembers.has(parseMemberLine(line).name)),
    ),
  };
}

/** The roster to store, and the typed units left out because they left the tournament earlier. */
export interface ComparedRoster extends RosterLists {
  skipped: string[];
}

const sameMembers = (first: TournamentTeam, second: TournamentTeam) =>
  JSON.stringify(named(first.members)) === JSON.stringify(named(second.members));

/** The unit to store for a typed one that is in use: its id, and all of it when the typed members are its members. */
function keptUnit(typed: Unit, current: Unit): Unit {
  if (!isTournamentTeam(typed) || !isTournamentTeam(current)) return current;
  if (sameMembers(typed, current)) return current;
  return { teamId: current.teamId, teamName: typed.teamName, members: typed.members };
}

interface Placed {
  unit: Unit;
  /** Not in use before: a new unit, which may need an id of its own. */
  isNew: boolean;
}

/**
 * Compares the typed roster with the roster in use, by name (a team by its team name): a unit typed again keeps its
 * id (and, when its named members are the same, everything about it); a unit not typed any more is dropped (a
 * registration correction, not a withdrawal); a typed unit that left the tournament earlier (removed or swapped out)
 * is skipped, unless it is in the roster now; any other is new, with an id no other unit uses. The typed order is
 * the stored order. Individual reserves are taken as typed.
 */
export function compareTypedRoster(state: RosterHistory, typed: RosterLists, ids: IdSource): ComparedRoster {
  const inUse = new Map<string, Unit>(
    [...state.players, ...state.reserves].map((unit) => [labelOf(unit), unit]),
  );
  const gone = new Set(state.withdrawnUnits.map((unit) => unit.label));
  const skipped: string[] = [];

  const typedLabels = new Set([...typed.players, ...typed.reserves].map((unit) => labelOf(unit)));
  const byKey = new Map<string, Unit>(
    [...state.players, ...state.reserves].map((unit) => [rosterKey(unit), unit]),
  );

  /** The unit in use that came in by a swap for a unit that left (followed along a chain of swaps), if it is not typed. */
  function replacementOf(label: string): Unit | undefined {
    let step = state.withdrawnUnits.find((unit) => unit.label === label);
    for (let hops = 0; step?.reason === 'swapped' && step.replacedBy !== undefined && hops < 100; hops += 1) {
      const key = step.replacedBy;
      const replacement = byKey.get(key);
      if (replacement !== undefined) return typedLabels.has(labelOf(replacement)) ? undefined : replacement;
      step = state.withdrawnUnits.find((unit) => unit.name === key);
    }
    return undefined;
  }

  /** Swapped-in units already kept, so two skipped units of one chain of swaps keep theirs once. */
  const stayed = new Set<string>();

  function place(unit: Unit): Placed[] {
    const match = inUse.get(labelOf(unit));
    if (match !== undefined && isTournamentTeam(match) === isTournamentTeam(unit)) {
      return [{ unit: keptUnit(unit, match), isNew: false }];
    }
    if (gone.has(labelOf(unit))) {
      skipped.push(labelOf(unit));
      // A unit that came in by a swap stays, in the place of the one it replaced.
      const replacement = replacementOf(labelOf(unit));
      if (replacement === undefined || stayed.has(rosterKey(replacement))) return [];
      stayed.add(rosterKey(replacement));
      return [{ unit: replacement, isNew: false }];
    }
    return [{ unit, isNew: true }];
  }

  const players = (typed.players as Unit[]).flatMap(place);
  const reserves = (typed.reserves as Unit[]).flatMap(place);

  // No two units share an id: a new team whose typed id is one in use (or one that left) takes the next free one.
  const taken = new Set<string>(state.withdrawnUnits.map((unit) => unit.name));
  for (const { unit, isNew } of [...players, ...reserves]) {
    if (!isNew && isTournamentTeam(unit)) taken.add(unit.teamId);
  }
  let spare = typed.players.length + typed.reserves.length;
  function withOwnId({ unit, isNew }: Placed, prefix: IdPrefix): Unit {
    if (!isNew || !isTournamentTeam(unit)) return unit;
    let teamId = unit.teamId;
    while (taken.has(teamId)) {
      teamId = ids.rosterUnitId(prefix, spare);
      spare += 1;
    }
    taken.add(teamId);
    return { ...unit, teamId };
  }

  // A roster is all names or all teams (the typed one is parsed for a single format).
  return {
    players: players.map((placed) => withOwnId(placed, 'team')) as RosterLists['players'],
    reserves: reserves.map((placed) => withOwnId(placed, 'reserveteam')) as RosterLists['reserves'],
    reserveIndividuals: typed.reserveIndividuals,
    skipped,
  };
}
