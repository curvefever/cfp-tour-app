import { describe, expect, it } from 'vitest';
import { fairCutOutOrder, fairCutResultOf } from '../fair-cut';
import { computeRankings } from '../rankings';
import type { TournamentState } from '../types';
import {
  layered31Lower,
  roomNames,
  STRONG_FIFTH,
  unmarked,
  upperWithAbsentee,
  WEAK_FOURTH,
} from './custom-fair-cut-fixtures';
import { indexOf, pressed, resolveEveryTie, scoreRound } from './dependency-play-fixtures';
import { generate, scoreRooms, SE_FFA, type Setup } from './fair-cut-fixtures';

/** Hashed scores and every tie picked, round after round, until `roundIndex` is in play (unscored). */
function playTo(start: TournamentState, roundIndex: number): TournamentState {
  let state = start;
  for (let guard = 0; guard < 40 && state.curRound < roundIndex; guard += 1) {
    state = pressed(resolveEveryTie(scoreRound(state, state.curRound), state.curRound));
  }
  if (state.curRound !== roundIndex) throw new Error(`round ${roundIndex} not reached`);
  return state;
}

/** The present units Rankings lists as out of a round, best first, with their ranks. */
function outOf(state: TournamentState, roundIndex: number): Array<{ name: string; rank: number | null }> {
  return (computeRankings(state)?.eliminatedList ?? [])
    .filter((entry) => entry.ri === roundIndex && !entry.absent)
    .map(({ name, rank }) => ({ name, rank }));
}

/** Rankings lists the round's out units in the cut's out order (read before the press), a new rank for each new group. */
function expectRankedByCut(before: TournamentState, after: TournamentState, roundIndex: number): void {
  const order = fairCutOutOrder(before, roundIndex) ?? [];
  const out = outOf(after, roundIndex);
  expect(out.length).toBeGreaterThan(0);
  expect(out.map((entry) => entry.name)).toEqual(order.flat());
  const groupOf = new Map(order.flatMap((group, position) => group.map((name) => [name, position] as const)));
  for (const [index, entry] of out.entries()) {
    const previous = out[index - 1];
    if (previous && groupOf.get(previous.name) !== groupOf.get(entry.name)) {
      expect(entry.rank).toBeGreaterThan(previous.rank ?? Infinity);
    }
  }
}

/** Single elimination, 37 FFA, its first elimination round (8+8+7+7+7, 30 go on), scored by hand. */
function singleElimination37() {
  const base = generate('FFA 37', 37, SE_FFA);
  const round = 2;
  const entered = playTo(base, round);
  const scores = [
    [100, 95, 90, 85, 80, 75, 70, 65], // 8th: share 0.79
    [200, 190, 180, 170, 160, 150, 140, 120],
    [100, 90, 80, 70, 60, 50, 1], // 7th: share 0.016
    [100, 90, 80, 70, 60, 50, 40],
    [110, 100, 90, 80, 70, 60, 30],
  ];
  const before = resolveEveryTie(scoreRooms(entered, round, scores), round);
  const share = new Map<string, { place: number; share: number }>();
  scores.forEach((roomScores, index) => {
    const names = roomNames(before, round, index + 1);
    const total = roomScores.reduce((sum, score) => sum + score, 0);
    roomScores.forEach((score, position) => {
      share.set(names[position], { place: position + 1, share: (score / total) * roomScores.length });
    });
  });
  return { before, after: pressed(before), round, share };
}

/**
 * Single elimination 37 with rounds 0 and 1 scored by hand: their rooms of 8 flat (every share near 1), their rooms of 7
 * spread (shares from 0.01 to 1.9). In round 2, the out 7ths of the rooms of 8 (shares 0.69 and 0.70) then sit at the
 * bottom of their size's pool (percentiles 5% and 7%), while the out 7ths of the rooms of 7 (shares 0.30 to 0.44) sit
 * near 20% of theirs: higher share, lower percentile.
 */
function sharesAgainstPercentiles() {
  const flat8 = [57, 56, 55, 54, 53, 52, 51, 50];
  const spread7 = [100, 90, 80, 70, 60, 5, 1];
  let state = generate('FFA 37', 37, SE_FFA);
  for (const round of [0, 1]) {
    const rooms = state.rounds[round].rooms.map((size) => (size === 8 ? flat8 : spread7));
    state = pressed(resolveEveryTie(scoreRooms(state, round, rooms), round));
  }
  const round = 2;
  const before = resolveEveryTie(
    scoreRooms(state, round, [
      [100, 100, 100, 100, 100, 100, 60, 40],
      [100, 100, 100, 100, 100, 100, 62, 42],
      [100, 90, 80, 70, 60, 50, 20],
      [100, 90, 80, 70, 60, 50, 25],
      [100, 90, 80, 70, 60, 50, 30],
    ]),
    round,
  );
  return { before, after: pressed(before), round };
}

