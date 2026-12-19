import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { swapTeamMember } from '../member-swaps';
import { namesWhoPlayed, playersWhoPlayed } from '../players-who-played';
import { removeRosterUnit } from '../unit-removal';
import type { TournamentState, TournamentTeam } from '../types';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { oneRoomState, teamOf } from './test-fixtures';

/** A started 2v2v2v2 run of `count` teams (names "a{team}", "b{team}"), round 1 played and round 2 in play. */
function inRoundTwo(count: number): TournamentState {
  const built = buildState({
    label: `by-round-${count}`,
    count,
    teams: true,
    setup: { gameFormat: 'team-2v2v2v2', scheduleLogic: 'single-elimination' },
  });
  if (!built) throw new Error('generation failed');
  return pressNextRound(
    scoreCurrentRound(
      { ...built, gamemodeConfig: { ...storedBeforeRulesVersion(built.gamemodeConfig), absenceVersion: 3 } },
      2,
    ),
  );
}

const seatedTeam = (state: TournamentState): TournamentTeam => {
  const id = (state.assignments[state.curRound] ?? []).find((entry) => entry.room !== null)?.name;
  const team = (state.players as TournamentTeam[]).find((candidate) => candidate.teamId === id);
  if (!team) throw new Error('no seated team');
  return team;
};

const memberNames = (team: TournamentTeam) => team.members.map((member) => member?.name ?? '');

describe('Copy players reads who played by name per round', () => {
  it.each([23, 31, 37])('lists the leaver and not a newcomer who has not played, at %i teams', (count) => {
    const state = inRoundTwo(count);
    const team = seatedTeam(state);
    const [kept, leaver] = memberNames(team);
    const swapped = swapTeamMember(state, team.teamId, 1, { name: 'Walk Up' });
    const listed = playersWhoPlayed(swapped);
    expect(listed).toContain(leaver);
    expect(listed).toContain(kept);
    expect(listed).not.toContain('Walk Up');
    expect(namesWhoPlayed(swapped, team.teamId).sort()).toEqual([kept, leaver].sort());
  });

  it.each([23, 31, 37])('lists a newcomer once they play, at %i teams', (count) => {
    const swapped = (() => {
      const state = inRoundTwo(count);
      return swapTeamMember(state, seatedTeam(state).teamId, 1, { name: 'Walk Up' });
    })();
    const played = scoreCurrentRound(swapped, 2);
    expect(playersWhoPlayed(played)).toContain('Walk Up');
  });

  it('does not list a newcomer who takes a played slot and leaves before playing', () => {
    const state = inRoundTwo(23);
    const team = seatedTeam(state);
    const leaver = memberNames(team)[1];
    let next = swapTeamMember(state, team.teamId, 1, { name: 'First Walk Up' });
    next = swapTeamMember(next, team.teamId, 1, { name: 'Second Walk Up' });
    const listed = playersWhoPlayed(next);
    expect(listed).toContain(leaver);
    expect(listed).not.toContain('First Walk Up');
    expect(listed).not.toContain('Second Walk Up');
    expect(next.membersWhoLeftAfterPlaying).toEqual([leaver]);
  });

  it('lists a team withdrawn after a swap by who played for it, round by round', () => {
    const state = inRoundTwo(23);
    const team = seatedTeam(state);
    const [kept, leaver] = memberNames(team);
    const swapped = swapTeamMember(state, team.teamId, 1, { name: 'Walk Up' });
    const roundTwoPlayed = pressNextRound(scoreCurrentRound(swapped, 2));
    const withdrawn = removeRosterUnit(roundTwoPlayed, team.teamId);
    expect(withdrawn.withdrawnUnits.at(-1)?.playedMembers?.slice().sort()).toEqual(
      [kept, leaver, 'Walk Up'].sort(),
    );
    expect(playersWhoPlayed(withdrawn)).toEqual(expect.arrayContaining([kept, leaver, 'Walk Up']));
  });

  it('lists a team withdrawn after a swap without the newcomer who never played', () => {
    const state = inRoundTwo(23);
    const team = seatedTeam(state);
    const [kept, leaver] = memberNames(team);
    const swapped = swapTeamMember(state, team.teamId, 1, { name: 'Walk Up' });
    const withdrawn = removeRosterUnit(swapped, team.teamId);
    expect(withdrawn.withdrawnUnits.at(-1)?.playedMembers?.slice().sort()).toEqual([kept, leaver].sort());
    expect(playersWhoPlayed(withdrawn)).not.toContain('Walk Up');
  });

  it('lists as before a tournament with an empty record', () => {
    const state = inRoundTwo(31);
    const team = seatedTeam(state);
    const stored = { ...state, memberChanges: undefined } as unknown as TournamentState;
    expect(playersWhoPlayed(stored)).toEqual(playersWhoPlayed(state));
    expect(namesWhoPlayed(state, team.teamId).sort()).toEqual(memberNames(team).sort());
  });

  it('lists the whole line-up of the Final the team played, by the round of the Final', () => {
    const base = oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: 'sum-members',
      players: [teamOf('Red', ['Gus', 'Bob']), teamOf('Blue', ['Cy', 'Di'])],
      rounds: [{}, { isFinal: true }],
      scores: { 'r0-rm1-p0-m0': 10, 'r0-rm1-p0-m1': 20, 'r0-rm1-p1-m0': 30, 'r0-rm1-p1-m1': 40 },
    });
    const inFinal: TournamentState = {
      ...base,
      assignments: [
        base.assignments[0],
        ['Red', 'Blue'].map((name) => ({ name, room: null, isLucky: false })),
      ],
      finalScores: { 'game1-Red-m0': 5, 'game1-Red-m1': 6, 'game1-Blue-m0': 7, 'game1-Blue-m1': 8 },
      curRound: 1,
    };
    const withChange = (round: number): TournamentState => ({
      ...inFinal,
      memberChanges: { Red: [{ round, slot: 0, before: { name: 'Ann' } }] },
    });
    // Gus starts in the Final: Ann played round 1 and Gus the Final.
    expect(playersWhoPlayed(withChange(1))).toEqual(['Ann', 'Bob', 'Cy', 'Di', 'Gus']);
    // Gus starts after the Final: the Final was Ann's, and Gus never played.
    expect(playersWhoPlayed(withChange(2))).toEqual(['Ann', 'Bob', 'Cy', 'Di']);
  });
});
