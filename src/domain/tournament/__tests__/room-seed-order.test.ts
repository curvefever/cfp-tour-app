import { describe, expect, it } from 'vitest';
import {
  computeGroupStandings,
  computeQualificationStandings,
  getAllTies,
  orderedGroupExit,
  orderedQualificationTable,
  rankStandings,
} from '../advancement';
import { resolveTournamentTie } from '../score-edits';
import { roomRows } from '../room-rows';
import { seedOrder } from '../room-seed-order';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import { pressNextRound } from './play-through';
import { teamSizeOf } from './spread-play';
import { buildRound } from './test-fixtures';
import { atSwissExit, exitOrder, favouritesWin, indexOfLabel, roomNames } from './seed-lines-fixtures';
import { createDefaultTournamentState } from '../state-defaults';
import { generated } from './test-fixtures';

/** The names of a room as seated. */
const seats = (state: TournamentState, roundIndex: number, room: number): string[] =>
  (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map((entry) => entry.name);

/** The names of a room as its rows list them. */
const rows = (state: TournamentState, roundIndex: number, room: number): string[] =>
  roomRows(state, roundIndex, room).rows.map((row) => row.name);

const roomNumbers = (state: TournamentState, roundIndex: number): number[] =>
  state.rounds[roundIndex].rooms.map((_, index) => index + 1);

/** `names` sorted by `keyOf` (lower first, compared entry by entry), level units in the order given. */
function stableBy(names: readonly string[], keyOf: (name: string) => readonly number[]): string[] {
  const compare = (first: readonly number[], second: readonly number[]) =>
    first.map((value, index) => value - second[index]).find((difference) => difference !== 0) ?? 0;
  return names
    .map((name, seat) => ({ name, seat, key: keyOf(name) }))
    .sort((first, second) => compare(first.key, second.key) || first.seat - second.seat)
    .map(({ name }) => name);
}

/** Scores every room of a round: `scoreOf(name, seat)` is the unit's score, written to every key of its seat. */
function scoreBy(
  state: TournamentState,
  roundIndex: number,
  scoreOf: (name: string, seat: number) => number,
): TournamentState {
  const round = state.rounds[roundIndex];
  const teamSize = teamSizeOf(state) || undefined;
  const scores = { ...state.scores };
  for (const room of roomNumbers(state, roundIndex)) {
    for (const [position, name] of seats(state, roundIndex, room).entries()) {
      const keys = scoreKeysForPosition({
        roundIndex,
        room,
        position,
        numGames: round.numGames ?? 1,
        teamSize,
      });
      for (const key of keys) scores[key] = scoreOf(name, position);
    }
  }
  return { ...state, scores };
}

/** A distinct score per unit and round, from a hash of both: the table has no level units. */
const hashScore =
  (roundIndex: number) =>
  (name: string): number =>
    [...`${roundIndex}:${name}`].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) % 9973, 7) + 1;

/** The same score for the same seat in every room: the units of the same seat in rooms of one size are level. */
const seatScore = (_name: string, seat: number): number => 100 - 10 * seat;

/** Scores the round in play (by `scoreOf`, else by hash) and presses Next Round, `count` times. */
function play(
  start: TournamentState,
  count: number,
  scoreOf?: (name: string, seat: number) => number,
): TournamentState {
  let state = start;
  for (let step = 0; step < count; step += 1) {
    state = pressNextRound(scoreBy(state, state.curRound, scoreOf ?? hashScore(state.curRound)));
  }
  return state;
}

/** The place of every unit in a ranked table (level units share it). */
const placesIn = (table: ReturnType<typeof rankStandings>): Map<string, number> =>
  new Map(table.map((entry) => [entry.name, entry.rank ?? Number.POSITIVE_INFINITY]));

const QUAL_37 = (): TournamentState => ({ ...generated(37), started: true });

