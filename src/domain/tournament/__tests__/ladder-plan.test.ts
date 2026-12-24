import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import {
  LADDER_RECOMMENDED_BRACKET_ROUNDS,
  LADDER_MIN_IN_LADDER,
  planLadder,
  type LadderInput,
  type LadderPlan,
  type LadderTyped,
} from '../ladder-plan';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/** The ladder's plan (`plans/2026-11-29-ladder.md`, "The approved examples" and "The rules of the plan"). */

const FFA: RoomSize = deriveRoomSize(requireGameFormat('ffa-individual'));
const END = 2 * FFA.ideal;

const planned = (registered: number, typed: LadderTyped = {}) =>
  planLadder({ registered, roomSize: FFA, firstRound: 5, typed });

function plan(registered: number, typed: LadderTyped = {}): LadderPlan {
  const result = planned(registered, typed);
  if (!result.ok) throw new Error(result.message);
  return result.plan;
}

function refusal(registered: number, typed: LadderTyped = {}): string {
  const result = planned(registered, typed);
  if (result.ok) throw new Error(`planned: ${cuts(result.plan).join()}`);
  return result.message;
}

const cuts = (made: LadderPlan): number[] => made.rounds.map((round) => round.out);

/** A row of the examples table as the plan says it. */
const row = (made: LadderPlan) => ({
  play: made.play.value,
  inLadder: made.inLadder.value,
  out: cuts(made),
  bracketRounds: made.bracketRounds.value,
  games: made.games,
});

describe('the approved examples', () => {
  it.each([
    [22, 20, 18, [2], 4, 11],
    [24, 22, 18, [2], 4, 11],
    [27, 24, 20, [2, 2], 5, 12],
    [29, 26, 22, [2, 2, 2], 6, 13],
    [31, 28, 23, [2, 2, 3], 6, 13],
    [33, 30, 24, [2, 3, 3], 6, 13],
    [37, 33, 26, [3, 4, 3], 6, 13],
    [41, 37, 28, [4, 2, 3, 3], 7, 14],
    [43, 39, 30, [4, 3, 4, 3], 7, 14],
    [47, 42, 32, [4, 4, 2, 3, 3], 8, 15],
    [53, 48, 36, [4, 4, 4, 2, 3, 3], 9, 16],
    [61, 55, 44, [4, 4, 4, 4, 4, 3, 5], 10, 17],
  ])('%i registered', (registered, play, inLadder, out, bracketRounds, games) => {
    const made = plan(registered);
    expect(row(made)).toEqual({ play, inLadder, out, bracketRounds, games });
    expect(made.outAtTable).toBe(play - inLadder);
    expect([made.play.setBy, made.inLadder.setBy, made.bracketRounds.setBy]).toEqual(['app', 'app', 'app']);
  });

  it.each([
    [31, 24, [2, 3, 3], 6],
    [36, 28, [4, 2, 3, 3], 7],
  ])('37 registered with %i typed as expected to play', (play, inLadder, out, bracketRounds) => {
    const made = plan(37, { play });
    expect(row(made)).toMatchObject({ play, inLadder, out, bracketRounds });
    expect(made.play).toEqual({ value: play, setBy: 'organiser', reason: '' });
  });

  it('gives the rooms and moves of 31 registered', () => {
    const made = plan(31);
    expect(made.rounds.map((round) => round.rooms.map((room) => room.size))).toEqual([
      [8, 8, 7],
      [7, 7, 7],
      [7, 6, 6],
    ]);
    expect(made.rounds[2].rooms[2]).toEqual({ size: 6, up: 3, stay: 0, down: 0, out: 3 });
    expect(made.ending).toEqual({ room: 8, fromSemiFinalA: 4, fromRoom2: 4, fromSemiFinalB: 4 });
    expect([made.lastResortRooms, made.overHalfRounds]).toEqual([0, 0]);
  });

  it('counts the games from the formats: a ladder round plays the bracket rounds’ format', () => {
    const made = planLadder({
      registered: 31,
      roomSize: FFA,
      games: { table: 4, bracket: 3, semis: 2, final: 2 },
    });
    // 4 at the table, 3 ladder rounds of 3, the two-room stage's 3 (the longer of 2 and 3), 2 and 2.
    expect(made.ok && made.plan.games).toBe(4 + 9 + 3 + 2 + 2);
  });
});

