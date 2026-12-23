import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { isMemberMarkedAbsent, markOneScoreTeamMemberAbsent } from '../absences';
import { ONE_SCORE_PER_TEAM } from '../formats';
import {
  addReserveIndividual,
  fillTeamSlot,
  memberSwapRefusal,
  removeReserveIndividual,
  slotFillRefusal,
  swapTeamMember,
} from '../member-swaps';
import { swapWindowOpen } from '../unit-swaps';
import { setTeamDefender } from '../roster-edits';
import { getDefenderIndex } from '../scoring';
import { describeStandings } from '../standings-display';
import type { TeamMember, TournamentState, TournamentTeam } from '../types';
import { buildState, scoreThenPress } from './play-through';
import { oneRoomState, teamOf } from './test-fixtures';

const teamsOf = (state: TournamentState) => state.players as TournamentTeam[];
const memberNames = (state: TournamentState, teamId: string) =>
  teamsOf(state)
    .find((team) => team.teamId === teamId)
    ?.members.map((member) => member?.name ?? null);
const reserveNames = (state: TournamentState) => state.reserveIndividuals.map((member) => member.name);

/** Two teams of two, not started: the smallest roster a swap needs. */
function pair(overrides: Partial<TournamentState> = {}): TournamentState {
  return {
    ...oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: 'sum-members',
      players: [teamOf('Red', ['Ann', 'Bob']), teamOf('Blue', ['Cy', 'Di'])],
    }),
    ...overrides,
  };
}

/** The 13-team 4v4 group stage of the organiser's first test (groups of 4–5), round 1 in play. */
function groups13(): TournamentState {
  const state = buildState({
    label: 'group-swaps',
    count: 13,
    teams: true,
    setup: {
      gameFormat: 'team-4v4',
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      oddCountStrategy: 'bye',
      scheduleLogic: 'single-elimination',
    },
  });
  if (!state) throw new Error('generation failed');
  return state;
}

/** A unit seated in a room of the round in play. */
const seatedTeam = (state: TournamentState) =>
  (state.assignments[state.curRound] ?? []).find((entry) => entry.room !== null)?.name ?? '';

