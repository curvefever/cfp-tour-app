import { readFileSync } from 'node:fs';
import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { scoreKeysForPosition } from '../../src/domain/tournament/scoring';
import type { TournamentState } from '../../src/domain/tournament/types';
import { checkVariants } from './swiss-h2h-checks';
import { freeWinCounts, walkoverThenBye } from './swiss-walkover-bye';
import { answerZeros, markLateBack } from './pooling-absences';
import { systemOf } from './pooling-systems';
import { seededRandom } from './random';
import { startTournament } from './simulate';
import {
  CANDIDATES,
  SCALARS,
  swissTiebreaks,
  type Candidate,
  type Scalar,
  type TiebreakResult,
} from './swiss-tiebreaks';
import { checkRealTournament } from './swiss-tiebreak-real';

/**
 * The checks of the Swiss tie-break candidates (`--check`): a hand-built Swiss whose every value is worked out by hand,
 * then the real tournament's tables and the audit's findings.
 */

type Room = [string, number, string, number];

/**
 * 1v1, 7 registered, Swiss of 3 rounds, one game a round, Match results (Win 3, Tie Win 2, Tie Loss 1, Loss 0, margin
 * 77, a bye and a walkover a Tie Win). P7 is a late arrival, as in the grid: absent in round 1 (P5 wins by walkover),
 * marked back, then plays and stays ranked, so only the room's present count makes P5's round 1 unplayed.
 *   Round 1: P1 300 v P2 100 (W), P3 220 v P4 180 (TW), P5 200 v P7 absent (walkover, 2), P6 bye (2)
 *   Round 2: P1 100 v P3 300 (P3 W), P5 250 v P6 150 (W), P4 160 v P7 240 (P7 W), P2 bye (2)
 *   Round 3: P3 210 v P5 190 (TW), P1 320 v P7 80 (W), P2 300 v P6 100 (W), P4 bye (2)
 * Points: P3 7, P1 6, P5 6, P2 5, P4 3, P7 3, P6 2. Levels: P1 and P5 (never met), P4 and P7 (met in round 2).
 */
const ROUNDS: Array<{ rooms: Room[]; bye: string }> = [
  {
    rooms: [
      ['P1', 300, 'P2', 100],
      ['P3', 220, 'P4', 180],
      ['P5', 200, 'P7', 0],
    ],
    bye: 'P6',
  },
  {
    rooms: [
      ['P1', 100, 'P3', 300],
      ['P5', 250, 'P6', 150],
      ['P4', 160, 'P7', 240],
    ],
    bye: 'P2',
  },
  {
    rooms: [
      ['P3', 210, 'P5', 190],
      ['P1', 320, 'P7', 80],
      ['P2', 300, 'P6', 100],
    ],
    bye: 'P4',
  },
];

/**
 * By hand. Opponent's points per round (an unplayed round, in brackets: the unit's own points), M = 3:
 *   P1 5, 7, 3   P2 6, (5), 2   P3 3, 6, 6   P4 7, 3, (3)   P5 (6), 2, 7   P6 (2), 6, 5   P7 (3), 3, 6
 * RS: the mean of score ÷ room total × 2 over the rounds played in a room. P4 (0.9 + 0.8) / 2, P7 (1.2 + 0.4) / 2.
 * SB: Σ opponent's points × points taken ÷ 3. P3: 3×2/3 + 6×3/3 + 6×2/3 = 12; P5: 6×2/3 + 2×3/3 + 7×1/3 = 25/3;
 *   P7: 3×0 (absent, no points) + 3×3/3 + 6×0 = 3.
 * OMW: match-win shares of the real matches (at least 1/3): P1 6/9, P2 3/6, P3 7/9, P4 1/6 → 1/3, P5 4/6, P6 0 → 1/3,
 *   P7 3/6; averaged over the real opponents: P1 (1/2 + 7/9 + 1/2) / 3 = 16/27, P4 (7/9 + 1/2) / 2 = 23/36.
 * Head to head: P4 and P7 met (P7 took 3, P4 0): the four variants put P7 first, as today's rule does; P1 and P5 never met,
 * so room share orders them under every variant.
 */
const EXPECTED: Record<string, Record<Scalar, number>> = {
  P3: { RS: 3.65 / 3, BH: 15, 'BH-C1': 12, 'BH-M': 6, SB: 12, OMW: 15 / 27 },
  P1: { RS: 3.6 / 3, BH: 15, 'BH-C1': 12, 'BH-M': 5, SB: 8, OMW: 16 / 27 },
  P5: { RS: 2.2 / 2, BH: 15, 'BH-C1': 13, 'BH-M': 6, SB: 25 / 3, OMW: 10 / 18 },
  P2: { RS: 2 / 2, BH: 13, 'BH-C1': 11, 'BH-M': 5, SB: 16 / 3, OMW: 9 / 18 },
  P4: { RS: 1.7 / 2, BH: 13, 'BH-C1': 10, 'BH-M': 3, SB: 13 / 3, OMW: 23 / 36 },
  P7: { RS: 1.6 / 2, BH: 12, 'BH-C1': 9, 'BH-M': 3, SB: 3, OMW: 9 / 18 },
  P6: { RS: 1.25 / 2, BH: 13, 'BH-C1': 11, 'BH-M': 5, SB: 4 / 3, OMW: 7 / 12 },
};

/**
 * On 6, BH leaves P1 and P5 level (15 each), so room share decides: P1 first. On 3, BH-M leaves P4 and P7 level (3
 * each): P4 first by room share; the head-to-head variants put P7 first.
 */
