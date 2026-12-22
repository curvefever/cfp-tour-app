import { describe, expect, it } from 'vitest';
import { fixtureTournaments, loadedState } from '../../../e2e/screens/fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { storedBeforeRulesVersion } from '../../domain/tournament/rule-versions';
import { formatStandingValue } from '../../domain/tournament/scoring';
import { samePoints } from '../../domain/tournament/standing-compare';
import { swapIndividual } from '../../domain/tournament/unit-swaps';
import {
  describeStandings,
  markHundredthsAverages,
  tableRoundIndexes,
  type StandingsDisplayTable,
} from '../../domain/tournament/standings-display';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { standingsDetailLines } from './standings-compact';
import {
  missedRoundOf,
  pointsCell,
  roundCells,
  standingsExplanation,
  standingsHeads,
  tieBreakCell,
} from '../tournament/components/standings-text';

type Entry = StandingsDisplayTable['entries'][number];

function fixtureState(id: string): TournamentState {
  const fixture = fixtureTournaments().find((entry) => entry.id === id);
  if (!fixture) throw new Error(`no fixture ${id}`);
  return loadedState(fixture);
}

function entriesOf(state: TournamentState): Entry[] {
  return (describeStandings(state)?.tables ?? []).flatMap((table) => table.entries);
}

function detailOf(state: TournamentState, entry: Entry): string[] {
  const table = describeStandings(state)?.tables.find((candidate) =>
    candidate.entries.some((other) => other.name === entry.name),
  );
  if (!table) throw new Error('no table');
  const roundIndexes = tableRoundIndexes(state, table);
  const labels = roundIndexes.map((index) => `Round ${state.rounds[index].roundNum}`);
  const display = describeStandings(state);
  if (!display) throw new Error('no standings');
  return standingsDetailLines(
    entry,
    roundIndexes,
    labels,
    false,
    state.rounds,
    standingsHeads(state, display),
  );
}

describe('pointsCell', () => {
  it('reads points per match like any points value (one decimal at most), with the total and the matches played under it', () => {
    expect(pointsCell({ totalFP: 7, matches: 4, averagePoints: 1.75 })).toEqual({
      main: '1.8',
      detail: '7 pts · 4 played',
    });
    expect(pointsCell({ totalFP: 3, matches: 1, averagePoints: 3 })).toEqual({
      main: '3',
      detail: '3 pts · 1 played',
    });
    expect(pointsCell({ totalFP: 3, matches: 2, averagePoints: 1.5 }).main).toBe('1.5');
    expect(pointsCell({ totalFP: 7, matches: 3, averagePoints: 7 / 3 })).toEqual({
      main: '2.3',
      detail: '7 pts · 3 played',
    });
    expect(pointsCell({ totalFP: 1, matches: 1, averagePoints: 1 })).toEqual({
      main: '1',
      detail: '1 pt · 1 played',
    });
  });

  it('reads the total alone where there is no per-match standing, and a dash for a unit with no result', () => {
    expect(pointsCell({ totalFP: 6.5 })).toEqual({ main: '6.5', detail: null });
    expect(pointsCell({ totalFP: null, matches: 0 })).toEqual({ main: '—', detail: null });
  });
});

describe('roundCells: a round without a counted match', () => {
  it('reads Void or Bye with a dash for points, and a dash for a round not played', () => {
    expect(roundCells(undefined, false, undefined, 'void')).toEqual({
      score: 'Void',
      rank: '—',
      points: '—',
    });
    expect(roundCells(undefined, false, undefined, 'bye')).toEqual({ score: 'Bye', rank: '—', points: '—' });
    expect(roundCells(undefined)).toEqual({ score: '—', rank: '—', points: '—' });
  });

  it('keeps ABS with 0 points, and puts the result codes of a match-results round in the rank cell', () => {
    expect(roundCells(undefined, true, undefined, 'void')).toEqual({ score: 'ABS', rank: '—', points: '0' });
    expect(
      roundCells({ roundIndex: 0, score: 1400, rank: 1, points: 4, bye: false, results: ['W', 'TL'] }),
    ).toEqual({ score: '1400', rank: 'W · TL', points: '4' });
  });

  it('missedRoundOf reads the entry marks', () => {
    expect(missedRoundOf({ voidRounds: [2] }, 2)).toBe('void');
    expect(missedRoundOf({ byeRounds: [1] }, 1)).toBe('bye');
    expect(missedRoundOf({ byeRounds: [1] }, 2)).toBeUndefined();
  });
});