describe('swapTeamMember', () => {
  it('puts an individual reserve in the slot, and the member who goes out becomes a reserve', () => {
    const state = pair({ reserveIndividuals: [{ name: 'Eve' }, { name: 'Fay' }] });
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Fay' }, 1);
    expect(memberNames(swapped, 'Red')).toEqual(['Ann', 'Fay']);
    expect(reserveNames(swapped)).toEqual(['Eve', 'Bob']);
  });

  it('puts a new name in the slot', () => {
    const swapped = swapTeamMember(pair(), 'Blue', 0, { name: '  Gus ' });
    expect(memberNames(swapped, 'Blue')).toEqual(['Gus', 'Di']);
    expect(reserveNames(swapped)).toEqual(['Cy']);
  });

  it('keeps the userId of the newcomer and of the member who goes out', () => {
    const state = pair({
      players: [teamOf('Red', ['Ann', 'Bob']), teamOf('Blue', ['Cy', 'Di'])].map((team) => ({
        ...team,
        members: team.members.map((member) =>
          member?.name === 'Ann' ? { ...member, userId: 'u-ann' } : member,
        ),
      })),
    });
    const swapped = swapTeamMember(state, 'Red', 0, { name: 'Gus', userId: 'u-gus' });
    expect(teamsOf(swapped)[0].members[0]).toEqual({ name: 'Gus', userId: 'u-gus' });
    expect(swapped.reserveIndividuals).toEqual([{ name: 'Ann', userId: 'u-ann' }]);
  });

  it('lets the member who went out come back', () => {
    const out = swapTeamMember(pair(), 'Red', 0, { name: 'Gus' });
    const back = swapTeamMember(out, 'Red', 0, { name: 'Ann' }, 0);
    expect(memberNames(back, 'Red')).toEqual(['Ann', 'Bob']);
    expect(reserveNames(back)).toEqual(['Gus']);
  });

  it('refuses the name of another player, spelled the same, and says where they are', () => {
    const state = pair({
      reserveIndividuals: [{ name: 'Eve' }],
      reserves: [teamOf('Green', ['Hal', 'Ida'])],
    });
    const refusals = [
      ['Cy', 'in team Blue'],
      ['Bob', 'in team Red'],
      ['Hal', 'in reserve team Green'],
      ['Eve', 'as an individual reserve'],
    ];
    for (const [name, where] of refusals) {
      expect(swapTeamMember(state, 'Red', 0, { name })).toBe(state);
      expect(memberSwapRefusal(state, 'Red', 0, { name })).toBe(
        `"${name}" is already registered ${where} — pick a different name.`,
      );
    }
  });

  it('takes a name that differs in capitals from a player, or that a team has', () => {
    for (const name of ['cy', 'CY', 'EVE', 'Red', 'Blue']) {
      expect(memberNames(swapTeamMember(pair(), 'Red', 0, { name }), 'Red')).toEqual([name, 'Bob']);
    }
  });

  it('refuses to swap a member for themselves, but "ann" is another player than "Ann"', () => {
    const state = pair();
    expect(swapTeamMember(state, 'Red', 0, { name: ' Ann ' })).toBe(state);
    expect(memberSwapRefusal(state, 'Red', 0, { name: 'Ann' })).toBe('"Ann" is already in that slot.');
    const swapped = swapTeamMember(state, 'Red', 0, { name: 'ann' });
    expect(memberNames(swapped, 'Red')).toEqual(['ann', 'Bob']);
    expect(reserveNames(swapped)).toEqual(['Ann']);
  });

  it('refuses an empty name, a name Firebase cannot store, an empty slot, an unknown team and a stale reserve', () => {
    const state = pair({ reserveIndividuals: [{ name: 'Eve' }] });
    expect(swapTeamMember(state, 'Red', 0, { name: '   ' })).toBe(state);
    expect(swapTeamMember(state, 'Red', 0, { name: 'Gu.s' })).toBe(state);
    expect(swapTeamMember(state, 'Nobody', 0, { name: 'Gus' })).toBe(state);
    expect(swapTeamMember(state, 'Red', 1, { name: 'Eve' }, 3)).toBe(state);
    expect(swapTeamMember(state, 'Red', 1, { name: 'Gus' }, 0)).toBe(state);
    const vacant = fillTeamSlot(pair(), 'Red', 0, { name: 'Ann' });
    const withVacancy = {
      ...vacant,
      players: [{ ...teamsOf(vacant)[0], members: [null, { name: 'Bob' }] }, teamsOf(vacant)[1]],
    } as TournamentState;
    expect(swapTeamMember(withVacancy, 'Red', 0, { name: 'Gus' })).toBe(withVacancy);
  });

  it('is refused for an individual format', () => {
    const state = oneRoomState();
    expect(swapTeamMember(state, 'Ann', 0, { name: 'Gus' })).toBe(state);
  });

  it('changes nothing else: scores, confirmations, the draw and the schedule stay', () => {
    const state = pair({
      scores: { 'r0-rm1-p0-m1': 77 },
      confirmations: { Bob: true },
    });
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(swapped.scores).toBe(state.scores);
    expect(swapped.confirmations).toBe(state.confirmations);
    expect(swapped.assignments).toBe(state.assignments);
    expect(swapped.rounds).toBe(state.rounds);
  });
});

describe('swapTeamMember and the record of who played', () => {
  const played = () =>
    pair({ scores: { 'r0-rm1-p0-m0': 10, 'r0-rm1-p0-m1': 20, 'r0-rm1-p1-m0': 5, 'r0-rm1-p1-m1': 6 } });

  it('records the outgoing member when their slot played, and no one before a score is in', () => {
    expect(swapTeamMember(played(), 'Red', 1, { name: 'Gus' }).membersWhoLeftAfterPlaying).toEqual(['Bob']);
    expect(swapTeamMember(pair(), 'Red', 1, { name: 'Gus' }).membersWhoLeftAfterPlaying).toEqual([]);
  });

  it('records once a member who comes back and goes out again, and not a newcomer who never played', () => {
    let state = swapTeamMember(played(), 'Red', 1, { name: 'Gus' });
    state = swapTeamMember(state, 'Red', 1, { name: 'Bob' }, 0);
    state = swapTeamMember(state, 'Red', 1, { name: 'Gus' }, 0);
    // Gus never played: only Bob left after playing.
    expect(state.membersWhoLeftAfterPlaying).toEqual(['Bob']);
  });
});

