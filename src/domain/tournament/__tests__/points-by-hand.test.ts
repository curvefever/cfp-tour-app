import { describe, expect, it } from 'vitest';
import { computeGroupStandings, computeQualificationStandings } from '../advancement';
import { correctPastRoom } from '../past-room-corrections';
import {
  canSetPointsByHand,
  MAX_REASON_LENGTH,
  parsePointsByHand,
  POINTS_MESSAGE,
  REASON_MESSAGE,
  setPointsByHand,
} from '../points-by-hand';
import { discardRoundDraws } from '../redraw';
import { renameIndividual } from '../roster-edits';
import { describeStandings } from '../standings-display';
import { swapIndividual } from '../unit-swaps';
import type { TournamentState, TournamentStanding } from '../types';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { corrected, NOW, seatOf, tableCorrectedAfterExit } from './past-room-fixtures';

/** Points by hand: the organiser's value replaces what a pooling round gave one unit, and nothing else moves. */

const SWISS_31 = {
  gameFormat: 'individual-1v1',
  oddCountStrategy: 'bye',
  poolingPhase: 'swiss',
  qualAdv: '16',
} as const;

/** Swiss 31, rounds 1 and 2 played and sent on, round 3 in play and not scored. */
function swiss31(): TournamentState {
  const built = buildState({
    label: 'Swiss 31',
    count: 31,
    teams: false,
    setup: SWISS_31,
  }) as TournamentState;
  return pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0));
}

const entryOf = (state: TournamentState, name: string): TournamentStanding => {
  const entry = computeQualificationStandings(state).find((standing) => standing.name === name);
  if (!entry) throw new Error(`${name} is not in the table`);
  return entry;
};

const pointsOfRound = (state: TournamentState, name: string, roundIndex: number) =>
  entryOf(state, name).rounds?.find((round) => round.roundIndex === roundIndex)?.points;

const hand = (points: number | string = 7.5, reason = 'Late start, 3 min') => ({ points, reason });

