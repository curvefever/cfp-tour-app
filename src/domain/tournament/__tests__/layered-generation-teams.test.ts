import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { planLayeredFor } from '../layered-form';
import type { LayeredPlan } from '../layered-plan';
import { scoreKeysForPosition } from '../scoring';
import { createDefaultSetup } from '../state-defaults';
import type { TournamentState } from '../types';
import { indexOf, playToBracketEntry } from './dependency-play-fixtures';
import { built } from './layered-test-support';
import { pressNextRound } from './play-through';
import type { Setup } from './test-fixtures';

/**
 * A layered bracket for 2v2v2v2 (rooms of four teams, full rooms) generated from the Setup form, after a qualification
 * table and with no pooling phase, at the awkward counts of registered teams.
 */

const TEAMS_QUAL = { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table' } as const;
const TEAMS_NONE = { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' } as const;
const COUNTS = [31, 37, 43, 53];

function planOf(count: number, setup: Setup): { plan: LayeredPlan; firstRound: number } {
  const planned = planLayeredFor(createDefaultSetup({ scheduleLogic: 'layered', ...setup }), count);
  if (!planned.ok) throw new Error(planned.message);
  return planned;
}

/** The plan's rounds by name, each with its rooms, the level round of each (null for the semi-finals and the Final). */
function plannedRounds(plan: LayeredPlan, firstRound: number) {
  const final = plan.finalPlayers;
  const rounds = plan.rounds.flatMap((round, index) => [
    ...(round.firstSemiFinal ? [{ name: 'Semi-Final A', rooms: [final], level: null }] : []),
    ...round.levels.map((level) => ({
      name: `Round ${firstRound + index} - ${level.level}`,
      rooms: level.rooms,
      level,
    })),
  ]);
  return [
    ...rounds,
    { name: 'Semi-Final B', rooms: [final], level: null },
    { name: 'Final', rooms: [final], level: null },
  ];
}

const bracketRounds = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);

describe.each([
  ['after a qualification table', TEAMS_QUAL],
  ['with no pooling phase', TEAMS_NONE],
] as const)('a layered bracket for 2v2v2v2 %s', (_, setup) => {
  describe.each(COUNTS)('%i registered teams', (count) => {
    const state = built(count, setup);
    const { plan, firstRound } = planOf(count, setup);
    const planned = plannedRounds(plan, firstRound);

    it('is a Custom bracket the app marks as layered, with the planned rounds and rooms', () => {
      expect(bracketLogicOf(state)).toBe('layered');
      expect(bracketRounds(state).map((round) => [round.customLabel, round.rooms])).toEqual(
        planned.map(({ name, rooms }) => [name, rooms]),
      );
    });

    it('has rooms of four, and of three only in the Lower level of the first bracket round with no pooling phase', () => {
      const firstLower = `Round ${firstRound} - Lower`;
      for (const round of bracketRounds(state)) {
        const allowed = setup === TEAMS_NONE && round.customLabel === firstLower ? [3, 4] : [4];
        expect(
          round.rooms.every((size) => allowed.includes(size)),
          `${round.customLabel}`,
        ).toBe(true);
      }
    });

    it('stores every round that sends the best of a place with waterfallBest, place k + 1 to where the top k go', () => {
      for (const { name, level } of planned) {
        const round = state.rounds[indexOf(state, name)];
        if (!level || level.best === 0) {
          expect(round.waterfallBest, name).toBeUndefined();
          continue;
        }
        expect(round.waterfallBest, name).toMatchObject({ place: level.top + 1, count: level.best });
        const destination = state.rounds[round.waterfallBest?.destination ?? -1];
        expect(destination.customLabel, name).toBe(
          level.topGoes === 'stay'
            ? `Round ${Number(name.split(' ')[1]) + 1} - ${level.level}`
            : 'Semi-Final B',
        );
      }
    });

    it('marks the stages as for FFA: the Semi-Finals Semis, the Final Finals, the others the bracket rounds', () => {
      for (const round of bracketRounds(state)) {
        const label = round.customLabel ?? '';
        const stage = label.startsWith('Semi-Final') ? 'semis' : label === 'Final' ? 'finals' : 'bracket';
        expect(round.graphMatchStage, label).toBe(stage);
      }
    });
  });

  it('sends the best of a place at one of the counts at least, so the BEST rounds are covered', () => {
    const anyBest = COUNTS.some((count) =>
      planOf(count, setup).plan.rounds.some((round) => round.levels.some((level) => level.best > 0)),
    );
    expect(anyBest).toBe(true);
  });
});

/** Every seat of every room of a round scored: the room's scores by seat, each member of a team the same. */
function scoreRooms(state: TournamentState, label: string, perRoom: number[][]): TournamentState {
  const roundIndex = indexOf(state, label);
  const scores = { ...state.scores };
  perRoom.forEach((roomScores, room) =>
    roomScores.forEach((score, position) => {
      for (const key of scoreKeysForPosition({ roundIndex, room: room + 1, position, teamSize: 2 })) {
        scores[key] = score;
      }
    }),
  );
  return { ...state, scores };
}

/** The unit at a seat of a round, as drawn. */
function seatOf(state: TournamentState, label: string, room: number, position: number): string {
  const seats = (state.assignments[indexOf(state, label)] ?? []).filter((entry) => entry.room === room);
  return seats[position].name;
}

const namesIn = (state: TournamentState, label: string): string[] =>
  (state.assignments[indexOf(state, label)] ?? []).map((entry) => entry.name);

describe('playing a 2v2v2v2 layered bracket through its first BEST round', () => {
  it('37 registered: the 2 best 3rd places of Round 4 - Lower go on to Round 5 - Lower, the other 3rds are out', () => {
    const entered = playToBracketEntry(built(37, TEAMS_QUAL));
    expect(entered.rounds[indexOf(entered, 'Round 4 - Lower')].waterfallBest).toMatchObject({
      place: 3,
      count: 2,
    });
    // Seat 3 of each Lower room places 3rd; rooms 4 and 5 have the best 3rd places relative to their rooms.
    const thirds = [12, 14, 16, 22, 25];
    const lower = thirds.map((third) => [40, 30, third, 10]);
    const scored = scoreRooms(
      scoreRooms(entered, 'Round 4 - Upper', [
        [40, 30, 20, 10],
        [40, 30, 20, 10],
      ]),
      'Round 4 - Lower',
      lower,
    );
    const next = pressNextRound(scored);
    const goOn = namesIn(next, 'Round 5 - Lower');
    const third = (room: number) => seatOf(entered, 'Round 4 - Lower', room, 2);
    expect(goOn).toEqual(expect.arrayContaining([third(4), third(5)]));
    for (const room of [1, 2, 3]) expect(goOn, `room ${room}`).not.toContain(third(room));
    expect(goOn).toHaveLength(16);
  });
});
