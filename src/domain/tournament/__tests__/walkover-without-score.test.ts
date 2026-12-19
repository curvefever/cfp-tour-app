import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { hasBlockingAbsenceQuestions } from '../absences';
import { computeQualificationStandings } from '../advancement';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { isWalkoverRoom } from '../room-results';
import { isRoomScored, scoreKeysForPosition } from '../scoring';
import { createDefaultSetup } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { isRoundScored } from '../waterfall-steps';
import { atBracketEntry } from './column-hold-fixtures';
import { indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { buildState, scoreCurrentRound } from './play-through';

/**
 * A walkover needs no made-up score (`absenceVersion` 6): the organiser types 0 for the unit that did not show up and
 * answers "absent" for each game; the unit that did show up has the walkover with nothing typed for it.
 */

type Setup = Parameters<typeof createDefaultSetup>[0];

function started(count: number, teams: boolean, setup: Setup): TournamentState {
  const state = buildState({ label: 'walkover-no-score', count, teams, setup });
  if (!state) throw new Error('generation failed');
  return state;
}

const keysOf = (state: TournamentState, room: number, position: number) =>
  scoreKeysForPosition({
    roundIndex: state.curRound,
    room,
    position,
    numGames: state.rounds[state.curRound].numGames ?? 1,
  });

/** Types 0 for the seat in every game and answers it absent. */
function absentSeat(state: TournamentState, room: number, position: number): TournamentState {
  const keys = keysOf(state, room, position);
  const scores = { ...state.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) };
  return answerAbsence({ ...state, scores }, keys, 'absent');
}

/** The seat's typed scores taken out: nothing is typed for it. */
function untyped(state: TournamentState, room: number, position: number): TournamentState {
  const scores = { ...state.scores };
  for (const key of keysOf(state, room, position)) delete scores[key];
  return { ...state, scores };
}

/** Round 1 scored, then `room` made a walkover: every seat in `absent` typed 0 and answered absent, the other seats left empty. */
function walkoverIn(state: TournamentState, room: number, absent: number[]): TournamentState {
  const seats = state.assignments[state.curRound].filter((entry) => entry.room === room).length;
  let next = scoreCurrentRound(state, 0);
  for (let position = 0; position < seats; position += 1) {
    next = absent.includes(position) ? absentSeat(next, room, position) : untyped(next, room, position);
  }
  return next;
}

const nameAt = (state: TournamentState, room: number, position: number) =>
  state.assignments[state.curRound].filter((entry) => entry.room === room)[position].name;

const standing = (state: TournamentState, name: string) =>
  computeQualificationStandings(state).find((entry) => entry.name === name);

const roundOne = (state: TournamentState, name: string) => standing(state, name)?.rounds?.[0];

const MATCH_RESULTS: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'swiss',
  oddCountStrategy: 'bye',
  scoring: 'match-results',
  tieMargin: '5',
  qualAdv: '12',
};

describe('1v1 Swiss of 37, match results', () => {
  const state = () => walkoverIn(started(37, false, MATCH_RESULTS), 1, [1]);

  it('the room is scored and Next Round does not list it', () => {
    const walkover = state();
    expect(isWalkoverRoom(walkover, 0, 1)).toBe(true);
    expect(isRoomScored(walkover, 0, 1)).toBe(true);
    expect(isRoundScored(walkover, 0)).toBe(true);
    expect(hasBlockingAbsenceQuestions(walkover)).toBe(false);
    expect(advanceTournamentRound(walkover).status).toBe('advanced');
  });

  it('the present unit has a Tie Win with no score and no room share; the absent one earns 0', () => {
    const walkover = state();
    expect(roundOne(walkover, nameAt(walkover, 1, 0))).toMatchObject({
      points: 2,
      results: ['TW'],
      score: null,
      rank: null,
    });
    expect(standing(walkover, nameAt(walkover, 1, 0))?.totalScore).toBe(0);
    expect(standing(walkover, nameAt(walkover, 1, 1))?.totalFP ?? 0).toBe(0);
  });

  it('a score typed for the present unit gives the same result and is not counted', () => {
    const walkover = state();
    const present = keysOf(walkover, 1, 0);
    const typed = { ...walkover, scores: { ...walkover.scores, [present[0]]: 123 } };
    expect(roundOne(typed, nameAt(typed, 1, 0))).toEqual(roundOne(walkover, nameAt(walkover, 1, 0)));
    expect(standing(typed, nameAt(typed, 1, 0))?.totalScore).toBe(0);
  });

  it('both answered absent: nobody wins the room', () => {
    const both = walkoverIn(started(37, false, MATCH_RESULTS), 1, [0, 1]);
    expect(isWalkoverRoom(both, 0, 1)).toBe(false);
    expect(standing(both, nameAt(both, 1, 0))?.totalFP ?? 0).toBe(0);
    expect(standing(both, nameAt(both, 1, 1))?.totalFP ?? 0).toBe(0);
  });

  it('two games a round: the unit absent in both games, nothing typed for the other, is the same walkover', () => {
    const twoGames = walkoverIn(started(37, false, { ...MATCH_RESULTS, poolingGames: '2' }), 1, [1]);
    expect(isRoomScored(twoGames, 0, 1)).toBe(true);
    expect(roundOne(twoGames, nameAt(twoGames, 1, 0))).toMatchObject({ points: 2, results: ['TW'] });
  });

  it('absent in only one of two games is not an absentee: the room still waits for the other unit', () => {
    const base = scoreCurrentRound(started(37, false, { ...MATCH_RESULTS, poolingGames: '2' }), 0);
    const [firstGame] = keysOf(base, 1, 1);
    const half = untyped(
      answerAbsence({ ...base, scores: { ...base.scores, [firstGame]: 0 } }, [firstGame], 'absent'),
      1,
      0,
    );
    expect(isRoomScored(half, 0, 1)).toBe(false);
  });
});

