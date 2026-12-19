import { storedBeforeRulesVersion } from '../rule-versions';
import { rosterKeys } from '../roster';
import { scoreKey } from '../scoring';
import type { RoundAssignment, TournamentState } from '../types';
import { swiss } from './swiss-source-fixtures';
import { generated } from './test-fixtures';

/**
 * Swiss and qualification tables of head-to-head rooms played by hand, for the head-to-head tie-break
 * (`ranksHeadToHeadFirst`). Match results 10, 6, 4, 0 with a tie margin of 10: a Win by more than 10, a Tie Win by 10
 * or less, equal scores a Tie (5 each), a bye a Tie Win (6).
 */

/** One room of two: each unit's score. */
export type Meeting = readonly [string, number, string, number];

const MATCH_RESULTS = {
  gameFormat: 'individual-1v1',
  scoring: 'match-results',
  matchResultPoints: '10, 6, 4, 0',
  tieMargin: '10',
  qualAdv: '8',
  nonCountingRounds: '0',
} as const;

/** A generated 1v1 Swiss of `count` with `rounds` rounds, as yet unplayed. */
export function swissOf(count: number, rounds: number): TournamentState {
  return generated(count, { ...MATCH_RESULTS, poolingPhase: 'swiss', swissRoundsOverride: String(rounds) });
}

/** A 1v1 Swiss of `count` with `rounds` rounds feeding the Custom bracket `SWISS_QUAL_GRAPH` (Qual: 1-4 to U, 5-8 to L), as yet unplayed. */
export function swissIntoBracketOf(count: number, rounds: number): TournamentState {
  return swiss(count, { ...MATCH_RESULTS, swissRoundsOverride: String(rounds) });
}

/** A generated 1v1 qualification table of `count` with `rounds` rounds, as yet unplayed. */
export function qualTableOf(count: number, rounds: number): TournamentState {
  return generated(count, {
    ...MATCH_RESULTS,
    poolingPhase: 'qual-table',
    qualRoundsOverride: String(rounds),
  });
}

/**
 * `base` with its first rounds played as given, the last of them in play. Each round seats its meetings first; the
 * units left over, in roster order, take the bye (the last of them, with an odd count) and pair up two by two, the
 * first of each pair winning by its room's number (a Tie Win: 51-50, 52-50 and so on). With the same meetings' units
 * every round, the same units win every filler room.
 */
export function playedRounds(base: TournamentState, rounds: Meeting[][]): TournamentState {
  const names = rosterKeys(base.players);
  const shape = base.rounds[0];
  const state: TournamentState = {
    ...base,
    started: true,
    curRound: rounds.length - 1,
    scores: {},
    byes: base.byes.map(() => []),
    poolingByeCounts: {},
    rounds: base.rounds.map((round, index) =>
      index < rounds.length
        ? { ...round, rooms: shape.rooms, players: shape.players, pairingTBD: false }
        : round,
    ),
    assignments: base.assignments.map(() => []),
  };
  rounds.forEach((meetings, roundIndex) => {
    const seated = new Set(meetings.flatMap(([first, , second]) => [first, second]));
    const rest = names.filter((name) => !seated.has(name));
    const bye = rest.length % 2 === 1 ? rest.pop() : undefined;
    const fillers = Array.from({ length: rest.length / 2 }, (_, index): Meeting => {
      return [rest[2 * index], 51 + index, rest[2 * index + 1], 50];
    });
    const assignments: RoundAssignment[] = [];
    [...meetings, ...fillers].forEach(([first, firstScore, second, secondScore], index) => {
      const room = index + 1;
      assignments.push({ name: first, room, isLucky: false }, { name: second, room, isLucky: false });
      state.scores[scoreKey(roundIndex, room, 0, null, null)] = firstScore;
      state.scores[scoreKey(roundIndex, room, 1, null, null)] = secondScore;
    });
    if (bye) {
      assignments.push({ name: bye, room: null, isLucky: false });
      state.byes[roundIndex] = [bye];
      state.poolingByeCounts[bye] = (state.poolingByeCounts[bye] ?? 0) + 1;
    }
    state.assignments[roundIndex] = assignments;
  });
  return state;
}

