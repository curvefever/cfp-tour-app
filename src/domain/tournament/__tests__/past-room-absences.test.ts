import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { absentInRoom } from '../absences';
import { computeQualificationStandings } from '../advancement';
import { OPEN_ABSENCE_MESSAGE, correctPastRoom, standingRedrawOffer } from '../past-room-corrections';
import { asSent } from '../round-as-sent';
import { roomFinishOrder, scoreRoom } from '../room-results';
import { detectTieBreaks } from '../room-ties';
import { describeStandings } from '../standings-display';
import { setRoundScore } from '../score-edits';
import { replayBracketPools } from '../bracket-replay';
import { isRoundDone } from '../round-columns';
import { advanceTournamentRound } from '../transitions';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import type { AbsenceAnswer, TournamentState } from '../types';
import { byeOf } from './absentee-fixtures';
import { atEntry, indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { corrected, keyOf, NOW, placesOf, seatOf } from './past-room-fixtures';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { withDependencyPlay } from './qual-waterfall';
import { swiss } from './swiss-source-fixtures';
import { oneRoomState, teamOf } from './test-fixtures';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';

/**
 * A 0 typed in a past room's box is asked about like one typed in play, and an earlier answer of the room can be
 * changed: the corrected room reads exactly as the same room answered in play.
 */

const QUAL_FOUR = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '4',
  nonCountingRounds: '0',
  qualAdv: '24',
} as const;

const SWISS_31 = {
  gameFormat: 'individual-1v1',
  oddCountStrategy: 'bye',
  poolingPhase: 'swiss',
  qualAdv: '16',
} as const;

// One build: the draw is random, so every state below starts from the same round 1.
const ROUND_ONE = scoreCurrentRound(
  buildState({ label: 'FFA 37', count: 37, teams: false, setup: QUAL_FOUR }) as TournamentState,
  0,
);

/** The room's results as scoring reads them: what two ways of reaching the same room must agree on. */
const readOf = (state: TournamentState, roundIndex: number, room: number) =>
  scoreRoom(state, roundIndex, room, 0);

/** Round 1 scored and sent on; round 2 in play. Room 1's seat `position` of round 1 holds the key under test. */
function sent37(zero?: AbsenceAnswer) {
  const start = ROUND_ONE;
  const key = keyOf(0, 1, 4);
  if (!zero) return { state: pressNextRound(start), key, start };
  const marked = answerAbsence(setRoundScore(start, key, 0, 0, 1), [key], zero);
  return { state: pressNextRound(marked), key, start };
}

/** The same room answered in play: what the correction must equal. */
function inPlay(zero: AbsenceAnswer) {
  const { start, key } = sent37();
  return answerAbsence(setRoundScore(start, key, 0, 0, 1), [key], zero);
}

