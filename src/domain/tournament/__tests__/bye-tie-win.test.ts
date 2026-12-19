import { forfeitWinIsTieWin, storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { computeQualificationStandings } from '../advancement';
import { earlierGroupStandings } from '../legacy/earlier-rules';
import { scoreKeysForPosition } from '../scoring';
import { removeRosterUnit } from '../unit-removal';
import { createDefaultSetup } from '../state-defaults';
import type { TournamentState } from '../types';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';

type Setup = Parameters<typeof createDefaultSetup>[0];

/** A 1v1 tournament scored by match results with a margin of 5: the played rooms are clean Wins and Losses (gaps of 10). */
function matchResultsState(count: number, setup: Setup): TournamentState {
  const state = buildState({
    label: 'bye-tie-win',
    count,
    teams: false,
    setup: {
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      oddCountStrategy: 'bye',
      scoring: 'match-results',
      tieMargin: '5',
      qualAdv: '12',
      ...setup,
    },
  });
  if (!state) throw new Error('generation failed');
  return state;
}

/** The state as a tournament generated before `pointsVersion` 4: a win against an absent or removed opponent is a full Win. */
const withPointsVersion3 = (state: TournamentState): TournamentState => ({
  ...state,
  gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), pointsVersion: 3 },
});

/** The state as a tournament generated before `pointsVersion` 6: each game of a round has its own result. */
const withPointsVersion5 = (state: TournamentState): TournamentState => ({
  ...state,
  gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), pointsVersion: 5 },
});

/** Types 0 for the seat at `position` of a room of the current round and answers it absent: its opponent stays alone. */
function absentSeat(state: TournamentState, room: number, position: number): TournamentState {
  const { curRound } = state;
  const keys = scoreKeysForPosition({
    roundIndex: curRound,
    room,
    position,
    numGames: state.rounds[curRound].numGames ?? 1,
  });
  const scores = { ...state.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) };
  return answerAbsence({ ...state, scores }, keys, 'absent');
}

const nameAt = (state: TournamentState, room: number, position: number): string =>
  state.assignments[state.curRound].filter((entry) => entry.room === room)[position].name;

const standingOf = (state: TournamentState, name: string) =>
  computeQualificationStandings(state).find((entry) => entry.name === name);

