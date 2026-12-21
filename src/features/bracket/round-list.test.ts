import { describe, expect, it } from 'vitest';
import { playToBracketEntry } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { builtLadder } from '../../domain/tournament/__tests__/ladder-test-support';
import { nextRoundPlan } from '../../domain/tournament/waterfall-steps';
import { nextRoundLine } from './next-round-line';
import { incompleteRoomsMessage } from './next-round-warning';
import { roundList, roundNames } from './round-list';

const rooms = (round: number, numbers: number[]) =>
  numbers.map((number) => `Round ${round} - Room ${number}`);
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

describe('the names of the rounds a text lists', () => {
  it('makes the rooms of a ladder column one name, a run of three or more a range', () => {
    expect(roundNames(rooms(7, range(1, 13)))).toEqual(['Round 7 - Rooms 1–13']);
    expect(roundNames(rooms(7, [1, 2, 3]))).toEqual(['Round 7 - Rooms 1–3']);
  });

  it('lists runs of one or two rooms, in words', () => {
    expect(roundNames(rooms(7, [1, 2]))).toEqual(['Round 7 - Rooms 1 and 2']);
    expect(roundNames(rooms(7, [1, 3, ...range(5, 13)]))).toEqual(['Round 7 - Rooms 1, 3 and 5–13']);
    expect(roundNames(rooms(7, [2, 3, 5, 6]))).toEqual(['Round 7 - Rooms 2, 3, 5 and 6']);
  });

  it('reads the room numbers in order, whatever order the rounds came in', () => {
    expect(roundNames(rooms(7, [3, 1, 2, 9]))).toEqual(['Round 7 - Rooms 1–3 and 9']);
  });

  it('keeps the full name of a single such round', () => {
    expect(roundNames(['Round 7 - Room 4'])).toEqual(['Round 7 - Room 4']);
  });

  it('names two ladder columns apart, in the order of each one’s first round', () => {
    const labels = [...rooms(8, [1]), ...rooms(7, [1, 2, 3]), ...rooms(8, [2, 3, 4])];
    expect(roundNames(labels)).toEqual(['Round 8 - Rooms 1–4', 'Round 7 - Rooms 1–3']);
  });

  it('leaves any other label as it is, among the ladder rounds', () => {
    const labels = ['Semi A', ...rooms(7, range(1, 5)), 'R6R', 'Round 5 Upper'];
    expect(roundNames(labels)).toEqual(['Semi A', 'Round 7 - Rooms 1–5', 'R6R', 'Round 5 Upper']);
    expect(roundList(labels)).toBe('Semi A, Round 7 - Rooms 1–5, R6R and Round 5 Upper');
  });

  it('is empty for no round, and a plain list for plain labels', () => {
    expect(roundList([])).toBe('');
    expect(roundList(['R6R', 'R6L'])).toBe('R6R and R6L');
  });
});

describe('a ladder column in the Next Round texts', () => {
  const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;

  it.each([
    [31, 11],
    [53, 15],
  ])('names the rooms of the first ladder round once, with %i registered', (count, matches) => {
    const state = playToBracketEntry(builtLadder(count, ONE_V_ONE));
    const plan = nextRoundPlan(state);
    expect(plan.sends).toHaveLength(matches);
    expect(nextRoundLine(state, plan)).toBe(
      `Nothing is finished: Next Round sends on Round 5 - Rooms 1–${matches} as they stand.`,
    );
    expect(incompleteRoomsMessage(state, plan.roomsToConfirm)).toBe(
      `Not all scores in: Round 5 - Rooms 1–${matches}. Go on anyway?`,
    );
  });
});