describe('a group stage with per-match standings (13 players, byes)', () => {
  const state = fixtureState('groups-1v1-13');

  it('a bye is no match: the unit reads Bye with no points and no played match', () => {
    const bye = entriesOf(state).find((entry) => entry.byeRounds?.includes(0));
    expect(bye).toBeDefined();
    if (!bye) return;
    expect(bye).toMatchObject({ totalFP: null, matches: 0 });
    expect(roundCells(undefined, false, undefined, missedRoundOf(bye, 0))).toMatchObject({
      score: 'Bye',
      points: '—',
    });
    expect(detailOf(state, bye)[0]).toBe('Round 1 · Bye');
  });

  it('a played unit shows points per match with its total and matches under it', () => {
    const played = entriesOf(state).find((entry) => entry.matches === 1);
    expect(played).toBeDefined();
    if (!played) return;
    const cell = pointsCell(played);
    expect(cell.main).toMatch(/^\d(\.\d)?$/);
    expect(cell.detail).toMatch(/^\d(\.\d)? pts? · 1 played$/);
    expect(detailOf(state, played)).toContain(`Pts / match ${cell.main} (${cell.detail})`);
  });

  it('the explanation says how groups are ranked and the new tie-break order', () => {
    const display = describeStandings(state);
    if (!display) throw new Error('no standings');
    const text = standingsExplanation(state, display).join(' ');
    expect(text).toContain('Groups are ranked by points per match (Pts / match). A bye is not a match.');
    expect(text).toContain(
      'A match against a withdrawn opponent is void. A match against an absent opponent is void for the player that turned up, unless it has no other counted match: then it counts as a win. The absent player gets 0 for it.',
    );
    expect(text).toContain('Most points per match ranks first. The top');
    expect(text).toContain(
      "On equal points per match: first your results against each other, then your relative score (how you scored compared with your rooms' average, 100% = average), then the organiser's decision.",
    );
    expect(text).not.toContain('A bye counts as a win');
  });
});