describe('a bye under match results is a Tie Win', () => {
  it('15-unit Swiss, 3 rounds: each bye earns 2 with result TW, no score or place; played rooms keep their points', () => {
    let state = scoreCurrentRound(matchResultsState(15, {}), 0);
    const byeRounds: Array<[number, string]> = [];
    for (let round = 0; round < 3; round += 1) {
      byeRounds.push([round, state.byes[round][0]]);
      if (round < 2) state = scoreCurrentRound(pressNextRound(state), 0);
    }
    const standings = computeQualificationStandings(state);
    for (const [roundIndex, name] of byeRounds) {
      const outcome = standings
        .find((entry) => entry.name === name)
        ?.rounds?.find((result) => result.roundIndex === roundIndex);
      expect(outcome).toMatchObject({ bye: true, points: 2, results: ['TW'], score: null, rank: null });
    }
    const played = standings.flatMap((entry) => entry.rounds ?? []).filter((result) => !result.bye);
    expect(played.every((result) => result.points === 3 || result.points === 0)).toBe(true);
  });

  it('two games a round earn 2 (one TW, the round is one match); a Best of 3 earns 2 (one TW)', () => {
    const twoGames = scoreCurrentRound(matchResultsState(15, { poolingGames: '2' }), 0);
    const twoOutcome = standingOf(twoGames, twoGames.byes[0][0])?.rounds?.[0];
    expect(twoOutcome).toMatchObject({ points: 2, results: ['TW'] });

    const bestOf = matchResultsState(15, { poolingBestOf: '3' });
    const bestOutcome = standingOf(bestOf, bestOf.byes[0][0])?.rounds?.[0];
    expect(bestOutcome).toMatchObject({ points: 2, results: ['TW'] });
  });

  it('under pointsVersion 5 two games a round earn 4 (a TW for each game)', () => {
    const twoGames = scoreCurrentRound(withPointsVersion5(matchResultsState(15, { poolingGames: '2' })), 0);
    expect(standingOf(twoGames, twoGames.byes[0][0])?.rounds?.[0]).toMatchObject({
      points: 4,
      results: ['TW', 'TW'],
    });
  });

  it('custom points 5, 3, 1, 0: a bye earns 3', () => {
    const state = scoreCurrentRound(matchResultsState(15, { matchResultPoints: '5, 3, 1, 0' }), 0);
    expect(standingOf(state, state.byes[0][0])?.totalFP).toBe(3);
  });

  it('a qualification table gives its bye the Tie Win too', () => {
    const state = scoreCurrentRound(matchResultsState(15, { poolingPhase: 'qual-table' }), 0);
    expect(standingOf(state, state.byes[0][0])?.rounds?.[0]).toMatchObject({ points: 2, results: ['TW'] });
  });

  it('a unit left alone because its opponent was removed earns a full Win before pointsVersion 4', () => {
    const state = withPointsVersion3(scoreCurrentRound(matchResultsState(15, {}), 0));
    const [first, second] = state.assignments[0]
      .filter((entry) => entry.room === 1)
      .map((entry) => entry.name);
    const lone = standingOf(removeRosterUnit(state, second), first)?.rounds?.[0];
    expect(lone).toMatchObject({ points: 3, results: ['W'] });
  });

  it('from pointsVersion 4 a unit left alone because its opponent was removed earns a Tie Win, as a bye does', () => {
    const state = scoreCurrentRound(matchResultsState(15, {}), 0);
    expect(forfeitWinIsTieWin(state)).toBe(true);
    const [first, second] = state.assignments[0]
      .filter((entry) => entry.room === 1)
      .map((entry) => entry.name);
    const lone = standingOf(removeRosterUnit(state, second), first)?.rounds?.[0];
    expect(lone).toMatchObject({ points: 2, results: ['TW'], bye: true, score: null, rank: null });
  });

  it("a unit on a bye under Standard points still earns the winner's points", () => {
    const state = scoreCurrentRound(matchResultsState(15, { scoring: 'fairpoints', tieMargin: '' }), 0);
    expect(standingOf(state, state.byes[0][0])?.rounds?.[0]).toMatchObject({ points: 2, bye: true });
  });
});

/** Round 1 of a match-results pooling phase with room 1's seat 1 answered absent: the bye, the lone unit and the rest. */
function expectByeAndForfeitWorthTheSame(count: number, poolingPhase: 'swiss' | 'qual-table'): void {
  const state = absentSeat(scoreCurrentRound(matchResultsState(count, { poolingPhase }), 0), 1, 1);
  const lone = nameAt(state, 1, 0);
  const absent = nameAt(state, 1, 1);
  const tieWin = { bye: true, points: 2, results: ['TW'], score: null, rank: null };
  expect(standingOf(state, lone)?.rounds?.[0]).toMatchObject(tieWin);
  expect(standingOf(state, state.byes[0][0])?.rounds?.[0]).toMatchObject(tieWin);
  expect(standingOf(state, absent)?.rounds ?? []).toEqual([]); // a missed round earns nothing
  const played = computeQualificationStandings(state)
    .filter((entry) => ![lone, absent, state.byes[0][0]].includes(entry.name))
    .flatMap((entry) => entry.rounds ?? []);
  expect(played).toHaveLength(count - 3);
  expect(played.every((result) => result.points === 3 || result.points === 0)).toBe(true);
}

