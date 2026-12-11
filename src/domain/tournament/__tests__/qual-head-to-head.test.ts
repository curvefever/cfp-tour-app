import { describe, expect, it } from 'vitest';
import {
  computeQualificationStandings,
  getAllTies,
  orderedQualificationTable,
  rankStandings,
} from '../advancement';
import { computeRankings } from '../rankings';
import { ranksHeadToHeadFirst } from '../rule-versions';
import { sameTableStanding } from '../standing-compare';
import { swissPair } from '../swiss-pairing';
import type { TournamentStanding, TournamentState } from '../types';
import { pressNextRound, scoreCurrentRound } from './play-through';
import {
  A_BEAT_B,
  absentIn,
  KESTREL_SWEEPS,
  type Meeting,
  playedRounds,
  qualTableOf,
  swissIntoBracketOf,
  swissOf,
  withPointsVersion4,
  withPointsVersion6,
} from './qual-head-to-head-fixtures';
import { generated, rosterFor } from './test-fixtures';

const [A, B, C, D, E, F, G, H] = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];

const standingOf = (state: TournamentState, name: string) =>
  computeQualificationStandings(state).find((entry) => entry.name === name) as TournamentStanding;

/** The names given, in the order the standings put them. */
const orderOf = (state: TournamentState, names: string[]) =>
  computeQualificationStandings(state)
    .map((entry) => entry.name)
    .filter((name) => names.includes(name));

/** Every unit level on points with `name`, itself included: the run head to head looks at. */
const levelWith = (state: TournamentState, name: string) => {
  const points = standingOf(state, name).totalFP;
  return computeQualificationStandings(state)
    .filter((entry) => entry.totalFP === points)
    .map((entry) => entry.name)
    .sort();
};

const headToHeadOf = (state: TournamentState, names: string[]) =>
  names.map((name) => {
    const { headToHead, headToHeadLevel } = standingOf(state, name);
    return [headToHead, headToHeadLevel];
  });

describe('head to head first in a 1v1 Swiss of 17 (a bye every round)', () => {
  const state = playedRounds(swissOf(17, 3), A_BEAT_B);

  it('stores pointsVersion 7 and turns the rule on', () => {
    expect(state.gamemodeConfig.pointsVersion).toBe(7);
    expect(ranksHeadToHeadFirst(state)).toBe(true);
    expect(levelWith(state, A)).toEqual([A, B]);
  });

  it('ranks the winner of the two level units first, though the loser has the higher room share', () => {
    expect(standingOf(state, B).roomShare as number).toBeGreaterThan(
      standingOf(state, A).roomShare as number,
    );
    expect(orderOf(state, [A, B])).toEqual([A, B]);
    expect(headToHeadOf(state, [A, B])).toEqual([
      [10, 0],
      [0, 1],
    ]);
  });

  it('keeps room share alone under pointsVersion 4', () => {
    const earlier = withPointsVersion4(state);
    expect(ranksHeadToHeadFirst(earlier)).toBe(false);
    expect(orderOf(earlier, [A, B])).toEqual([B, A]);
    expect(standingOf(earlier, A).headToHeadLevel).toBeUndefined();
  });

  it('pairs the next round by the same order: the bye goes to the lower of the two', () => {
    const roomSize = { min: 2, max: 2, ideal: 2 };
    const byeOf = (played: TournamentState) =>
      swissPair({
        activeNames: rosterFor('individual-1v1', 17) as string[],
        throughRoundIndex: 2,
        roomSize,
        state: played,
      }).byeName;
    expect(byeOf(state)).toBe(B);
    expect(byeOf(withPointsVersion4(state))).toBe(A);
  });
});