const EXPECTED_ORDERS: Record<Candidate, string> = {
  RS: 'P3 P1 P5 P2 P4 P7 P6',
  BH: 'P3 P1 P5 P2 P4 P7 P6',
  'BH-C1': 'P3 P5 P1 P2 P4 P7 P6',
  'BH-M': 'P3 P5 P1 P2 P4 P7 P6',
  SB: 'P3 P5 P1 P2 P4 P7 P6',
  OMW: 'P3 P1 P5 P2 P4 P7 P6',
  TODAY: 'P3 P1 P5 P2 P7 P4 P6',
  F63: 'P3 P1 P5 P2 P7 P4 P6',
  SWEEP: 'P3 P1 P5 P2 P7 P4 P6',
  PAIR: 'P3 P1 P5 P2 P7 P4 P6',
  'PAIR-UP': 'P3 P1 P5 P2 P7 P4 P6',
};

/** The unplayed rounds, unit:round:points: P5's walkover against P7, who is ranked, P7's absence, and the byes. */
const EXPECTED_UNPLAYED = 'P2:1:2 P4:2:2 P5:0:2 P6:0:2 P7:0:0';

function withRound(state: TournamentState, roundIndex: number): TournamentState {
  const { rooms, bye } = ROUNDS[roundIndex];
  const scores = { ...state.scores };
  rooms.forEach(([first, firstScore, second, secondScore], index) => {
    const room = index + 1;
    scores[scoreKeysForPosition({ roundIndex, room, position: 0 })[0]] = firstScore;
    scores[scoreKeysForPosition({ roundIndex, room, position: 1 })[0]] = secondScore;
  });
  const seats = rooms.flatMap(([first, , second], index) =>
    [first, second].map((name) => ({ name, room: index + 1 })),
  );
  const assignments = [...state.assignments];
  assignments[roundIndex] = [...seats, { name: bye, room: null }];
  const byes = [...state.byes];
  byes[roundIndex] = [bye];
  return { ...state, scores, assignments, byes, curRound: roundIndex };
}

function handBuiltState(): TournamentState {
  const setup = { ...systemOf('1v1', 'swiss-r3-u0').setup, qualAdv: '' };
  const started = startTournament({ kind: '1v1', count: 7 }, setup, seededRandom(1));
  const roundOne = answerZeros(withRound(started, 0), new Set(['P7'])).state;
  const back = markLateBack(roundOne, new Set(['P7']));
  return withRound(withRound(back, 1), 2);
}

function failuresOf(result: TiebreakResult): string[] {
  const failures: string[] = [];
  for (const unit of result.units) {
    for (const candidate of SCALARS) {
      const expected = EXPECTED[unit.name]?.[candidate];
      if (expected === undefined || Math.abs(unit.values[candidate] - expected) > 1e-9) {
        failures.push(`${unit.name} ${candidate}: ${unit.values[candidate]}, by hand ${expected}`);
      }
    }
  }
  for (const candidate of CANDIDATES) {
    const order = result.orders[candidate].join(' ');
    if (order !== EXPECTED_ORDERS[candidate])
      failures.push(`${candidate} order ${order}, by hand ${EXPECTED_ORDERS[candidate]}`);
  }
  const ranked = result.units.map((unit) => unit.name).sort();
  if (ranked.join(' ') !== Object.keys(EXPECTED).sort().join(' '))
    failures.push(`ranked ${ranked.join(' ')}`);
  const unplayed = result.units
    .flatMap((unit) =>
      unit.rounds
        .filter((round) => round.opponent === null)
        .map((round) => `${unit.name}:${round.roundIndex}:${round.points}`),
    )
    .sort()
    .join(' ');
  if (unplayed !== EXPECTED_UNPLAYED)
    failures.push(`unplayed rounds ${unplayed}, by hand ${EXPECTED_UNPLAYED}`);
  return failures;
}

/**
 * The free wins by hand (`swiss-walkover-bye.ts`): P5's walkover in round 1 (P7 absent) and the byes of P6 (round 1), P2
 * (round 2) and P4 (round 3) are one free win each; P7's absence is none. Nobody took a walkover win and then a bye.
 */
function byeFailures(state: TournamentState): string[] {
  const counts = Object.entries(freeWinCounts(state))
    .map(([unit, count]) => `${unit}:${count}`)
    .sort()
    .join(' ');
  const failures =
    counts === 'P2:1 P4:1 P5:1 P6:1' ? [] : [`free wins ${counts}, by hand P2:1 P4:1 P5:1 P6:1`];
  const later = walkoverThenBye(state);
  return later.length ? [...failures, `walkover then bye: ${JSON.stringify(later)}, by hand none`] : failures;
}

export function checkHandBuilt(): void {
  const state = handBuiltState();
  const engine = orderedQualificationTable(state).ordered.map((standing) => standing.name);
  if (engine.join(' ') !== EXPECTED_ORDERS.TODAY) throw new Error(`engine order ${engine.join(' ')}`);
  const failures = [...failuresOf(swissTiebreaks(state)), ...byeFailures(state)];
  if (failures.length) throw new Error(`hand-built check failed:\n  ${failures.join('\n  ')}`);
  console.log('Hand-built check: every value and order as worked out by hand.');
}

export function runChecks(statePath: string): void {
  checkVariants();
  checkHandBuilt();
  checkRealTournament(JSON.parse(readFileSync(statePath, 'utf8')) as unknown);
}