describe('a 0 typed in a past room (FFA 37)', () => {
  it.each(['absent', 'played'] as const)(
    'answered %s reads exactly as the same room answered in play',
    (answer) => {
      const { state, key } = sent37();
      const result = corrected(state, {
        roundIndex: 0,
        room: 1,
        scores: { [key]: 0 },
        answers: { [key]: answer },
      });
      expect(readOf(result, 0, 1)).toEqual(readOf(inPlay(answer), 0, 1));
      expect(absentInRoom(result, 0, 1).length).toBe(answer === 'absent' ? 1 : 0);
    },
  );

  it('is refused until it is answered, and the refusal leaves the state alone', () => {
    const { state, key } = sent37();
    const result = correctPastRoom(state, { roundIndex: 0, room: 1, scores: { [key]: 0 } }, NOW);
    expect(result).toMatchObject({
      status: 'refused',
      reason: 'open-absence',
      message: OPEN_ABSENCE_MESSAGE,
    });
    expect(result.state).toBe(state);
  });

  it('is asked again for a 0 saved before this build, whatever else is corrected in the room', () => {
    const { state, key } = sent37();
    const old = { ...state, scores: { ...state.scores, [key]: 0 } };
    const other = keyOf(0, 1, 2);
    expect(correctPastRoom(old, { roundIndex: 0, room: 1, scores: { [other]: 7 } }, NOW)).toMatchObject({
      status: 'refused',
      reason: 'open-absence',
    });
    // An untouched room never asks.
    const same = correctPastRoom(old, { roundIndex: 0, room: 1, scores: {} }, NOW);
    expect(same).toEqual({ status: 'done', state: old });
  });

  it('is never asked in a tournament without absences', () => {
    const { state, key } = sent37();
    const old = {
      ...state,
      gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), absenceVersion: undefined },
    };
    const result = corrected(old, { roundIndex: 0, room: 1, scores: { [key]: 0 } });
    expect(result.scores[key]).toBe(0);
  });

  it('ignores an answer for a key that is not a 0 of the room', () => {
    const { state } = sent37();
    const other = keyOf(0, 1, 2);
    const result = correctPastRoom(
      state,
      { roundIndex: 0, room: 1, scores: {}, answers: { [other]: 'absent' } },
      NOW,
    );
    expect(result).toEqual({ status: 'done', state });
  });
});

describe('an answer changed with no score changed', () => {
  it('absent → played → absent saves each way and writes the answers into the record', () => {
    const { state, key } = sent37('absent');
    const played = corrected(state, { roundIndex: 0, room: 1, scores: {}, answers: { [key]: 'played' } });
    expect(played.absences[key]).toBe('played');
    expect(played.scoreCorrections).toEqual([
      { round: 0, room: 1, at: NOW, answers: [{ key, before: 'absent', after: 'played' }] },
    ]);
    expect(readOf(played, 0, 1)).toEqual(readOf(inPlay('played'), 0, 1));
    const back = corrected(played, { roundIndex: 0, room: 1, scores: {}, answers: { [key]: 'absent' } });
    expect(readOf(back, 0, 1)).toEqual(readOf(state, 0, 1));
    expect(back.scoreCorrections).toHaveLength(2);
  });

  it('an unchanged answer is no change', () => {
    const { state, key } = sent37('absent');
    const result = correctPastRoom(
      state,
      { roundIndex: 0, room: 1, scores: {}, answers: { [key]: 'absent' } },
      NOW,
    );
    expect(result).toEqual({ status: 'done', state });
  });

  it('changes the Standings through the room share', () => {
    const { state, key } = sent37('absent');
    const unit = placesOf(state, 0, 1).at(-1) as string;
    const total = (s: TournamentState, name: string) =>
      computeQualificationStandings(s).find((entry) => entry.name === name)?.totalFP;
    const before = total(state, seatNameAt(state, 0, 1, 4));
    const played = corrected(state, { roundIndex: 0, room: 1, scores: {}, answers: { [key]: 'played' } });
    expect(total(played, seatNameAt(state, 0, 1, 4))).not.toBe(before);
    expect(unit).toBeDefined();
  });
});

function seatNameAt(state: TournamentState, roundIndex: number, room: number, position: number): string {
  return (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room)[position].name;
}

describe('the order of a past room Save: scores, answers, then ties', () => {
  it('a tie at 0 holds only the units that played', () => {
    const { state } = sent37();
    const order = placesOf(state, 0, 1);
    const [a, b] = [seatOf(state, 0, order.at(-1) as string), seatOf(state, 0, order.at(-2) as string)];
    const typed = { [a]: 0, [b]: 0 };
    const tied = { ...state, scores: { ...state.scores, ...typed } };
    const tieKey = Object.keys(detectTieBreaks(0, state.rounds[0], answerBoth(tied, [a, b], 'played'))).find(
      (key) => key.startsWith('r0-rm1-'),
    );
    expect(tieKey).toBeDefined();
    // Both played: the tie is open.
    expect(
      correctPastRoom(
        state,
        { roundIndex: 0, room: 1, scores: typed, answers: { [a]: 'played', [b]: 'played' } },
        NOW,
      ),
    ).toMatchObject({ status: 'refused', reason: 'open-tie' });
    // One absent: the tie is gone before it is checked, so no decision is asked for.
    const result = corrected(state, {
      roundIndex: 0,
      room: 1,
      scores: typed,
      answers: { [a]: 'absent', [b]: 'played' },
    });
    expect(result.absences[a]).toBe('absent');
    expect(roomFinishOrder(result, 0, 1)).toBeDefined();
  });
});