describe('head to head only when every level unit played every other', () => {
  it('leaves three level units to room share when only two of them met, with no head-to-head level', () => {
    /** G (P7) ends on 10 too, never having met A or B: W 100-1, L 1-100, L 1-100 against H. */
    const rounds = A_BEAT_B.map((meetings, index): Meeting[] => [
      ...meetings,
      index === 0 ? [G, 100, H, 1] : [G, 1, H, 100],
    ]);
    const state = playedRounds(swissOf(17, 3), rounds);
    expect(levelWith(state, A)).toEqual([A, B, G]);
    expect(orderOf(state, [A, B, G])).toEqual([B, G, A]);
    expect(headToHeadOf(state, [A, B, G])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });

  /**
   * A, B and C all met (each meeting a Tie Win, 51-50 or 55-50) and all end on 22; C has the highest room share, A the
   * lowest. Their other rounds against D, E, F: A two Ties, B two Tie Wins, C a Win and a Tie Loss.
   */
  it('orders three units that all met by their mini-table: the one that beat both first, the others by their own match', () => {
    const rounds: Meeting[][] = [
      [
        [A, 51, B, 50],
        [C, 100, D, 1],
        [E, 50, F, 50],
      ],
      [
        [A, 51, C, 50],
        [B, 55, D, 50],
        [E, 50, F, 50],
      ],
      [
        [B, 55, C, 50],
        [A, 50, E, 50],
        [D, 50, F, 50],
      ],
      [
        [A, 50, F, 50],
        [B, 55, E, 50],
        [C, 50, D, 55],
      ],
    ];
    const state = playedRounds(swissOf(17, 4), rounds);
    expect(levelWith(state, A)).toEqual([A, B, C]);
    expect(orderOf(withPointsVersion4(state), [A, B, C])).toEqual([C, B, A]);
    expect(orderOf(state, [A, B, C])).toEqual([A, B, C]);
    expect(headToHeadOf(state, [A, B, C])).toEqual([
      [12, 0],
      [10, 1],
      [8, 2],
    ]);
  });

  it('leaves a three-way cycle to room share, the three on one head-to-head level', () => {
    const rounds: Meeting[][] = [
      [
        [A, 51, B, 50],
        [C, 55, D, 50],
        [E, 50, F, 50],
      ],
      [
        [C, 51, A, 50],
        [B, 55, D, 50],
        [E, 50, F, 50],
      ],
      [
        [B, 55, C, 50],
        [A, 55, E, 50],
        [D, 50, F, 50],
      ],
      [
        [A, 55, F, 50],
        [B, 55, E, 50],
        [C, 55, D, 50],
      ],
    ];
    const state = playedRounds(swissOf(17, 4), rounds);
    expect(levelWith(state, A)).toEqual([A, B, C]);
    expect(orderOf(state, [A, B, C])).toEqual(orderOf(withPointsVersion4(state), [A, B, C]));
    expect(headToHeadOf(state, [A, B, C]).map(([, level]) => level)).toEqual([0, 0, 0]);
  });

  it('does not count a walkover as a match: the two level units go by room share', () => {
    /** Round 1: B absent, A wins by walkover (a Tie Win). A: TW, L 1-100 v C, TL 50-55 v E; B: 0, TW 55-50 v D, TL 50-55 v F. */
    const rounds: Meeting[][] = [
      [
        [A, 50, B, 50],
        [C, 50, D, 50],
        [E, 50, F, 50],
      ],
      [
        [A, 1, C, 100],
        [B, 55, D, 50],
        [E, 50, F, 50],
      ],
      [
        [A, 50, E, 55],
        [B, 50, F, 55],
        [C, 50, D, 50],
      ],
    ];
    const state = absentIn(playedRounds(swissOf(17, 3), rounds), 0, B);
    expect(levelWith(state, A)).toEqual([A, B]);
    expect(orderOf(state, [A, B])).toEqual([B, A]);
    expect(headToHeadOf(state, [A, B])).toEqual([
      [undefined, undefined],
      [undefined, undefined],
    ]);
  });
});

/**
 * A and B end on 10, the two lowest of 17, with the same room share (A: W 60-40 v B, L 40-60, L 40-60; B the mirror),
 * so only head to head tells them apart.
 */
const LEVEL_ON_SHARE: Meeting[][] = [
  [
    [A, 60, B, 40],
    [C, 50, D, 50],
    [E, 50, F, 50],
  ],
  [
    [A, 40, C, 60],
    [B, 60, D, 40],
    [E, 50, F, 50],
  ],
  [
    [A, 40, E, 60],
    [B, 40, F, 60],
    [C, 1, D, 100],
  ],
];

const withQualAdv = (state: TournamentState, qualAdv: number): TournamentState => ({
  ...state,
  cfg: { ...state.cfg, qualAdv },
});

const ranksOf = (state: TournamentState, names: string[]) => {
  const ranked = rankStandings(orderedQualificationTable(state).ordered);
  return names.map((name) => ranked.find((entry) => entry.name === name)?.rank);
};

describe.each([17, 23])('Sweep in a Swiss of %i (a bye every round)', (count) => {
  const [K, H, O, W] = ['P1', 'P2', 'P3', 'P4'];
  const state = playedRounds(swissOf(count, 5), KESTREL_SWEEPS);

  it('puts the unit that beat the other three first and the one that lost to them last, the other two by room share', () => {
    expect(levelWith(state, K)).toEqual([K, H, O, W]);
    expect(standingOf(state, O).roomShare as number).toBeGreaterThan(
      standingOf(state, H).roomShare as number,
    );
    expect(orderOf(state, [K, H, O, W])).toEqual([K, O, H, W]);
    expect(headToHeadOf(state, [K, O, H, W]).map(([, level]) => level)).toEqual([0, 1, 1, 3]);
  });

  it('keeps the room-share order under pointsVersion 6', () => {
    const earlier = withPointsVersion6(state);
    expect(orderOf(earlier, [K, H, O, W])).toEqual([W, O, K, H]);
    expect(headToHeadOf(earlier, [K, H, O, W]).map(([, level]) => level)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('leaves Heron and Osprey two units the organiser has no say over: room share separates them', () => {
    const [heron, osprey] = [standingOf(state, H), standingOf(state, O)];
    expect(sameTableStanding(heron, osprey)).toBe(false);
    expect(sameTableStanding(standingOf(state, K), osprey)).toBe(false);
  });

  it('writes the note of each unit: who swept, who was left to room share, and what the block was', () => {
    const [kestrel, heron, osprey, wren] = [K, H, O, W].map((name) => standingOf(state, name).tieBreak);
    expect(kestrel).toMatchObject({ kind: 'beat-all', over: 3, level: expect.arrayContaining([H, O, W]) });
    expect(wren).toMatchObject({ kind: 'lost-to-all', over: 3 });
    expect(heron).toMatchObject({ kind: 'room-share', block: [O], anyMet: true });
    expect(osprey).toMatchObject({ kind: 'room-share', block: [H] });
    expect(heron?.swept?.map(({ name, kind }) => [name, kind])).toEqual([
      [K, 'beat-all'],
      [W, 'lost-to-all'],
    ]);
    expect(kestrel?.meetings.map(({ result }) => result)).toEqual(['beat', 'beat', 'beat']);
  });

  it('writes no note under pointsVersion 6 for units room share ordered, and the old order stays', () => {
    const earlier = withPointsVersion6(state);
    expect(standingOf(earlier, K).tieBreak?.kind).toBe('room-share');
    expect(standingOf(earlier, K).tieBreak?.swept).toBeUndefined();
  });

  it('gives a unit alone on its points the note "none"', () => {
    const table = computeQualificationStandings(state);
    const alone = table.filter(
      (entry) => table.filter((other) => other.totalFP === entry.totalFP).length === 1,
    );
    expect(alone.length).toBeGreaterThan(0);
    expect(alone.map((entry) => entry.tieBreak?.kind)).toEqual(alone.map(() => 'none'));
  });
});

describe('ties and ranks follow head to head', () => {
  const state = playedRounds(swissOf(17, 3), LEVEL_ON_SHARE);

  it('raises no cut-off tie card and no shared rank for two units head to head separates', () => {
    expect(levelWith(state, A)).toEqual([A, B]);
    expect(standingOf(state, A).roomShare).toBeCloseTo(standingOf(state, B).roomShare as number, 9);
    const atTheCut = withQualAdv(state, 16);
    expect(getAllTies(atTheCut, 2)['qual-cutoff']).toBeUndefined();
    expect(ranksOf(atTheCut, [A, B])).toEqual([16, 17]);

    const earlier = withPointsVersion4(atTheCut);
    expect(
      getAllTies(earlier, 2)
        ['qual-cutoff']?.players.map((entry) => entry.name)
        .sort(),
    ).toEqual([A, B]);
    expect(ranksOf(earlier, [A, B])).toEqual([16, 16]);
  });

  it('gives the two units out at the cut their own Rankings places', () => {
    const placesOf = (played: TournamentState) => {
      const eliminated = computeRankings(pressNextRound(played))?.eliminatedList ?? [];
      return [A, B].map((name) => eliminated.find((entry) => entry.name === name)?.rank);
    };
    expect(placesOf(state)).toEqual([16, 17]);
    expect(placesOf(withPointsVersion4(state))).toEqual([16, 16]);
  });

  it('still raises the card for two units level on points, head to head and room share', () => {
    /** A and B draw 50-50, each loses 40-60 and wins 60-40: 15 points, the same share, 9th and 10th. */
    const rounds: Meeting[][] = [
      [
        [A, 50, B, 50],
        [C, 50, D, 50],
        [E, 50, F, 50],
      ],
      [
        [A, 40, C, 60],
        [B, 40, D, 60],
        [E, 50, F, 50],
      ],
      [
        [A, 60, E, 40],
        [B, 60, F, 40],
        [C, 50, D, 50],
      ],
    ];
    const level = withQualAdv(playedRounds(swissOf(17, 3), rounds), 9);
    expect(levelWith(level, A)).toEqual([A, B]);
    expect(
      getAllTies(level, 2)
        ['qual-cutoff']?.players.map((entry) => entry.name)
        .sort(),
    ).toEqual([A, B]);
    expect(ranksOf(level, [A, B])).toEqual([9, 9]);
  });
});

describe('a band boundary of a Swiss feeding a Custom bracket follows head to head', () => {
  /**
   * C (30), G (26) and E (24) above; A and B on 20 with the same room share, 4th and 5th, on the boundary between U
   * (ranks 1-4) and L (5-8). A: W 60-40 v B, L 40-60 v C, W 60-40 v F; B: L, then W 60-40 v D and H.
   */
  const rounds: Meeting[][] = [
    [
      [A, 60, B, 40],
      [C, 100, D, 1],
      [E, 100, F, 1],
      [G, 100, H, 1],
    ],
    [
      [A, 40, C, 60],
      [B, 60, D, 40],
      [E, 100, F, 1],
      [G, 100, H, 1],
    ],
    [
      [A, 60, F, 40],
      [B, 60, H, 40],
      [C, 100, D, 1],
      [G, 55, E, 50],
    ],
  ];
  const state = playedRounds(swissIntoBracketOf(17, 3), rounds);
  const bandTies = (played: TournamentState) =>
    Object.entries(getAllTies(played, 2)).filter(([key]) => key.startsWith('qual-band-'));

  it('raises no band tie card and sends the winner of the meeting to the better destination', () => {
    expect(levelWith(state, A)).toEqual([A, B]);
    expect(standingOf(state, A).roomShare).toBeCloseTo(standingOf(state, B).roomShare as number, 9);
    expect(bandTies(state)).toEqual([]);
    const next = pressNextRound(state);
    const seatedIn = (label: string) => {
      const index = next.rounds.findIndex((round) => round.customLabel === label);
      return next.assignments[index].map((entry) => entry.name);
    };
    expect(seatedIn('U')).toContain(A);
    expect(seatedIn('L')).toContain(B);
  });

  it('raises the band tie card under pointsVersion 4', () => {
    const ties = bandTies(withPointsVersion4(state));
    expect(ties.map(([key, cluster]) => [key, cluster.players.map((entry) => entry.name).sort()])).toEqual([
      ['qual-band-4', [A, B]],
    ]);
  });
});

describe('which qualification tables rank head to head first', () => {
  it('a 1v1 qualification table of 23 does', () => {
    const state = playedRounds(qualTableOf(23, 3), A_BEAT_B);
    expect(ranksHeadToHeadFirst(state)).toBe(true);
    expect(levelWith(state, A)).toEqual([A, B]);
    expect(orderOf(state, [A, B])).toEqual([A, B]);
    expect(orderOf(withPointsVersion4(state), [A, B])).toEqual([B, A]);
  });

  it.each([
    ['an FFA table of 37', 37, 'ffa-individual', 0],
    ['a 2v2v2v2 table of 31 teams', 31, 'team-2v2v2v2', 2],
  ] as const)('%s does not, under pointsVersion 7 too', (_label, count, gameFormat, teamSize) => {
    const base = generated(count, { gameFormat, poolingPhase: 'qual-table', nonCountingRounds: '0' });
    const state = scoreCurrentRound({ ...base, started: true }, teamSize);
    expect(state.gamemodeConfig.pointsVersion).toBe(7);
    expect(ranksHeadToHeadFirst(state)).toBe(false);
    const table = computeQualificationStandings(state);
    expect(table).toEqual(computeQualificationStandings(withPointsVersion4(state)));
    expect(table.some((entry) => entry.headToHeadLevel !== undefined)).toBe(false);
  });
});
