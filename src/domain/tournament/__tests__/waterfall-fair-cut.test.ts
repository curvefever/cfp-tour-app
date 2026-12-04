import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { getAllTies } from '../advancement';
import { routeWaterfallRound } from '../bracket-replay';
import { customFairCutAdvancement, fairCutTieKey } from '../fair-cut';
import { withoutAppWrittenMark } from '../rule-versions';
import { resolveTournamentTie } from '../score-edits';
import { advanceTournamentRound } from '../transitions';
import type { TournamentRound, TournamentState } from '../types';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { customFairCut, oneBoundaryOf } from '../waterfall-fair-cut';
import { isRoundScored } from '../waterfall-steps';
import { generateTournament } from '../generation';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { r1WithAbsentInRoomA } from './absentee-bracket-fixture';
import {
  indexOf,
  playDependency,
  playToBracketEntry,
  pressed,
  scoreRound,
  STRATEGIES,
} from './dependency-play-fixtures';
import { scoreRooms } from './fair-cut-fixtures';
import { built } from './layered-test-support';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { buildQualWaterfall } from './qual-waterfall';
import { generated } from './test-fixtures';

/** A hand-written round of 8+8+7 whose every room sends places 1-4 to X and the rest to Y. */
const HAND_GRAPH = `
ROUNDS:
R1 = 8+8+7
X = 2x6
Y = 6+5
Final = 8 FINAL

ROUTES:
R1.A: 1-4->X, 5-8->Y
R1.B: 1-4->X, 5-8->Y
R1.C: 1-4->X, 5-7->Y
X.A: 1-2->Final, 3-6->eliminated
X.B: 1-2->Final, 3-6->eliminated
Y.A: 1-2->Final, 3-6->eliminated
Y.B: 1-2->Final, 3-5->eliminated
`;

/** A 2x8 round fed by the qualification table's ranks 9 on: 23 registered fit it short, as 8+7. */
const SHORT_GRAPH = `
ROUNDS:
Top = 8
R1 = 2x8
Final = 8 FINAL

ROUTES:
Qual: 1-8->Top, 9-23->R1
Top: 1-4->Final, 5-8->eliminated
R1.A: 1-2->Final, 3-8->eliminated
R1.B: 1-2->Final, 3-8->eliminated
`;

/** No pooling, `count` FFA players, the graph's round R1 in play. */
function atHandRound(count: number, graph: string): TournamentState {
  const result = generateTournament(
    createDefaultTournamentState({
      confirmedCount: count,
      players: Array.from({ length: count }, (_, index) => `P${index + 1}`),
    }),
    createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      poolingPhase: 'none',
      waterfallGraph: graph,
    }),
    createTournamentRuntime(),
  );
  if (result.status !== 'generated') throw new Error('generation failed');
  let state: TournamentState = { ...result.state, started: true };
  while (state.rounds[state.curRound].customLabel !== 'R1') {
    state = pressNextRound(scoreCurrentRound(state, 0));
  }
  return state;
}

const unmarked = (state: TournamentState): TournamentState => {
  const { roomSizeCutVersion: _mark, ...gamemodeConfig } = state.gamemodeConfig;
  return { ...state, gamemodeConfig };
};

const upperLower = (count: number, qualAdv: string): TournamentState => ({
  ...generated(count, { scheduleLogic: 'upper-lower', qualAdv }),
  started: true,
});

/** The names seated in a room, in seat order (seat p scored with `scores[room - 1][p]`). */
function roomNames(state: TournamentState, roundIndex: number, room: number): string[] {
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .map((entry) => entry.name);
}

/** Where each unit of a round goes: destination index (or null) by name. */
function destinations(state: TournamentState, roundIndex: number): Map<string, number | null> {
  const sent = new Map<string, number | null>();
  for (const entry of state.assignments[roundIndex] ?? []) sent.set(entry.name, null);
  for (const [destination, seeds] of routeWaterfallRound(state, roundIndex, state.rounds[roundIndex])) {
    for (const seed of seeds) sent.set(seed.name, destination);
  }
  return sent;
}

function sentTo(state: TournamentState, roundIndex: number, destination: number | null): string[] {
  return [...destinations(state, roundIndex)].filter(([, to]) => to === destination).map(([name]) => name);
}

/** A copy of a round with every room's ranks routed by `routeOf(room, rank)` (both 0-based). */
function rerouted(
  round: TournamentRound,
  routeOf: (room: number, rank: number) => number | 'eliminated',
): TournamentRound {
  return {
    ...round,
    waterfallRoutes: round.rooms.map((size, room) =>
      Array.from({ length: size }, (_, rank) => routeOf(room, rank)),
    ),
  };
}