function answerBoth(state: TournamentState, keys: string[], answer: AbsenceAnswer): TournamentState {
  return answerAbsence(state, keys, answer);
}

describe('a sum-of-members room (2v2v2v2)', () => {
  const sum = (answers: Record<string, AbsenceAnswer>, scores: Record<string, number>) => {
    const base = oneRoomState({
      gameFormat: 'team-2v2v2v2',
      rule: 'sum-members',
      players: [
        teamOf('A', ['a1', 'a2']),
        teamOf('B', ['b1', 'b2']),
        teamOf('C', ['c1', 'c2']),
        teamOf('D', ['d1', 'd2']),
      ],
      scores: {
        'r0-rm1-p0-m0': 100,
        'r0-rm1-p0-m1': 100,
        'r0-rm1-p1-m0': 90,
        'r0-rm1-p1-m1': 90,
        'r0-rm1-p2-m0': 75,
        'r0-rm1-p2-m1': 75,
        'r0-rm1-p3-m0': 70,
        'r0-rm1-p3-m1': 60,
      },
    });
    return {
      ...base,
      curRound: 1,
      scores: { ...base.scores, ...scores },
      absences: answers,
    };
  };

  it('one member absent, then all of them', () => {
    const state = sum({}, {});
    const one = corrected(state, {
      roundIndex: 0,
      room: 1,
      scores: { 'r0-rm1-p3-m1': 0 },
      answers: { 'r0-rm1-p3-m1': 'absent' },
    });
    expect(absentInRoom(one, 0, 1)).toEqual([]);
    const both = corrected(one, {
      roundIndex: 0,
      room: 1,
      scores: { 'r0-rm1-p3-m0': 0 },
      answers: { 'r0-rm1-p3-m0': 'absent', 'r0-rm1-p3-m1': 'absent' },
    });
    expect(absentInRoom(both, 0, 1)).toEqual(['D']);
    // A member answered while the other is still open: refused.
    const open = correctPastRoom(
      one,
      { roundIndex: 0, room: 1, scores: { 'r0-rm1-p3-m0': 0 }, answers: { 'r0-rm1-p3-m1': 'absent' } },
      NOW,
    );
    expect(open).toMatchObject({ status: 'refused', reason: 'open-absence' });
  });
});

describe('a Best-of room', () => {
  it('asks only the games the match needs', () => {
    const base = oneRoomState({
      players: ['A', 'B'],
      rounds: [{ bestOf: 3, numGames: 3, isWaterfall: true }, {}],
      scores: { 'r0-rm1-p0-g1': 10, 'r0-rm1-p1-g1': 5, 'r0-rm1-p0-g2': 10, 'r0-rm1-p1-g2': 5 },
    });
    const state = { ...base, curRound: 1 };
    // A third game that is never played holds no question: a 0 there is ignored by the answers.
    const result = correctPastRoom(
      state,
      { roundIndex: 0, room: 1, scores: { 'r0-rm1-p1-g2': 0 }, answers: { 'r0-rm1-p1-g2': 'absent' } },
      NOW,
    );
    expect(result.status).toBe('done');
    expect(result.state.absences['r0-rm1-p1-g2']).toBe('absent');
  });
});