describe('a win against an absent opponent is worth a bye (pointsVersion 4, match results)', () => {
  it('37 units, Swiss: the unit left alone by an absent opponent and the bye both earn 2 with one TW', () => {
    expectByeAndForfeitWorthTheSame(37, 'swiss');
  });

  it('37 units, Swiss, 2 games a round: the bye and the lone unit each earn 2 (one TW), not 4', () => {
    const state = absentSeat(scoreCurrentRound(matchResultsState(37, { poolingGames: '2' }), 0), 1, 1);
    const tieWin = { bye: true, points: 2, results: ['TW'], score: null, rank: null };
    expect(standingOf(state, nameAt(state, 1, 0))?.rounds?.[0]).toMatchObject(tieWin);
    expect(standingOf(state, state.byes[0][0])?.rounds?.[0]).toMatchObject(tieWin);
  });

  it('31 units, qualification table: the same', () => {
    expectByeAndForfeitWorthTheSame(31, 'qual-table');
  });

  it('before pointsVersion 4 the same unit earns a full Win and the bye a Tie Win', () => {
    const scored = scoreCurrentRound(matchResultsState(37, {}), 0);
    const state = absentSeat(withPointsVersion3(scored), 1, 1);
    expect(standingOf(state, nameAt(state, 1, 0))?.rounds?.[0]).toMatchObject({ points: 3, results: ['W'] });
    expect(standingOf(state, state.byes[0][0])?.rounds?.[0]).toMatchObject({ points: 2, results: ['TW'] });
  });

  it('two games a round earn 2 (one TW); a Best of 3 earns 2 (one TW); custom points 5, 3, 1, 0 earn 3', () => {
    const lone = (setup: Parameters<typeof matchResultsState>[1], earlier = false) => {
      const built = matchResultsState(15, setup);
      const state = absentSeat(scoreCurrentRound(earlier ? withPointsVersion5(built) : built, 0), 1, 1);
      return standingOf(state, nameAt(state, 1, 0))?.rounds?.[0];
    };
    expect(lone({ poolingGames: '2' })).toMatchObject({ points: 2, results: ['TW'] });
    expect(lone({ poolingGames: '2' }, true)).toMatchObject({ points: 4, results: ['TW', 'TW'] });
    expect(lone({ poolingBestOf: '3' })).toMatchObject({ points: 2, results: ['TW'] });
    expect(lone({ matchResultPoints: '5, 3, 1, 0' })).toMatchObject({ points: 3, results: ['TW'] });
  });

  it("under Standard points a forfeit win and a bye both earn the winner's points", () => {
    const scored = scoreCurrentRound(matchResultsState(15, { scoring: 'fairpoints', tieMargin: '' }), 0);
    const state = absentSeat(scored, 1, 1);
    const bye = standingOf(state, state.byes[0][0])?.rounds?.[0];
    const lone = standingOf(state, nameAt(state, 1, 0))?.rounds?.[0];
    expect(bye).toMatchObject({ points: 2, bye: true });
    expect(lone).toMatchObject({ points: bye?.points, bye: true });
    expect(lone?.results).toBeUndefined();
  });
});

describe('a qualification table of 31, 2 games a round, after 2 rounds (pointsVersion 6)', () => {
  const twoRounds = (earlier: boolean): TournamentState => {
    const built = matchResultsState(31, {
      poolingPhase: 'qual-table',
      nonCountingRounds: '0',
      poolingGames: '2',
    });
    const first = scoreCurrentRound(earlier ? withPointsVersion5(built) : built, 0);
    return scoreCurrentRound(pressNextRound(first), 0);
  };
  const roundOutcomes = (state: TournamentState) =>
    computeQualificationStandings(state).flatMap((entry) => entry.rounds ?? []);

  it('every round is one result: a Win or Loss is 3 or 0, a bye 2, so no unit has more than 6', () => {
    const state = twoRounds(false);
    const outcomes = roundOutcomes(state);
    expect(outcomes.every((outcome) => outcome.results?.length === 1)).toBe(true);
    expect(outcomes.every((outcome) => [0, 2, 3].includes(outcome.points))).toBe(true);
    expect(
      Math.max(...computeQualificationStandings(state).map((entry) => entry.totalFP ?? 0)),
    ).toBeLessThanOrEqual(6);
  });

  it('under pointsVersion 5 each game has its own result: two per round, up to 4.5 a round', () => {
    const outcomes = roundOutcomes(twoRounds(true));
    expect(outcomes.every((outcome) => outcome.results?.length === 2)).toBe(true);
    expect(outcomes.some((outcome) => outcome.points === 4.5)).toBe(true);
  });
});

describe('the earlier group rule (legacy/earlier-rules.ts) keeps a bye as a Win', () => {
  it('31 units: the bye of a group of 3 earns a Win', () => {
    const state = matchResultsState(31, {
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      qualAdv: '8',
    });
    const scored = scoreCurrentRound(state, 0);
    const [name] = scored.rounds[0].groupByes ?? [];
    const outcome = Object.values(earlierGroupStandings(scored))
      .flat()
      .find((entry) => entry.name === name)?.rounds?.[0];
    expect(outcome).toMatchObject({ bye: true, points: 3, results: ['W'] });
  });
});