describe('the structural test (oneBoundaryOf)', () => {
  const layered = built(37);
  const hand = atHandRound(23, HAND_GRAPH);
  const handRound = hand.rounds[indexOf(hand, 'R1')];
  const [x, y] = [indexOf(hand, 'X'), indexOf(hand, 'Y')];

  it('accepts a layered Upper round whose rest goes down a level', () => {
    expect(oneBoundaryOf(layered.rounds[indexOf(layered, 'Round 4 - Upper')])).toEqual({
      keep: 4,
      on: indexOf(layered, 'Semi-Final A'),
      rest: indexOf(layered, 'Round 5 - Lower'),
    });
  });

  it('accepts a layered Lower round whose rest is out', () => {
    expect(oneBoundaryOf(layered.rounds[indexOf(layered, 'Round 4 - Lower')])).toEqual({
      keep: 4,
      on: indexOf(layered, 'Round 5 - Lower'),
      rest: null,
    });
  });

  it('accepts an upper and lower round whose rest goes to a Ranking round', () => {
    const state = upperLower(31, '31');
    expect(oneBoundaryOf(state.rounds[indexOf(state, 'Round 4 - Lower')])).toEqual({
      keep: 4,
      on: indexOf(state, 'Round 5 - Lower'),
      rest: indexOf(state, 'Round 5 - Ranking'),
    });
  });

  it('accepts a hand-written 8+8+7 with 1-4->X, 5-8->Y', () => {
    expect(oneBoundaryOf(handRound)).toEqual({ keep: 4, on: x, rest: y });
  });

  it('refuses a round with a BEST line', () => {
    const best = { ...handRound, waterfallBest: { place: 5, count: 1, destination: x } };
    expect(oneBoundaryOf(best)).toBeNull();
  });

  it('refuses a RANKING round (no place goes to a round)', () => {
    const ranking = { ...rerouted(handRound, () => 'eliminated'), waterfallRanking: true as const };
    expect(oneBoundaryOf(ranking)).toBeNull();
  });

  it('refuses a round of one room', () => {
    expect(oneBoundaryOf(layered.rounds[indexOf(layered, 'Semi-Final A')])).toBeNull();
  });

  it('refuses a round where one room has a k of its own', () => {
    expect(
      oneBoundaryOf(rerouted(handRound, (room, rank) => (rank < (room === 2 ? 3 : 4) ? x : y))),
    ).toBeNull();
  });

  it('refuses a round of three bands', () => {
    expect(
      oneBoundaryOf(rerouted(handRound, (_room, rank) => (rank < 4 ? x : rank < 6 ? y : 'eliminated'))),
    ).toBeNull();
  });
});

describe('the mark', () => {
  it('is written on a new tournament, and survives a hand edit of an upper and lower graph', () => {
    const state = upperLower(32, '');
    expect(state.gamemodeConfig.roomSizeCutVersion).toBe(1);
    expect(withoutAppWrittenMark(state.gamemodeConfig).roomSizeCutVersion).toBe(1);
  });
});

describe('equal rooms change nothing', () => {
  it.each([
    ['the layered bracket at 37', () => built(37)],
    ['the layered bracket at 43', () => built(43)],
    ['the upper and lower bracket at 32', () => upperLower(32, '')],
  ])('%s: every fair-cut round routes as with fixed places', (_label, build) => {
    let compared = 0;
    playDependency(playToBracketEntry(build()), STRATEGIES['all at once'], (state) => {
      state.rounds.forEach((round, index) => {
        if (!customFairCut(state, index) || !isRoundScored(state, index)) return;
        expect(routeWaterfallRound(state, index, round)).toEqual(
          routeWaterfallRound(unmarked(state), index, round),
        );
        compared += 1;
      });
      return state;
    });
    expect(compared).toBeGreaterThan(0);
  });
});

