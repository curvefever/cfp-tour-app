import { ONE_SCORE_PER_TEAM } from '../formats';
import type { TournamentState } from '../types';
import { indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { buildState } from './play-through';
import { scoreKeysForPosition } from '../scoring';

/**
 * The organiser's prod test run 1797073128742 (2v2, One score per team, Swiss of 4, 15 teams, a hand-made Custom bracket),
 * for the tests of the best losers' seeds (`plans/2026-12-12-k2-best-loser-seeds-and-race-boxes.md`). Qual 1-4 play Round 5
 * Upper, Qual 5-12 Round 5 Lower, whose losers are out but for the 2 best 2nd places, which join Round 6 Lower.
 */

export const K2_GRAPH = `ROUNDS:
Round 5 Upper = 2x2 GAMES 2
Round 5 Lower = 4x2 GAMES 2
Round 6 Lower = 4x2 GAMES 2
Semi A = 2 GAMES 4
Round 7 Lower = 2x2 GAMES 2
Round 8 = 2 GAMES 2
Semi B = 2 GAMES 4
Final = 2 FINAL GAMES 4

ROUTES:
Qual: 1-4->Round 5 Upper, 5-12->Round 5 Lower
Round 5 Upper.A: 1->Semi A, 2->Round 6 Lower
Round 5 Upper.B: 1->Semi A, 2->Round 6 Lower
Round 5 Lower.A: 1->Round 6 Lower
Round 5 Lower.B: 1->Round 6 Lower
Round 5 Lower.C: 1->Round 6 Lower
Round 5 Lower.D: 1->Round 6 Lower
Round 5 Lower.BEST: 2 OF 2->Round 6 Lower
Round 6 Lower.A: 1->Round 7 Lower
Round 6 Lower.B: 1->Round 7 Lower
Round 6 Lower.C: 1->Round 7 Lower
Round 6 Lower.D: 1->Round 7 Lower
Semi A: 1->Final, 2->Semi B
Round 7 Lower.A: 1->Round 8
Round 7 Lower.B: 1->Round 8
Round 8: 1->Semi B
Semi B: 1->Final`;

const SETUP = {
  gameFormat: 'team-2v2',
  teamScoringRule: ONE_SCORE_PER_TEAM,
  scheduleLogic: 'waterfall-bracket',
  poolingPhase: 'swiss',
  oddCountStrategy: 'bye',
  swissRoundsOverride: '4',
  nonCountingRounds: '0',
  qualAdv: '16',
  waterfallGraph: K2_GRAPH,
} as const;

/** The tournament with its Swiss played, at the first round of the bracket (Round 5 Upper and Lower drawn). */
export function atBracketEntry(count = 15): TournamentState {
  const generated = buildState({ label: 'k2', count, teams: true, setup: SETUP });
  if (!generated) throw new Error('generation failed');
  let state = generated;
  for (let guard = 0; guard < 12 && !state.rounds[state.curRound].isWaterfall; guard += 1) {
    state = pressed(scoreRound(state, state.curRound));
  }
  return state;
}

/** The units in the order of the Swiss exit: `[0]` is Q1. */
export function exitOrder(state: TournamentState): string[] {
  const exit = state.rounds.find((round) => round.standingsRoutes);
  return (exit?.standingsExitOrder ?? []).map((entry) => entry.name);
}

/** Scores a round (both games alike) by unit name: a unit not named scores 1. */
export function scoreByName(
  state: TournamentState,
  label: string,
  scoresByName: Record<string, number>,
): TournamentState {
  const roundIndex = indexOf(state, label);
  const scores = { ...state.scores };
  const seen = new Map<number, number>();
  for (const entry of state.assignments[roundIndex] ?? []) {
    if (entry.room === null) continue;
    const position = seen.get(entry.room) ?? 0;
    seen.set(entry.room, position + 1);
    for (const key of scoreKeysForPosition({ roundIndex, room: entry.room, position, numGames: 2 })) {
      scores[key] = scoresByName[entry.name] ?? 1;
    }
  }
  return { ...state, scores };
}

/**
 * Round 5 scored as the organiser's run went, by qualification place: Upper room 1 (Q1, Q4) and room 2 (Q2, Q3) are won by
 * Q4 and Q2; Lower rooms A (Q5, Q12), B (Q6, Q11), C (Q7, Q10) and D (Q8, Q9) by Q5, Q11, Q10 and Q8. The losers' scores
 * make Q7 and Q12 the 2nd places that go on: `q7` and `q12` are their scores against the winner's 100 (default 96 and 35:
 * the relative scores .98 and .52); Q6 and Q9 lose by far more.
 */
export function round5Scored(
  state: TournamentState,
  { q7 = 96, q12 = 35, q9 = 20 }: { q7?: number; q12?: number; q9?: number } = {},
): TournamentState {
  const q = exitOrder(state);
  const place = (rank: number) => q[rank - 1];
  const upper = Object.fromEntries([
    [place(4), 100],
    [place(1), 50],
    [place(2), 100],
    [place(3), 50],
  ]);
  const lower = Object.fromEntries([
    [place(5), 100],
    [place(12), q12],
    [place(11), 100],
    [place(6), 10],
    [place(10), 100],
    [place(7), q7],
    [place(8), 100],
    [place(9), q9],
  ]);
  return scoreByName(scoreByName(state, 'Round 5 Upper', upper), 'Round 5 Lower', lower);
}

/** Round 6 Lower as the pairs of qualification places, each pair best place first, the pairs by room. */
export function round6Pairs(state: TournamentState): number[][] {
  const q = exitOrder(state);
  const rooms = new Map<number, number[]>();
  for (const entry of state.assignments[indexOf(state, 'Round 6 Lower')] ?? []) {
    if (entry.room === null) continue;
    rooms.set(entry.room, [...(rooms.get(entry.room) ?? []), q.indexOf(entry.name) + 1]);
  }
  return [...rooms.entries()]
    .sort(([first], [second]) => first - second)
    .map(([, places]) => places.sort((first, second) => first - second));
}
