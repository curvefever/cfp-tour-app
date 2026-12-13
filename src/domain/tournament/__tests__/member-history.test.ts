import { describe, expect, it } from 'vitest';
import { isMemberMarkedAbsent, markOneScoreTeamMemberAbsent } from '../absences';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { memberChangeRound, teamMembersInRound } from '../member-history';
import { fillTeamSlot, removeTeamMember, swapTeamMember } from '../member-swaps';
import { resetRoster, withoutDrawnSchedule } from '../tournament-resets';
import type { TeamScoringRuleKey, TournamentRound, TournamentState } from '../types';
import { buildState, scoreThenPress } from './play-through';
import { oneRoomState, teamOf } from './test-fixtures';

const names = (state: TournamentState, teamId: string, round: number) =>
  teamMembersInRound(state, teamId, round).map((member) => member?.name ?? null);

/** Two teams of two in one room, scored by `rule`; every round holds the same room. */
function pair(
  rule: TeamScoringRuleKey,
  rounds: Array<Partial<TournamentRound>> = [{}, {}],
  scores: TournamentState['scores'] = {},
): TournamentState {
  return oneRoomState({
    gameFormat: 'team-2v2v2v2',
    rule,
    players: [teamOf('Red', ['Ann', 'Bob']), teamOf('Blue', ['Cy', 'Di'])],
    rounds,
    scores,
  });
}

/** A team of a generated run seated in a room of the round in play. */
const seatedTeam = (state: TournamentState) =>
  (state.assignments[state.curRound] ?? []).find((entry) => entry.room !== null)?.name ?? '';

function afterRoundOne(count: number): TournamentState {
  const state = buildState({
    label: `history-${count}`,
    count,
    teams: true,
    setup: { gameFormat: 'team-2v2v2v2', scheduleLogic: 'single-elimination' },
  });
  if (!state) throw new Error('generation failed');
  return scoreThenPress(state, 2);
}

describe('a member swap after round 1 (23, 31 and 37 teams)', () => {
  it.each([23, 31, 37])(
    'reads the leaver before the round in play and the newcomer from it, at %i teams',
    (count) => {
      const state = afterRoundOne(count);
      const teamId = seatedTeam(state);
      const before = names(state, teamId, 0);
      const swapped = swapTeamMember(state, teamId, 1, { name: 'Walk Up' });
      expect(swapped.memberChanges[teamId]).toEqual([
        { round: state.curRound, slot: 1, before: { name: before[1] as string } },
      ]);
      expect(names(swapped, teamId, 0)).toEqual(before);
      expect(names(swapped, teamId, state.curRound)).toEqual([before[0], 'Walk Up']);
      expect(names(swapped, teamId, state.curRound + 1)).toEqual([before[0], 'Walk Up']);
    },
  );

  it.each([23, 31, 37])(
    'keeps the round in play for the leaver once their slot scored in it, at %i teams',
    (count) => {
      const state = afterRoundOne(count);
      const teamId = seatedTeam(state);
      const entry = state.assignments[state.curRound].find((candidate) => candidate.name === teamId);
      const position = state.assignments[state.curRound]
        .filter((other) => other.room === entry?.room)
        .indexOf(entry as never);
      const scored = {
        ...state,
        scores: { ...state.scores, [`r${state.curRound}-rm${entry?.room}-p${position}-m1`]: 12 },
      };
      const before = names(scored, teamId, 0);
      expect(memberChangeRound(scored, teamId, 1)).toBe(state.curRound + 1);
      expect(memberChangeRound(scored, teamId, 0)).toBe(state.curRound);
      const swapped = swapTeamMember(scored, teamId, 1, { name: 'Walk Up' });
      expect(names(swapped, teamId, state.curRound)).toEqual(before);
      expect(names(swapped, teamId, state.curRound + 1)).toEqual([before[0], 'Walk Up']);
    },
  );
});

describe('where the change starts', () => {
  it('stays in the round in play while the slot has no score, and moves on once its own score is in (Sum of members)', () => {
    const state = pair('sum-members', [{}, {}], { 'r0-rm1-p0-m0': 10 });
    expect(memberChangeRound(state, 'Red', 0)).toBe(1);
    expect(memberChangeRound(state, 'Red', 1)).toBe(0);
    expect(memberChangeRound(state, 'Blue', 0)).toBe(0);
  });

  it('counts a score of the seat for One score per team, whichever slot changes', () => {
    const state = pair(ONE_SCORE_PER_TEAM, [{}, {}], { 'r0-rm1-p1': 7 });
    expect(memberChangeRound(state, 'Blue', 0)).toBe(1);
    expect(memberChangeRound(state, 'Blue', 1)).toBe(1);
    expect(memberChangeRound(state, 'Red', 0)).toBe(0);
  });

  it('counts the defender score for Save your Buddy, whichever slot changes', () => {
    const state = pair('designated-player', [{}, {}], { 'r0-rm1-p0-m0': 9 });
    expect(memberChangeRound(state, 'Red', 0)).toBe(1);
    expect(memberChangeRound(state, 'Red', 1)).toBe(1);
    expect(memberChangeRound(state, 'Blue', 1)).toBe(0);
  });

  it('counts a score in any game of a Best of 3 room, with only game 1 scored', () => {
    const state = pair('sum-members', [{ numGames: 3 }, { numGames: 3 }], { 'r0-rm1-p0-g1-m1': 5 });
    expect(memberChangeRound(state, 'Red', 1)).toBe(1);
    expect(memberChangeRound(state, 'Red', 0)).toBe(0);
    const swapped = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(names(swapped, 'Red', 0)).toEqual(['Ann', 'Bob']);
    expect(names(swapped, 'Red', 1)).toEqual(['Ann', 'Gus']);
  });

  it('reads the scores of the Final from the final scores', () => {
    const base = pair('sum-members', [{}, { isFinal: true, numGames: 2 }]);
    const inFinal: TournamentState = {
      ...base,
      curRound: 1,
      finalScores: { 'game2-Red-m0': 4 },
    };
    expect(memberChangeRound(inFinal, 'Red', 0)).toBe(2);
    expect(memberChangeRound(inFinal, 'Red', 1)).toBe(1);
  });
});