describe('seedOrder: a qualification round lists its rooms by the table going in (37 units, rooms 8, 8, 7, 7, 7)', () => {
  const beforeDraw = scoreBy(play(QUAL_37(), 1), 1, hashScore(1));
  const state = pressNextRound(beforeDraw);
  const table = placesIn(rankStandings(computeQualificationStandings(beforeDraw)));

  it('every room of round 3 follows the table after rounds 1 and 2, not the seats', () => {
    expect(state.rounds[2].rooms).toEqual([8, 8, 7, 7, 7]);
    for (const room of roomNumbers(state, 2)) {
      const seated = seats(state, 2, room);
      expect(rows(state, 2, room)).toEqual(stableBy(seated, (name) => [table.get(name) ?? 0]));
    }
    expect(
      roomNumbers(state, 2).some((room) => rows(state, 2, room).join() !== seats(state, 2, room).join()),
    ).toBe(true);
  });

  it('units level in the table and in their last room keep their seat order', () => {
    const level = scoreBy(play(QUAL_37(), 1, seatScore), 1, seatScore);
    const drawn = pressNextRound(level);
    const ranks = placesIn(rankStandings(computeQualificationStandings(level)));
    const room = roomNumbers(drawn, 2).find((candidate) => {
      const ranked = seats(drawn, 2, candidate).map((name) => ranks.get(name));
      return new Set(ranked).size < ranked.length;
    });
    expect(room).toBeDefined();
    const seated = seats(drawn, 2, room ?? 1);
    const sameSeatLastRound = (name: string) => [
      ranks.get(name) ?? 0,
      seats(drawn, 1, roomOf(drawn, 1, name)).indexOf(name),
      roomSizeOf(drawn, 1, name),
    ];
    expect(rows(drawn, 2, room ?? 1)).toEqual(stableBy(seated, sameSeatLastRound));
  });
});

const roomOf = (state: TournamentState, roundIndex: number, name: string): number =>
  state.assignments[roundIndex].find((entry) => entry.name === name)?.room ?? 0;
const roomSizeOf = (state: TournamentState, roundIndex: number, name: string): number =>
  -seats(state, roundIndex, roomOf(state, roundIndex, name)).length;

describe('seedOrder: partial scores', () => {
  const state = pressNextRound(scoreBy(play(QUAL_37(), 1), 1, hashScore(1)));
  const seeded = rows(state, 2, 1);
  const half = seeded.slice(0, 4);

  it('a room with half its scores in keeps its seed order: the rows do not move', () => {
    const partly = scoreBy(state, 2, (name, seat) => (half.includes(name) ? 50 + seat : Number.NaN));
    const scores = Object.fromEntries(
      Object.entries(partly.scores).filter(([, value]) => !Number.isNaN(value)),
    );
    const typed = { ...partly, scores };
    expect(roomRows(typed, 2, 1).complete).toBe(false);
    expect(rows(typed, 2, 1)).toEqual(seeded);
  });

  it('with every score in, the rows are by result', () => {
    const scored = scoreBy(state, 2, (_name, seat) => seat);
    expect(rows(scored, 2, 1)).toEqual([...seats(scored, 2, 1)].reverse());
  });
});

describe('StandingsOptions.beforeRound', () => {
  it('the qualification table before round 2 counts round 1 only; without it the table is the whole one', () => {
    const state = scoreBy(play(QUAL_37(), 1), 1, hashScore(1));
    const roundOneOnly = {
      ...state,
      scores: Object.fromEntries(Object.entries(state.scores).filter(([key]) => key.startsWith('r0-'))),
    };
    expect(computeQualificationStandings(state, { beforeRound: 1 })).toEqual(
      computeQualificationStandings(roundOneOnly),
    );
    expect(computeQualificationStandings(state, { beforeRound: 1 })).not.toEqual(
      computeQualificationStandings(state),
    );
    expect(computeQualificationStandings(state, {})).toEqual(computeQualificationStandings(state));
  });

  it('a group table before round 2 counts round 1 only', () => {
    const state = scoreBy(play(GROUPS_20(), 1, undefined), 1, hashScore(1));
    const roundOneOnly = {
      ...state,
      scores: Object.fromEntries(Object.entries(state.scores).filter(([key]) => key.startsWith('r0-'))),
    };
    expect(computeGroupStandings(state, { beforeRound: 1 })).toEqual(computeGroupStandings(roundOneOnly));
    expect(computeGroupStandings(state, { beforeRound: 1 })).not.toEqual(computeGroupStandings(state));
  });
});

const GROUPS_20 = (): TournamentState => ({
  ...generated(20, { gameFormat: 'team-2v2', poolingPhase: 'group-stage', oddCountStrategy: 'bye' }),
  started: true,
});

