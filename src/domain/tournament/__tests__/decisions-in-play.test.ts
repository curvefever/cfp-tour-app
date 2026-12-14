import { describe, expect, it } from 'vitest';
import { answerAbsence, clearAbsenceAnswer, unmarkOneScoreTeamMemberAbsent } from '../absence-answers';
import { markOneScoreTeamMemberAbsent, pendingAbsenceQuestions } from '../absences';
import { getAllColumnTies, getAllTies, hasPendingColumnTies, isTieResolved } from '../advancement';
import { decisionsInPlay } from '../decisions-in-play';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { fairCutTieKey } from '../fair-cut';
import { roundsInPlay } from '../round-columns';
import { resolveTournamentTie, shareTiedPoints, takeBackTieDecision } from '../score-edits';
import { heldTieDecision } from '../scoring';
import type { TournamentState } from '../types';
import { atEntry, scoreTied, THREE_CHAIN_GRAPH } from './dependency-play-fixtures';
import { firstEliminationIndex, generate, scoreRooms, SE_FFA } from './fair-cut-fixtures';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { withDependencyPlay } from './qual-waterfall';

/**
 * The decisions in play: the picks and shared places on the ties of the rounds in play, and the answers to their
 * absence questions, listed for the Decided strip, and taken back one by one.
 */

const QUAL_ONE_ROUND = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '1',
  nonCountingRounds: '0',
} as const;

const roomOf = (key: string) => Number(/-rm(\d+)-/u.exec(key)?.[1]);

/** FFA of 37 (rooms 8, 8, 7, 7, 7) with round 1 in play: room 1 and room 2 each hold a tie of two, room 3 two 0s. */
function ffa37() {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { ...QUAL_ONE_ROUND, qualAdv: '24' },
  }) as TournamentState;
  const scored = scoreCurrentRound(built, 0);
  const scores: TournamentState['scores'] = {
    ...scored.scores,
    'r0-rm1-p2': scored.scores['r0-rm1-p1'],
    'r0-rm2-p2': scored.scores['r0-rm2-p1'],
    'r0-rm3-p5': 0,
    'r0-rm3-p6': 0,
  };
  const state = { ...scored, scores };
  const tieKeys = Object.keys(getAllColumnTies(state)).filter((key) => key.startsWith('r0-rm'));
  const roomTie = (room: number) => tieKeys.find((key) => roomOf(key) === room) as string;
  return { state, roomTie };
}

/** Every pick in play made: the ties decided and the 0s answered, so that Next Round is open. */
function decidedEverything(state: TournamentState): TournamentState {
  let next = state;
  for (const [key, tie] of Object.entries(getAllColumnTies(state))) {
    for (const player of tie.players) next = resolveTournamentTie(next, key, player.name);
  }
  const zeros = pendingAbsenceQuestions(next).flatMap((room) => room.questions.map((q) => q.key));
  return answerAbsence(next, zeros, 'played');
}

