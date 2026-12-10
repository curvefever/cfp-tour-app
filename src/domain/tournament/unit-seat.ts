import { buildTeamMap } from './roster';
import type { TournamentState } from './types';

type TeamMap = ReturnType<typeof buildTeamMap>;

/** The player names behind a unit: a team's members, or the player itself. */
export function playersOfUnit(teams: TeamMap, unit: string): string[] {
  const team = teams[unit];
  if (!team) return [unit];
  return team.members.flatMap((member) => (member ? [member.name] : []));
}

/** The units a player stands for: the teams that have it as a member, or the player itself. */
export function unitsOfPlayer(state: TournamentState, name: string): string[] {
  const teams = Object.entries(buildTeamMap(state)).filter(([, team]) =>
    team.members.some((member) => member?.name === name),
  );
  return teams.length ? teams.map(([unit]) => unit) : [name];
}

/** Where a unit sits in a round, if it has a room (a bye has none). */
export function seatIn(
  state: TournamentState,
  roundIndex: number,
  unit: string,
): { room: number; position: number } | null {
  const seated: Record<number, number> = {};
  for (const entry of state.assignments[roundIndex] ?? []) {
    if (entry.room === null) continue;
    const position = (seated[entry.room] = (seated[entry.room] ?? -1) + 1);
    if (entry.name === unit) return { room: entry.room, position };
  }
  return null;
}