describe('seedOrder: a Swiss (31 units, head to head)', () => {
  const start = (): TournamentState => ({
    ...generated(31, { gameFormat: 'individual-1v1', poolingPhase: 'swiss', oddCountStrategy: 'bye' }),
    started: true,
  });

  it('round 1 keeps its seat order: nothing tells the units apart', () => {
    const state = start();
    for (const room of roomNumbers(state, 0)) expect(rows(state, 0, room)).toEqual(seats(state, 0, room));
  });

  it('round 3 lists each pair higher standing first, as the pairing already seats it; the bye has no room', () => {
    const state = play(start(), 2);
    expect(state.curRound).toBe(2);
    const table = placesIn(rankStandings(computeQualificationStandings(state, { beforeRound: 2 })));
    for (const room of roomNumbers(state, 2)) {
      const seated = seats(state, 2, room);
      expect(rows(state, 2, room)).toEqual(seated);
      expect(table.get(seated[0]) ?? 0).toBeLessThanOrEqual(table.get(seated[1]) ?? 0);
    }
    const [bye] = state.byes[2] ?? [];
    expect(bye).toBeDefined();
    expect(roomNumbers(state, 2).flatMap((room) => rows(state, 2, room))).not.toContain(bye);
  });
});

describe('seedOrder: a group stage (20 teams in 2v2, groups of 4)', () => {
  it('round 1 keeps its seat order', () => {
    const state = GROUPS_20();
    for (const room of roomNumbers(state, 0)) expect(rows(state, 0, room)).toEqual(seats(state, 0, room));
  });

  it('round 3 lists first the unit higher in its group table after rounds 1 and 2, whatever the circle method seats', () => {
    const beforeDraw = scoreBy(play(GROUPS_20(), 1), 1, hashScore(1));
    const state = pressNextRound(beforeDraw);
    const tables = computeGroupStandings(beforeDraw);
    const places = new Map(Object.values(tables).flatMap((table) => [...placesIn(rankStandings(table))]));
    let reordered = 0;
    for (const room of roomNumbers(state, 2)) {
      const seated = seats(state, 2, room);
      if (seated.length < 2) continue;
      const expected = stableBy(seated, (name) => [places.get(name) ?? 0]);
      expect(rows(state, 2, room)).toEqual(expected);
      if (expected.join() !== seated.join()) reordered += 1;
    }
    expect(reordered).toBeGreaterThan(0);
  });
});

describe('seedOrder: the first bracket round after a pooling exit', () => {
  it('after a 43-unit qualification table: rows in exit order, a unit picked at a cut-off tie above its level partner', () => {
    let state = play({ ...generated(43), started: true }, 2, seatScore);
    const lastQual = state.curRound;
    state = scoreBy(state, lastQual, seatScore);
    const tie = getAllTies(state, lastQual)['qual-cutoff'];
    expect(tie).toBeDefined();
    const natural = tie.players.map((entry) => entry.name);
    for (const name of [...natural].reverse().slice(0, -1))
      state = resolveTournamentTie(state, 'qual-cutoff', name);
    const exit = orderedQualificationTable(state).ordered.map((entry) => entry.name);
    const picked = natural[natural.length - 1];
    expect(exit.indexOf(picked)).toBeLessThan(exit.indexOf(natural[0]));
    state = pressNextRound(state);
    const bracket = lastQual + 1;
    expect(state.curRound).toBe(bracket);
    for (const room of roomNumbers(state, bracket)) {
      expect(rows(state, bracket, room)).toEqual(
        stableBy(seats(state, bracket, room), (name) => [exit.indexOf(name)]),
      );
    }
    const both = [natural[0], picked].filter((name) => exit.indexOf(name) < 16);
    const handSeated = withRoom(state, bracket, 1, both);
    expect(rows(handSeated, bracket, 1)).toEqual(stableBy(both, (name) => [exit.indexOf(name)]));
  });

  it('after a group stage: rows in the group exit order', () => {
    const beforeExit = scoreBy(play(GROUPS_20(), 2), 2, hashScore(2));
    const exit = orderedGroupExit(beforeExit, computeGroupStandings(beforeExit)).map((entry) => entry.name);
    const state = pressNextRound(beforeExit);
    expect(state.curRound).toBe(3);
    for (const room of roomNumbers(state, 3)) {
      expect(rows(state, 3, room)).toEqual(stableBy(seats(state, 3, room), (name) => [exit.indexOf(name)]));
    }
  });
});

/** The state with room `room` of a round seated by hand with `names` (display only: nothing else reads it here). */
function withRoom(
  state: TournamentState,
  roundIndex: number,
  room: number,
  names: string[],
): TournamentState {
  const others = state.assignments[roundIndex].filter(
    (entry) => entry.room !== room && !names.includes(entry.name),
  );
  const assignments = [...state.assignments];
  assignments[roundIndex] = [...names.map((name) => ({ name, room, isLucky: false })), ...others];
  return { ...state, assignments };
}

