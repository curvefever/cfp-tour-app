import { storedBeforeRulesVersion } from '../rule-versions';
import { ONE_SCORE_PER_TEAM } from '../formats';
import type { TournamentState } from '../types';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { buildState } from './play-through';

/**
 * The organiser's own Custom bracket, from the stored run 1796907604309 (2v2, One score per team, Swiss of 4, 20 teams):
 * Semi A is set to column 4, after Round 7 Lower's column. For the tests of `COLUMN` in dependency play.
 */

export const ORGANISER_GRAPH = `ROUNDS:
Round 5 Upper = 4x2 GAMES 2
Round 5 Lower = 4x2 GAMES 2
Quarter = 2x2 GAMES 4
Round 6 Lower = 4x2 GAMES 2
Semi A = 2 GAMES 4 COLUMN 4
Round 7 Lower = 2x2 GAMES 2
Round 8 = 2x2 GAMES 2
Round 9 = 2 GAMES 2
Semi B = 2 GAMES 4
Final = 2 FINAL GAMES 4

ROUTES:
Qual: 1-8->Round 5 Upper, 9-16->Round 5 Lower
Round 5 Upper.A: 1->Quarter, 2->Round 6 Lower
Round 5 Upper.B: 1->Quarter, 2->Round 6 Lower
Round 5 Upper.C: 1->Quarter, 2->Round 6 Lower
Round 5 Upper.D: 1->Quarter, 2->Round 6 Lower
Round 5 Lower.A: 1->Round 6 Lower
Round 5 Lower.B: 1->Round 6 Lower
Round 5 Lower.C: 1->Round 6 Lower
Round 5 Lower.D: 1->Round 6 Lower
Quarter.A: 1->Semi A, 2->Round 8
Quarter.B: 1->Semi A, 2->Round 8
Round 6 Lower.A: 1->Round 7 Lower
Round 6 Lower.B: 1->Round 7 Lower
Round 6 Lower.C: 1->Round 7 Lower
Round 6 Lower.D: 1->Round 7 Lower
Semi A: 1->Final, 2->Semi B
Round 7 Lower.A: 1->Round 8
Round 7 Lower.B: 1->Round 8
Round 8.A: 1->Round 9
Round 8.B: 1->Round 9
Round 9: 1->Semi B
Semi B: 1->Final`;

export const SETUP = {
  gameFormat: 'team-2v2',
  teamScoringRule: ONE_SCORE_PER_TEAM,
  scheduleLogic: 'waterfall-bracket',
  poolingPhase: 'swiss',
  oddCountStrategy: 'bye',
  swissRoundsOverride: '4',
  nonCountingRounds: '0',
  qualAdv: '16',
  waterfallGraph: ORGANISER_GRAPH,
} as const;

/** The tournament with its Swiss played, at the first round of the bracket, in the given version of dependency play. */
export function atBracketEntry(count: number, version: 1 | 2): TournamentState {
  const generated = buildState({ label: 'column-hold', count, teams: true, setup: SETUP });
  if (!generated) throw new Error('generation failed');
  let state: TournamentState = {
    ...generated,
    gamemodeConfig: { ...storedBeforeRulesVersion(generated.gamemodeConfig), dependencyPlayVersion: version },
  };
  for (let guard = 0; guard < 12 && !state.rounds[state.curRound].isWaterfall; guard += 1) {
    state = pressed(scoreRound(state, state.curRound));
  }
  return state;
}

/** Round 5 Upper and Lower scored and sent (Quarter and Round 6 Lower drawn), then the Quarter scored and sent alone. */
export function quarterSentOn(entry: TournamentState): TournamentState {
  const at = (label: string) => indexOf(entry, label);
  const afterRound5 = pressed(scoreRound(scoreRound(entry, at('Round 5 Upper')), at('Round 5 Lower')));
  return pressed(scoreRound(afterRound5, at('Quarter')));
}

/** Version 1 after the Quarter is sent on, then the organiser removes COLUMN 4 from Semi A by a live edit: Semi A is free to draw. */
export function columnRemovedAfterQuarter(count = 20): TournamentState {
  const held = quarterSentOn(atBracketEntry(count, 1));
  const edited = applyWaterfallGraphEdit(held, ORGANISER_GRAPH.replace(' COLUMN 4', ''));
  if (!edited.ok) throw new Error(edited.error);
  return edited.state;
}