describe('points by hand in a Swiss table (31)', () => {
  const state = swiss31();
  const played = state.assignments[1].find((entry) => entry.room !== null)!.name;
  const byeName = state.byes[1][0];
  const others = computeQualificationStandings(state).filter((standing) => standing.name !== played);

  it('replaces what the round gave the unit and leaves its other rounds', () => {
    const before = entryOf(state, played);
    const result = setPointsByHand(state, 1, played, hand(7.5));
    const after = entryOf(result, played);
    expect(pointsOfRound(result, played, 1)).toBe(7.5);
    expect(pointsOfRound(result, played, 0)).toBe(pointsOfRound(state, played, 0));
    expect(after.totalFP).toBeCloseTo((before.totalFP ?? 0) - (pointsOfRound(state, played, 1) ?? 0) + 7.5);
    expect(after.rounds?.find((round) => round.roundIndex === 1)?.byHand).toEqual({
      reason: 'Late start, 3 min',
    });
  });

  it("moves nobody else's points, and not the unit's room share, score or places", () => {
    const result = setPointsByHand(state, 1, played, hand(0, 'Penalty'));
    for (const other of others) expect(entryOf(result, other.name).totalFP).toBe(other.totalFP);
    const before = entryOf(state, played);
    const after = entryOf(result, played);
    expect(after.roomShare).toBe(before.roomShare);
    expect(after.played).toBe(before.played);
    expect(after.totalScore).toBe(before.totalScore);
    expect(after.rounds?.find((round) => round.roundIndex === 1)?.rank).toBe(
      before.rounds?.find((round) => round.roundIndex === 1)?.rank,
    );
    expect(pointsOfRound(result, played, 1)).toBe(0);
  });

  it('head to head reads the match as it was played: the hand value that levels two units does not change what they scored against each other', () => {
    const total = (name: string) => entryOf(state, name).totalFP ?? 0;
    const room = (name: string) => state.assignments[1].find((entry) => entry.name === name)?.room;
    const pairs = state.assignments[1].flatMap((unit) =>
      state.assignments[1]
        .filter((other) => unit.room !== null && other.room === unit.room && other.name !== unit.name)
        .map((other) => ({ unit: unit.name, other: other.name })),
    );
    const levelling = pairs
      .map((pair) => ({
        ...pair,
        value: total(pair.other) - total(pair.unit) + (pointsOfRound(state, pair.unit, 1) ?? 0),
      }))
      .find(
        ({ unit, other, value }) =>
          value >= 0 &&
          value * 10 === Math.round(value * 10) &&
          total(unit) !== total(other) &&
          room(unit) === room(other),
      );
    expect(levelling).toBeDefined();
    const { unit, other, value } = levelling!;
    const result = setPointsByHand(state, 1, unit, hand(value, 'Levels the two'));
    expect(entryOf(result, unit).totalFP).toBeCloseTo(total(other));
    const meeting = entryOf(result, unit).tieBreak?.meetings.find(
      (candidate) => candidate.opponent === other,
    );
    expect(meeting?.points).toEqual([pointsOfRound(state, unit, 1), pointsOfRound(state, other, 1)]);
  });

  it('a bye takes the value too and stays a bye', () => {
    const result = setPointsByHand(state, 1, byeName, hand(0.5, 'Half a point'));
    expect(pointsOfRound(result, byeName, 1)).toBe(0.5);
    expect(entryOf(result, byeName).rounds?.find((round) => round.roundIndex === 1)?.bye).toBe(true);
  });

  it('clearing gives the round its own points back', () => {
    const set = setPointsByHand(state, 1, played, hand());
    const cleared = setPointsByHand(set, 1, played, null);
    expect(computeQualificationStandings(cleared)).toEqual(computeQualificationStandings(state));
    expect(cleared.pointsByHand).toEqual({});
  });

  it('writes one value per round and unit, and an unchanged value returns the same state', () => {
    const set = setPointsByHand(state, 1, played, hand(2, 'Reason'));
    expect(Object.keys(set.pointsByHand ?? {})).toEqual(['r1']);
    expect(setPointsByHand(set, 1, played, hand('2', ' Reason '))).toBe(set);
    expect(setPointsByHand(state, 1, played, null)).toBe(state);
    expect(setPointsByHand(set, 1, played, hand(3, 'Reason')).pointsByHand?.r1?.[played].points).toBe(3);
  });

  it('shows in the Standings rows of the unit', () => {
    const result = setPointsByHand(state, 1, played, hand(7.5));
    const row = describeStandings(result)
      ?.tables[0].entries.find((entry) => entry.name === played)
      ?.rounds?.find((round) => round.roundIndex === 1);
    expect(row).toMatchObject({ points: 7.5, byHand: { reason: 'Late start, 3 min' } });
  });

  it('a rename carries the value, a discard of the round drops it', () => {
    const set = setPointsByHand(state, 1, played, hand());
    const renamed = renameIndividual(set, played, 'Zed Renamed');
    expect(renamed.pointsByHand?.r1).toEqual({ 'Zed Renamed': set.pointsByHand?.r1?.[played] });
    expect(pointsOfRound(renamed, 'Zed Renamed', 1)).toBe(7.5);
    expect(discardRoundDraws(set, [1]).pointsByHand?.r1).toBeUndefined();
  });

  it('a swap in the round in play hands the value to the unit that takes the seat', () => {
    const inPlay = state.assignments[2].find((entry) => entry.room !== null)!.name;
    const set = setPointsByHand(state, 2, inPlay, hand(1, 'Bye point'));
    const swapped = swapIndividual({ ...set, reserves: ['Zed'] }, inPlay, 'Zed');
    expect(swapped.pointsByHand?.r2).toEqual({ Zed: set.pointsByHand?.r2?.[inPlay] });
  });
});