describe('Rankings by the fair cut’s order', () => {
  it('single elimination 37: a strong 8th of a room of 8 ranks above a weak 7th of a room of 7; one size keeps its own order', () => {
    const { before, after, round, share } = singleElimination37();
    expect(before.rounds[round].rooms).toEqual([8, 8, 7, 7, 7]);
    expectRankedByCut(before, after, round);
    const names = outOf(after, round).map((entry) => entry.name);
    const [strongEighth, weakSeventh] = [roomNames(before, round, 1)[7], roomNames(before, round, 3)[6]];
    expect(names.indexOf(strongEighth)).toBeLessThan(names.indexOf(weakSeventh));
    // The units of rooms of 7, alone: place first, then share, as before.
    const sevens = new Set([3, 4, 5].flatMap((room) => roomNames(before, round, room)));
    const ofSeven = names.filter((name) => sevens.has(name));
    const byPlace = [...ofSeven].sort((first, second) => {
      const [a, b] = [share.get(first), share.get(second)];
      return (a?.place ?? 0) - (b?.place ?? 0) || (b?.share ?? 0) - (a?.share ?? 0);
    });
    expect(ofSeven).toEqual(byPlace);
  });

  it('across sizes the percentile decides, not the share: the 7ths of the rooms of 7 rank above the 7ths of the rooms of 8', () => {
    const { before, after, round } = sharesAgainstPercentiles();
    expect(before.rounds[round].rooms).toEqual([8, 8, 7, 7, 7]);
    const place = (room: number, rank: number) => roomNames(before, round, room)[rank - 1];
    const out = outOf(after, round);
    expect(out.map((entry) => entry.name)).toEqual([
      place(5, 7), // share 0.44, percentile 23%
      place(4, 7), // 0.37, 21%
      place(3, 7), // 0.30, 20%
      place(2, 7), // 0.70, 7%
      place(1, 7), // 0.69, 5%
      place(2, 8), // 0.48, 3%
      place(1, 8), // 0.46, 1%
    ]);
    expect(new Set(out.map((entry) => entry.rank)).size).toBe(out.length);
  });

  it('an unmarked tournament keeps place first: the weak 7th ranks above the strong 8th', () => {
    const { before, after, round } = singleElimination37();
    const names = outOf(unmarked(after), round).map((entry) => entry.name);
    const [strongEighth, weakSeventh] = [roomNames(before, round, 1)[7], roomNames(before, round, 3)[6]];
    expect(names.indexOf(weakSeventh)).toBeLessThan(names.indexOf(strongEighth));
  });

  it('layered 31, Round 4 - Lower (8+7, the rest out): the out units in the cut’s order', () => {
    const { entered, lower } = layered31Lower();
    const upper = indexOf(entered, 'Round 4 - Upper');
    const scored = scoreRooms(scoreRound(entered, upper), lower, [STRONG_FIFTH, WEAK_FOURTH]);
    const before = resolveEveryTie(resolveEveryTie(scored, upper), lower);
    expect(fairCutOutOrder(before, lower)?.flat()).toHaveLength(7);
    expectRankedByCut(before, pressed(before), lower);
  });

  it('double elimination 37, a losers round of 7+6: the out units in the cut’s order', () => {
    const setup: Setup = {
      gameFormat: 'ffa-individual',
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase: 'none',
    };
    const round = 11;
    const entered = playTo(generate('FFA 37 DE', 37, setup), round);
    expect(entered.rounds[round]).toMatchObject({ bracket: 'losers', rooms: [7, 6] });
    const before = resolveEveryTie(scoreRound(entered, round), round);
    expectRankedByCut(before, pressed(before), round);
  });

  it('an all-zero room’s units come after every scored unit of the other size, and last of their place', () => {
    const { before, round } = singleElimination37();
    const zeroed = scoreRooms(before, round, [
      [100, 95, 90, 85, 80, 75, 70, 65],
      [200, 190, 180, 170, 160, 150, 140, 120],
      [100, 90, 80, 70, 60, 50, 1],
      [0, 0, 0, 0, 0, 0, 0],
      [110, 100, 90, 80, 70, 60, 30],
    ]);
    const order = (fairCutOutOrder(zeroed, round) ?? []).flat();
    const zeroRoom = roomNames(zeroed, round, 4);
    const position = (name: string) => order.indexOf(name);
    const fromZero = order.filter((name) => zeroRoom.includes(name));
    expect(fromZero.length).toBeGreaterThan(0);
    const firstZero = Math.min(...fromZero.map(position));
    const eights = [1, 2]
      .flatMap((room) => roomNames(zeroed, round, room))
      .filter((name) => order.includes(name));
    expect(eights.every((name) => position(name) < firstZero)).toBe(true);
    const scoredSevenths = [3, 5].map((room) => roomNames(zeroed, round, room)[6]);
    expect(scoredSevenths.every((name) => position(name) < position(zeroRoom[6]))).toBe(true);
  });

  it('no out order for a Custom bracket round whose rest goes on to a round (upper and lower 31, Round 4 - Upper)', () => {
    const { state, upper } = upperWithAbsentee();
    expect(fairCutResultOf(state, upper)).not.toBeNull();
    expect(fairCutOutOrder(state, upper)).toBeNull();
  });
});