describe('seedOrder: no pooling phase (53 units)', () => {
  const start = (): TournamentState => ({ ...generated(53, { poolingPhase: 'none' }), started: true });

  it('the second elimination round lists room winners above runners-up, each place by relative share', () => {
    const state = play(start(), 3);
    expect(state.curRound).toBe(3);
    const lastResult = (name: string): number[] => {
      const roommates = seats(state, 2, roomOf(state, 2, name));
      const score = hashScore(2);
      const mean = roommates.reduce((total, mate) => total + score(mate), 0) / roommates.length;
      const place = roommates.filter((mate) => score(mate) > score(name)).length;
      return [place, -score(name) / mean];
    };
    for (const room of roomNumbers(state, 3)) {
      expect(rows(state, 3, room)).toEqual(stableBy(seats(state, 3, room), lastResult));
    }
  });

  it('two winners of their last rooms are listed by relative share, the higher first whatever their seats', () => {
    const state = play(start(), 3);
    const score = hashScore(2);
    const shareOf = (name: string): number => {
      const roommates = seats(state, 2, roomOf(state, 2, name));
      return score(name) / (roommates.reduce((total, mate) => total + score(mate), 0) / roommates.length);
    };
    const winners = roomNumbers(state, 2)
      .map((room) => seats(state, 2, room).reduce((best, name) => (score(name) > score(best) ? name : best)))
      .sort((first, second) => shareOf(first) - shareOf(second));
    const lower = winners[0];
    const higher = winners[winners.length - 1];
    expect(shareOf(lower)).toBeLessThan(shareOf(higher));
    expect(rows(withRoom(state, 3, 1, [lower, higher]), 3, 1)).toEqual([higher, lower]);
  });

  it('a bye counts as a win and a late joiner sits in the middle tier', () => {
    let state = play(start(), 2);
    const roomB = seats(state, 1, 2);
    const bye = seats(state, 1, 1)[0];
    const assignments = [...state.assignments];
    assignments[1] = assignments[1].filter((entry) => entry.name !== bye);
    state = {
      ...state,
      assignments,
      byes: { ...state.byes, 1: [bye] },
      players: [...(state.players as string[]), 'JOIN'],
    };
    state = scoreBy(state, 1, seatScore);
    const [, runnerUp, , , , , , last] = roomB;
    const shown = withRoom(state, 2, 1, [last, 'JOIN', runnerUp, bye]);
    expect(seedOrder(shown, 2, [last, 'JOIN', runnerUp, bye])).toEqual([bye, runnerUp, 'JOIN', last]);
  });
});

describe('seedOrder: a Custom bracket with seeds (the 13-team example)', () => {
  it('in the Quarter-finals Q1 is above the winner of the room of Q8 and Q9, and every room is by seed', () => {
    let state = pressNextRound(atSwissExit());
    const qual = exitOrder(state);
    const lowerRoom = [1, 2].find((room) => roomNames(state, 'R6', room).includes(qual[7])) ?? 1;
    state = pressNextRound(favouritesWin(state, 'R6', [qual[8]]));
    const quarters = indexOfLabel(state, 'QF');
    expect(roomNames(state, 'R6', lowerRoom)).toContain(qual[8]);
    const withQ1 =
      roomNumbers(state, quarters).find((room) => roomNames(state, 'QF', room).includes(qual[0])) ?? 1;
    expect(rows(state, quarters, withQ1)).toEqual([qual[0], qual[8]]);
    const seedOf = (name: string) => [
      state.assignments[quarters].find((entry) => entry.name === name)?.seed ?? 99,
    ];
    for (const room of roomNumbers(state, quarters)) {
      expect(rows(state, quarters, room)).toEqual(stableBy(roomNames(state, 'QF', room), seedOf));
    }
  });
});

