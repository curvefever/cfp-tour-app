import { describe, expect, it } from 'vitest';
import { ladderToGames } from '../ladder-form';
import { headToHeadLadder } from '../ladder-plan-head-to-head';
import { planLadder, type LadderInput, type LadderPlan, type LadderResult } from '../ladder-plan';
import type { LadderRound } from '../ladder-search';
import type { RoomSize } from '../types';

/**
 * The ladder's plan in head to head (rooms of two). Every number is the scratch model's
 * (`plans/b3-ladder-model/h2h-ladder-model.mjs`, its output in `plans/b3-ladder-model/expected.txt`).
 */

const ROOMS_OF_TWO: RoomSize = { min: 2, max: 2, ideal: 2, fullRooms: true };

type Input = Partial<LadderInput> & { registered: number };

const result = (input: Input): LadderResult =>
  planLadder({ roomSize: ROOMS_OF_TWO, firstRound: 5, unitPlural: 'teams', ...input });

function planned(input: Input): LadderPlan {
  const outcome = result(input);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
}

function refusal(input: Input): string {
  const outcome = result(input);
  if (outcome.ok) throw new Error(`planned ${outcome.plan.inLadder.value} in the ladder`);
  return outcome.message;
}

/** A plan as the model prints it: registered, who play, in the ladder, bracket rounds, out at the table. */
const rowOf = (plan: LadderPlan) => [
  plan.registered,
  plan.play.value,
  plan.inLadder.value,
  plan.bracketRounds.value,
  plan.outAtTable,
];

const outsOf = (plan: LadderPlan): number[] => plan.rounds.map((round) => round.out);

/** One ladder round as the model writes it: each match's winner and loser go to a room of the next round, or out. */
const movesText = (round: LadderRound): string =>
  `${round.rooms.length} matches; ` +
  round.rooms
    .map((move, index) => {
      const room = index + 1;
      const loser = move.out ? 'out' : move.down ? room + 1 : room;
      return `R${room} W->${move.up ? room - 1 : room} L->${loser}`;
    })
    .join(', ');

describe('the size, the bracket rounds and the number out at the table', () => {
  it.each([
    [31, 28, 22, 12, 6],
    [37, 33, 26, 14, 7],
    [43, 39, 30, 16, 9],
    [53, 48, 30, 16, 18],
  ])('after a pooling phase, %i registered', (registered, ...row) => {
    expect(rowOf(planned({ registered }))).toEqual([registered, ...row]);
  });

  it.each([
    [9, 8, 6, 4, 2],
    [10, 9, 8, 5, 1],
    [12, 11, 8, 5, 3],
    [20, 18, 14, 8, 4],
  ])('a small field, %i registered', (registered, ...row) => {
    expect(rowOf(planned({ registered }))).toEqual([registered, ...row]);
  });

  it.each([
    [44, 40, 10],
    [45, 41, 11],
    [53, 48, 18],
    [64, 58, 28],
    [80, 72, 42],
  ])('at most 30 in the ladder, %i registered', (registered, play, out) => {
    expect(rowOf(planned({ registered }))).toEqual([registered, play, 30, 16, out]);
  });

  it('gives its reasons', () => {
    expect(planned({ registered: 31 }).inLadder.reason).toBe(
      'the fewest bracket rounds in 75-85% of the 28 who play',
    );
    expect(planned({ registered: 10 }).inLadder.reason).toBe('the nearest to 75-85% of the 9 who play');
    expect(planned({ registered: 53 }).inLadder.reason).toBe(
      '30 at most: a ladder of 30 is 16 bracket rounds, the most, so more go out at the table',
    );
    expect(planned({ registered: 31 }).bracketRounds.reason).toBe(
      'a ladder of 22 has 12 bracket rounds in head to head: 2 go out each ladder round',
    );
  });

  it.each([
    [9, 8, 8, 5, 0, 'everyone who plays goes on after the entry round'],
    [31, 28, 28, 15, 0, 'everyone who plays goes on after the entry round'],
    [37, 33, 30, 16, 3, 'the best 30 of the entry round go on: 16 bracket rounds at most'],
    [53, 48, 30, 16, 18, 'the best 30 of the entry round go on: 16 bracket rounds at most'],
  ])('no pooling phase, %i registered', (registered, play, size, rounds, out, reason) => {
    const plan = planned({ registered, everyoneIn: true });
    expect(rowOf(plan)).toEqual([registered, play, size, rounds, out]);
    expect(plan.inLadder.reason).toBe(reason);
  });

  it('with no pooling phase on an odd number, leaves out the last of the entry round', () => {
    const plan = planned({ registered: 37, everyoneIn: true, typed: { play: 29 } });
    expect([plan.inLadder.value, plan.outAtTable]).toEqual([28, 1]);
    expect(plan.inLadder.reason).toBe(
      'everyone who plays goes on after the entry round, but the last of it, so the ladder is even',
    );
  });

  it('takes only the sizes the pooling exit can send', () => {
    const sendable = { accepts: (size: number) => size % 4 === 0, refusal: 'The groups cannot send that.' };
    expect(planned({ registered: 37, sendable }).inLadder.value).toBe(28);
    const none = { accepts: () => false, refusal: 'The groups cannot send that.' };
    expect(refusal({ registered: 37, sendable: none })).toBe('The groups cannot send that.');
  });

  it('ends in the two-room stage of rooms of two, one going on from each', () => {
    expect(planned({ registered: 31 }).ending).toEqual({
      room: 2,
      fromSemiFinalA: 1,
      fromRoom2: 1,
      fromSemiFinalB: 1,
    });
  });
});