describe('FFA of 37, round 1 in play', () => {
  function withFourDecisions() {
    const { state, roomTie } = ffa37();
    const first = roomTie(1);
    const second = roomTie(2);
    const picked = resolveTournamentTie(state, first, getAllColumnTies(state)[first].players[0].name);
    const names = getAllColumnTies(state)[second].players.map((player) => player.name);
    const shared = shareTiedPoints(picked, second, names);
    const answered = answerAbsence(answerAbsence(shared, ['r0-rm3-p5'], 'absent'), ['r0-rm3-p6'], 'played');
    return { state: answered, first, second, names };
  }

  it('lists a picked room tie, a shared one, an absence and a played answer: ties first', () => {
    const { state, first, second, names } = withFourDecisions();
    const listed = decisionsInPlay(state);
    expect(listed.map((entry) => [entry.kind, entry.key])).toEqual([
      ['tie', first],
      ['tie', second],
      ['absence', 'r0-rm3-p5'],
      ['absence', 'r0-rm3-p6'],
    ]);
    const [pick, share, absent, played] = listed;
    expect(pick).toMatchObject({ kind: 'tie', ranked: [expect.any(String)], shared: [] });
    expect(share).toMatchObject({ kind: 'tie', ranked: [], shared: names });
    expect(absent).toMatchObject({ kind: 'absence', answer: 'absent', roundIndex: 0, room: 3 });
    expect(played).toMatchObject({ kind: 'absence', answer: 'played', roundIndex: 0, room: 3 });
  });

  it('lists nothing before any decision', () => {
    expect(decisionsInPlay(ffa37().state)).toEqual([]);
  });

  it('takes a pick back: the card is asked again and the decision is gone', () => {
    const { state, first } = withFourDecisions();
    const back = takeBackTieDecision(state, first);
    expect(back.tieResolutions[first]).toBeUndefined();
    expect(heldTieDecision(back, first, getAllColumnTies(back)[first])).toEqual({ ranked: [], shared: [] });
    expect(hasPendingColumnTies(back)).toBe(true);
    expect(decisionsInPlay(back).map((entry) => entry.key)).not.toContain(first);
    expect(Object.keys(back.tieResolutions)).toEqual(
      Object.keys(state.tieResolutions).filter((k) => k !== first),
    );
  });

  it('takes a shared place back: the tie waits again', () => {
    const { state, second } = withFourDecisions();
    const back = takeBackTieDecision(state, second);
    expect(heldTieDecision(back, second, getAllColumnTies(back)[second]).shared).toEqual([]);
    expect(decisionsInPlay(back).map((entry) => entry.key)).not.toContain(second);
  });

  it('takes an absence and a played answer back: the question is asked again', () => {
    const { state } = withFourDecisions();
    const back = clearAbsenceAnswer(clearAbsenceAnswer(state, 'r0-rm3-p5'), 'r0-rm3-p6');
    const asked = pendingAbsenceQuestions(back).flatMap((room) => room.questions.map((q) => q.key));
    expect(asked).toEqual(['r0-rm3-p5', 'r0-rm3-p6']);
    expect(decisionsInPlay(back).map((entry) => entry.kind)).toEqual(['tie', 'tie']);
  });

  it('leaves the state alone for a key that holds no decision or is no tie', () => {
    const { state, roomTie } = ffa37();
    expect(takeBackTieDecision(state, roomTie(1))).toBe(state);
    expect(takeBackTieDecision(state, 'r0-rm9-s1')).toBe(state);
  });

  it('lists nothing once the round is sent on, and not an answer whose score is no longer 0', () => {
    const { state } = withFourDecisions();
    const sentOn = pressNextRound(decidedEverything(state));
    expect(sentOn.curRound).toBe(1);
    expect(Object.keys(sentOn.tieResolutions).length).toBeGreaterThan(0);
    expect(decisionsInPlay(sentOn)).toEqual([]);

    // The answer stays stored while its score changed under it: it is no decision any more.
    const edited = { ...state, scores: { ...state.scores, 'r0-rm3-p5': 7 } };
    expect(decisionsInPlay(edited).map((entry) => entry.key)).not.toContain('r0-rm3-p5');
  });
});

describe('a partly decided tie', () => {
  it('counts, and its take-back clears every pick', () => {
    const { state, roomTie } = ffa37();
    const key = roomTie(1);
    // Three level units in room 1: one is picked, two are still tied.
    const three = { ...state, scores: { ...state.scores, 'r0-rm1-p3': state.scores['r0-rm1-p1'] } };
    const tie = getAllColumnTies(three)[key];
    expect(tie.players).toHaveLength(3);
    const partly = resolveTournamentTie(three, key, tie.players[0].name);
    expect(isTieResolved(key, getAllColumnTies(partly)[key], partly)).toBe(false);
    expect(decisionsInPlay(partly)).toMatchObject([{ kind: 'tie', key, ranked: [tie.players[0].name] }]);
    const back = takeBackTieDecision(partly, key);
    expect(back.tieResolutions[key]).toBeUndefined();
    expect(decisionsInPlay(back)).toEqual([]);
  });
});

