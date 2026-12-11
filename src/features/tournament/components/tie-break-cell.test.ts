import { describe, expect, it } from 'vitest';
import {
  A_BEAT_B,
  KESTREL_SWEEPS,
  playedRounds,
  swissOf,
  withPointsVersion6,
} from '../../../domain/tournament/__tests__/qual-head-to-head-fixtures';
import { describeStandings, type StandingsDisplayTable } from '../../../domain/tournament/standings-display';
import { createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { TieBreakMeeting, TieBreakNote, TournamentState } from '../../../domain/tournament/types';
import { standingsHeads, tieBreakCell, tieBreakPhoneLine } from './standings-text';

type Entry = StandingsDisplayTable['entries'][number];

/** A Swiss of players: rounds numbered 1 to 4, for "in Round 3". */
const SWISS = swissOf(17, 4);
const TEAMS = createDefaultTournamentState({ gameFormat: 'team-2v2' });

const meeting = (
  opponent: string,
  result: TieBreakMeeting['result'],
  roundIndexes: number[] = [],
  points: [number, number] = [3, 0],
): TieBreakMeeting => ({ opponent, result, roundIndexes, points });

/** One row of a table: its points, its room share (1.534 = 153.4%) and what the engine said placed it. */
function row(
  name: string,
  totalFP: number,
  share: number,
  tieBreak: Partial<TieBreakNote> & Pick<TieBreakNote, 'kind'>,
  extra: Partial<Entry> = {},
): Entry {
  const note: TieBreakNote = { level: [], meetings: [], ...tieBreak };
  return {
    name,
    totalFP,
    totalScore: 0,
    played: 3,
    roomShare: share,
    rank: 1,
    tieBreak: note,
    ...extra,
  };
}

const tableOf = (entries: Entry[]): StandingsDisplayTable => ({
  key: 'qual-cutoff',
  label: 'Swiss Standings',
  entries,
  cut: null,
});

/** The cell of the named row of `entries`. */
function cellOf(name: string, entries: Entry[], state: TournamentState = SWISS, placed = false) {
  const entry = entries.find((candidate) => candidate.name === name) as Entry;
  return tieBreakCell(entry, tableOf(entries), state, placed);
}

describe('the Tie-break cell: no tie', () => {
  it('says the unit is alone on its points, with the unit word of the format', () => {
    const entries = [row('hunter50756', 11, 1.2, { kind: 'none' })];
    expect(cellOf('hunter50756', entries, TEAMS)).toEqual({
      label: '—',
      title: 'No tie: the only team on 11 points.',
      tone: 'dim',
    });
    expect(cellOf('A', [row('A', 1, 1, { kind: 'none' })]).title).toBe('No tie: the only player on 1 point.');
  });

  it('reads — with no hover for a unit with no result yet', () => {
    const entries = [{ ...row('A', 0, 1, { kind: 'none' }), tieBreak: undefined }];
    expect(cellOf('A', entries)).toEqual({ label: '—', title: undefined, tone: 'dim' });
  });
});

describe('the Tie-break cell: relative score decided', () => {
  const nine = ['Law & Justice', 'Space Jam', 'Rotisserie otter'];
  const threeNoneMet = (name: string, share: number): Entry =>
    row(name, 9, share, {
      kind: 'room-share',
      level: nine.filter((other) => other !== name),
      block: nine.filter((other) => other !== name),
      allMet: false,
      anyMet: false,
    });

  it('names the figures when none of three played each other', () => {
    const entries = [
      threeNoneMet('Law & Justice', 1.534),
      threeNoneMet('Space Jam', 1.511),
      threeNoneMet('Rotisserie otter', 1.297),
    ];
    expect(cellOf('Law & Justice', entries)).toEqual({
      label: 'Rel. score',
      title:
        'Level on 9 points with Space Jam and Rotisserie otter. None of you played each other, so relative score decides: 153.4% (Space Jam 151.1%, Rotisserie otter 129.7%).',
      tone: 'room-share',
    });
  });

  const six = ['SSJBLUE', 'Feral Blazephemists', 'Torcida', 'The Clipfarmers'];
  const fourOneMet = (name: string, share: number, meetings: TieBreakMeeting[] = []): Entry =>
    row(name, 6, share, {
      kind: 'room-share',
      level: six.filter((other) => other !== name),
      block: six.filter((other) => other !== name),
      meetings,
      allMet: false,
      anyMet: true,
    });
  const fourEntries = [
    fourOneMet('SSJBLUE', 1.123),
    fourOneMet('Feral Blazephemists', 1.035, [meeting('Torcida', 'beat', [1])]),
    fourOneMet('Torcida', 0.971, [meeting('Feral Blazephemists', 'lost', [1])]),
    fourOneMet('The Clipfarmers', 0.966),
  ];

  it('says "not all four" when some of them met but not this unit', () => {
    expect(cellOf('SSJBLUE', fourEntries).title).toBe(
      'Level on 6 points with Feral Blazephemists, Torcida and The Clipfarmers. Not all four of you played each other, so relative score decides: 112.3% (Feral Blazephemists 103.5%, Torcida 97.1%, The Clipfarmers 96.6%).',
    );
  });

  it("names the meeting that did not decide, from the unit's own side", () => {
    expect(cellOf('Feral Blazephemists', fourEntries).title).toBe(
      'Level on 6 points with SSJBLUE, Torcida and The Clipfarmers. You beat Torcida, but not all four of you played each other, so relative score decides: 103.5% (SSJBLUE 112.3%, Torcida 97.1%, The Clipfarmers 96.6%).',
    );
    expect(cellOf('Torcida', fourEntries).title).toBe(
      'Level on 6 points with SSJBLUE, Feral Blazephemists and The Clipfarmers. Feral Blazephemists beat you, but not all four of you played each other, so relative score decides: 97.1% (SSJBLUE 112.3%, Feral Blazephemists 103.5%, The Clipfarmers 96.6%).',
    );
  });

  it('says two units that met and drew, and a pair that never met', () => {
    const drew = [
      row('t15', 0, 0.224, {
        kind: 'room-share',
        level: ['t18'],
        block: ['t18'],
        meetings: [meeting('t18', 'level', [0], [0, 0])],
        allMet: true,
        anyMet: true,
      }),
      row('t18', 0, 0.169, {
        kind: 'room-share',
        level: ['t15'],
        block: ['t15'],
        allMet: true,
        anyMet: true,
      }),
    ];
    expect(cellOf('t15', drew).title).toBe(
      'Level on 0 points with t18. You played each other and drew 0–0, so relative score decides: 22.4% (t18 16.9%).',
    );
    const apart = [
      row('gomu', 3, 0.778, {
        kind: 'room-share',
        level: ['t19'],
        block: ['t19'],
        allMet: false,
        anyMet: false,
      }),
      row('t19', 3, 0.405, {
        kind: 'room-share',
        level: ['gomu'],
        block: ['gomu'],
        allMet: false,
        anyMet: false,
      }),
    ];
    expect(cellOf('gomu', apart).title).toBe(
      "Level on 3 points with t19. You didn't play each other, so relative score decides: 77.8% (t19 40.5%).",
    );
  });

  it('says a loop left the units level, and gives two decimals where one decimal would read the same', () => {
    const loop = [
      row('A', 5, 1.1204, {
        kind: 'room-share',
        level: ['B', 'C'],
        block: ['B', 'C'],
        allMet: true,
        anyMet: true,
      }),
      row('B', 5, 1.1199, {
        kind: 'room-share',
        level: ['A', 'C'],
        block: ['A', 'C'],
        allMet: true,
        anyMet: true,
      }),
      row('C', 5, 0.9, {
        kind: 'room-share',
        level: ['A', 'B'],
        block: ['A', 'B'],
        allMet: true,
        anyMet: true,
      }),
    ];
    expect(cellOf('A', loop).title).toBe(
      'Level on 5 points with B and C. All of you played each other, but the results left you level, so relative score decides: 112.04% (B 111.99%, C 90.0%).',
    );
  });
});

describe('the Tie-break cell: results against each other decided', () => {
  const pair = (name: string, other: string, result: TieBreakMeeting['result']): Entry =>
    row(name, 2, 0.8, {
      kind: 'head-to-head',
      level: [other],
      meetings: [meeting(other, result, [2])],
      miniTable: [],
    });

  it('names the meeting and who goes first, from each side', () => {
    expect(cellOf('Lark', [pair('Lark', 'Swift', 'beat'), pair('Swift', 'Lark', 'lost')])).toEqual({
      label: 'Head to head',
      title: 'Level on 2 points with Swift. You beat Swift in Round 3, so you go first.',
      tone: 'results',
    });
    expect(cellOf('Swift', [pair('Lark', 'Swift', 'beat'), pair('Swift', 'Lark', 'lost')]).title).toBe(
      'Level on 2 points with Lark. Lark beat you in Round 3, so Lark goes first.',
    );
  });

  it('gives the mini-table of three or more', () => {
    const entries = [
      row('A', 22, 1, {
        kind: 'head-to-head',
        level: ['B', 'C'],
        miniTable: [
          { name: 'A', points: 12 },
          { name: 'B', points: 10 },
          { name: 'C', points: 8 },
        ],
      }),
    ];
    expect(cellOf('A', entries).title).toBe(
      'Level on 22 points with B and C. Results against each other: you 12, B 10, C 8.',
    );
  });
});

describe('the Tie-break cell: Sweep placed the unit, or the units around it', () => {
  const four = ['Kestrel', 'Heron', 'Osprey', 'Wren'];
  const others = (name: string) => four.filter((other) => other !== name);
  const swept = [
    { name: 'Kestrel', kind: 'beat-all' as const, over: 3 },
    { name: 'Wren', kind: 'lost-to-all' as const, over: 3 },
  ];
  const entries = [
    row('Kestrel', 7, 1, { kind: 'beat-all', level: others('Kestrel'), over: 3 }),
    row('Heron', 7, 1.312, {
      kind: 'room-share',
      level: others('Heron'),
      block: ['Osprey'],
      swept,
      anyMet: true,
    }),
    row('Osprey', 7, 1.189, {
      kind: 'room-share',
      level: others('Osprey'),
      block: ['Heron'],
      swept,
      anyMet: true,
    }),
    row('Wren', 7, 1.4, { kind: 'lost-to-all', level: others('Wren'), over: 3 }),
  ];

  it('says who beat all and who lost to all', () => {
    expect(cellOf('Kestrel', entries)).toEqual({
      label: 'Beat all',
      title:
        'Level on 7 points with Heron, Osprey and Wren; not all of you played each other. Kestrel beat all three, so it goes first.',
      tone: 'results',
    });
    expect(cellOf('Wren', entries)).toEqual({
      label: 'Lost to all',
      title:
        'Level on 7 points with Kestrel, Heron and Osprey; not all of you played each other. Wren lost to all three, so it goes last.',
      tone: 'results',
    });
  });

  it('tells the units left to room share what was placed before them', () => {
    expect(cellOf('Heron', entries).title).toBe(
      'Level on 7 points with Kestrel, Osprey and Wren. Kestrel beat all three and goes first; Wren lost to all three and goes last. Heron and Osprey never played each other, so relative score decides: 131.2% (Osprey 118.9%).',
    );
  });

  it('says a unit placed by a restart beat the ones left', () => {
    const restart = row('A', 7, 1, { kind: 'beat-all', level: ['K', 'B', 'C'], over: 2 });
    expect(cellOf('A', [restart]).title).toBe(
      'Level on 7 points with K, B and C; not all of you played each other. A beat the two below it, so it goes next.',
    );
  });

  it('runs through the standings of a real Swiss of 17 and 23: the cells read the notes the engine wrote', () => {
    for (const count of [17, 23]) {
      const state = playedRounds(swissOf(count, 5), KESTREL_SWEEPS);
      const display = describeStandings(state);
      const table = display?.tables[0] as StandingsDisplayTable;
      const labels = Object.fromEntries(
        ['P1', 'P2', 'P3', 'P4'].map((name) => [
          name,
          tieBreakCell(table.entries.find((entry) => entry.name === name) as Entry, table, state).label,
        ]),
      );
      expect(labels).toEqual({ P1: 'Beat all', P2: 'Rel. score', P3: 'Rel. score', P4: 'Lost to all' });
    }
  });
});

describe('the Tie-break cell: the organiser', () => {
  const finch = (name: string, other: string) =>
    row(name, 4, 1.124, { kind: 'room-share', level: [other], block: [other], allMet: false, anyMet: false });

  it('says the organiser decides while the tie is open, and decided once a pick placed them', () => {
    const entries = [finch('Finch', 'Robin'), finch('Robin', 'Finch')];
    expect(cellOf('Finch', entries)).toEqual({
      label: 'Organiser',
      title: 'Level on 4 points with Robin, and the same relative score (112.40%): the organiser decides.',
      tone: 'organiser',
    });
    expect(cellOf('Finch', entries, SWISS, true).title).toBe(
      'Level on 4 points with Robin, and the same relative score (112.40%): the organiser decided.',
    );
  });

  it('names only the units that share the relative score when others are level on points too', () => {
    const entries = [
      row('Finch', 4, 1.124, { kind: 'room-share', level: ['Robin', 'Lark'], block: ['Robin', 'Lark'] }),
      row('Robin', 4, 1.124, { kind: 'room-share', level: ['Finch', 'Lark'], block: ['Finch', 'Lark'] }),
      row('Lark', 4, 0.9, { kind: 'room-share', level: ['Finch', 'Robin'], block: ['Finch', 'Robin'] }),
    ];
    expect(cellOf('Finch', entries).title).toBe(
      'Level on 4 points with Robin and Lark. Robin has the same relative score (112.40%): the organiser decides.',
    );
    expect(cellOf('Lark', entries).label).toBe('Rel. score');
  });
});

describe('the Tie-break cell in a group stage', () => {
  it('reads points per match', () => {
    const entries = [
      row(
        'A',
        3,
        1.2,
        { kind: 'room-share', level: ['B'], block: ['B'], allMet: false, anyMet: false },
        {
          matches: 2,
          averagePoints: 1.5,
        },
      ),
      row(
        'B',
        3,
        0.8,
        { kind: 'room-share', level: ['A'], block: ['A'], allMet: false, anyMet: false },
        {
          matches: 2,
          averagePoints: 1.5,
        },
      ),
    ];
    expect(cellOf('A', entries).title).toBe(
      "Level on 1.5 pts per match with B. You didn't play each other, so relative score decides: 120.0% (B 80.0%).",
    );
  });
});

describe('the phone line', () => {
  it('names the word and gives the hover as a sentence', () => {
    const entries = [
      row('Lark', 2, 0.8, {
        kind: 'head-to-head',
        level: ['Swift'],
        meetings: [meeting('Swift', 'beat', [2])],
      }),
    ];
    const cell = cellOf('Lark', entries);
    expect(tieBreakPhoneLine(entries[0], cell)).toBe(
      'Tie-break: head to head. Level on 2 points with Swift. You beat Swift in Round 3, so you go first.',
    );
    const share = [
      row('A', 9, 1.534, { kind: 'room-share', level: ['B'], block: ['B'], allMet: false, anyMet: false }),
      row('B', 9, 1.1, { kind: 'room-share', level: ['A'], block: ['A'], allMet: false, anyMet: false }),
    ];
    expect(tieBreakPhoneLine(share[0], cellOf('A', share))).toBe(
      "Tie-break: relative score 153%. Level on 9 points with B. You didn't play each other, so relative score decides: 153.4% (B 110.0%).",
    );
    const alone = [row('Z', 5, 1, { kind: 'none' })];
    expect(tieBreakPhoneLine(alone[0], cellOf('Z', alone))).toBe(
      'Tie-break: none. No tie: the only player on 5 points.',
    );
  });
});

describe('the header of the Tie-break column', () => {
  const headTitle = (state: TournamentState) => {
    const shown = describeStandings(state);
    if (!shown) throw new Error('no standings');
    return standingsHeads(state, shown).tieBreakTitle;
  };

  it('lists head to head, Sweep, relative score, the organiser and the restart (pointsVersion 7)', () => {
    expect(headTitle(playedRounds(swissOf(17, 3), A_BEAT_B))).toBe(
      "On the same points:\n1. Head to head, when all of them played each other.\n2. A player that beat every other goes first; one that lost to every other goes last.\n3. Relative score: how a player scored against its rooms' average (100% = average).\n4. The organiser decides.\nOnce a player is placed, the rest start again at 1.",
    );
  });

  it('has no Sweep line in a Swiss stored under pointsVersion 6', () => {
    expect(headTitle(withPointsVersion6(playedRounds(swissOf(17, 3), A_BEAT_B)))).toBe(
      "On the same points:\n1. Head to head, when all of them played each other.\n2. Relative score: how a player scored against its rooms' average (100% = average).\n3. The organiser decides.",
    );
  });

  it('has no hover when nothing is played yet', () => {
    expect(headTitle(swissOf(17, 3))).toBeUndefined();
  });
});