describe('a group stage scored by match results (10 teams 4v4, one match void)', () => {
  const state = fixtureState('groups-4v4-match-results');

  it('a scored round shows the result code of the game in the rank cell, and the points it earned', () => {
    const scored = entriesOf(state).filter((entry) => entry.rounds?.some((round) => round.results));
    expect(scored.length).toBeGreaterThanOrEqual(2);
    for (const entry of scored) {
      const result = entry.rounds?.find((round) => round.results);
      const cells = roundCells(result, false, undefined);
      expect(cells.rank).toMatch(/^(W|TW|TL|L|T)$/);
      expect(detailOf(state, entry)[0]).toMatch(/^Round 1 · \d+ · (W|TW|TL|L|T) · [\d.]+ pts?$/);
    }
  });

  it('the unit whose opponent was removed reads Void', () => {
    const voided = entriesOf(state).find((entry) => entry.voidRounds?.includes(0));
    expect(voided).toBeDefined();
    if (!voided) return;
    expect(voided).toMatchObject({ totalFP: null, matches: 0 });
    expect(detailOf(state, voided)[0]).toBe('Round 1 · Void');
  });

  it('the explanation words the table, the margin and the Best-of-3 mapping from its own settings: each round is scored by its games added up', () => {
    const display = describeStandings(state);
    if (!display) throw new Error('no standings');
    const text = standingsExplanation(state, display).join(' ');
    expect(text).toContain(
      'Each round is scored by the points gap of its games added up: W, a win by more than 100 = 3 · TW, a win by 100 or less = 2 · TL, a loss by 100 or less = 1 · L, a loss by more than 100 = 0 · T, equal totals = 1.5.',
    );
    expect(text).toContain('void for the team that turned up');
    expect(text).not.toContain('Each game is scored');
    expect(text).not.toContain("A round's games add up");
  });

  it('a tournament of pointsVersion 5 keeps the per-game sentence, and says the games add up when a round has several', () => {
    const earlier = {
      ...state,
      gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), pointsVersion: 5 as const },
      rounds: state.rounds.map((round) => (round.isGroupStage ? { ...round, numGames: 2 } : round)),
    };
    const display = describeStandings(earlier);
    if (!display) throw new Error('no standings');
    const text = standingsExplanation(earlier, display).join(' ');
    expect(text).toContain(
      'Each game is scored by the points gap: W, a win by more than 100 = 3 · TW, a win by 100 or less = 2 · TL, a loss by 100 or less = 1 · L, a loss by more than 100 = 0 · T, equal scores = 1.5.',
    );
    expect(text).toContain("A round's games add up.");
  });

  it("the explanation's figures come from the tournament's own margin and points", () => {
    const own = {
      ...state,
      gamemodeConfig: {
        ...state.gamemodeConfig,
        matchResultPoints: [5, 3, 1, 0] as [number, number, number, number],
        tieMargin: 50,
      },
    };
    const display = describeStandings(own);
    if (!display) throw new Error('no standings');
    expect(standingsExplanation(own, display).join(' ')).toContain(
      'W, a win by more than 50 = 5 · TW, a win by 50 or less = 3 · TL, a loss by 50 or less = 1 · L, a loss by more than 50 = 0 · T, equal totals = 2.',
    );
  });

  it('a group round of several summed games under pointsVersion 6 says no more than the round sentence', () => {
    const summed = {
      ...state,
      rounds: state.rounds.map((round) => (round.isGroupStage ? { ...round, numGames: 2 } : round)),
    };
    const display = describeStandings(summed);
    if (!display) throw new Error('no standings');
    const text = standingsExplanation(summed, display).join(' ');
    expect(text).toContain('Each round is scored by the points gap of its games added up');
    expect(text).not.toContain("A round's games add up.");
  });

  it('a Best of 3 group round reads its Best of 3 mapping and does not say its games add up', () => {
    const bestOf3 = {
      ...state,
      rounds: state.rounds.map((round) =>
        round.isGroupStage ? { ...round, bestOf: 3, numGames: 3 } : round,
      ),
    };
    const display = describeStandings(bestOf3);
    if (!display) throw new Error('no standings');
    const text = standingsExplanation(bestOf3, display).join(' ');
    expect(text).toContain('A Best of 3 counts as one match: 2–0 is a win, 2–1 a tie win.');
    expect(text).not.toContain("A round's games add up");
  });

  it('the column heads of a per-match group read Result, Pts / match and Tie-break, with the order in the hover', () => {
    const display = describeStandings(state);
    if (!display) throw new Error('no standings');
    expect(standingsHeads(state, display)).toEqual({
      rank: 'Result',
      points: 'Pts / match',
      tieBreak: 'Tie-break',
      tieBreakTitle:
        "On the same points per match:\n1. Head to head.\n2. Relative score: how a team scored against its rooms' average (100% = average).\n3. The organiser decides.",
    });
    const [played] = entriesOf(state).filter((entry) => entry.matches !== undefined && entry.matches > 0);
    expect(detailOf(state, played).join(' ')).toContain('Pts / match ');
    expect(detailOf(state, played).at(-1)).toContain('Tie-break ');
  });
});