describe('a bracket round (Custom bracket of 43)', () => {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const r4u = indexOf(entry, 'R4U');
  const r4l = indexOf(entry, 'R4L');
  const scored = scoreRound(scoreRound(entry, r4u), r4l);
  const sent = pressed(scored);
  const zeroKey = seatOf(sent, r4u, placesOf(sent, r4u, 2)[7]);

  it('an answer alone takes the snapshot, writes the record and keeps who went on', () => {
    const zeroed = { ...sent, scores: { ...sent.scores, [zeroKey]: 0 } };
    const result = corrected(zeroed, {
      roundIndex: r4u,
      room: 2,
      scores: {},
      answers: { [zeroKey]: 'absent' },
    });
    expect(result.roundsAsSent?.[`r${r4u}`]).toBeDefined();
    expect(asSent(result).absences[zeroKey]).toBeUndefined();
    expect(result.absences[zeroKey]).toBe('absent');
    expect(result.scoreCorrections?.at(-1)).toMatchObject({
      round: r4u,
      room: 2,
      answers: [{ key: zeroKey, after: 'absent' }],
    });
    // The pools stay as drawn.
    expect(result.assignments).toEqual(zeroed.assignments);
  });
});

describe('the bye of an absent unit follows the correction (Swiss 13)', () => {
  const start = swiss(13, { gameFormat: 'individual-1v1' });
  const unit = (() => {
    const first = (start.assignments[0] ?? []).filter((entry) => entry.room !== null);
    return first[1].name;
  })();

  function afterAbsence() {
    const played = scoreRound(start, 0);
    const key = seatOf(played, 0, unit);
    const room = (played.assignments[0] ?? []).find((entry) => entry.name === unit)?.room as number;
    const zeroed = answerAbsence({ ...played, scores: { ...played.scores, [key]: 0 } }, [key], 'absent');
    return { state: pressed(zeroed), key, room };
  }

  it('is unflagged when the unit is answered played, and flagged again when answered absent', () => {
    const { state, key, room } = afterAbsence();
    expect(byeOf(state.assignments[1])).toMatchObject({ name: unit, absentBye: true });
    const played = corrected(state, { roundIndex: 0, room, scores: {}, answers: { [key]: 'played' } });
    expect(byeOf(played.assignments[1])?.absentBye).toBeUndefined();
    const again = corrected(played, { roundIndex: 0, room, scores: {}, answers: { [key]: 'absent' } });
    expect(byeOf(again.assignments[1])).toMatchObject({ name: unit, absentBye: true });
  });

  it('is left as it was once the round is sent on', () => {
    const { state, key, room } = afterAbsence();
    const sentOn = pressed(scoreRound(state, 1));
    const result = corrected(sentOn, { roundIndex: 0, room, scores: {}, answers: { [key]: 'played' } });
    expect(byeOf(result.assignments[1])).toMatchObject({ name: unit, absentBye: true });
  });
});

describe('the re-draw offer after an answer alone (Swiss 31)', () => {
  it('is set when Previous would reopen exactly that round', () => {
    const built = buildState({
      label: 'Swiss 31',
      count: 31,
      teams: false,
      setup: SWISS_31,
    }) as TournamentState;
    const roundTwo = scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0);
    const key = keyOf(1, 1, 1);
    const zeroed = answerAbsence({ ...roundTwo, scores: { ...roundTwo.scores, [key]: 0 } }, [key], 'absent');
    const afterTwo = pressNextRound(zeroed);
    const result = corrected(afterTwo, {
      roundIndex: 1,
      room: 1,
      scores: {},
      answers: { [key]: 'played' },
    });
    expect(result.redrawOffer).toBe(1);
    expect(standingRedrawOffer(result)).toBe(1);
  });
});

