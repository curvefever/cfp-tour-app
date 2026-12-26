import { describe, expect, it } from 'vitest';
import { computeRankings, tournamentWinners } from '../rankings';
import { finalScoreKey } from '../scoring';
import type { GameFormatKey, TournamentState } from '../types';
import { buildState, playWithRemovals, type SweepConfig } from './play-through';

/**
 * The Final is one room of any size: an odd one plays under "Bye" too, whether it was typed in Setup or left by
 * withdrawals. Every other round with an odd count still gives its bye.
 */

const COUNTS = [31, 37, 43, 53];
const TEAM_SIZES: Partial<Record<GameFormatKey, number>> = {
  'individual-1v1': 0,
  'team-2v2': 2,
  'team-3v3': 3,
};

interface Duel {
  gameFormat: GameFormatKey;
  count: number;
  finalSize: number;
  semisSize?: number;
  qualAdv?: number;
}

/** Head-to-head with "Bye", a points table and single elimination. */
function start({ gameFormat, count, finalSize, semisSize = 12, qualAdv = 16 }: Duel): TournamentState {
  const setup: SweepConfig['setup'] = {
    gameFormat,
    oddCountStrategy: 'bye',
    poolingPhase: 'qual-table',
    scheduleLogic: 'single-elimination',
    qualAdv: String(qualAdv),
    semisOverride: String(semisSize),
    finalOverride: String(finalSize),
  };
  const state = buildState({ label: '', count, teams: !!TEAM_SIZES[gameFormat], setup });
  if (!state) throw new Error(`could not generate ${gameFormat} ${count}`);
  return state;
}

const semisIndex = (state: TournamentState) => state.rounds.findIndex((round) => round.isSemis);

/** Scores every game of the Final, every total distinct. */
function scoreFinal(state: TournamentState): TournamentState {
  const games = state.rounds[state.curRound].numGames ?? 1;
  const finalScores = { ...state.finalScores };
  for (const [position, { name }] of state.assignments[state.curRound].entries()) {
    for (let game = 1; game <= games; game += 1) finalScores[finalScoreKey(game, name)] = 100 - position;
  }
  return { ...state, finalScores };
}

function expectOneRoomFinal(state: TournamentState, size: number) {
  expect(state.rounds[state.curRound]).toMatchObject({ isFinal: true, players: size, rooms: [size] });
  expect(state.assignments[state.curRound].map((entry) => entry.room)).toEqual(Array(size).fill(1));
  expect(state.byes[state.curRound] ?? []).toEqual([]);
}

const FINALS: Array<[GameFormatKey, number]> = [
  ...[2, 3, 4, 5, 7, 9].map((size): [GameFormatKey, number] => ['individual-1v1', size]),
  ['team-2v2', 3],
  ['team-2v2', 5],
  ['team-3v3', 3],
];

describe('a typed Final under "Bye"', () => {
  it.each(
    FINALS.flatMap(([gameFormat, finalSize]) => COUNTS.map((count) => ({ gameFormat, finalSize, count }))),
  )('$gameFormat at $count: a Final of $finalSize is one room, with no bye', (duel) => {
    const run = playWithRemovals(start(duel), TEAM_SIZES[duel.gameFormat]!, []);
    expect(run.outcome).toEqual({ kind: 'ok' });
    expectOneRoomFinal(run.state, duel.finalSize);
  });

  it('places all 5 of a Final of 5 and names one winner', () => {
    const run = playWithRemovals(start({ gameFormat: 'individual-1v1', count: 37, finalSize: 5 }), 0, []);
    const scored = scoreFinal(run.state);
    const rankings = computeRankings(scored)!;
    expect(rankings.finalComplete).toBe(true);
    expect(rankings.finalists.map((entry) => entry.rank)).toEqual([1, 2, 3, 4, 5]);
    expect(tournamentWinners(scored)).toHaveLength(1);
  });
});

describe('a Final left short by three withdrawals during the Semis', () => {
  const withdrawThree = (finalSize: number, semisSize: number) => {
    const state = start({ gameFormat: 'individual-1v1', count: 31, finalSize, semisSize, qualAdv: 12 });
    const semis = semisIndex(state);
    return playWithRemovals(state, 0, [semis, semis, semis]);
  };

  it('plays a Final of 3', () => {
    const run = withdrawThree(4, 6);
    expect(run.outcome).toEqual({ kind: 'ok' });
    expect(run.state.assignments[run.state.curRound]).toHaveLength(3);
    expect(run.state.rounds[run.state.curRound]).toMatchObject({ isFinal: true, rooms: [3] });
  });

  it('stops when one player is left', () => {
    expect(withdrawThree(2, 4).outcome).toEqual({
      kind: 'blocked',
      reason: 'too-few-units',
      message:
        'Only 1 player would reach the Final, which needs at least 2 players to play. Add a replacement or reserve before advancing.',
    });
  });
});

describe('an odd count before the Final', () => {
  it.each(COUNTS)(
    '%i players: the second pooling round and the first elimination round give a bye',
    (count) => {
      const state = start({ gameFormat: 'individual-1v1', count, finalSize: 4, semisSize: 8, qualAdv: 15 });
      const run = playWithRemovals(state, 0, []);
      const firstElimination = state.rounds.findIndex((round) => !round.isQual);
      expect(run.outcome).toEqual({ kind: 'ok' });
      expect(run.state.byes[1]).toHaveLength(1);
      expect(run.state.byes[firstElimination]).toHaveLength(1);
    },
  );
});