describe('swapTeamMember in play (13 teams, 4v4 group stage)', () => {
  it('works in a group-stage round in play, and the past round score and the standings are unchanged', () => {
    const played = scoreThenPress(groups13(), 4);
    const before = JSON.stringify(describeStandings(played));
    const teamId = seatedTeam(played);
    const swapped = swapTeamMember(played, teamId, 2, { name: 'Walk Up' });
    expect(swapped).not.toBe(played);
    expect(memberNames(swapped, teamId)?.[2]).toBe('Walk Up');
    expect(swapped.scores).toBe(played.scores);
    expect(JSON.stringify(describeStandings(swapped))).toBe(before);
    expect(reserveNames(swapped)).toHaveLength(1);
  });

  it('works in a bracket round once eliminations have closed the reserve window', () => {
    let state = groups13();
    while (state.rounds[state.curRound].isGroupStage) state = scoreThenPress(state, 4);
    state = scoreThenPress(state, 4);
    expect(state.rounds[state.curRound].isGroupStage).toBeFalsy();
    expect(swapWindowOpen(state)).toBe(false);
    const before = JSON.stringify(describeStandings(state));
    const teamId = seatedTeam(state);
    const swapped = swapTeamMember(state, teamId, 0, { name: 'Late Walk Up' });
    expect(memberNames(swapped, teamId)?.[0]).toBe('Late Walk Up');
    expect(swapped.scores).toBe(state.scores);
    expect(JSON.stringify(describeStandings(swapped))).toBe(before);
    const back = swapTeamMember(swapped, teamId, 0, { name: reserveNames(swapped)[0] }, 0);
    expect(memberNames(back, teamId)).toEqual(memberNames(state, teamId));
  });
});

describe('swapTeamMember and the hand absent marks of One score per team', () => {
  const oneScore = () =>
    oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: ONE_SCORE_PER_TEAM,
      players: [teamOf('Red', ['a', 'b']), teamOf('Blue', ['c', 'd'])],
    });

  it('clears the mark on the slot in the round in play and keeps a mark on another slot', () => {
    let state = markOneScoreTeamMemberAbsent(oneScore(), 0, 1, 0, 1);
    state = markOneScoreTeamMemberAbsent(state, 0, 1, 0, 0);
    state = markOneScoreTeamMemberAbsent(state, 0, 1, 1, 1);
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(isMemberMarkedAbsent(swapped, 'r0-rm1-p0-m1')).toBe(false);
    expect(isMemberMarkedAbsent(swapped, 'r0-rm1-p0-m0')).toBe(true);
    expect(isMemberMarkedAbsent(swapped, 'r0-rm1-p1-m1')).toBe(true);
  });

  it('clears the mark of a team seated second in its room and keeps the other team mark on that slot', () => {
    let state = markOneScoreTeamMemberAbsent(oneScore(), 0, 1, 1, 1);
    state = markOneScoreTeamMemberAbsent(state, 0, 1, 0, 1);
    const swapped = swapTeamMember(state, 'Blue', 1, { name: 'Gus' });
    expect(isMemberMarkedAbsent(swapped, 'r0-rm1-p1-m1')).toBe(false);
    expect(isMemberMarkedAbsent(swapped, 'r0-rm1-p0-m1')).toBe(true);
  });

  it('clears the mark of a team in a round in play outside the column of curRound (dependency play)', () => {
    // Rounds 0, 1 and 2 are the bracket in columns 1, 2 and 3. Round 0 is sent on, which drew rounds 1 and 2: both are in
    // play, curRound is 1 and its column holds only round 1.
    const base = oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: ONE_SCORE_PER_TEAM,
      players: [teamOf('Red', ['a', 'b']), teamOf('Blue', ['c', 'd'])],
      rounds: [1, 2, 3].map((waterfallColumn) => ({ isWaterfall: true, waterfallColumn })),
    });
    const inPlay: TournamentState = {
      ...base,
      curRound: 1,
      gamemodeConfig: { ...storedBeforeRulesVersion(base.gamemodeConfig), dependencyPlayVersion: 1 },
      waterfallSteps: [{ sent: [0], drew: [1, 2] }],
    };
    const marked = markOneScoreTeamMemberAbsent(inPlay, 2, 1, 0, 1);
    expect(isMemberMarkedAbsent(marked, 'r2-rm1-p0-m1')).toBe(true);
    const swapped = swapTeamMember(marked, 'Red', 1, { name: 'Gus' });
    expect(isMemberMarkedAbsent(swapped, 'r2-rm1-p0-m1')).toBe(false);
  });

  it('leaves the answers to scored 0s alone', () => {
    const state = {
      ...markOneScoreTeamMemberAbsent(oneScore(), 0, 1, 0, 1),
      scores: { 'r0-rm1-p1': 0 },
      absences: { 'r0-rm1-p1': 'absent', 'r0-rm1-p0-m1': 'absent' },
    } as TournamentState;
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(swapped.absences).toEqual({ 'r0-rm1-p1': 'absent' });
  });
});

describe('swapTeamMember and the defender (Save your Buddy)', () => {
  it('stays on the slot: the newcomer takes over the role', () => {
    const base = oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: 'designated-player',
      players: [teamOf('Red', ['a', 'b']), teamOf('Blue', ['c', 'd'])],
    });
    const state = setTeamDefender(base, 'Red', 1);
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(swapped.defenderChanges).toBe(state.defenderChanges);
    expect(getDefenderIndex(swapped, 'Red', 0)).toBe(1);
    expect(memberNames(swapped, 'Red')?.[1]).toBe('Gus');
  });
});

