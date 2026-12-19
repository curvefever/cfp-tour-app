import { describe, expect, it } from 'vitest';
import { goBack } from '../go-back';
import { joinerGroup, restSeatsLeft, scheduledMatches } from '../group-joiner';
import { drawnAheadStatus } from '../redraw';
import { addReserveUnit, addWalkUpIndividual, type ReserveAddResult } from '../reserves';
import { removeRosterUnit } from '../unit-removal';
import { returnUnit } from '../unit-return';
import { renameIndividual } from '../roster-edits';
import type { GroupStageMatch, TournamentState } from '../types';
import { pressNextRound, scoreCurrentRound, scoreThenPress } from './play-through';
import { generated, type Setup } from './test-fixtures';

/** A head-to-head group stage of groups of about 4 (single round robin unless said). */
const GROUPS: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'group-stage',
  oddCountStrategy: 'bye',
  groupSize: '4',
};

const started = (count: number, setup: Setup = {}): TournamentState => ({
  ...generated(count, { ...GROUPS, ...setup }),
  started: true,
});

/** `rounds` rounds played: the round in play is Round `rounds + 1`. */
function playedOn(state: TournamentState, rounds: number): TournamentState {
  let next = state;
  for (let round = 0; round < rounds; round += 1) next = scoreThenPress(next);
  return next;
}

function added(result: ReserveAddResult): TournamentState {
  if (result.status !== 'added') throw new Error(`expected an add, got ${JSON.stringify(result)}`);
  return result.state;
}

const join = (state: TournamentState, name = 'Late') =>
  added(addWalkUpIndividual(state, name, { allowLateJoin: true }));

const groupRounds = (state: TournamentState) => state.rounds.filter((round) => round.isGroupStage);

const sizes = (state: TournamentState) => state.groups.map((group) => group.members.length);

const matchesOf = (state: TournamentState, round: number): GroupStageMatch[] =>
  state.rounds[round].matches ?? [];

/** The matches a unit has in the rounds, by round index. */
const roundsOf = (state: TournamentState, name: string): number[] =>
  state.rounds.flatMap((round, index) =>
    (round.matches ?? []).some((match) => match.pair.includes(name)) ? [index] : [],
  );

/** The matches of every round without the ones of `name`: what a join must leave as it was. */
const withoutMatchesOf = (state: TournamentState, name: string) =>
  state.rounds.map((round) => (round.matches ?? []).filter((match) => !match.pair.includes(name)));

/** The rounds from `from` on seat every unit of the groups exactly once, and each round's counts agree with its seats. */
function expectOneSeatEach(state: TournamentState, from = 0) {
  const everyone = state.groups.flatMap((group) => group.members);
  state.rounds.forEach((round, index) => {
    if (!round.isGroupStage) return;
    const names = [...(round.matches ?? []).flatMap((match) => match.pair), ...(round.groupByes ?? [])];
    expect(new Set(names).size, `round ${index + 1} seats a unit twice`).toBe(names.length);
    expect(round.rooms, `round ${index + 1} rooms`).toEqual((round.matches ?? []).map(() => 2));
    expect(round.roomGroups, `round ${index + 1} room groups`).toEqual(
      (round.matches ?? []).map((match) => match.group),
    );
    expect(round.byeCount, `round ${index + 1} byes`).toBe((round.groupByes ?? []).length);
    expect(round.players, `round ${index + 1} players`).toBe(names.length);
    if (index >= from) expect([...names].sort(), `round ${index + 1} units`).toEqual([...everyone].sort());
  });
}

const missed = (state: TournamentState, name: string) => state.missedGroupMatches?.[name];

