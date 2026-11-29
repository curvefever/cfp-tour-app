import { describe, expect, it } from 'vitest';
import { getGameFormat } from '../formats';
import { generateTournament } from '../generation';
import { isPoolingRound } from '../pooling';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { GameFormatKey, PersistedSetup, TournamentRound } from '../types';
import { generatedState, rosterFor, testRuntime } from './test-fixtures';

/** Single elimination after a qualification table, in team formats whose planned rounds hold full rooms. */
function bracketOf(gameFormat: GameFormatKey, registered: number, setup: Partial<PersistedSetup> = {}) {
  const state = generatedState(
    generateTournament(
      createDefaultTournamentState({
        confirmedCount: registered,
        players: rosterFor(gameFormat, registered),
      }),
      createDefaultSetup({ gameFormat, poolingPhase: 'qual-table', qualAdv: '', ...setup }),
      testRuntime(),
    ),
  );
  const bracket = state.rounds.filter((round) => !isPoolingRound(round));
  return {
    entry: state.cfg.qualAdv!,
    elimination: bracket.slice(0, -2),
    semis: bracket.at(-2)!,
    final: bracket.at(-1)!,
    firstRoundNum: bracket[0].roundNum,
    rooms: bracket.map((round) => round.rooms.join('+')),
  };
}

const targetsOf = (rounds: TournamentRound[]) => rounds.map((round) => round.advTotal);

const SWEEP = (['team-2v2v2v2', 'team-2v2v2', 'team-3v3v3'] as const).flatMap((gameFormat) =>
  [13, 17, 19, 23, 25, 29, 31, 37, 53].map((registered) => [gameFormat, registered] as const),
);

describe('single elimination in full rooms, "Advance to bracket" left empty', () => {
  it.each(SWEEP)('%s with %i registered', (gameFormat, registered) => {
    const size = getGameFormat(gameFormat)!.teamsPerRoom!;
    const { entry, elimination, semis, final } = bracketOf(gameFormat, registered);
    for (const round of elimination) {
      expect(round.rooms).toEqual(Array.from({ length: round.rooms.length }, () => size));
    }
    // Every sweep entry is at least two full rooms.
    expect(semis.rooms).toEqual([size, size]);
    expect(final.rooms).toEqual([size]);
    // The targets strictly decrease and end at the Semis size, and each round takes in the one before's.
    const reaching = [entry, ...targetsOf(elimination)];
    expect(reaching.slice(1).every((target, index) => target < reaching[index])).toBe(true);
    expect(reaching.at(-1)).toBe(semis.players);
    expect([...elimination, semis].map((round) => round.players)).toEqual(reaching);
  });

  it('2v2v2 with 23 registered: 18 enter, and every round cuts one room', () => {
    const bracket = bracketOf('team-2v2v2', 23);
    expect(bracket.firstRoundNum).toBe(4);
    expect(bracket.rooms).toEqual(['3+3+3+3+3+3', '3+3+3+3+3', '3+3+3+3', '3+3+3', '3+3', '3']);
  });

  it('2v2v2v2 with 25 registered: 20 enter, and every round cuts one room', () => {
    const bracket = bracketOf('team-2v2v2v2', 25);
    expect(bracket.firstRoundNum).toBe(4);
    expect(bracket.rooms).toEqual(['4+4+4+4+4', '4+4+4+4', '4+4+4', '4+4', '4']);
  });

  it.each([
    ['team-2v2v2v2', 40, [32, 28, 24, 20, 16, 12, 8]],
    ['team-2v2v2', 39, [30, 24, 18, 15, 12, 9, 6]],
    ['team-3v3v3', 39, [30, 24, 18, 15, 12, 9, 6]],
    ['team-2v2v2v2v2', 40, [35, 25, 20, 15, 10]],
  ] as const)('%s with 53 registered: %i enter and the targets are %j', (gameFormat, entry, targets) => {
    const bracket = bracketOf(gameFormat, 53);
    expect(bracket.entry).toBe(entry);
    expect(targetsOf(bracket.elimination)).toEqual(targets);
  });
});

describe('single elimination in full rooms, typed numbers', () => {
  it('a typed 23 in 2v2v2v2 leaves one short room, in the first bracket round', () => {
    const bracket = bracketOf('team-2v2v2v2', 29, { qualAdv: '23' });
    expect(targetsOf(bracket.elimination)).toEqual([20, 16, 12, 8]);
    expect(bracket.rooms).toEqual(['4+4+4+4+4+3', '4+4+4+4+4', '4+4+4+4', '4+4+4', '4+4', '4']);
  });

  it('keeps typed targets as typed', () => {
    const bracket = bracketOf('team-2v2v2v2', 31, { eliminationRoundTargets: '19,10' });
    expect(targetsOf(bracket.elimination)).toEqual([19, 10]);
  });
});
