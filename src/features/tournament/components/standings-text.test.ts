import { describe, expect, it } from 'vitest';
import { CURRENT_RULES_VERSION } from '../../../domain/tournament/rule-versions';
import { describeStandings, type StandingsDisplay } from '../../../domain/tournament/standings-display';
import { scoreCurrentRound } from '../../../domain/tournament/__tests__/play-through';
import {
  A_BEAT_B,
  playedRounds,
  qualTableOf,
  swissOf,
  withPointsVersion4,
  withPointsVersion6,
} from '../../../domain/tournament/__tests__/qual-head-to-head-fixtures';
import { buildRound, generated } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { TournamentState } from '../../../domain/tournament/types';
import {
  formatTieBreak,
  formatTieBreakPrecise,
  roundCells,
  standingsExplanation,
  standingsHeads,
  standingsProgressSentence,
  sharesWholePercent,
} from './standings-text';

function display(overrides: Partial<StandingsDisplay>, cut: number | null): StandingsDisplay {
  return {
    phase: 'live',
    roundsDone: 2,
    roundsTotal: 3,
    firstCountedRoundNum: 2,
    lastStandingsRoundIndex: 2,
    kind: 'qualification',
    perGroup: false,
    tables: [{ key: 'qual-cutoff', label: 'Qualification Table', entries: [], cut }],
    ...overrides,
  };
}

describe('standingsProgressSentence', () => {
  it('says when the standings start before any counted round', () => {
    expect(standingsProgressSentence(display({ phase: 'upcoming' }, 24))).toBe(
      'Standings start after Round 2.',
    );
  });

  it('shows how many rounds are in while live, whatever the cut', () => {
    expect(standingsProgressSentence(display({}, 24))).toBe('After 2 of 3 rounds.');
    expect(standingsProgressSentence(display({ perGroup: true }, 2))).toBe('After 2 of 3 rounds.');
    expect(standingsProgressSentence(display({}, null))).toBe('After 2 of 3 rounds.');
  });

  it('says they are final once the last round is in', () => {
    expect(standingsProgressSentence(display({ phase: 'final' }, 16))).toBe('These are the final standings.');
  });
});