describe('individual reserves', () => {
  it('can be added before the start', () => {
    const state = pair({ started: false });
    const added = addReserveIndividual(state, { name: ' Eve ' });
    expect(reserveNames(added)).toEqual(['Eve']);
  });

  it('can be added during a group stage, and in a fixed-draw tournament, whatever the reserve window says', () => {
    const groups = { ...groups13(), reserveOpen: false };
    expect(reserveNames(addReserveIndividual(groups, { name: 'Eve' }))).toEqual(['Eve']);
    const fixed = pair({
      gamemodeConfig: { ...pair().gamemodeConfig, drawPublication: 'fixed' },
      reserveOpen: false,
    });
    expect(reserveNames(addReserveIndividual(fixed, { name: 'Eve' }))).toEqual(['Eve']);
  });

  it('is refused for an empty name, an unstorable one, a player already listed, and an individual format', () => {
    const state = pair({ reserveIndividuals: [{ name: 'Eve' }] });
    const refused: TeamMember[] = [{ name: ' ' }, { name: 'E.ve' }, { name: 'Eve' }, { name: 'Ann' }];
    for (const member of refused) expect(addReserveIndividual(state, member)).toBe(state);
    for (const name of ['eve', 'ann', 'Blue']) {
      expect(reserveNames(addReserveIndividual(state, { name }))).toEqual(['Eve', name]);
    }
    const individuals = oneRoomState();
    expect(addReserveIndividual(individuals, { name: 'Gus' })).toBe(individuals);
  });

  it('can be removed by index', () => {
    const state = pair({ reserveIndividuals: [{ name: 'Eve' }, { name: 'Fay' }] });
    expect(reserveNames(removeReserveIndividual(state, 0))).toEqual(['Fay']);
    expect(removeReserveIndividual(state, 5)).toBe(state);
  });
});

describe('fillTeamSlot', () => {
  it('fills a vacant slot with the reserve window closed', () => {
    const state = pair({ reserveOpen: false, reserveIndividuals: [{ name: 'Eve' }] });
    const vacant = {
      ...state,
      players: [{ ...teamsOf(state)[0], members: [{ name: 'Ann' }, null] }, teamsOf(state)[1]],
    } as TournamentState;
    const filled = fillTeamSlot(vacant, 'Red', 1, { name: 'Eve' }, 0);
    expect(memberNames(filled, 'Red')).toEqual(['Ann', 'Eve']);
    expect(reserveNames(filled)).toEqual([]);
  });

  it('refuses a name a player already has, with the same message as a swap', () => {
    const state = pair({
      reserveIndividuals: [{ name: 'Eve' }],
      reserves: [teamOf('Green', ['Hal', 'Ida'])],
    });
    const vacant = {
      ...state,
      players: [{ ...teamsOf(state)[0], members: [{ name: 'Ann' }, null] }, teamsOf(state)[1]],
    } as TournamentState;
    for (const name of ['Cy', 'Ann', 'Hal', 'Eve']) {
      expect(fillTeamSlot(vacant, 'Red', 1, { name })).toBe(vacant);
    }
    for (const name of ['cy', 'ANN', 'Blue']) {
      expect(memberNames(fillTeamSlot(vacant, 'Red', 1, { name }), 'Red')).toEqual(['Ann', name]);
    }
    expect(slotFillRefusal(vacant, 'Red', 1, { name: 'Cy' })).toBe(
      memberSwapRefusal(state, 'Red', 0, { name: 'Cy' }),
    );
  });

  it('accepts a reserve picked from the list (it does not collide with itself) and refuses a stale pick', () => {
    const state = pair({ reserveIndividuals: [{ name: 'Eve' }, { name: 'Fay' }] });
    const vacant = {
      ...state,
      players: [{ ...teamsOf(state)[0], members: [{ name: 'Ann' }, null] }, teamsOf(state)[1]],
    } as TournamentState;
    expect(slotFillRefusal(vacant, 'Red', 1, { name: 'Fay' }, 1)).toBeNull();
    expect(slotFillRefusal(vacant, 'Red', 1, { name: 'Fay' }, 0)).not.toBeNull();
    expect(fillTeamSlot(vacant, 'Red', 1, { name: 'Fay' }, 0)).toBe(vacant);
    expect(reserveNames(fillTeamSlot(vacant, 'Red', 1, { name: 'Fay' }, 1))).toEqual(['Eve']);
  });

  it('refuses a filled slot and an unknown team', () => {
    const state = pair();
    expect(fillTeamSlot(state, 'Red', 0, { name: 'Gus' })).toBe(state);
    expect(fillTeamSlot(state, 'Nobody', 0, { name: 'Gus' })).toBe(state);
  });
});