describe('who moves where', () => {
  it('the 22-team ladder: 11 matches down to 3, the losers of the two lowest out each round', () => {
    const plan = planned({ registered: 31 });
    expect(outsOf(plan)).toEqual([2, 2, 2, 2, 2, 2, 2, 2, 2]);
    expect(movesText(plan.rounds[0])).toBe(
      '11 matches; R1 W->1 L->2, R2 W->1 L->3, R3 W->2 L->4, R4 W->3 L->5, R5 W->4 L->6, R6 W->5 L->7, R7 W->6 L->8, R8 W->7 L->9, R9 W->8 L->10, R10 W->9 L->out, R11 W->10 L->out',
    );
    expect(plan.rounds.map(movesText).slice(-1)).toEqual([
      '3 matches; R1 W->1 L->2, R2 W->1 L->out, R3 W->2 L->out',
    ]);
    expect(plan.rounds.map((round) => round.rooms.length)).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3]);
  });

  it('the 8-team ladder with 7 bracket rounds typed: the first two rounds send nobody out', () => {
    const plan = planned({ registered: 10, typed: { bracketRounds: 7 } });
    expect(plan.inLadder.value).toBe(8);
    expect(plan.rounds.map(movesText)).toEqual([
      '4 matches; R1 W->1 L->2, R2 W->1 L->3, R3 W->2 L->4, R4 W->3 L->4',
      '4 matches; R1 W->1 L->2, R2 W->1 L->3, R3 W->2 L->4, R4 W->3 L->4',
      '4 matches; R1 W->1 L->2, R2 W->1 L->3, R3 W->2 L->out, R4 W->3 L->out',
      '3 matches; R1 W->1 L->2, R2 W->1 L->out, R3 W->2 L->out',
    ]);
    expect(plan.bracketRounds).toEqual({
      value: 7,
      setBy: 'organiser',
      reason: 'your 7 bracket rounds: the first 2 ladder rounds send nobody out',
    });
  });

  it('builds a ladder from its outs, a round with nobody out keeping its matches', () => {
    const ladder = headToHeadLadder(10, [2, 0, 2, 2]);
    expect(ladder.rounds.map((round) => round.rooms.length)).toEqual([5, 4, 4, 3]);
    expect(ladder.rounds.every((round) => !round.overHalf && round.lastResortRooms === 0)).toBe(true);
  });
});

