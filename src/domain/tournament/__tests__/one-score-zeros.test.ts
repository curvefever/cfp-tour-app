import { asksOneScorePerTeamZeros, storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import {
  hasBlockingAbsenceQuestions,
  oneScoreZeroCountsAsPlayed,
  pendingAbsenceQuestions,
  unitsAwaitingAnswer,
} from '../absences';
import { computeQualificationStandings } from '../advancement';
import { scoredPlayers } from '../confirmations';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { presentUnitCount } from '../room-results';
import { scoreKeysForPosition } from '../scoring';
import { buildTeamMap } from '../roster';
import { createDefaultSetup } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { buildState, scoreCurrentRound } from './play-through';

type Setup = Parameters<typeof createDefaultSetup>[0];

/** `count` teams scored by One score per team, round 1 scored with distinct scores. */
function scoredRoundOne(count: number, setup: Setup): TournamentState {
  const state = buildState({
    label: 'one-score-zeros',
    count,
    teams: true,
    setup: { teamScoringRule: ONE_SCORE_PER_TEAM, oddCountStrategy: 'bye', ...setup },
  });
  if (!state) throw new Error('generation failed');
  return scoreCurrentRound(state, 0);
}

/** The state as stored before `absenceVersion` 5: a 0 under One score per team is never asked. */
const withVersion4 = (state: TournamentState): TournamentState => ({
  ...state,
  gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), absenceVersion: 4 },
});

/** Types a 0 for the team at `position` of a room of the current round, every game of it. */
function zeroSeat(state: TournamentState, room: number, position: number): TournamentState {
  const keys = scoreKeysForPosition({
    roundIndex: state.curRound,
    room,
    position,
    numGames: state.rounds[state.curRound].numGames ?? 1,
  });
  return { ...state, scores: { ...state.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) } };
}

const keysOf = (state: TournamentState) =>
  pendingAbsenceQuestions(state).flatMap((room) => room.questions.map((question) => question.key));

const seated = (state: TournamentState, room: number) =>
  state.assignments[state.curRound].filter((entry) => entry.room === room).map((entry) => entry.name);

const rowOf = (state: TournamentState, name: string) =>
  computeQualificationStandings(state).find((entry) => entry.name === name)?.rounds?.[0];

const FOURS: Setup = { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '12' };

describe('31 teams of 2v2v2v2, One score per team, a qualification table (absenceVersion 5)', () => {
  const zeroed = () => zeroSeat(scoredRoundOne(31, FOURS), 1, 3);

  it('asks One score per team zeros, and a 0 asks and blocks Next Round', () => {
    const state = zeroed();
    expect(asksOneScorePerTeamZeros(state)).toBe(true);
    expect(oneScoreZeroCountsAsPlayed(state)).toBe(false);
    expect(state.rounds[0].rooms[0]).toBe(4);
    expect(hasBlockingAbsenceQuestions(state)).toBe(true);
    expect(advanceTournamentRound(state)).toMatchObject({ status: 'blocked', reason: 'pending-absences' });
  });

  it('answered "played": it advances, and the team is scored as a played 0 in a room of 4', () => {
    const state = answerAbsence(zeroed(), keysOf(zeroed()), 'played');
    expect(advanceTournamentRound(state).status).toBe('advanced');
    expect(presentUnitCount(state, 0, 1)).toBe(4);
    expect(rowOf(state, seated(state, 1)[3])).toMatchObject({ score: 0, rank: 4 });
  });

  it('answered "absent": a missed round, and the room is scored as 3 present', () => {
    const state = answerAbsence(zeroed(), keysOf(zeroed()), 'absent');
    expect(advanceTournamentRound(state).status).toBe('advanced');
    expect(presentUnitCount(state, 0, 1)).toBe(3);
    expect(rowOf(state, seated(state, 1)[3])).toBeUndefined();
    expect(rowOf(state, seated(state, 1)[0])).toMatchObject({ rank: 1 });
  });

  it('before absenceVersion 5 the same 0 is never asked and counts as played', () => {
    const state = withVersion4(zeroed());
    expect(oneScoreZeroCountsAsPlayed(state)).toBe(true);
    expect(hasBlockingAbsenceQuestions(state)).toBe(false);
    expect(advanceTournamentRound(state).status).toBe('advanced');
  });

  it('a tie at 0 between two teams is held back until both are answered', () => {
    const tied = zeroSeat(zeroed(), 1, 2);
    expect(unitsAwaitingAnswer(tied, 0, 1)).toEqual(new Set(seated(tied, 1).slice(2)));
    expect(unitsAwaitingAnswer(withVersion4(tied), 0, 1).size).toBe(0);
    expect(unitsAwaitingAnswer(answerAbsence(tied, keysOf(tied), 'played'), 0, 1).size).toBe(0);
  });

  it('confirmations: an unanswered 0 does not confirm the team members, answered "played" it does', () => {
    const state = zeroed();
    const members = (buildTeamMap(state)[seated(state, 1)[3]]?.members ?? []).flatMap((member) =>
      member ? [member.name] : [],
    );
    expect(members).toHaveLength(2);
    expect(members.some((name) => scoredPlayers(state).has(name))).toBe(false);
    const played = answerAbsence(state, keysOf(state), 'played');
    expect(members.every((name) => scoredPlayers(played).has(name))).toBe(true);
    const absent = answerAbsence(state, keysOf(state), 'absent');
    expect(members.some((name) => scoredPlayers(absent).has(name))).toBe(false);
  });
});

describe('37 teams of 3v3, One score per team, Swiss (absenceVersion 5)', () => {
  const swiss = (setup: Setup) =>
    zeroSeat(scoredRoundOne(37, { gameFormat: 'team-3v3', poolingPhase: 'swiss', ...setup }), 1, 1);

  it("a 0 blocks; answered absent, the other team takes the walkover: the winner's points under Standard points", () => {
    const state = swiss({});
    expect(advanceTournamentRound(state)).toMatchObject({ status: 'blocked', reason: 'pending-absences' });
    const answered = answerAbsence(state, keysOf(state), 'absent');
    expect(advanceTournamentRound(answered).status).toBe('advanced');
    const lone = rowOf(answered, seated(answered, 1)[0]);
    const bye = rowOf(answered, answered.byes[0][0]);
    expect(lone).toMatchObject({ bye: true, points: bye?.points });
    expect(lone?.points).toBeGreaterThan(0);
  });

  it('under match results the walkover is a Tie Win, as with pointsVersion 4', () => {
    const state = swiss({ scoring: 'match-results', tieMargin: '5' });
    const answered = answerAbsence(state, keysOf(state), 'absent');
    expect(rowOf(answered, seated(answered, 1)[0])).toMatchObject({ points: 2, results: ['TW'] });
  });
});