describe('standingsExplanation', () => {
  function stateWith(
    gamemodeConfig: Partial<TournamentState['gamemodeConfig']>,
    roundOverrides: Array<Partial<TournamentState['rounds'][number]>> = [{}, {}, {}],
  ): TournamentState {
    return createDefaultTournamentState({
      gamemodeConfig,
      rounds: roundOverrides.map((overrides, index) =>
        buildRound({ roundNum: index + 1, isQual: true, rooms: [4], players: 4, ...overrides }),
      ),
    });
  }
  const FOUR = { roomSize: { min: 3, max: 4, ideal: 4 } };

  it('starts with where the standings are, so the old context line loses no fact', () => {
    expect(standingsExplanation(stateWith(FOUR), display({}, 16))[0]).toBe('After 2 of 3 rounds.');
    expect(standingsExplanation(stateWith(FOUR), display({ phase: 'final' }, 16))[0]).toBe(
      'These are the final standings.',
    );
  });

  it('Standard points, 2v2v2v2: 4, 3, 2, 1 whatever the room size', () => {
    expect(standingsExplanation(stateWith(FOUR), display({}, 16))[1]).toBe(
      'Each counted round, your place in your room earns points: 1st = 4, 2nd = 3, 3rd = 2, 4th = 1, whatever the size of your room.',
    );
  });

  describe('with pointsVersion 2: the largest room, then each smaller room of the counted rounds', () => {
    const rounds = (...rooms: number[][]) => rooms.map((sizes) => ({ rooms: sizes }));

    it('FFA: 10, 8, 6, … for 8, then a room of 7 and a room of 6, largest first', () => {
      const state = stateWith(
        { roomSize: { min: 6, max: 8, ideal: 8 }, pointsVersion: 2 },
        rounds([8, 7, 6], [8, 7]),
      );
      expect(standingsExplanation(state, display({}, 24))[1]).toBe(
        'Each counted round, your place in your room earns points: 1st = 10, 2nd = 8, 3rd = 6, 4th = 5, 5th = 4, 6th = 3, 7th = 2, 8th = 1. ' +
          'In a room of 7: 1st = 10, 2nd = 7.5, 3rd = 5.5, 4th = 4.5, 5th = 3.5, 6th = 2, 7th = 1 (places spread evenly between first and last). ' +
          'In a room of 6: 1st = 10, 2nd = 7, 3rd = 5, 4th = 4, 5th = 2.5, 6th = 1 (places spread evenly between first and last).',
      );
    });

    it('2v2v2v2: a room of 3 next to 4, and no smaller-room sentence when every counted room has 4', () => {
      const mixed = stateWith({ ...FOUR, pointsVersion: 2 }, rounds([4, 3], [4]));
      expect(standingsExplanation(mixed, display({}, 16))[1]).toBe(
        'Each counted round, your place in your room earns points: 1st = 4, 2nd = 3, 3rd = 2, 4th = 1. ' +
          'In a room of 3: 1st = 4, 2nd = 2.5, 3rd = 1 (places spread evenly between first and last).',
      );
      const uniform = stateWith({ ...FOUR, pointsVersion: 2 }, rounds([4], [4]));
      expect(standingsExplanation(uniform, display({}, 16))[1]).toBe(
        'Each counted round, your place in your room earns points: 1st = 4, 2nd = 3, 3rd = 2, 4th = 1.',
      );
    });

    it('version 3 lists a larger room too, which version 2 reads from the table as it is', () => {
      const FFA = { roomSize: { min: 6, max: 8, ideal: 8 } };
      const sentence = (pointsVersion: 2 | 3) =>
        standingsExplanation(stateWith({ ...FFA, pointsVersion }, rounds([9], [8])), display({}, 17))[1];
      expect(sentence(3)).toContain(
        'In a room of 9: 1st = 10, 2nd = 8.5, 3rd = 6.5, 4th = 5.5, 5th = 4.5, 6th = 3.5, 7th = 3, 8th = 2, 9th = 1',
      );
      expect(sentence(2)).not.toContain('In a room of 9');
    });

    it('ignores the rooms of a round that does not count', () => {
      const state = stateWith({ ...FOUR, pointsVersion: 2 }, [
        { rooms: [4, 3], excludeFromStandings: true },
        { rooms: [4] },
      ]);
      expect(standingsExplanation(state, display({}, 16))[1]).not.toContain('In a room of 3');
    });

    it('a Custom table: its first entries for the largest room, scaled for a smaller one', () => {
      const state = stateWith(
        {
          roomSize: { min: 3, max: 4, ideal: 4 },
          scoring: 'positional-points',
          positionalPointsTable: [6, 4, 2, 0, 0],
          pointsVersion: 2,
        },
        rounds([4, 3]),
      );
      expect(standingsExplanation(state, display({}, 16))[1]).toBe(
        "Each counted round, your place in your room earns points from the organiser's table: 1st = 6, 2nd = 4, 3rd = 2, 4th = 0. " +
          'In a room of 3: 1st = 6, 2nd = 3, 3rd = 0 (places spread evenly between first and last).',
      );
    });
  });

  it('drops "whatever the size of your room" when every room has the same size', () => {
    expect(
      standingsExplanation(stateWith({ roomSize: { min: 4, max: 4, ideal: 4 } }), display({}, 16))[1],
    ).toBe('Each counted round, your place in your room earns points: 1st = 4, 2nd = 3, 3rd = 2, 4th = 1.');
  });

  it('head-to-head: a win and a loss, from the settings', () => {
    const h2h = { roomSize: { min: 2, max: 2, ideal: 2 } };
    expect(standingsExplanation(stateWith(h2h), display({}, 16))[1]).toBe(
      'Each counted round, a win earns 2 points and a loss 1.',
    );
    expect(
      standingsExplanation(
        stateWith({ ...h2h, scoring: 'positional-points', positionalPointsTable: [10, 8] }),
        display({}, 16),
      )[1],
    ).toBe('Each counted round, a win earns 10 points and a loss 8.');
  });

  it('Standard points, FFA: 8 down to 1', () => {
    const sentence = standingsExplanation(
      stateWith({ roomSize: { min: 6, max: 8, ideal: 8 } }),
      display({}, 24),
    )[1];
    expect(sentence).toContain('1st = 8, 2nd = 7, 3rd = 6, 4th = 5, 5th = 4, 6th = 3, 7th = 2, 8th = 1,');
  });

  it("Custom points list the organiser's own table, so two tables give two texts", () => {
    const long = standingsExplanation(
      stateWith({ scoring: 'positional-points', positionalPointsTable: [10, 8, 6, 5, 4, 3, 2, 1] }),
      display({}, 24),
    )[1];
    const short = standingsExplanation(
      stateWith({ scoring: 'positional-points', positionalPointsTable: [5, 3, 1] }),
      display({}, 24),
    )[1];
    expect(long).toBe(
      "Each counted round, your place in your room earns points from the organiser's table: 1st = 10, 2nd = 8, 3rd = 6, 4th = 5, 5th = 4, 6th = 3, 7th = 2, 8th = 1.",
    );
    expect(short).toBe(
      "Each counted round, your place in your room earns points from the organiser's table: 1st = 5, 2nd = 3, 3rd = 1.",
    );
  });

  it('calls a bye a tie win in a Swiss or qualification table under match results, and no match in a group stage', () => {
    const matchResults = {
      scoring: 'match-results' as const,
      matchResultPoints: [3, 2, 1, 0] as [number, number, number, number],
      tieMargin: 100,
    };
    expect(standingsExplanation(stateWith(matchResults), display({}, 16))[2]).toBe(
      'A bye counts as a tie win; a missed round earns 0.',
    );
    expect(standingsExplanation(stateWith(matchResults), display({ perGroup: true }, 2))[2]).toContain(
      'A bye is not a match.',
    );
  });

  it('from pointsVersion 4, under match results, a win against an absent opponent is a tie win too', () => {
    const matchResults = {
      scoring: 'match-results' as const,
      matchResultPoints: [3, 2, 1, 0] as [number, number, number, number],
      tieMargin: 100,
    };
    expect(standingsExplanation(stateWith({ ...matchResults, pointsVersion: 4 }), display({}, 16))[2]).toBe(
      'A bye or a win against an absent opponent counts as a tie win; a missed round earns 0.',
    );
    expect(standingsExplanation(stateWith({ ...matchResults, pointsVersion: 3 }), display({}, 16))[2]).toBe(
      'A bye counts as a tie win; a missed round earns 0.',
    );
    expect(
      standingsExplanation(stateWith({ scoring: 'fairpoints', pointsVersion: 4 }), display({}, 16))[2],
    ).toBe('A bye counts as a win; a missed round earns 0.');
  });

  it('takes the cut from the display: top 16 versus top 24', () => {
    expect(standingsExplanation(stateWith(FOUR), display({}, 16))[3]).toContain('The top 16 go through.');
    expect(standingsExplanation(stateWith(FOUR), display({}, 24))[3]).toContain('The top 24 go through.');
  });

  it('says so when a round or two do not count, and nothing when all count', () => {
    const one = standingsExplanation(
      stateWith(FOUR, [{ excludeFromStandings: true }, {}, {}]),
      display({}, 16),
    );
    expect(one[2]).toBe("A bye counts as a win; a missed round earns 0. Round 1 doesn't count.");
    const two = standingsExplanation(
      stateWith(FOUR, [{ excludeFromStandings: true }, { excludeFromStandings: true }, {}]),
      display({}, 16),
    );
    expect(two[2]).toBe("A bye counts as a win; a missed round earns 0. Rounds 1–2 don't count.");
    expect(standingsExplanation(stateWith(FOUR), display({}, 16))[2]).toBe(
      'A bye counts as a win; a missed round earns 0.',
    );
  });

  it('group stage: the cut is per group', () => {
    expect(standingsExplanation(stateWith(FOUR), display({ perGroup: true }, 2))[3]).toBe(
      'Most points per match ranks first. The top 2 of each group go through.',
    );
  });

  it('everyone goes through when there is no cut', () => {
    expect(standingsExplanation(stateWith(FOUR), display({}, null))[3]).toBe(
      'Points are added up; most points ranks first. Everyone goes through.',
    );
  });

  it('uses "qualified" wording once the phase is final', () => {
    expect(standingsExplanation(stateWith(FOUR), display({ phase: 'final' }, 16))[3]).toContain(
      'The top 16 qualified.',
    );
    expect(
      standingsExplanation(stateWith(FOUR), display({ phase: 'final', perGroup: true }, 2))[3],
    ).toContain('The top 2 of each group qualified.');
    expect(standingsExplanation(stateWith(FOUR), display({ phase: 'final' }, null))[3]).toContain(
      'Everyone qualified.',
    );
  });

  it('explains the tie-break as a share of the room average', () => {
    expect(standingsExplanation(stateWith(FOUR), display({}, 16))[4]).toContain('100% = an average score');
  });
});