describe('a cut tie of the qualification table', () => {
  it('FFA of 43, last table round: rooms of 7 scored alike leave a tie at the cut, listed and taken back', () => {
    const built = buildState({
      label: 'FFA 43',
      count: 43,
      teams: false,
      setup: { ...QUAL_ONE_ROUND, qualAdv: '24' },
    }) as TournamentState;
    const scores: Record<string, number> = {};
    const seen = new Map<number, number>();
    for (const entry of built.assignments[0]) {
      const room = entry.room as number;
      const position = seen.get(room) ?? 0;
      seen.set(room, position + 1);
      scores[`r0-rm${room}-p${position}`] = 1000 - 100 * position;
    }
    const state = { ...built, scores };
    expect(Object.keys(getAllColumnTies(state))).toContain('qual-cutoff');
    const tie = getAllColumnTies(state)['qual-cutoff'];
    const picked = resolveTournamentTie(state, 'qual-cutoff', tie.players[0].name);
    expect(decisionsInPlay(picked)).toMatchObject([
      { kind: 'tie', key: 'qual-cutoff', ranked: [tie.players[0].name], shared: [] },
    ]);
    const back = takeBackTieDecision(picked, 'qual-cutoff');
    expect(decisionsInPlay(back)).toEqual([]);
    expect(heldTieDecision(back, 'qual-cutoff', getAllColumnTies(back)['qual-cutoff'])).toEqual({
      ranked: [],
      shared: [],
    });
  });
});

describe('a fair-cut tie', () => {
  it('rooms of 8, 8 and 7: the pick is listed and taken back', () => {
    let state = generate('FFA 23', 23, SE_FFA);
    const index = firstEliminationIndex(state);
    while (state.curRound < index) state = pressNextRound(scoreCurrentRound(state, 0));
    const mirrored = [100, 90, 80, 70, 60, 50, 2, 1];
    const scored = scoreRooms(state, index, [mirrored, mirrored, [100, 90, 80, 70, 60, 50, 40]]);
    const key = fairCutTieKey(index, 8);
    const tie = getAllTies(scored, index)[key];
    const picked = resolveTournamentTie(scored, key, tie.players[1].name);
    expect(decisionsInPlay(picked)).toMatchObject([
      { kind: 'tie', key, ranked: [tie.players[1].name], tie: { kind: 'fair-cut' } },
    ]);
    const back = takeBackTieDecision(picked, key);
    expect(decisionsInPlay(back)).toEqual([]);
    expect(hasPendingColumnTies(back)).toBe(true);
  });
});

describe('a member marked absent by hand, 2v2 of 31 teams under One score per team', () => {
  const state = () =>
    buildState({
      label: '2v2 31',
      count: 31,
      teams: true,
      setup: {
        gameFormat: 'team-2v2',
        teamScoringRule: ONE_SCORE_PER_TEAM,
        oddCountStrategy: 'bye',
        poolingPhase: 'qual-table',
        qualAdv: '16',
      },
    }) as TournamentState;

  it('is listed and taken back', () => {
    const marked = markOneScoreTeamMemberAbsent(state(), 0, 1, 0, 1);
    const unit = marked.assignments[0].filter((entry) => entry.room === 1)[0].name;
    expect(decisionsInPlay(marked)).toEqual([
      {
        kind: 'absence',
        key: 'r0-rm1-p0-m1',
        answer: 'absent',
        roundIndex: 0,
        room: 1,
        unit,
        memberIndex: 1,
      },
    ]);
    expect(decisionsInPlay(unmarkOneScoreTeamMemberAbsent(marked, 0, 1, 0, 1))).toEqual([]);
  });

  it('is not listed once its round is sent on, though the mark stays stored', () => {
    const marked = markOneScoreTeamMemberAbsent(scoreCurrentRound(state(), 0), 0, 1, 0, 1);
    const sentOn = pressNextRound(marked);
    expect(sentOn.curRound).toBe(1);
    expect(sentOn.absences['r0-rm1-p0-m1']).toBe('absent');
    expect(decisionsInPlay(sentOn)).toEqual([]);
  });
});

describe('dependency play with several rounds in play', () => {
  it('lists the decisions of both rounds', () => {
    const entry = withDependencyPlay(atEntry(31, THREE_CHAIN_GRAPH, { qualAdv: '24' }));
    const inPlay = roundsInPlay(entry);
    expect(inPlay.length).toBeGreaterThanOrEqual(2);
    const [first, second] = inPlay;
    let state = scoreTied(scoreTied(entry, first), second);
    for (const index of [first, second]) {
      const [key, tie] = Object.entries(getAllTies(state, index))[0];
      state = resolveTournamentTie(state, key, tie.players[0].name);
    }
    const listed = decisionsInPlay(state);
    expect(listed).toHaveLength(2);
    expect(listed.every((decision) => decision.kind === 'tie')).toBe(true);
    const rounds = listed.map((decision) => Number(/^r(\d+)-/u.exec(decision.key)?.[1]));
    expect(rounds.sort()).toEqual([first, second].sort());
  });
});