describe('a joiner takes the rest seats of the smallest group that has one', () => {
  it('17 (5,4,4,4) after Round 1: the first group of 4, B, though A would give it more matches', () => {
    const start = started(17);
    expect(sizes(start)).toEqual([5, 4, 4, 4]);
    expect(groupRounds(start)).toHaveLength(5);
    expect(joinerGroup(start)).toBe(1);
    const state = join(start);
    expect(sizes(state)).toEqual([5, 5, 4, 4]);
    expect(state.groups[1].members).toContain('Late');
    // Rounds 4 and 5, where B's round robin is over: one resting member of B each.
    expect(roundsOf(state, 'Late')).toEqual([3, 4]);
    for (const round of [3, 4]) {
      expect(matchesOf(state, round).filter((match) => match.pair.includes('Late'))).toMatchObject([
        { group: 'B' },
      ]);
    }
    expect(missed(state, 'Late')).toBe(1);
    expect(withoutMatchesOf(state, 'Late')).toEqual(withoutMatchesOf(start, 'Late'));
    expectOneSeatEach(state, 1);
  });

  it('15 with group size 5 (5,5,5): A takes it from Round 2, then B takes a second one', () => {
    const start = started(15, { groupSize: '5' });
    expect(sizes(start)).toEqual([5, 5, 5]);
    const first = join(start);
    expect(sizes(first)).toEqual([6, 5, 5]);
    expect(roundsOf(first, 'Late')).toEqual([1, 2, 3, 4]);
    expect(missed(first, 'Late')).toBeUndefined();
    // Round 1 stays as drawn: the member who rested in it is still on the bye.
    expect(first.rounds[0]).toEqual(start.rounds[0]);
    expectOneSeatEach(first, 1);
    expect(joinerGroup(first)).toBe(1);
    const second = join(first, 'Later');
    expect(second.groups[1].members).toContain('Later');
    expectOneSeatEach(second, 1);
  });

  it('15 with group size 5, joining after Round 3: two matches, two missed (not three)', () => {
    const state = join(playedOn(started(15, { groupSize: '5' }), 2));
    expect(roundsOf(state, 'Late')).toEqual([3, 4]);
    expect(missed(state, 'Late')).toBe(2);
    expectOneSeatEach(state, 3);
  });

  it('13 (5,4,4), joining after Round 3: B, Rounds 4 and 5, one missed', () => {
    const start = playedOn(started(13), 2);
    expect(sizes(start)).toEqual([5, 4, 4]);
    const state = join(start);
    expect(state.groups[1].members).toContain('Late');
    expect(roundsOf(state, 'Late')).toEqual([3, 4]);
    expect(missed(state, 'Late')).toBe(1);
  });

  it('15 (4,4,4,3), joining after Round 1: the group of 3, two matches, none missed', () => {
    const start = started(15);
    expect(sizes(start)).toEqual([4, 4, 4, 3]);
    const state = join(start);
    expect(state.groups[3].members).toContain('Late');
    expect(roundsOf(state, 'Late')).toEqual([1, 2]);
    expect(missed(state, 'Late')).toBeUndefined();
    expectOneSeatEach(state, 1);
  });

  it('16 (4x4): no group rests, so the join is refused and a walk-up waits on the bench', () => {
    const start = started(16);
    expect(joinerGroup(start)).toBeNull();
    expect(addReserveUnit({ ...start, reserves: ['Late'] }, 'Late')).toEqual({
      status: 'blocked',
      reason: 'group-stage',
    });
    expect(addWalkUpIndividual(start, 'Late')).toMatchObject({ status: 'benched', reason: 'group-stage' });
  });

  it('a group that lost a unit has rest seats of its own: the joiner takes them', () => {
    const afterRound1 = started(16);
    const [, , third] = afterRound1.groups;
    const removed = removeRosterUnit(afterRound1, third.members[0]);
    expect(joinerGroup(removed)).toBe(2);
    expect(restSeatsLeft(removed, 2)).toEqual([1, 2]);
    const state = join(removed);
    expect(state.groups[2].members).toHaveLength(4);
    expect(roundsOf(state, 'Late')).toEqual([1, 2]);
    // 3 scheduled (a group of 4) minus the 2 it got.
    expect(missed(state, 'Late')).toBe(1);
    expectOneSeatEach(state, 1);
  });
});

describe('the number of matches a member of the group was scheduled to play', () => {
  it('is g - 1 in a single round robin, from the group as generated', () => {
    const state = started(17);
    expect([0, 1, 2, 3].map((group) => scheduledMatches(state, group))).toEqual([4, 3, 3, 3]);
    // A joiner and a removal change the group, not what it was scheduled.
    const joined = join(state);
    expect(scheduledMatches(joined, 1)).toBe(3);
    expect(scheduledMatches(removeRosterUnit(state, state.groups[1].members[0]), 1)).toBe(3);
  });

  it('is twice that in a double round robin: 15 (5,5,5), joining after Round 2, then after Round 6', () => {
    const start = started(15, { groupSize: '5', roundRobinMode: 'double' });
    expect(groupRounds(start)).toHaveLength(10);
    expect(scheduledMatches(start, 0)).toBe(8);
    const early = join(playedOn(start, 1));
    expect(roundsOf(early, 'Late')).toHaveLength(8);
    expect(missed(early, 'Late')).toBeUndefined();
    expectOneSeatEach(early, 2);
    const late = join(playedOn(start, 5), 'Later');
    expect(roundsOf(late, 'Later')).toEqual([6, 7, 8, 9]);
    expect(missed(late, 'Later')).toBe(4);
    expectOneSeatEach(late, 6);
  });
});