describe('a reserve swapped into a seat that missed a round', () => {
  it('reads ABS for that round, and the opponent, with no other match, reads a counted win', () => {
    const base = buildState({
      label: 'swap-abs',
      count: 13,
      teams: false,
      setup: {
        gameFormat: 'individual-1v1',
        poolingPhase: 'group-stage',
        groupSize: '4',
        qualifiersPerGroup: '2',
        qualAdv: '8',
        oddCountStrategy: 'bye',
      },
    });
    if (!base) throw new Error('generation failed');
    const scored = scoreCurrentRound(base, 0);
    const [first, second] = scored.assignments[0].filter((entry) => entry.room === 1);
    const absent: TournamentState = {
      ...scored,
      scores: { ...scored.scores, 'r0-rm1-p1': 0 },
      absences: { 'r0-rm1-p1': 'absent' },
    };
    const advanced = advanceTournamentRound(absent);
    if (advanced.status !== 'advanced') throw new Error(`stuck: ${advanced.status}`);
    const swapped = swapIndividual(advanced.state, second.name, 'Newbie');
    expect(swapped).not.toBe(advanced.state);
    const entries = entriesOf(swapped);
    const newbie = entries.find((entry) => entry.name === 'Newbie');
    expect(newbie?.absentRounds).toEqual([0]);
    expect(newbie).toMatchObject({ totalFP: 0, matches: 1 });
    if (!newbie) return;
    expect(detailOf(swapped, newbie)[0]).toBe('Round 1 · ABS · 0 pts');
    const opponent = entries.find((entry) => entry.name === first.name);
    expect(opponent?.voidRounds).toBeUndefined();
    expect(opponent?.rounds?.[0]).toMatchObject({ roundIndex: 0, walkover: true });
    if (opponent) expect(detailOf(swapped, opponent)[0]).toMatch(/^Round 1 · W\/O · \d+(\.\d)? pts$/);
  });
});

/** One table per group, a row per unit with these points and matches; no matches is a unit with no result yet. */
function averageTables(...groups: Array<Array<[points: number, matches: number]>>): StandingsDisplayTable[] {
  return groups.map((rows, group) => ({
    key: `group-cutoff-${group}`,
    label: `Group ${group}`,
    cut: null,
    entries: rows.map(([points, matches], row) => ({
      name: `${group}-${row}`,
      rank: row + 1,
      totalFP: matches ? points : null,
      totalScore: 0,
      played: matches,
      roomShare: null,
      matches,
      ...(matches ? { averagePoints: points / matches } : {}),
    })),
  }));
}

/** What each row of those tables reads, group by group. */
function shownAverages(...groups: Array<Array<[points: number, matches: number]>>): string[][] {
  return markHundredthsAverages(averageTables(...groups)).map((table) =>
    table.entries.map((entry) => pointsCell(entry).main),
  );
}

describe('averages that would read the same', () => {
  it('are both shown to two decimals, in one group or in two', () => {
    expect(
      shownAverages([
        [7, 3],
        [9, 4],
      ]),
    ).toEqual([['2.33', '2.25']]);
    expect(shownAverages([[7, 3]], [[9, 4]])).toEqual([['2.33'], ['2.25']]);
  });

  it('keep one decimal where no other average reads the same', () => {
    expect(shownAverages([[7, 3]])).toEqual([['2.3']]);
    expect(
      shownAverages([
        [7, 3],
        [7, 3],
      ]),
    ).toEqual([['2.3', '2.3']]);
    expect(
      shownAverages([
        [3, 2],
        [3, 1],
        [8, 3],
      ]),
    ).toEqual([['1.5', '3', '2.7']]);
  });

  it('read the same for units exactly level', () => {
    expect(
      shownAverages(
        [
          [7, 3],
          [14, 6],
        ],
        [[9, 4]],
      ),
    ).toEqual([['2.33', '2.33'], ['2.25']]);
  });

  it('write a marked whole out to two decimals', () => {
    expect(shownAverages([[3, 1]], [[71, 24]])).toEqual([['3.00'], ['2.96']]);
  });

  it('leave a unit with no result a dash, which marks nobody', () => {
    expect(
      shownAverages([
        [7, 3],
        [0, 0],
      ]),
    ).toEqual([['2.3', '—']]);
  });

  it('name the same two decimals in the tie-break hover', () => {
    const [table] = markHundredthsAverages(averageTables([[7, 3]], [[9, 4]]));
    const alone = { ...table.entries[0], tieBreak: { kind: 'none' as const, level: [], meetings: [] } };
    expect(tieBreakCell(alone, table, fixtureState('groups-1v1-13')).title).toBe(
      'No tie: the only player on 2.33 pts per match.',
    );
  });
});