describe('the record of changes', () => {
  it('keeps the hand absent mark of the leaver when the round stays theirs, and takes it off otherwise', () => {
    let state = pair(ONE_SCORE_PER_TEAM, [{}, {}], { 'r0-rm1-p0': 7 });
    state = markOneScoreTeamMemberAbsent(state, 0, 1, 0, 1);
    const kept = swapTeamMember(state, 'Red', 1, { name: 'Gus' });
    expect(isMemberMarkedAbsent(kept, 'r0-rm1-p0-m1')).toBe(true);
    const unscored = markOneScoreTeamMemberAbsent(pair(ONE_SCORE_PER_TEAM), 0, 1, 0, 1);
    expect(isMemberMarkedAbsent(swapTeamMember(unscored, 'Red', 1, { name: 'Gus' }), 'r0-rm1-p0-m1')).toBe(
      false,
    );
  });

  it('records a filled vacant slot with no "before", and reads the slot vacant before it', () => {
    const vacant = {
      ...pair('sum-members'),
      players: [teamOf('Red', ['Ann', null]), teamOf('Blue', ['Cy', 'Di'])],
      curRound: 1,
    } as TournamentState;
    const filled = fillTeamSlot(vacant, 'Red', 1, { name: 'Gus' });
    expect(filled.memberChanges.Red).toEqual([{ round: 1, slot: 1 }]);
    expect('before' in (filled.memberChanges.Red?.[0] ?? {})).toBe(false);
    expect(names(filled, 'Red', 0)).toEqual(['Ann', null]);
    expect(names(filled, 'Red', 1)).toEqual(['Ann', 'Gus']);
  });

  it('records a removal: the leaver reads in the rounds before, the slot vacant from the round on', () => {
    const state = { ...pair('sum-members'), curRound: 1 };
    const removed = removeTeamMember(state, 'Red', 0);
    if (typeof removed === 'string') throw new Error(removed);
    expect(removed.state.memberChanges.Red).toEqual([{ round: 1, slot: 0, before: { name: 'Ann' } }]);
    expect(names(removed.state, 'Red', 0)).toEqual(['Ann', 'Bob']);
    expect(names(removed.state, 'Red', 1)).toEqual([null, 'Bob']);
  });

  it('reads a member swapped out and back in later, round by round', () => {
    let state = { ...pair('sum-members', [{}, {}, {}, {}]), curRound: 1 };
    state = swapTeamMember(state, 'Red', 0, { name: 'Gus' });
    state = { ...state, curRound: 2 };
    state = swapTeamMember(state, 'Red', 0, { name: 'Ann' }, 0);
    state = { ...state, curRound: 3 };
    state = swapTeamMember(state, 'Red', 0, { name: 'Hal' });
    expect([0, 1, 2, 3].map((round) => names(state, 'Red', round)[0])).toEqual(['Ann', 'Gus', 'Ann', 'Hal']);
  });

  it('reads two changes in one round, the first leaver before it', () => {
    let state = pair('sum-members');
    state = swapTeamMember(state, 'Red', 0, { name: 'Gus' });
    state = swapTeamMember(state, 'Red', 0, { name: 'Hal' });
    state = swapTeamMember(state, 'Red', 1, { name: 'Ivy' });
    expect(state.memberChanges.Red).toHaveLength(3);
    expect(names(state, 'Red', 0)).toEqual(['Hal', 'Ivy']);
  });

  it('reads the current members in every round when the record is empty', () => {
    const state = pair('sum-members');
    expect(names(state, 'Red', 0)).toEqual(['Ann', 'Bob']);
    expect(names(state, 'Red', 5)).toEqual(['Ann', 'Bob']);
    const stored = { ...state, memberChanges: undefined } as unknown as TournamentState;
    expect(names(stored, 'Red', 3)).toEqual(['Ann', 'Bob']);
  });

  it('is left alone by a refused swap', () => {
    const state = pair('sum-members');
    expect(swapTeamMember(state, 'Red', 0, { name: 'Ann' })).toBe(state);
  });

  it('is cleared by a reset of the schedule and of the roster', () => {
    const swapped = swapTeamMember(pair('sum-members'), 'Red', 0, { name: 'Gus' });
    expect(swapped.memberChanges.Red).toHaveLength(1);
    expect(withoutDrawnSchedule(swapped).memberChanges).toEqual({});
    expect(resetRoster(swapped).memberChanges).toEqual({});
  });
});
