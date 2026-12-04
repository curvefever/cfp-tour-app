import { readFileSync } from 'node:fs';
import { orderedQualificationTable } from '../../src/domain/tournament/advancement';
import { scoreKeysForPosition } from '../../src/domain/tournament/scoring';
import type { TournamentState } from '../../src/domain/tournament/types';
import { removeRosterUnit } from '../../src/domain/tournament/unit-removal';
import { answerZeros } from './pooling-absences';
import { systemOf } from './pooling-systems';
import { seededRandom } from './random';
import { startTournament } from './simulate';
import { CANDIDATES, swissTiebreaks, type Candidate, type TiebreakResult } from './swiss-tiebreaks';
import { printRealTournament } from './swiss-tiebreak-real';

/**
 * The checks of the Swiss tie-break candidates (`--check`): a hand-built Swiss whose every value is worked out by hand,
 * then the real tournament's tables.
 */

type Room = [string, number, string, number];

/**
 * 1v1, 7 registered, Swiss of 3 rounds, one game a round, Match results (Win 3, Tie Win 2, Tie Loss 1, Loss 0, margin
 * 77, a bye and a walkover a Tie Win). P7 is absent in round 1 (P5 wins by walkover), then removed; P6 has the bye.
 *   Round 1: P1 300 v P2 100 (W), P3 220 v P4 180 (TW), P5 200 v P7 absent (walkover, 2), P6 bye (2)
 *   Round 2: P1 100 v P3 300 (P3 W), P5 250 v P6 150 (W), P4 100 v P2 300 (P2 W)
 *   Round 3: P3 210 v P5 190 (TW), P1 300 v P4 100 (W), P2 180 v P6 220 (P6 TW)
 * Points: P3 7, P1 6, P5 6, P2 4, P6 4, P4 1. Levels: P1 and P5 (never met), P2 and P6 (met in round 3).
 */
const ROUNDS: Array<{ rooms: Room[]; bye?: string }> = [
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
      ['P4', 100, 'P2', 300],
    ],
  },
  {
    rooms: [
      ['P3', 210, 'P5', 190],
      ['P1', 300, 'P4', 100],
      ['P2', 180, 'P6', 220],
    ],
  },
];

/**
 * By hand. Opponent's points per round (an unplayed round: the unit's own points), M = 3:
 *   P1 4, 7, 1   P2 6, 1, 4   P3 1, 6, 6   P4 7, 4, 6   P5 (6), 4, 7   P6 (4), 6, 4
 * RS: the mean of score ÷ room total × 2 over the rounds played in a room.
 * SB: Σ opponent's points × points taken ÷ 3. P3: 1×2/3 + 6×3/3 + 6×2/3 = 32/3; P5: 6×2/3 + 4 + 7×1/3 = 31/3.
 * OMW: match-win shares of the real matches (at least 1/3): P1 6/9, P2 4/9, P3 7/9, P4 1/9 → 1/3, P5 4/6, P6 2/6;
 *   averaged over the real opponents: P1 (4/9 + 7/9 + 3/9) / 3 = 14/27, P5 (3/9 + 7/9) / 2 = 10/18.
 * H2H: P2 and P6 met (P6 took 2, P2 1); P1 and P5 never met, so head to head does nothing there.
 */
const EXPECTED: Record<string, Record<Candidate, number>> = {
  P3: { RS: 3.65 / 3, BH: 13, 'BH-C1': 12, 'BH-M': 6, SB: 32 / 3, OMW: 15 / 27, H2H: 0 },
  P1: { RS: 3.5 / 3, BH: 12, 'BH-C1': 11, 'BH-M': 4, SB: 5, OMW: 14 / 27, H2H: 0 },
  P5: { RS: 2.2 / 2, BH: 17, 'BH-C1': 13, 'BH-M': 6, SB: 31 / 3, OMW: 10 / 18, H2H: 0 },
  P2: { RS: 2.9 / 3, BH: 11, 'BH-C1': 10, 'BH-M': 4, SB: 7 / 3, OMW: 12 / 27, H2H: 1 },
  P6: { RS: 1.85 / 2, BH: 14, 'BH-C1': 10, 'BH-M': 4, SB: 16 / 3, OMW: 10 / 18, H2H: 2 },
  P4: { RS: 1.9 / 3, BH: 17, 'BH-C1': 13, 'BH-M': 6, SB: 7 / 3, OMW: 17 / 27, H2H: 0 },
};

/** BH-C1 and BH-M leave P2 and P6 level (10 and 4 each), so room share decides: P2 first. */
const EXPECTED_ORDERS: Record<Candidate, string> = {
  RS: 'P3 P1 P5 P2 P6 P4',
  BH: 'P3 P5 P1 P6 P2 P4',
  'BH-C1': 'P3 P5 P1 P2 P6 P4',
  'BH-M': 'P3 P5 P1 P2 P6 P4',
  SB: 'P3 P5 P1 P6 P2 P4',
  OMW: 'P3 P5 P1 P6 P2 P4',
  H2H: 'P3 P1 P5 P6 P2 P4',
};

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
  assignments[roundIndex] = bye ? [...seats, { name: bye, room: null }] : seats;
  const byes = [...state.byes];
  byes[roundIndex] = bye ? [bye] : [];
  return { ...state, scores, assignments, byes, curRound: roundIndex };
}

function handBuiltState(): TournamentState {
  const setup = { ...systemOf('1v1', 'swiss-r3-u0').setup, qualAdv: '' };
  const started = startTournament({ kind: '1v1', count: 7 }, setup, seededRandom(1));
  const roundOne = answerZeros(withRound(started, 0), new Set(['P7'])).state;
  return removeRosterUnit(withRound(withRound(roundOne, 1), 2), 'P7');
}

function failuresOf(result: TiebreakResult): string[] {
  const failures: string[] = [];
  for (const unit of result.units) {
    for (const candidate of CANDIDATES) {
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
  const unplayed = result.units.flatMap((unit) =>
    unit.rounds
      .filter((round) => round.opponent === null)
      .map((round) => `${unit.name}:${round.roundIndex}:${round.points}`),
  );
  if (unplayed.join(' ') !== 'P5:0:2 P6:0:2')
    failures.push(`unplayed rounds ${unplayed.join(' ')}, by hand P5:0:2 P6:0:2`);
  return failures;
}

function checkHandBuilt(): void {
  const state = handBuiltState();
  const engine = orderedQualificationTable(state).ordered.map((standing) => standing.name);
  if (engine.join(' ') !== EXPECTED_ORDERS.RS) throw new Error(`engine order ${engine.join(' ')}`);
  const failures = failuresOf(swissTiebreaks(state));
  if (failures.length) throw new Error(`hand-built check failed:\n  ${failures.join('\n  ')}`);
  console.log('Hand-built check: every value and order as worked out by hand.');
}

export function runChecks(statePath: string): void {
  checkHandBuilt();
  printRealTournament(JSON.parse(readFileSync(statePath, 'utf8')) as unknown);
}
