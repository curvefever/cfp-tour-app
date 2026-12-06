import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { generateTournament } from '../generation';
import type { TournamentState } from '../types';
import { rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';

/** What the tests of an entry round share: a Custom bracket with no pooling phase, and the graphs they play. */

/** Two rooms of 8 into R1 and the rest into R1C, then the Final. */
export const EVERYONE_GRAPH = `
ROUNDS:
R1 = 2x8
R1C = 3x7
Final = 8 FINAL

ROUTES:
Qual: 1-16->R1, 17-37->R1C
R1.A: 1-3->Final, 4-8->eliminated
R1.B: 1-3->Final, 4-8->eliminated
R1C.A: 1-1->Final, 2-7->eliminated
R1C.B: 1-1->Final, 2-7->eliminated
R1C.C: 1-7->eliminated
`;

/** No Qual line: the graph's first round takes the top of the entry round, as a table's does. */
export const NO_QUAL_LINE_GRAPH = `
ROUNDS:
R1 = 3x8
R2 = 2x6
Final = 6 FINAL

ROUTES:
R1.A: 1-4->R2, 5-8->eliminated
R1.B: 1-4->R2, 5-8->eliminated
R1.C: 1-4->R2, 5-8->eliminated
R2.A: 1-3->Final, 4-6->eliminated
R2.B: 1-3->Final, 4-6->eliminated
`;

export const NONE: Setup = {
  gameFormat: 'ffa-individual',
  scheduleLogic: 'waterfall-bracket',
  poolingPhase: 'none',
};

export function generate(count: number, graph: string, setup: Setup = NONE) {
  const form = createDefaultSetup({ ...setup, waterfallGraph: graph });
  return generateTournament(
    createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
    form,
    testRuntime(),
  );
}

export const started = (count: number, graph: string, setup: Setup = NONE): TournamentState =>
  startedState(generate(count, graph, setup));