describe('the layered bracket at 31: Round 4 - Lower is 8+7, the top 4 of each to go on', () => {
  const entered = playToBracketEntry(built(31));
  const lower = indexOf(entered, 'Round 4 - Lower');
  const next = indexOf(entered, 'Round 5 - Lower');
  const [roomA, roomB] = [roomNames(entered, lower, 1), roomNames(entered, lower, 2)];
  const STRONG_FIFTH = [100, 90, 80, 70, 60, 10, 5, 1];
  const WEAK_FIFTH = [100, 90, 80, 70, 2, 1.5, 1.2, 1];
  const STRONG_FOURTH = [100, 95, 90, 85, 4, 3, 2];
  const WEAK_FOURTH = [100, 95, 90, 5, 4, 3, 2];

  it.each([
    [
      'the 8’s 5th has the higher share: it takes the ★ spot, the 7’s 4th goes out',
      STRONG_FIFTH,
      WEAK_FOURTH,
      'A',
    ],
    [
      'the 7’s 4th has the higher share: it keeps its spot, the 8’s 5th goes out',
      WEAK_FIFTH,
      STRONG_FOURTH,
      'B',
    ],
  ])('%s', (_label, scoresA, scoresB, spot) => {
    const state = scoreRooms(entered, lower, [scoresA, scoresB]);
    const goingOn = sentTo(state, lower, next);
    expect(goingOn).toHaveLength(8);
    expect(goingOn).toEqual(expect.arrayContaining([...roomA.slice(0, 4), ...roomB.slice(0, 3)]));
    const [star, out] = spot === 'A' ? [roomA[4], roomB[3]] : [roomB[3], roomA[4]];
    expect(goingOn).toContain(star);
    expect(goingOn).not.toContain(out);
    // The one whose share sits lower among the rooms of its size goes out.
    const custom = customFairCut(state, lower);
    if (!custom) throw new Error('expected a fair-cut round');
    const [spare] = customFairCutAdvancement(state, lower, custom).spareCuts;
    expect(spare.out.unit.name).toBe(out);
    const other = spare.contenders.find((contender) => contender.unit.name !== out);
    expect(spare.out.percentile).toBeLessThan(other?.percentile ?? 0);
  });

  it('no mark, no change: the same 8+7 round sends the top 4 of each room', () => {
    const state = unmarked(scoreRooms(entered, lower, [STRONG_FIFTH, WEAK_FOURTH]));
    expect(sentTo(state, lower, next).sort()).toEqual([...roomA.slice(0, 4), ...roomB.slice(0, 4)].sort());
  });
});

describe('the upper and lower bracket at 31: an absentee makes Upper play 8+7', () => {
  const entered = playToBracketEntry(upperLower(31, '31'));
  const upper = indexOf(entered, 'Round 4 - Upper');
  const key = `r${upper}-rm2-p7`;
  const scored = scoreRooms(entered, upper, [
    [100, 90, 80, 70, 60, 50, 40, 30],
    [100, 90, 80, 70, 60, 50, 40, 0],
  ]);
  const state = answerAbsence({ ...scored, curRound: upper }, [key], 'absent');
  const absentee = roomNames(state, upper, 2)[7];

  it('Semi-Final A receives 8, and the rest go to Round 5 - Lower, the absentee with them', () => {
    expect(customFairCut(state, upper)?.target).toBe(8);
    expect(sentTo(state, upper, indexOf(state, 'Semi-Final A'))).toHaveLength(8);
    const rest = sentTo(state, upper, indexOf(state, 'Round 5 - Lower'));
    expect(rest).toHaveLength(8);
    expect(rest).toContain(absentee);
  });
});

describe('absentees', () => {
  it('2x8 with two absentees in one room plays 8+6: Semi A still gets 8, the absentees go to Lower', () => {
    const state = r1WithAbsentInRoomA([6, 7]);
    const r1 = state.curRound;
    const absentees = roomNames(state, r1, 1).slice(6);
    expect(customFairCut(state, r1)?.target).toBe(8);
    const semi = sentTo(state, r1, indexOf(state, 'Semi A'));
    expect(semi).toHaveLength(8);
    for (const absentee of absentees) expect(semi).not.toContain(absentee);
    expect(sentTo(state, r1, indexOf(state, 'Lower'))).toEqual(expect.arrayContaining(absentees));
  });
});

describe('a round fitted short', () => {
  it('a 2x8 round given 15 plays 8+7 and takes the cut by its real sizes', () => {
    const start = buildQualWaterfall(23, SHORT_GRAPH, {}, { columns: true });
    let state = start;
    while (!state.rounds[state.curRound].isWaterfall) state = pressed(scoreRound(state, state.curRound));
    const r1 = indexOf(state, 'R1');
    expect(state.rounds[r1].rooms).toEqual([8, 7]);
    expect(state.rounds[r1].declaredRooms).toEqual([8, 8]);
    const cut = customFairCut(state, r1);
    expect(cut?.target).toBe(4);
    if (!cut) return;
    const played = scoreRound(state, r1);
    expect(customFairCutAdvancement(played, r1, cut).groups.map((group) => group.size)).toEqual([8, 7]);
    expect(sentTo(played, r1, indexOf(played, 'Final'))).toHaveLength(4);
  });
});