/** A 1v1 group stage with winners in both seats and wins of both margins, so units end on many different averages. */
function scoreMixed(state: TournamentState): TournamentState {
  const scored = scoreCurrentRound(state, 0);
  const scores = { ...scored.scores };
  for (const key of Object.keys(scores)) {
    const match = /^r(\d+)-rm(\d+)-p(\d+)/.exec(key);
    if (!match || Number(match[1]) !== state.curRound) continue;
    const [round, room, seat] = match.slice(1).map(Number);
    const gap = (room + round) % 3 === 0 ? 200 : 50;
    scores[key] = (room + Math.floor(round / 2)) % 2 === seat ? 1000 + gap : 1000;
  }
  return { ...scored, scores };
}

/** Where the rows of a stage read wrong, and how many of them had to read two decimals. */
function readingOf(entries: Entry[]): { wrong: string[]; marked: number } {
  const rows = entries.flatMap((entry) =>
    entry.averagePoints === undefined
      ? []
      : [{ average: entry.averagePoints, shown: pointsCell(entry).main }],
  );
  const wrong: string[] = [];
  let marked = 0;
  for (const row of rows) {
    const near = rows.some(
      (other) =>
        !samePoints(row.average, other.average) &&
        formatStandingValue(row.average) === formatStandingValue(other.average),
    );
    if (near) marked += 1;
    else if (!/^\d+(\.\d)?$/.test(row.shown)) wrong.push(`${row.average} alone reads ${row.shown}`);
    for (const other of rows) {
      const level = samePoints(row.average, other.average);
      const apart = Math.abs(row.average - other.average) >= 0.01;
      if ((level && row.shown !== other.shown) || (apart && row.shown === other.shown))
        wrong.push(`${row.average} and ${other.average} read ${row.shown} and ${other.shown}`);
    }
  }
  return { wrong, marked };
}

describe('a played 1v1 group stage', () => {
  it.each([31, 37, 43, 53])('reads different averages apart after every round (%i players)', (count) => {
    let state = buildState({
      label: `averages ${count}`,
      count,
      teams: false,
      setup: {
        gameFormat: 'individual-1v1',
        poolingPhase: 'group-stage',
        groupSize: '5',
        qualifiersPerGroup: '2',
        scoring: 'match-results',
        tieMargin: '100',
        oddCountStrategy: 'bye',
      },
    });
    if (!state) throw new Error('generation failed');
    let marked = 0;
    let rounds = 0;
    while (state.rounds[state.curRound].isGroupStage) {
      const scored: TournamentState = scoreMixed(state);
      const reading = readingOf(entriesOf(scored));
      expect(reading.wrong).toEqual([]);
      marked += reading.marked;
      rounds += 1;
      state = pressNextRound(scored);
    }
    expect(rounds).toBeGreaterThan(2);
    expect(marked).toBeGreaterThan(1);
  });
});

describe('a table ranked by totals', () => {
  it.each(['swiss', 'qual-table'] as const)('never reads two decimals (%s, 37 players)', (poolingPhase) => {
    let state = buildState({
      label: `totals ${poolingPhase}`,
      count: 37,
      teams: false,
      setup: { gameFormat: 'individual-1v1', poolingPhase, oddCountStrategy: 'bye' },
    });
    if (!state) throw new Error('generation failed');
    let rounds = 0;
    while (state.rounds[state.curRound].isSwiss || state.rounds[state.curRound].isQual) {
      const scored: TournamentState = scoreCurrentRound(state, 0);
      expect(entriesOf(scored).filter((entry) => entry.averageNeedsHundredths)).toEqual([]);
      rounds += 1;
      state = pressNextRound(scored);
    }
    expect(rounds).toBeGreaterThan(0);
  });
});