describe('typed numbers', () => {
  it('honours a typed size outside 75-85%', () => {
    const plan = planned({ registered: 31, typed: { inLadder: 16 } });
    expect([plan.inLadder.value, plan.inLadder.setBy, plan.bracketRounds.value]).toEqual([
      16,
      'organiser',
      9,
    ]);
  });

  it('typed bracket rounds below what the size needs make the ladder smaller', () => {
    const plan = planned({ registered: 31, typed: { bracketRounds: 10 } });
    expect([plan.inLadder.value, plan.bracketRounds.value, plan.outAtTable]).toEqual([18, 10, 10]);
    expect(plan.inLadder.reason).toBe('the largest ladder of 10 bracket rounds');
    expect(outsOf(plan).every((out) => out === 2)).toBe(true);
  });

  it('typed bracket rounds above it keep the size and send nobody out of the first rounds', () => {
    const plan = planned({ registered: 31, typed: { bracketRounds: 14 } });
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([22, 14]);
    expect(outsOf(plan)).toEqual([0, 0, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  });

  it('a typed size and enough bracket rounds: the rest send nobody out', () => {
    const plan = planned({ registered: 31, typed: { inLadder: 22, bracketRounds: 13 } });
    expect(outsOf(plan)).toEqual([0, 2, 2, 2, 2, 2, 2, 2, 2, 2]);
  });

  it('a typed 0 adds a round with nobody out in its place', () => {
    const plan = planned({ registered: 31, typed: { outCounts: [{ round: 2, out: 0 }] } });
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([22, 13]);
    expect(outsOf(plan)).toEqual([2, 2, 0, 2, 2, 2, 2, 2, 2, 2]);
    expect(plan.outCounts).toEqual([{ round: 2, out: 0, applies: true }]);
    expect(plan.bracketRounds.reason).toBe(
      'a ladder of 22 has 13 bracket rounds in head to head: 2 go out each ladder round but the one you typed 0 for',
    );
  });

  it('a typed 2 where the ladder sends two out changes nothing', () => {
    const plan = planned({ registered: 31, typed: { outCounts: [{ round: 3, out: 2 }] } });
    expect(outsOf(plan)).toEqual(outsOf(planned({ registered: 31 })));
  });

  it('typed bracket rounds with a typed 0 leave the size one round less', () => {
    const typed = { bracketRounds: 12, outCounts: [{ round: 1, out: 0 }] };
    const plan = planned({ registered: 31, typed });
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([20, 12]);
    expect(outsOf(plan)).toEqual([2, 0, 2, 2, 2, 2, 2, 2, 2]);
  });

  it('typed 0s come first, then the other rounds with nobody out the typed bracket rounds need', () => {
    const plan = planned({
      registered: 31,
      typed: { bracketRounds: 14, outCounts: [{ round: 3, out: 0 }] },
    });
    expect(outsOf(plan)).toEqual([0, 2, 2, 0, 2, 2, 2, 2, 2, 2, 2]);
  });
});

describe('refusals', () => {
  it.each([
    [{ inLadder: 21 }, 'In head to head the ladder takes an even number of teams.'],
    [{ inLadder: 32 }, 'In head to head a ladder takes at most 30 teams: 16 bracket rounds.'],
    [{ inLadder: 4 }, 'A ladder for head to head takes at least 6 teams.'],
    [{ inLadder: 30 }, '30 in the ladder is outside what a ladder takes: from 6 up to the 28 who play.'],
    [
      { outCounts: [{ round: 1, out: 1 }] },
      'In head to head a ladder round sends out 2 or nobody: one out would leave a team without a match.',
    ],
    [
      { outCounts: [{ round: 1, out: 4 }] },
      'In head to head a ladder round sends out at most 2: the losers of its two lowest matches.',
    ],
    [
      { inLadder: 22, bracketRounds: 10 },
      'In head to head a ladder of 22 teams has at least 12 bracket rounds; 12 can.',
    ],
    [
      { bracketRounds: 17 },
      'A ladder has from 4 to 16 bracket rounds (the two-room stage, Semi-Final B and the Final included).',
    ],
    [{ play: 7 }, 'A ladder for head to head needs at least 8 teams who play.'],
  ])('refuses %j', (typed, message) => {
    expect(refusal({ registered: 31, typed })).toBe(message);
  });

  it('says players in 1v1', () => {
    expect(refusal({ registered: 31, unitPlural: 'players', typed: { inLadder: 21 } })).toBe(
      'In head to head the ladder takes an even number of players.',
    );
    expect(
      refusal({ registered: 31, unitPlural: 'players', typed: { outCounts: [{ round: 0, out: 1 }] } }),
    ).toBe(
      'In head to head a ladder round sends out 2 or nobody: one out would leave a player without a match.',
    );
  });

  it('refuses a 0 that takes the ladder past 16 bracket rounds, naming what can be used', () => {
    expect(refusal({ registered: 43, typed: { outCounts: [{ round: 1, out: 0 }] } })).toBe(
      '0 out cannot be used in Round 6; 2 can.',
    );
  });

  it('refuses a typed 0 in the last ladder round of the typed bracket rounds: it must send two out', () => {
    // Not counted as a round with nobody out, so 22 in 12 bracket rounds fit and the 0 itself is refused.
    expect(
      refusal({
        registered: 31,
        typed: { inLadder: 22, bracketRounds: 12, outCounts: [{ round: 8, out: 0 }] },
      }),
    ).toBe('0 out cannot be used in Round 13; 2 can.');
  });

  it('always keeps one out at the table after a pooling phase', () => {
    const sendable = { accepts: (size: number) => size === 10, refusal: 'The groups cannot send that.' };
    expect(refusal({ registered: 12, sendable, typed: { play: 10 } })).toBe('The groups cannot send that.');
  });

  it('needs 9 registered', () => {
    expect(refusal({ registered: 8 })).toBe(
      'A ladder needs at least 9 teams registered. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    );
    expect(planned({ registered: 9 }).inLadder.value).toBe(6);
  });
});

describe('Games in all', () => {
  const input: LadderInput = { registered: 31, roomSize: ROOMS_OF_TWO, firstRound: 5, unitPlural: 'teams' };
  const own = planned({ registered: 31 });

  it('a target the app’s 12 bracket rounds exceed gives a smaller ladder', () => {
    const made = ladderToGames(input, own.games - 2);
    if (!made.ok) throw new Error(made.message);
    expect([made.plan.inLadder.value, made.plan.bracketRounds.value, made.plan.games]).toEqual([
      18,
      10,
      own.games - 2,
    ]);
  });

  it('a target above them keeps 22 in the ladder and adds rounds with nobody out', () => {
    const made = ladderToGames(input, own.games + 2);
    if (!made.ok) throw new Error(made.message);
    expect([made.plan.inLadder.value, made.plan.bracketRounds.value]).toEqual([22, 14]);
    expect(outsOf(made.plan).slice(0, 3)).toEqual([0, 0, 2]);
  });
});