describe('a tie card: 8+8+7 with the two rooms of 8 mirrored at the boundary', () => {
  const start = atHandRound(23, HAND_GRAPH);
  const r1 = indexOf(start, 'R1');
  const mirrored = [50, 45, 40, 35, 30, 25, 20, 15];
  const state = scoreRooms(start, r1, [mirrored, mirrored, [100, 99, 98, 4, 3, 2, 1]]);
  const [fifthA, fifthB] = [roomNames(state, r1, 1)[4], roomNames(state, r1, 2)[4]];
  const key = fairCutTieKey(r1, 8);

  it('the room of 7 takes the spare cut, so one 5th of a room of 8 goes on', () => {
    const cut = customFairCut(state, r1);
    if (!cut) throw new Error('expected a fair-cut round');
    expect(customFairCutAdvancement(state, r1, cut).spareCuts[0].out.size).toBe(7);
  });

  it('one card for the two 5ths with one spot, and Next Round is blocked', () => {
    const tie = getAllTies(state, r1)[key];
    expect(tie && 'spots' in tie ? tie.spots : 0).toBe(1);
    expect(tie?.players.map((player) => player.name).sort()).toEqual([fifthA, fifthB].sort());
    expect(advanceTournamentRound(state).status).not.toBe('advanced');
  });

  it("the pick decides: room B's 5th goes to X, room A's to Y", () => {
    const picked = resolveTournamentTie(state, key, fifthB);
    expect(destinations(picked, r1).get(fifthB)).toBe(indexOf(picked, 'X'));
    expect(destinations(picked, r1).get(fifthA)).toBe(indexOf(picked, 'Y'));
    expect(advanceTournamentRound(picked).status).toBe('advanced');
  });

  it('the live edit replays the advanced round to the same line-ups', () => {
    const advanced = pressNextRound(resolveTournamentTie(state, key, fifthB));
    const edited = applyWaterfallGraphEdit(advanced, HAND_GRAPH);
    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    for (const label of ['X', 'Y']) {
      const index = indexOf(advanced, label);
      expect(edited.state.assignments[index]).toEqual(advanced.assignments[index]);
    }
  });
});

describe('dependency play: the cut reads only rounds surely played', () => {
  it('a replay of Round 4 - Lower after Upper is scored later gives the cut the press routed', () => {
    const entered = playToBracketEntry(upperLower(31, '31'));
    const lower = indexOf(entered, 'Round 4 - Lower');
    const upper = indexOf(entered, 'Round 4 - Upper');
    const lowerPressed = pressed(scoreRound(entered, lower));
    expect(isRoundScored(lowerPressed, upper)).toBe(false);
    const routedAtPress = routeWaterfallRound(lowerPressed, lower, lowerPressed.rounds[lower]);
    const later = pressed(scoreRound(lowerPressed, upper));
    expect(routeWaterfallRound(later, lower, later.rounds[lower])).toEqual(routedAtPress);
  });
});

describe('the live edit: the cut reads the round it is given', () => {
  it('a stored round with a room of its own k, edited to one boundary, routes as the state holding the edited round', () => {
    const entered = playToBracketEntry(upperLower(31, '31'));
    const [upper, lower] = [indexOf(entered, 'Round 4 - Upper'), indexOf(entered, 'Round 4 - Lower')];
    const edited = entered.rounds[lower];
    const boundary = oneBoundaryOf(edited);
    if (!boundary) throw new Error('expected a one-boundary round');
    // Room B keeps only 3: the stored round has lines of its own, and the fair cut does not share it.
    const stored = rerouted(edited, (room, rank) =>
      rank < (room === 1 ? 3 : 4) ? boundary.on : (boundary.rest ?? 'eliminated'),
    );
    expect(oneBoundaryOf(stored)).toBeNull();
    // Upper (an earlier index of the same column, not an ancestor) scored: its rooms of 8 sit below Lower A's 5th, so a
    // pool that counted them would rank that 5th higher, and send the 7's 4th out in its place.
    const upperScored = scoreRooms(entered, upper, [
      [100, 99, 98, 97, 96, 95, 94, 93],
      [100, 99, 98, 97, 96, 95, 94, 93],
    ]);
    const scored = scoreRooms(upperScored, lower, [
      [100, 99, 98, 97, 64, 30, 20, 10],
      [100, 95, 90, 21, 20, 15, 10],
    ]);
    const rounds = [...scored.rounds];
    rounds[lower] = stored;
    const holdingStored = { ...scored, rounds };
    expect(routeWaterfallRound(holdingStored, lower, edited)).toEqual(
      routeWaterfallRound(scored, lower, edited),
    );
  });
});