describe('what may be set, and what is refused', () => {
  const state = swiss31();
  const played = state.assignments[1].find((entry) => entry.room !== null)!.name;

  it('allows a round in play and a past round, for a unit with a place in it', () => {
    expect(canSetPointsByHand(state, 1, played)).toBe(true);
    expect(canSetPointsByHand(state, 2, state.assignments[2][0].name)).toBe(true);
    expect(canSetPointsByHand(state, 1, 'Nobody')).toBe(false);
  });

  it('refuses a round not reached, and a tournament not started', () => {
    expect(canSetPointsByHand(state, state.rounds.length - 1, played)).toBe(false);
    expect(canSetPointsByHand({ ...state, started: false }, 1, played)).toBe(false);
    expect(setPointsByHand(state, state.rounds.length - 1, played, hand())).toBe(state);
  });

  it('takes 0 or more with at most one decimal, and a reason of 1 to 60 characters', () => {
    expect(parsePointsByHand(hand(0, 'x'))).toEqual({ status: 'ok', hand: { points: 0, reason: 'x' } });
    expect(parsePointsByHand(hand('2.5', ` ${'r'.repeat(MAX_REASON_LENGTH)} `))).toMatchObject({
      status: 'ok',
      hand: { points: 2.5 },
    });
    for (const points of [-1, '-0.5', '2.55', '', ' ', 'abc', Number.NaN, Infinity]) {
      expect(parsePointsByHand(hand(points))).toEqual({ status: 'invalid', message: POINTS_MESSAGE });
    }
    for (const reason of ['', '   ', 'r'.repeat(MAX_REASON_LENGTH + 1)]) {
      expect(parsePointsByHand(hand(1, reason))).toEqual({ status: 'invalid', message: REASON_MESSAGE });
    }
  });

  it('leaves the state as it was for a value it refuses', () => {
    expect(setPointsByHand(state, 1, played, hand(-1))).toBe(state);
    expect(setPointsByHand(state, 1, played, hand(1, ''))).toBe(state);
    expect(setPointsByHand(state, 1, 'Nobody', hand())).toBe(state);
  });
});

describe('the ✎ box writes points by hand with the scores', () => {
  const state = swiss31();
  const seat = state.assignments[1].find((entry) => entry.room !== null)!;
  const room = seat.room as number;
  const roommate = state.assignments[1].find((entry) => entry.room === room && entry.name !== seat.name)!;

  it('one Save writes a changed score and a value, and records the score only', () => {
    const key = seatOf(state, 1, seat.name);
    const result = corrected(state, {
      roundIndex: 1,
      room,
      scores: { [key]: 4321 },
      pointsByHand: { [seat.name]: hand(3, 'Reason'), [roommate.name]: null },
    });
    expect(pointsOfRound(result, seat.name, 1)).toBe(3);
    expect(result.scores[key]).toBe(4321);
    expect(result.scoreCorrections).toHaveLength(1);
  });

  it('a value alone is applied with no record of a corrected score', () => {
    const result = corrected(state, {
      roundIndex: 1,
      room,
      scores: {},
      pointsByHand: { [seat.name]: hand() },
    });
    expect(pointsOfRound(result, seat.name, 1)).toBe(7.5);
    expect(result.scoreCorrections ?? []).toHaveLength(0);
  });

  it('a value equal to the stored one is no change, and neither is clearing none', () => {
    const set = setPointsByHand(state, 1, seat.name, hand());
    const draft = {
      roundIndex: 1,
      room,
      scores: {},
      pointsByHand: { [seat.name]: hand(), [roommate.name]: null },
    };
    const result = correctPastRoom(set, draft, NOW);
    expect(result).toEqual({ status: 'done', state: set });
    expect(result.state).toBe(set);
  });

  it('refuses a value the rules refuse, and a unit outside the room', () => {
    const bad = correctPastRoom(
      state,
      { roundIndex: 1, room, scores: {}, pointsByHand: { [seat.name]: hand(-3) } },
      NOW,
    );
    expect(bad).toMatchObject({ status: 'refused', reason: 'invalid-points', message: POINTS_MESSAGE });
    const outside = state.assignments[1].find((entry) => entry.room !== null && entry.room !== room)!;
    const wrong = correctPastRoom(
      state,
      { roundIndex: 1, room, scores: {}, pointsByHand: { [outside.name]: hand() } },
      NOW,
    );
    expect(wrong).toMatchObject({ status: 'refused', reason: 'not-in-room' });
  });
});