describe('the reasons', () => {
  it('names the share the size was chosen in, or the floor of 18 above it', () => {
    expect(plan(31).play.reason).toBe('9 in 10 of the 31 registered');
    expect(plan(31).inLadder.reason).toBe('the best fit between 75% and 85% of the 28 who play');
    expect(plan(22).inLadder.reason).toBe('18: a ladder needs at least 18, more than 85% of the 20 who play');
  });

  it('says why there are the usual bracket rounds, or fewer', () => {
    expect(plan(31).bracketRounds.reason).toBe('the usual 6 bracket rounds');
    expect(plan(27).bracketRounds.reason).toBe(
      '5 bracket rounds, fewer than the usual 6: 20 in the ladder are enough for only 2 ladder rounds with two or more out',
    );
  });

  it.each([
    [41, '28 in the ladder need 7 bracket rounds so that no bottom room loses more than half'],
    [43, '30 in the ladder need 7 bracket rounds so that no bottom room loses more than half'],
    [47, '32 in the ladder need 8 bracket rounds so that no bottom room loses more than half'],
    [53, '36 in the ladder need 9 bracket rounds so that no bottom room loses more than half'],
    [61, '44 in the ladder need 10 bracket rounds so that fewer bottom rooms lose more than half'],
    [75, '50 in the ladder need 10 bracket rounds: fewer cannot bring them down to 16'],
  ])('says why %i registered has added bracket rounds', (registered, reason) => {
    expect(plan(registered).bracketRounds).toMatchObject({ setBy: 'app', reason });
  });
});

describe('every field from 21 to 75 registered', () => {
  const plans = Array.from({ length: 55 }, (_, index) => plan(21 + index));

  it('brings its ladder down to two full rooms, with two of the bottom room always staying', () => {
    for (const made of plans) {
      let left = made.inLadder.value;
      for (const round of made.rounds) {
        expect(round.rooms.reduce((total, room) => total + room.size, 0)).toBe(left);
        expect(round.out).toBeGreaterThanOrEqual(1);
        expect(round.out).toBeLessThanOrEqual(round.rooms[round.rooms.length - 1].size - 2);
        left -= round.out;
      }
      expect(left).toBe(END);
    }
  });

  it('never sends a single player out, never has a last-resort room, and keeps a player out at the table', () => {
    for (const made of plans) {
      expect(cuts(made).every((out) => out >= 2)).toBe(true);
      expect(made.lastResortRooms).toBe(0);
      expect(made.outAtTable).toBeGreaterThanOrEqual(1);
      expect(made.inLadder.value).toBeGreaterThanOrEqual(LADDER_MIN_IN_LADDER);
      expect(made.bracketRounds.value).toBeLessThanOrEqual(LADDER_RECOMMENDED_BRACKET_ROUNDS);
      expect(made.bracketRounds.value).toBe(made.rounds.length + 3);
    }
  });

  it.each([53, 61])('plans %i registered quickly', (registered) => {
    const start = performance.now();
    plan(registered);
    expect(performance.now() - start).toBeLessThan(200);
  });
});

describe('typed numbers', () => {
  it('takes the number in the ladder and designs the rest around it', () => {
    const made = plan(37, { inLadder: 28 });
    expect(row(made)).toMatchObject({ inLadder: 28, out: [4, 2, 3, 3], bracketRounds: 7 });
    expect(made.inLadder).toEqual({ value: 28, setBy: 'organiser', reason: '' });
    expect(made.bracketRounds.setBy).toBe('app');
  });

  it('takes everyone who plays in the ladder when typed', () => {
    const made = plan(31, { play: 18, inLadder: 18 });
    expect(row(made)).toMatchObject({ play: 18, inLadder: 18, out: [2], bracketRounds: 4 });
    expect(made.outAtTable).toBe(0);
  });

  it('adds no round to typed bracket rounds, and counts the rounds that cut over half', () => {
    const made = plan(43, { bracketRounds: 6 });
    expect(made.bracketRounds).toEqual({ value: 6, setBy: 'organiser', reason: '' });
    expect(cuts(made)).toEqual([5, 4, 5]);
    expect(made.overHalfRounds).toBe(3);
    expect(made.rounds.every((round) => round.overHalf)).toBe(true);
  });

  it('says when the ladder takes fewer bracket rounds than typed', () => {
    expect(plan(31, { bracketRounds: 10 }).bracketRounds).toEqual({
      value: 6,
      setBy: 'organiser',
      reason: 'you asked for 10 bracket rounds; this ladder takes 6',
    });
  });

  it('takes a number out of a round, even where another round then sends out one', () => {
    const made = plan(31, { outCounts: [{ round: 1, out: 4 }] });
    expect(cuts(made)).toEqual([1, 4, 2]);
    expect(made.outCounts).toEqual([{ round: 1, out: 4, applies: true }]);
  });

  it.each([
    [31, 4],
    [27, 2],
  ])(
    'keeps a number for a round %i registered does not have, marked as no longer applying',
    (registered, round) => {
      const made = plan(registered, { outCounts: [{ round, out: 2 }] });
      expect(made.outCounts).toEqual([{ round, out: 2, applies: false }]);
      expect(cuts(made)).toEqual(cuts(plan(registered)));
    },
  );
});