describe('a group stage of 4 (1v1 at 16)', () => {
  // One build, round 1 scored: P16 at seat 2 of room 1 plays P1.
  const built = buildState({
    label: 'Groups 16',
    count: 16,
    teams: false,
    setup: { gameFormat: 'individual-1v1', scheduleLogic: 'single-elimination', poolingPhase: 'group-stage' },
  }) as TournamentState;
  const scored = scoreCurrentRound(built, 0);
  const key = keyOf(0, 1, 1);
  const opponentOf = seatNameAt(scored, 0, 1, 0);
  const roundOf = (state: TournamentState) =>
    describeStandings(state)
      ?.tables.flatMap((table) => table.entries)
      .find((entry) => entry.name === opponentOf)?.rounds?.[0];
  const inPlayRound = (answer: AbsenceAnswer) =>
    roundOf(pressNextRound(answerAbsence(setRoundScore(scored, key, 0, 0, 1), [key], answer)));

  it.each(['absent', 'played'] as const)(
    'a past 0 answered %s reads as the same match answered in play',
    (answer) => {
      const sent = pressNextRound(scored);
      const result = corrected(sent, {
        roundIndex: 0,
        room: 1,
        scores: { [key]: 0 },
        answers: { [key]: answer },
      });
      expect(roundOf(result)).toEqual(inPlayRound(answer));
    },
  );

  it("the opponent's match turns void when the 0 is absent, and counts when it is played", () => {
    const sent = pressNextRound(scored);
    const absent = corrected(sent, {
      roundIndex: 0,
      room: 1,
      scores: { [key]: 0 },
      answers: { [key]: 'absent' },
    });
    expect(roundOf(absent)).toMatchObject({ walkover: true, score: null });
    const played = corrected(absent, { roundIndex: 0, room: 1, scores: {}, answers: { [key]: 'played' } });
    expect(roundOf(played)?.walkover).toBeUndefined();
    expect(roundOf(played)?.score).toBe(scored.scores[keyOf(0, 1, 0)]);
  });
});

describe('a sent bracket round answered with the next round scored (Custom bracket of 43)', () => {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const [r4u, r4l, semiA] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L'), indexOf(entry, 'SemiA')];
  const scoredEntry = scoreRound(scoreRound(entry, r4u), r4l);
  const zeroKey = seatOf(scoredEntry, r4u, placesOf(scoredEntry, r4u, 2)[7]);
  // The 0 was answered absent in play; R4U and R4L are sent on and SemiA is scored.
  const zeroed = answerAbsence(
    { ...scoredEntry, scores: { ...scoredEntry.scores, [zeroKey]: 0 } },
    [zeroKey],
    'absent',
  );
  const state = scoreRound(pressed(zeroed), semiA);
  const result = corrected(state, { roundIndex: r4u, room: 2, scores: {}, answers: { [zeroKey]: 'played' } });

  const poolsOf = (s: TournamentState) => {
    const done = new Set(s.rounds.flatMap((_, index) => (isRoundDone(s, index) ? [index] : [])));
    return replayBracketPools(s, done).pools;
  };

  it('keeps the line-ups and pools, and the replays still explain them', () => {
    expect(result.assignments).toEqual(state.assignments);
    expect(result.pendingBracketSeeds).toEqual(state.pendingBracketSeeds);
    expect(poolsOf(result)).toEqual(poolsOf(state));
  });

  it('Next Round sends on exactly what it would have without the correction', () => {
    const before = advanceTournamentRound(state);
    const after = advanceTournamentRound(result);
    expect(before.status).toBe('advanced');
    expect(after.status).toBe('advanced');
    if (before.status === 'advanced' && after.status === 'advanced') {
      expect(after.state.assignments).toEqual(before.state.assignments);
    }
  });

  it('a graph edit of a round not reached yet is accepted, and the answer stays', () => {
    const text = (result.settings?.waterfallGraph ?? '').replaceAll('SemiB', 'Semi2');
    const edited = applyWaterfallGraphEdit(result, text);
    expect(edited.ok).toBe(true);
    if (edited.ok) expect(edited.state.absences[zeroKey]).toBe('played');
  });
});