describe('roundCells, a bye taken while likely absent', () => {
  it('reads "Bye" with 0 points and says why, where a normal bye has no title', () => {
    const flagged = { roundIndex: 1, score: null, rank: null, points: 0, bye: true, absentBye: true };
    expect(roundCells(flagged)).toEqual({
      score: 'Bye',
      rank: '—',
      points: '0',
      title: 'Bye while likely absent: no points',
    });
    expect(roundCells({ ...flagged, points: 2, absentBye: undefined })).toEqual({
      score: 'Bye',
      rank: '—',
      points: '2',
    });
  });
});

describe('roundCells', () => {
  it('reads the games won in a Best of N round, where a summed round reads its score', () => {
    const result = { roundIndex: 1, score: 2, rank: 1, points: 8, bye: false };
    expect(roundCells(result, false, 3)).toEqual({ score: '2 wins', rank: '1st', points: '8' });
    expect(roundCells({ ...result, score: 1 }, false, 3).score).toBe('1 win');
    expect(roundCells({ ...result, score: 0 }, false, 5).score).toBe('0 wins');
    expect(roundCells(result).score).toBe('2');
  });

  it('reads a result with no score of its own (points by hand) as a dash, a Best of N one too, and keeps a score of 0', () => {
    const byHand = {
      roundIndex: 1,
      score: null,
      rank: null,
      points: 2,
      bye: false,
      byHand: { reason: 'Played before leaving' },
    };
    expect(roundCells(byHand)).toEqual({ score: '—', rank: '—', points: '2' });
    expect(roundCells(byHand, false, 3)).toEqual({ score: '—', rank: '—', points: '2' });
    expect(roundCells({ ...byHand, score: 0 }).score).toBe('0');
    expect(roundCells({ ...byHand, score: 0 }, false, 3).score).toBe('0 wins');
  });

  it('keeps a bye, an absence and a missed round as they read, whatever the format', () => {
    expect(roundCells({ roundIndex: 1, score: null, rank: null, points: 8, bye: true }, false, 3).score).toBe(
      'Bye',
    );
    expect(roundCells(undefined, true, 3).score).toBe('ABS');
    expect(roundCells(undefined, false, 3).score).toBe('—');
  });

  it('shows score, place and points of a played round', () => {
    expect(roundCells({ roundIndex: 1, score: 1250, rank: 2, points: 3, bye: false })).toEqual({
      score: '1250',
      rank: '2nd',
      points: '3',
    });
  });

  it('shows a shared place as "=2nd" and fractional points with one decimal', () => {
    expect(roundCells({ roundIndex: 1, score: 500, rank: 2, points: 6.5, bye: false, shared: true })).toEqual(
      {
        score: '500',
        rank: '=2nd',
        points: '6.5',
      },
    );
    expect(
      roundCells({ roundIndex: 1, score: 500, rank: 2, points: 19 / 3, bye: false, shared: true }).points,
    ).toBe('6.3');
  });

  it('shows a bye as "Bye" with its points', () => {
    expect(roundCells({ roundIndex: 1, score: null, rank: null, points: 2, bye: true })).toEqual({
      score: 'Bye',
      rank: '—',
      points: '2',
    });
  });

  it('shows "—" in score, place and points for a round the unit missed, whether or not the round is over', () => {
    expect(roundCells(undefined)).toEqual({ score: '—', rank: '—', points: '—' });
  });
});