describe('a typed number that takes the size out of the range', () => {
  it('widens the range, and the reason says the typed numbers are why', () => {
    const made = plan(31, { outCounts: [{ round: 0, out: 6 }] });
    expect(row(made)).toMatchObject({ inLadder: 24, out: [6, 1, 1] });
    expect(made.inLadder.reason).toBe(
      'the best fit between 75% and 85% of the 28 who play, looked at 1 size wider each way because no size in that range makes a ladder in normal rooms with the numbers you typed',
    );
  });
});

describe('a typed number nothing seats', () => {
  it.each([
    // No ladder of any length takes it.
    [31, { outCounts: [{ round: 1, out: 7 }] }, '7 out cannot be used in Round 6; 4 can.'],
    // A ladder with a round less would take it by leaving Round 7 out, which the app's own plan has.
    [31, { outCounts: [{ round: 2, out: 5 }] }, '5 out cannot be used in Round 7; 3 can.'],
    [43, { bracketRounds: 4 }, 'No ladder takes 4 bracket rounds here; 6 can.'],
    [70, { inLadder: 63 }, 'No ladder takes 63 in the ladder; 50 can.'],
    [
      61,
      { inLadder: 55, bracketRounds: 6 },
      'The numbers you typed cannot be used together. Clear one of them.',
    ],
  ] as Array<[number, LadderTyped, string]>)('%i registered, %j: %s', (registered, typed, message) => {
    expect(refusal(registered, typed)).toBe(message);
  });

  it('names a number that can be typed beside the other typed numbers', () => {
    const typed = (second: number) => ({
      outCounts: [
        { round: 0, out: 6 },
        { round: 1, out: second },
      ],
    });
    expect(refusal(31, typed(6))).toBe('6 out cannot be used in Round 6; 1 can.');
    expect(plan(31, typed(1)).outCounts.every((count) => count.applies)).toBe(true);
  });
});

describe('refusals', () => {
  const NEEDS = 'A ladder needs at least 18 in it and a player out at the table:';
  const INSTEAD = 'Use the layered bracket or Kings Valley instead.';

  it('refuses 20 registered, who expect 18 to play', () => {
    expect(refusal(20)).toBe(`${NEEDS} 20 registered expect 18 to play. ${INSTEAD}`);
  });

  it('refuses 18 typed as expected to play, and 17 even with 18 typed in the ladder', () => {
    expect(refusal(31, { play: 18 })).toBe(`${NEEDS} 18 are expected to play. ${INSTEAD}`);
    expect(refusal(31, { play: 17, inLadder: 18 })).toBe(`${NEEDS} 17 are expected to play. ${INSTEAD}`);
    expect(row(plan(31, { play: 19 }))).toMatchObject({ inLadder: 18, bracketRounds: 4 });
  });

  it.each([
    [{ play: 32 }, '32 are expected to play, but only 31 are registered.'],
    [{ inLadder: 17 }, '17 in the ladder is outside what a ladder takes: from 18 up to the 28 who play.'],
    [{ inLadder: 29 }, '29 in the ladder is outside what a ladder takes: from 18 up to the 28 who play.'],
    [
      { bracketRounds: 3 },
      'A ladder has from 4 to 16 bracket rounds (the two-room stage, Semi-Final B and the Final included).',
    ],
    [
      { bracketRounds: 17 },
      'A ladder has from 4 to 16 bracket rounds (the two-room stage, Semi-Final B and the Final included).',
    ],
  ] as Array<[LadderTyped, string]>)('refuses %j at 31 registered', (typed, message) => {
    expect(refusal(31, typed)).toBe(message);
  });

  it('refuses a field 10 bracket rounds cannot bring down', () => {
    expect(refusal(80)).toBe(`No ladder brings 72 who play down to 16 in 10 bracket rounds. ${INSTEAD}`);
  });

  it('takes a large field with fewer who play', () => {
    const input: LadderInput = { registered: 120, roomSize: FFA, typed: { play: 40 } };
    const made = planLadder(input);
    expect(made.ok && made.plan.inLadder.value).toBe(30);
  });
});