describe('seedOrder: double elimination, the bracket side', () => {
  const race = (): TournamentState => ({
    ...generated(16, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'none',
      scheduleLogic: 'double-elimination',
      oddCountStrategy: 'bye',
    }),
    started: true,
  });
  const lastRoundOf = (state: TournamentState, roundIndex: number, name: string): number =>
    [...Array(roundIndex).keys()].reverse().find((index) => roomOf(state, index, name) > 0) ?? -1;

  it('the Grand Final lists the winners-bracket champion first, though the losers-bracket champion had the higher share', () => {
    let state = race();
    while (
      state.rounds[state.curRound].bracket !== 'winners' ||
      state.rounds[state.curRound + 1]?.bracket !== 'losers' ||
      !state.rounds[state.curRound + 2]?.isFinal
    ) {
      state = play(state, 1);
    }
    state = pressNextRound(scoreBy(state, state.curRound, (_name, seat) => (seat === 0 ? 51 : 49)));
    const losersFinal = state.curRound;
    state = pressNextRound(scoreBy(state, losersFinal, (_name, seat) => (seat === 0 ? 100 : 1)));
    const grandFinal = state.curRound;
    expect(state.rounds[grandFinal].bracket).toBe('grand-final');
    const winnersChampion = seats(state, losersFinal - 1, 1)[0];
    const losersChampion = seats(state, losersFinal, 1)[0];
    const finalists = state.assignments[grandFinal].map((entry) => entry.name);
    expect(new Set(finalists)).toEqual(new Set([winnersChampion, losersChampion]));
    expect(seedOrder(state, grandFinal, finalists)).toEqual([winnersChampion, losersChampion]);
    expect(seedOrder(state, grandFinal, [losersChampion, winnersChampion])).toEqual([
      winnersChampion,
      losersChampion,
    ]);
  });

  it('a losers-bracket round with winners-bracket drops is ordered by the last result only', () => {
    let state = race();
    const sidesIn = (round: number, room: number) =>
      seats(state, round, room).map((name) => state.rounds[lastRoundOf(state, round, name)].bracket);
    const mixedRooms = (round: number) =>
      roomNumbers(state, round).filter((room) => new Set(sidesIn(round, room)).size > 1);
    while (state.rounds[state.curRound].bracket !== 'losers' || mixedRooms(state.curRound).length === 0) {
      state = play(state, 1);
    }
    const round = state.curRound;
    for (const room of mixedRooms(round)) {
      const survivor = seats(state, round, room)[sidesIn(round, room).indexOf('losers')];
      expect(rows(state, round, room)[0]).toBe(survivor);
    }
  });

  it('the shared Final (31 units) lists its winners-bracket arrivals above its losers-bracket arrivals', () => {
    let state: TournamentState = {
      ...generated(31, { poolingPhase: 'none', scheduleLogic: 'double-elimination-shared-final' }),
      started: true,
    };
    while (!state.rounds[state.curRound].isFinal) state = play(state, 1);
    const final = state.curRound;
    const finalists = state.assignments[final].map((entry) => entry.name);
    const sideOf = (name: string) => state.rounds[lastRoundOf(state, final, name)].bracket;
    const ordered = seedOrder(state, final, finalists);
    const sides = ordered.map(sideOf);
    expect(sides).toContain('winners');
    expect(sides).toContain('losers');
    expect(sides.slice(0, sides.lastIndexOf('winners') + 1).every((side) => side === 'winners')).toBe(true);
  });
});

describe('StandingsOptions.beforeRound: the absent-opponent wins of a group stage', () => {
  /** Group A of A, B and C, head to head: A's opponent is absent in both rounds (B in round 1, C in round 2). */
  const state = createDefaultTournamentState({
    gameFormat: 'individual-1v1',
    started: true,
    curRound: 1,
    groups: [{ label: 'A', members: ['A', 'B', 'C'] }],
    gamemodeConfig: {
      roomSize: { min: 2, max: 2, ideal: 2 },
      pointsVersion: 2,
      absenceVersion: 1,
      groupAverageVersion: 2,
    },
    rounds: [
      ['A', 'B'],
      ['A', 'C'],
    ].map((pair, index) =>
      buildRound({
        roundNum: index + 1,
        isGroupStage: true,
        rooms: [2],
        roomGroups: ['A'],
        players: 2,
        matches: [{ group: 'A', pair: [pair[0], pair[1]] }],
      }),
    ),
    assignments: [
      [
        { name: 'A', room: 1, isLucky: false },
        { name: 'B', room: 1, isLucky: false },
      ],
      [
        { name: 'A', room: 1, isLucky: false },
        { name: 'C', room: 1, isLucky: false },
      ],
    ],
    scores: { 'r0-rm1-p0': 300, 'r0-rm1-p1': 0, 'r1-rm1-p0': 300, 'r1-rm1-p1': 0 },
    absences: { 'r0-rm1-p1': 'absent', 'r1-rm1-p1': 'absent' },
  });
  const matchesOfA = (table: ReturnType<typeof computeGroupStandings>) =>
    table.A.find((entry) => entry.name === 'A')?.matches;

  it('the table before round 2 takes the win of round 1 only; the whole table takes both', () => {
    expect(matchesOfA(computeGroupStandings(state))).toBe(2);
    expect(matchesOfA(computeGroupStandings(state, { beforeRound: 1 }))).toBe(1);
  });
});