describe('after the exit', () => {
  it('a value set after the bracket was entered says so, and the Standings say the bracket kept the table', () => {
    const { entry, roundIndex, last } = tableCorrectedAfterExit();
    const result = setPointsByHand(entry, roundIndex, last, hand(50, 'Reason'));
    expect(result.pointsByHand?.[`r${roundIndex}`]?.[last].afterExit).toBe(true);
    expect(describeStandings(result)?.correctedAfterExit).toBe(true);
    expect(describeStandings(entry)?.correctedAfterExit).toBeUndefined();
  });

  it('a value set before the exit does not', () => {
    const state = swiss31();
    const name = state.assignments[1].find((entry) => entry.room !== null)!.name;
    const result = setPointsByHand(state, 1, name, hand());
    expect(result.pointsByHand?.r1?.[name].afterExit).toBeUndefined();
    expect(describeStandings(result)?.correctedAfterExit).toBeUndefined();
  });
});

describe('a group stage (31)', () => {
  const built = buildState({
    label: 'groups 31',
    count: 31,
    teams: false,
    setup: {
      gameFormat: 'individual-1v1',
      oddCountStrategy: 'bye',
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      qualAdv: '8',
    },
  }) as TournamentState;
  const state = pressNextRound(scoreCurrentRound(built, 0));
  const roundIndex = 0;
  const byeName = state.rounds[roundIndex].groupByes?.[0] ?? '';
  const groupOf = (target: TournamentState, name: string) =>
    Object.values(computeGroupStandings(target))
      .flat()
      .find((standing) => standing.name === name) as TournamentStanding;

  it('a bye with points by hand counts as a match played, and its average follows', () => {
    expect(byeName).not.toBe('');
    const before = groupOf(state, byeName);
    const result = setPointsByHand(state, roundIndex, byeName, hand(1, 'Bye point'));
    const after = groupOf(result, byeName);
    expect(after.matches).toBe((before.matches ?? 0) + 1);
    expect(after.totalFP).toBeCloseTo((before.totalFP ?? 0) + 1);
    expect(after.averagePoints).toBeCloseTo((after.totalFP ?? 0) / (after.matches ?? 1));
  });

  it('a played match takes the value in place of its points and still counts once', () => {
    const played = state.assignments[roundIndex].find((entry) => entry.room !== null)!.name;
    const before = groupOf(state, played);
    const result = setPointsByHand(state, roundIndex, played, hand(0, 'Penalty'));
    const after = groupOf(result, played);
    expect(after.matches).toBe(before.matches);
    expect(after.rounds?.find((round) => round.roundIndex === roundIndex)?.points).toBe(0);
  });

  it("a value set for a unit in a played round stays on the seat when a reserve takes the seat later: the reserve's row carries it and its match count", () => {
    const seated = state.assignments[roundIndex].find((entry) => entry.room !== null)!.name;
    const withValue = swapIndividual(
      { ...setPointsByHand(state, roundIndex, seated, hand(0, 'Penalty')), reserves: ['Zed'] },
      seated,
      'Zed',
    );
    const without = swapIndividual({ ...state, reserves: ['Zed'] }, seated, 'Zed');
    const row = groupOf(withValue, 'Zed');
    expect(row.rounds?.find((round) => round.roundIndex === roundIndex)?.points).toBe(0);
    expect(row.matches).toBe(groupOf(without, 'Zed').matches);
    expect(row.totalFP).not.toBeCloseTo(groupOf(without, 'Zed').totalFP ?? 0);
  });
});