describe('formatTieBreak', () => {
  it('is a whole percent of the room average, or a dash without a played round', () => {
    expect(formatTieBreak(1.4666)).toBe('147%');
    expect(formatTieBreak(null)).toBe('—');
    expect(formatTieBreak(undefined)).toBe('—');
  });
});

describe('formatTieBreakPrecise', () => {
  it('is the tie-break to two decimals, or a dash without a played round', () => {
    expect(formatTieBreakPrecise(0.0137)).toBe('1.37%');
    expect(formatTieBreakPrecise(1.4725)).toBe('147.25%');
    expect(formatTieBreakPrecise(0)).toBe('0.00%');
    expect(formatTieBreakPrecise(null)).toBe('—');
    expect(formatTieBreakPrecise(undefined)).toBe('—');
  });
});

describe('sharesWholePercent', () => {
  it('flags the units on equal points that show the same whole percent', () => {
    const shares = [0.0112, 0.0137, 0.0149, 0.0051, 0.004];
    const flags = sharesWholePercent(shares.map((share) => ({ points: 3, share })));
    expect(flags).toEqual([true, true, true, true, false]);
  });

  it('treats totals that show the same points as equal, whatever the order they were summed in', () => {
    const flags = sharesWholePercent([
      { points: 19 / 3 + 6.5 + 25 / 3, share: 1.2 },
      { points: 25 / 3 + 19 / 3 + 6.5, share: 1.2 },
    ]);
    expect(flags).toEqual([true, true]);
  });

  it('does not flag an equal whole percent on different points', () => {
    expect(
      sharesWholePercent([
        { points: 4, share: 1.01 },
        { points: 3, share: 1.012 },
      ]),
    ).toEqual([false, false]);
  });

  it('does not flag units without a tie-break', () => {
    expect(
      sharesWholePercent([
        { points: 0, share: null },
        { points: 0, share: undefined },
      ]),
    ).toEqual([false, false]);
  });
});