describe('two joiners and later removals', () => {
  it('17: the second goes where the rule sends it given the first, and no member plays twice in a round', () => {
    const first = join(started(17));
    expect(joinerGroup(first)).toBe(2);
    const second = join(first, 'Later');
    expect(second.groups[2].members).toContain('Later');
    expectOneSeatEach(second, 1);
    for (const name of ['Late', 'Later']) {
      expect(roundsOf(second, name).length).toBeGreaterThan(0);
    }
  });

  it("a later removal of a joiner's opponent leaves its stored missed number as it was", () => {
    const state = join(started(17));
    const opponent = matchesOf(state, 3)
      .find((match) => match.pair.includes('Late'))
      ?.pair.find((name) => name !== 'Late');
    expect(opponent).toBeDefined();
    const removed = removeRosterUnit(state, opponent as string);
    expect(missed(removed, 'Late')).toBe(1);
    expect(roundsOf(removed, 'Late')).toEqual([4]);
    expectOneSeatEach(removed, 1);
  });

  it('removing the joiner drops its entry, and a rename keeps it', () => {
    const state = join(started(17));
    expect(removeRosterUnit(state, 'Late').missedGroupMatches ?? {}).toEqual({});
    const renamed = renameIndividual(state, 'Late', 'Later');
    expect(renamed.missedGroupMatches).toEqual({ Later: 1 });
  });
});

describe('a round drawn ahead (Next Round, then ← Previous)', () => {
  it('a round nobody scored is drawn again by the next press, with the joiner in it', () => {
    const drawn = scoreThenPress(started(15, { groupSize: '5' }));
    const back = goBack(drawn);
    expect(back.curRound).toBe(0);
    expect(drawnAheadStatus(back, back.curRound)).toBe('redraw');
    const state = join(back);
    expect(roundsOf(state, 'Late')).toEqual([1, 2, 3, 4]);
    expect(state.assignments[1] ?? []).toEqual([]);
    const pressed = pressNextRound(scoreCurrentRound(state, 0));
    expect(pressed.assignments[1].map((entry) => entry.name)).toContain('Late');
    expect(pressed.byes[1]).not.toContain('Late');
  });

  it('a round with scores is kept as it is: the joiner enters the round after it', () => {
    const atRound2 = scoreThenPress(started(15, { groupSize: '5' }));
    const back = goBack(scoreCurrentRound(atRound2, 0));
    expect(back.curRound).toBe(0);
    expect(drawnAheadStatus(back, back.curRound)).toBe('locked');
    const state = join(back);
    expect(roundsOf(state, 'Late')).toEqual([2, 3, 4]);
    expect(state.rounds[1]).toEqual(back.rounds[1]);
    expect(state.assignments[1]).toEqual(back.assignments[1]);
    expect(missed(state, 'Late')).toBe(1);
  });
});

describe('the late-join confirmation counts group rounds', () => {
  it('asks from two missed group rounds, and joins once confirmed', () => {
    const start = playedOn(started(15, { groupSize: '5' }), 1);
    expect(addWalkUpIndividual(start, 'Late')).toEqual({
      status: 'confirm-late-join',
      missedRounds: 2,
      missedMatches: 1,
    });
    const state = added(addWalkUpIndividual(start, 'Late', { allowLateJoin: true }));
    expect(roundsOf(state, 'Late')).toEqual([2, 3, 4]);
    expect(addWalkUpIndividual(started(15, { groupSize: '5' }), 'Late')).toMatchObject({ status: 'added' });
  });

  it('17 (5,4,4,4): two missed rounds, but one missed match, the number the join stores', () => {
    const start = playedOn(started(17), 1);
    const asked = addWalkUpIndividual(start, 'Late');
    expect(asked).toEqual({ status: 'confirm-late-join', missedRounds: 2, missedMatches: 1 });
    expect(missed(join(start), 'Late')).toBe(1);
  });

  it('15 (5,5,5) double: the rest seats make up every match, so the confirm names none', () => {
    const start = playedOn(started(15, { groupSize: '5', roundRobinMode: 'double' }), 1);
    expect(addWalkUpIndividual(start, 'Late')).toEqual({
      status: 'confirm-late-join',
      missedRounds: 2,
      missedMatches: 0,
    });
    expect(missed(join(start), 'Late')).toBeUndefined();
  });

  it('a unit coming back asks with the matches it would miss in its own group', () => {
    const start = started(15, { groupSize: '5' });
    const leaver = start.groups[1].members[0];
    const gone = playedOn(removeRosterUnit(start, leaver), 3);
    const asked = returnUnit(gone, leaver);
    expect(asked).toMatchObject({ status: 'confirm-late-join', missedRounds: 3 });
    const confirmed = returnUnit(gone, leaver, { allowLateJoin: true });
    if (confirmed.status !== 'added') throw new Error('expected the return');
    expect(confirmed.state.groups[1].members).toContain(leaver);
    expect(asked).toMatchObject({ missedMatches: missed(confirmed.state, leaver) ?? 0 });
  });
});
