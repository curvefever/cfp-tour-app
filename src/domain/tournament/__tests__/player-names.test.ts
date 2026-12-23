import { describe, expect, it } from 'vitest';
import { declareAbsent, withdrawDeclaration } from '../declared-absences';
import { isLikelyAbsent } from '../likely-absentees';
import { typedRosterProblem } from '../player-names';
import { unstorableNamesMessage } from '../roster';
import { renameTeamMember } from '../roster-edits';
import { createDefaultTournamentState } from '../state-defaults';
import type { TeamMember, TournamentState, TournamentTeam } from '../types';
import { generated, teamOf } from './test-fixtures';

const TWICE = 'are used more than once across the roster and reserves';
const REPEATED =
  'These player(s) are listed more than once across the roster and reserves — every player can be listed only once:';

const typed = (
  players: TournamentState['players'],
  reserves: TournamentState['reserves'] = [],
  reserveIndividuals: TeamMember[] = [],
) => ({ players, reserves, reserveIndividuals });

/** `count` teams of two, every player with a name of their own. */
const manyTeams = (count: number) =>
  Array.from({ length: count }, (_, index) => teamOf(`Team ${index + 1}`, [`a${index}`, `b${index}`]));

describe('typedRosterProblem: the first problem of a typed roster, as text', () => {
  it('is null for a roster that can be loaded, in either shape', () => {
    expect(typedRosterProblem(typed(['Ann', 'Bob']))).toBeNull();
    expect(
      typedRosterProblem(
        typed([teamOf('Red', ['Ann', null]), teamOf('Blue', ['Bob', 'Cy'])], [], [{ name: 'Gus' }]),
      ),
    ).toBeNull();
    expect(typedRosterProblem(typed([]))).toBeNull();
  });

  it('says a name the database cannot store first, whatever else is wrong', () => {
    expect(typedRosterProblem(typed(['A.nn', 'A.nn']))).toBe(unstorableNamesMessage(['A.nn']));
    expect(typedRosterProblem(typed([teamOf('Re.d', [null])], [], [{ name: 'G#us' }]))).toBe(
      unstorableNamesMessage(['Re.d', 'G#us']),
    );
  });

  it('says a team with no player before a name used twice, and names each such team', () => {
    expect(
      typedRosterProblem(typed([teamOf('Red', [null]), teamOf('Red', []), teamOf('Blue', ['Ann'])])),
    ).toBe(
      'These team(s) have no players listed at all — add at least one "TeamName, Player1, ..." member, or remove the line:\n\nRed\nRed',
    );
  });

  it('says a name used twice in the words of its shape', () => {
    expect(typedRosterProblem(typed(['Ann', 'Bob', 'Ann']))).toBe(
      `These name(s) ${TWICE} — every player needs a unique name:\n\nAnn`,
    );
    expect(typedRosterProblem(typed([teamOf('Red', ['Ann']), teamOf('Red', ['Bob'])]))).toBe(
      `These team name(s) ${TWICE} — every team needs a unique name:\n\nRed`,
    );
  });

  it('says a team name used twice before a player listed twice', () => {
    expect(typedRosterProblem(typed([teamOf('Red', ['Ann']), teamOf('Red', ['Ann'])]))).toBe(
      `These team name(s) ${TWICE} — every team needs a unique name:\n\nRed`,
    );
  });

  it('names every repeated player once, in the order they first appear, with each place', () => {
    const roster = typed(
      [teamOf('Red', ['hunter50756', 'hunter50756']), teamOf('Blue', ['Ann', 'Bob'])],
      [teamOf('Green', ['Ann', null])],
      [{ name: 'Ann' }, { name: 'Bob' }],
    );
    expect(typedRosterProblem(roster)).toBe(
      `${REPEATED}\n\nhunter50756 — Red (2 times)\nAnn — Blue, Green (reserve team), individual reserves\nBob — Blue, individual reserves`,
    );
  });

  it.each([31, 37])('names the one repeat among %d teams, and no other player', (count) => {
    const teams = manyTeams(count);
    teams[count - 1] = teamOf(`Team ${count}`, ['a4', 'zz']);
    expect(typedRosterProblem(typed(teams))).toBe(`${REPEATED}\n\na4 — Team 5, Team ${count}`);
  });
});

const listed = () =>
  createDefaultTournamentState({
    gameFormat: 'team-2v2',
    players: [teamOf('Red', ['ann', 'Bob']), teamOf('Blue', ['Cy', 'Di'])],
    reserves: [teamOf('Green', ['Hal', 'Ida'])],
    reserveIndividuals: [{ name: 'Eve' }],
  });

const member = (state: TournamentState, teamIndex: number, memberIndex: number) =>
  (state.players as TournamentTeam[])[teamIndex]?.members[memberIndex]?.name;

describe('renaming a member: no other player has the name', () => {
  it.each([
    ['of the same team', 'Bob'],
    ['of another team', ' Cy '],
    ['of a reserve team', 'Hal'],
    ['who is an individual reserve', 'Eve'],
  ])('is refused for the name of a player %s', (_, name) => {
    const state = listed();
    expect(renameTeamMember(state, 'Red', 0, name)).toBe(state);
  });

  it.each(['Ann', 'cy', 'Blue', 'Red'])('takes "%s", which no player has in that spelling', (name) => {
    expect(member(renameTeamMember(listed(), 'Red', 0, name), 0, 0)).toBe(name);
  });
});

/** Marks of one name, as the database stores them. */
const marksOf = (name: string) => ({
  confirmations: { [name]: true as const },
  declaredAbsent: { [name]: 1 },
  backFromAbsence: { [name]: 0 },
});

describe('renaming one of two players stored with the same name', () => {
  it.each([
    ['in one team', [teamOf('Red', ['Ann', 'Ann']), teamOf('Blue', ['Cy', 'Di'])]],
    ['in two teams', [teamOf('Red', ['Ann', 'Bob']), teamOf('Blue', ['Ann', 'Di'])]],
  ])('keeps the marks they shared on both names, %s', (_, players) => {
    const state = { ...listed(), players, ...marksOf('Ann') };
    const renamed = renameTeamMember(state, 'Red', 0, 'Bea');
    expect(renamed.confirmations).toEqual({ Ann: true, Bea: true });
    expect(renamed.declaredAbsent).toEqual({ Ann: 1, Bea: 1 });
    expect(renamed.backFromAbsence).toEqual({ Ann: 0, Bea: 0 });
  });

  it('moves the marks of a player whose name nobody else has', () => {
    const renamed = renameTeamMember({ ...listed(), ...marksOf('ann') }, 'Red', 0, 'Bea');
    expect(renamed).toMatchObject(marksOf('Bea'));
    expect(renamed.confirmations).not.toHaveProperty('ann');
    expect(renamed.declaredAbsent).not.toHaveProperty('ann');
    expect(renamed.backFromAbsence).not.toHaveProperty('ann');
  });

  it('lets a team with one name twice be told apart: declaring only one does not make it absent', () => {
    const base = generated(8, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination' });
    const players = (base.players as TournamentTeam[]).map((team) =>
      team.teamId === 't1' ? { ...team, members: [{ name: 'Ann' }, { name: 'Ann' }] } : team,
    );
    const stored = declareAbsent({ ...base, started: true, players }, 'Ann');
    expect(isLikelyAbsent(stored, 't1')).toBe(true);
    const renamed = renameTeamMember(stored, 't1', 1, 'Bea');
    expect(isLikelyAbsent(renamed, 't1')).toBe(true);
    expect(isLikelyAbsent(withdrawDeclaration(renamed, 'Bea'), 't1')).toBe(false);
  });
});
