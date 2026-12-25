import { storedBeforeRulesVersion } from '../rule-versions';
import { answerAbsence } from '../absence-answers';
import { generateTournament } from '../generation';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentState } from '../types';
import { indexOf, playToBracketEntry } from './dependency-play-fixtures';
import { scoreRooms } from './fair-cut-fixtures';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { built } from './layered-test-support';
import { retiredUpperLower } from './retired-brackets/retired-upper-lower';

/**
 * Shared by the tests of the fair cut in Custom bracket rounds (`waterfall-fair-cut.ts`): the layered bracket at 31,
 * whose Round 4 - Lower plays 8+7, and the upper and lower bracket at 31 qualifiers with an absentee in Upper.
 */

/** The tournament without the rule-version mark: fixed places in every Custom bracket round. */
export function unmarked(state: TournamentState): TournamentState {
  const { roomSizeCutVersion: _mark, ...gamemodeConfig } = storedBeforeRulesVersion(state.gamemodeConfig);
  return { ...state, gamemodeConfig };
}

/** A stored upper and lower bracket of `count` FFA players, `qualAdv` of them in the bracket, started. */
export function upperLower(count: number, qualAdv: string): TournamentState {
  return { ...retiredUpperLower(count, { qualAdv }), started: true };
}

/** The names seated in a room, in seat order (seat p scored with `scores[room - 1][p]`). */
export function roomNames(state: TournamentState, roundIndex: number, room: number): string[] {
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .map((entry) => entry.name);
}

/** Scores for Round 4 - Lower of the layered 31: room A (8) with a strong or a weak 5th, room B (7) with a strong or a weak 4th. */
export const STRONG_FIFTH = [100, 90, 80, 70, 60, 10, 5, 1];
export const WEAK_FIFTH = [100, 90, 80, 70, 2, 1.5, 1.2, 1];
export const STRONG_FOURTH = [100, 95, 90, 85, 4, 3, 2];
export const WEAK_FOURTH = [100, 95, 90, 5, 4, 3, 2];

/** The layered bracket at 31 as the bracket starts: Round 4 - Lower (8+7, the top 4 of each room to Round 5 - Lower) drawn. */
export function layered31Lower(): {
  entered: TournamentState;
  lower: number;
  next: number;
  roomA: string[];
  roomB: string[];
} {
  const entered = playToBracketEntry(built(31));
  const lower = indexOf(entered, 'Round 4 - Lower');
  return {
    entered,
    lower,
    next: indexOf(entered, 'Round 5 - Lower'),
    roomA: roomNames(entered, lower, 1),
    roomB: roomNames(entered, lower, 2),
  };
}

/** The upper and lower bracket at 31 qualifiers, Round 4 - Upper (2x8) scored with room B's last seat absent: it plays 8+7. */
export function upperWithAbsentee(): { state: TournamentState; upper: number; absentee: string } {
  const entered = playToBracketEntry(upperLower(31, '31'));
  const upper = indexOf(entered, 'Round 4 - Upper');
  const scored = scoreRooms(entered, upper, [
    [100, 90, 80, 70, 60, 50, 40, 30],
    [100, 90, 80, 70, 60, 50, 40, 0],
  ]);
  const state = answerAbsence({ ...scored, curRound: upper }, [`r${upper}-rm2-p7`], 'absent');
  return { state, upper, absentee: roomNames(state, upper, 2)[7] };
}

/** A hand-written round of 8+8+7 whose every room sends places 1-4 to X and the rest to Y. */
export const HAND_GRAPH = `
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

/** No pooling, `count` FFA players, the graph's round R1 in play. */
export function atHandRound(count: number, graph: string): TournamentState {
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