describe('1v1 Swiss of 37, Standard points', () => {
  it("the present unit earns 1st place's points with no score and no room share", () => {
    const walkover = walkoverIn(
      started(37, false, { ...MATCH_RESULTS, scoring: 'fairpoints', gameFormat: 'individual-1v1' }),
      1,
      [1],
    );
    expect(isRoomScored(walkover, 0, 1)).toBe(true);
    const outcome = roundOne(walkover, nameAt(walkover, 1, 0));
    expect(outcome).toMatchObject({ score: null, rank: null });
    expect(outcome?.points).toBeGreaterThan(roundOne(walkover, nameAt(walkover, 1, 1))?.points ?? 0);
    expect(standing(walkover, nameAt(walkover, 1, 0))?.totalScore).toBe(0);
  });
});

describe('2v2, One score per team, Swiss of 31', () => {
  const setup: Setup = {
    gameFormat: 'team-2v2',
    teamScoringRule: ONE_SCORE_PER_TEAM,
    poolingPhase: 'swiss',
    oddCountStrategy: 'bye',
    scoring: 'match-results',
    tieMargin: '5',
    poolingGames: '2',
  };

  it('the team absent in both games, nothing typed for the other: Tie Win for it, 0 for the absent team', () => {
    const walkover = walkoverIn(started(31, true, setup), 1, [1]);
    expect(isRoomScored(walkover, 0, 1)).toBe(true);
    expect(roundOne(walkover, nameAt(walkover, 1, 0))).toMatchObject({
      points: 2,
      results: ['TW'],
      score: null,
    });
    expect(standing(walkover, nameAt(walkover, 1, 1))?.totalFP ?? 0).toBe(0);
    expect(advanceTournamentRound(walkover).status).toBe('advanced');
  });
});

describe('FFA of 43, a room of several', () => {
  it('every unit but one answered absent and nothing typed for it: it has the walkover', () => {
    const state = started(43, false, {
      gameFormat: 'ffa-individual',
      poolingPhase: 'qual-table',
      qualAdv: '24',
    });
    const small = 1;
    const seats = state.assignments[0].filter((entry) => entry.room === small).length;
    const absent = Array.from({ length: seats - 1 }, (_, position) => position + 1);
    const walkover = walkoverIn(state, small, absent);
    expect(isWalkoverRoom(walkover, 0, small)).toBe(true);
    expect(isRoomScored(walkover, 0, small)).toBe(true);
    const outcome = roundOne(walkover, nameAt(walkover, small, 0));
    expect(outcome).toMatchObject({ score: null, rank: null });
    expect(advanceTournamentRound(walkover).status).toBe('advanced');
  });
});

describe('a tournament stored before absenceVersion 6', () => {
  it('still waits for the present unit: the room is not scored', () => {
    const walkover = walkoverIn(started(37, false, MATCH_RESULTS), 1, [1]);
    const earlier: TournamentState = {
      ...walkover,
      gamemodeConfig: { ...storedBeforeRulesVersion(walkover.gamemodeConfig), absenceVersion: 5 },
    };
    expect(isRoomScored(earlier, 0, 1)).toBe(false);
  });
});

describe('a Custom bracket room of two', () => {
  it('sends the unit that showed up on as the room winner, and the absent one by its last route', () => {
    const entry = atBracketEntry(20, 2);
    const upper = indexOf(entry, 'Round 5 Upper');
    const scoredUpper = scoreRound(scoreRound(entry, indexOf(entry, 'Round 5 Lower')), upper);
    const [winner, absent] = scoredUpper.assignments[upper]
      .filter((assigned) => assigned.room === 1)
      .map((assigned) => assigned.name);
    const keys = (position: number) =>
      scoreKeysForPosition({ roundIndex: upper, room: 1, position, numGames: 2 });
    const absentKeys = keys(1);
    const scores = { ...scoredUpper.scores };
    for (const key of keys(0)) delete scores[key];
    for (const key of absentKeys) scores[key] = 0;
    const walkover = answerAbsence({ ...scoredUpper, scores }, absentKeys, 'absent');
    expect(isRoomScored(walkover, upper, 1)).toBe(true);
    const next = pressed(walkover);
    const quarter = indexOf(next, 'Quarter');
    const lower = indexOf(next, 'Round 6 Lower');
    const names = (round: number) => (next.assignments[round] ?? []).map((assigned) => assigned.name);
    expect(names(quarter)).toContain(winner);
    expect(names(lower)).toContain(absent);
    expect(names(quarter)).not.toContain(absent);
  });
});