describe('roundCells: a round the unit was absent from', () => {
  it('reads ABS with 0 points, whatever the round holds', () => {
    expect(roundCells(undefined, true)).toEqual({ score: 'ABS', rank: '—', points: '0' });
    expect(roundCells({ roundIndex: 1, score: 5, rank: 1, points: 3, bye: false }, true).score).toBe('ABS');
  });

  it('still reads — for a round the unit missed without being absent (a late joiner)', () => {
    expect(roundCells(undefined)).toEqual({ score: '—', rank: '—', points: '—' });
  });
});

describe('the tie-break text of a table that ranks head to head first (pointsVersion 5)', () => {
  const HEAD_TO_HEAD_FIRST =
    "On equal points: first your results against each other, when all of you have played each other, then your relative score (how you scored compared with your rooms' average, 100% = average), then the organiser's decision.";
  const SWEEP_AS_WELL =
    "On equal points: first your results against each other, when all of you have played each other, or when one of you beat (or lost to) every other; then your relative score (how you scored compared with your rooms' average, 100% = average); then the organiser's decision. Once a player is placed, the others are compared again from the start.";
  const ROOM_SHARE_ALONE =
    "On equal points, the tie-break is how you scored compared with your rooms' average (100% = an average score in your room).";

  /** The tie-break column head and the explanation's tie-break sentence, as the Standings tab shows them. */
  function tieBreakText(state: TournamentState) {
    const shown = describeStandings(state);
    if (!shown) throw new Error('no standings');
    return [standingsHeads(state, shown).tieBreak, standingsExplanation(state, shown).at(-1)];
  }

  it('a 1v1 Swiss of 17 heads the column "Tie-break" and puts head to head first, then Sweep (pointsVersion 7)', () => {
    expect(tieBreakText(playedRounds(swissOf(17, 3), A_BEAT_B))).toEqual(['Tie-break', SWEEP_AS_WELL]);
  });

  it('a Swiss stored under pointsVersion 6 has no Sweep in its sentence', () => {
    const earlier = withPointsVersion6(playedRounds(swissOf(17, 3), A_BEAT_B));
    expect(tieBreakText(earlier)).toEqual(['Tie-break', HEAD_TO_HEAD_FIRST]);
  });

  it('so does a 1v1 qualification table of 23', () => {
    expect(tieBreakText(playedRounds(qualTableOf(23, 3), A_BEAT_B))).toEqual(['Tie-break', SWEEP_AS_WELL]);
  });

  it('a Swiss stored under pointsVersion 4 keeps "Tie-break" and room share alone', () => {
    const earlier = withPointsVersion4(playedRounds(swissOf(17, 3), A_BEAT_B));
    expect(tieBreakText(earlier)).toEqual(['Tie-break', ROOM_SHARE_ALONE]);
  });

  it('an FFA qualification table of 37 keeps them under the current rules too', () => {
    const base = generated(37, { poolingPhase: 'qual-table', nonCountingRounds: '0' });
    const ffa = scoreCurrentRound({ ...base, started: true }, 0);
    expect(ffa.gamemodeConfig.rulesVersion).toBe(CURRENT_RULES_VERSION);
    expect(tieBreakText(ffa)).toEqual(['Tie-break', ROOM_SHARE_ALONE]);
  });
});