/** The state with a 0 for `unit` in its room of the round, answered absent (stored as the app stores the answer: `answerAbsence` takes answers only in the round in play). */
export function absentIn(state: TournamentState, roundIndex: number, unit: string): TournamentState {
  const entries = state.assignments[roundIndex].filter((entry) => entry.room !== null);
  const entry = entries.find((candidate) => candidate.name === unit);
  if (!entry || entry.room === null) throw new Error(`${unit} has no room in round ${roundIndex + 1}`);
  const position = entries.filter((other) => other.room === entry.room).indexOf(entry);
  const key = scoreKey(roundIndex, entry.room, position, null, null);
  return {
    ...state,
    scores: { ...state.scores, [key]: 0 },
    absences: { ...state.absences, [key]: 'absent' },
  };
}

/** The same tournament stored under `pointsVersion` 4: room share alone after points. */
export function withPointsVersion4(state: TournamentState): TournamentState {
  return {
    ...state,
    gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), pointsVersion: 4 },
  };
}

/** The same tournament stored under `pointsVersion` 6: head to head first, with no Sweep. */
export function withPointsVersion6(state: TournamentState): TournamentState {
  return {
    ...state,
    gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), pointsVersion: 6 },
  };
}

/**
 * Round by round, units P1 to P6 (A to F): A beat B, and both end on 10 points, the lowest; B has the higher room
 * share. A: W 60-40 v B, L 1-100 v C, L 1-100 v E (10; share 0.41). B: L 40-60 v A, TW 55-50 v D, TL 50-55 v F (10;
 * 0.93). C 20, D 14, E 20, F 16; the filler winners 18, their losers 12, P17's three byes 18.
 */
export const A_BEAT_B: Meeting[][] = [
  [
    ['P1', 60, 'P2', 40],
    ['P3', 50, 'P4', 50],
    ['P5', 50, 'P6', 50],
  ],
  [
    ['P1', 1, 'P3', 100],
    ['P2', 55, 'P4', 50],
    ['P5', 50, 'P6', 50],
  ],
  [
    ['P1', 1, 'P5', 100],
    ['P2', 50, 'P6', 55],
    ['P3', 50, 'P4', 50],
  ],
];

/**
 * Five rounds in which P1 (Kestrel) beat P2 (Heron), P3 (Osprey) and P4 (Wren) by a Tie Win, Wren lost to all three
 * of them (a Tie Loss each), and Heron and Osprey never met. Each ends on 26 points: Kestrel two Tie Losses besides,
 * Heron and Osprey a Win, a Tie Win and a Loss, Wren a Win and a Tie Loss. P5 and P6 beat Heron and Osprey in the last
 * round (no other unit ends on 26 in a Swiss of 17 or 23). Osprey's room share is a little the higher of the two, Wren's
 * the highest of the four.
 */
export const KESTREL_SWEEPS: Meeting[][] = [
  [
    ['P1', 51, 'P2', 50],
    ['P3', 51, 'P4', 50],
  ],
  [
    ['P1', 51, 'P3', 50],
    ['P2', 51, 'P4', 50],
  ],
  [
    ['P1', 51, 'P4', 50],
    ['P2', 100, 'P5', 1],
    ['P3', 100, 'P6', 1],
  ],
  [
    ['P7', 51, 'P1', 50],
    ['P4', 100, 'P8', 1],
    ['P2', 51, 'P9', 50],
    ['P3', 55, 'P10', 50],
  ],
  [
    ['P11', 51, 'P1', 50],
    ['P12', 51, 'P4', 50],
    ['P5', 100, 'P2', 1],
    ['P6', 100, 'P3', 1],
  ],
];
