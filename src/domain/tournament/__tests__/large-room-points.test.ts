import { describe, expect, it } from 'vitest';
import { computeQualificationStandings } from '../advancement';
import { deriveRoomSize } from '../formats';
import { generateTournament } from '../generation';
import { roomPointsByPlace } from '../room-results';
import { scalesLargerRooms } from '../rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { GameFormatKey, PointsVersion, ScoringSystemKey, TournamentState } from '../types';
import { scoreCurrentRound } from './play-through';
import { requireGameFormat, rosterFor, startedState, testRuntime } from './test-fixtures';

/** Counted rooms larger than the points table's largest: rooms of 9 and 10 in FFA, an over-cap room. */

const EIGHT = [10, 8, 6, 5, 4, 3, 2, 1];

function stored(
  pointsVersion: PointsVersion | undefined,
  options: { format?: GameFormatKey; scoring?: ScoringSystemKey; positionalPointsTable?: number[] } = {},
): TournamentState {
  const { format = 'ffa-individual', ...rest } = options;
  const roomSize = deriveRoomSize(requireGameFormat(format));
  return createDefaultTournamentState({
    gamemodeConfig: { roomSize, pointsVersion, scoring: 'fairpoints', ...rest },
  });
}

describe('pointsVersion 3: a room larger than the table reads it scaled', () => {
  it.each([
    [9, [10, 8.5, 6.5, 5.5, 4.5, 3.5, 3, 2, 1]],
    [10, [10, 8.5, 7, 5.5, 5, 4, 3.5, 2.5, 2, 1]],
  ])('FFA, a room of %i: 1st 10, last 1, no place without points', (size, points) => {
    expect(roomPointsByPlace(stored(3), size)).toEqual(points);
  });

  it('leaves a room of 8 and a smaller room as they were', () => {
    expect(roomPointsByPlace(stored(3), 8)).toEqual(EIGHT);
    for (const size of [4, 5, 6, 7]) {
      expect(roomPointsByPlace(stored(3), size), `${size}`).toEqual(roomPointsByPlace(stored(2), size));
    }
  });

  it.each([2, undefined] as const)(
    'stored with version %s, a room of 9 gives its 9th place nothing',
    (version) => {
      expect(roomPointsByPlace(stored(version), 9)[8] ?? 0).toBe(0);
    },
  );

  it('keeps the table as it is for a room of 9 stored with version 2', () => {
    expect(roomPointsByPlace(stored(2), 9)).toEqual(EIGHT);
  });

  it("scales the organiser's table of 8 entries the same way", () => {
    const custom = stored(3, {
      scoring: 'positional-points',
      positionalPointsTable: [20, 14, 10, 8, 6, 4, 2, 0],
    });
    expect(roomPointsByPlace(custom, 9)).toEqual([20, 15, 11, 9, 7, 5.5, 3.5, 2, 0]);
  });

  it('2v2v2v2: a fifth team let into a room scores, the last one included', () => {
    expect(roomPointsByPlace(stored(3, { format: 'team-2v2v2v2' }), 5)).toEqual([4, 3.5, 2.5, 2, 1]);
    expect(roomPointsByPlace(stored(2, { format: 'team-2v2v2v2' }), 5)).toEqual([4, 3, 2, 1]);
  });
});

describe('an FFA of 9 generated now, one pooling room', () => {
  const form = createDefaultSetup({
    gameFormat: 'ffa-individual',
    scheduleLogic: 'waterfall-bracket',
    poolingPhase: 'qual-table',
    waterfallGraph: 'ROUNDS:\nR1 = 9\nFinal = 8 FINAL\nROUTES:\nQual: 1-9->R1\nR1: 1-8->Final',
  });
  const started = startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: 9, players: rosterFor('ffa-individual', 9) }),
      form,
      testRuntime(),
    ),
  );

  it('scores scaled rooms (the current rules) and seats all nine in one room', () => {
    expect(scalesLargerRooms(started)).toBe(true);
    expect(started.rounds[0].rooms).toEqual([9]);
  });

  it('gives every one of the nine places points', () => {
    const counted = {
      ...scoreCurrentRound(started, 0),
      rounds: started.rounds.map((round, index) =>
        index === 0 ? { ...round, excludeFromStandings: false } : round,
      ),
    };
    expect(computeQualificationStandings(counted).map((row) => row.totalFP)).toEqual([
      10, 8.5, 6.5, 5.5, 4.5, 3.5, 3, 2, 1,
    ]);
  });
});
