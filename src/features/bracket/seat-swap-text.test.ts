import { describe, expect, it } from 'vitest';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import { roomKeyPrefix, roundKeyPrefix } from '../../domain/tournament/scoring';
import { pressed, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { built } from '../../domain/tournament/__tests__/layered-test-support';
import {
  buildState,
  scoreCurrentRound,
  scoreThenPress,
} from '../../domain/tournament/__tests__/play-through';
import type { TournamentState } from '../../domain/tournament/types';
import { seatSwapConfirmText } from './seat-swap-text';

const unitsIn = (state: TournamentState, roundIndex: number, room: number) =>
  state.assignments[roundIndex].filter((entry) => entry.room === room).map((entry) => entry.name);

/** Round 2 of a qualification table (FFA 37), the rooms listed scored. */
function ffaWithScoredRooms(rooms: number[]): TournamentState {
  const state = scoreThenPress(
    buildState({
      label: 'FFA 37',
      count: 37,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        poolingPhase: 'qual-table',
        qualAdv: '24',
        scheduleLogic: 'single-elimination',
      },
    }) as TournamentState,
  );
  const roundPrefix = roundKeyPrefix(state.curRound);
  const roomPrefixes = rooms.map((room) => roomKeyPrefix(state.curRound, room));
  const scored = scoreCurrentRound(state, 0);
  const scores = Object.fromEntries(
    Object.entries(scored.scores).filter(
      ([key]) => !key.startsWith(roundPrefix) || roomPrefixes.some((prefix) => key.startsWith(prefix)),
    ),
  );
  return { ...scored, scores };
}

describe('the confirm text of a swap', () => {
  it('is null when neither room has a result', () => {
    const state = ffaWithScoredRooms([]);
    expect(seatSwapConfirmText(state, 1, unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0])).toBeNull();
  });

  it('names one room when only one has results', () => {
    const state = ffaWithScoredRooms([1]);
    expect(seatSwapConfirmText(state, 1, unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0])).toBe(
      `Swapping ${unitsIn(state, 1, 1)[0]} and ${unitsIn(state, 1, 2)[0]} clears the Round 2 scores of Room A. Swap?`,
    );
  });

  it('names both rooms, in room order whichever unit is picked first', () => {
    const state = ffaWithScoredRooms([1, 3]);
    const [first, third] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 3)[0]];
    expect(seatSwapConfirmText(state, 1, third, first)).toBe(
      `Swapping ${third} and ${first} clears the Round 2 scores of Room A and Room C. Swap?`,
    );
  });

  it('reads a Custom bracket round by its own name', () => {
    let state = built(53);
    while (!roundsInPlay(state).includes(6)) {
      for (const index of roundsInPlay(state)) state = scoreRound(state, index);
      state = pressed(state);
    }
    const scored = scoreRound(state, 6);
    const [first, second] = [unitsIn(scored, 6, 1)[0], unitsIn(scored, 6, 2)[0]];
    expect(seatSwapConfirmText(scored, 6, first, second)).toBe(
      `Swapping ${first} and ${second} clears the Round 5 - Lower scores of Room A and Room B. Swap?`,
    );
  });

  it('names a team by its team name', () => {
    const base = scoreThenPress(
      buildState({
        label: '2v2v2v2 31',
        count: 31,
        teams: true,
        setup: {
          gameFormat: 'team-2v2v2v2',
          poolingPhase: 'qual-table',
          qualAdv: '16',
          scheduleLogic: 'single-elimination',
        },
      }) as TournamentState,
      2,
    );
    const state = scoreCurrentRound(base, 2);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0]];
    const label = (id: string) => `Team ${id.slice(1)}`;
    expect(seatSwapConfirmText(state, 1, first, second)).toBe(
      `Swapping ${label(first)} and ${label(second)} clears the Round 2 scores of Room A and Room B. Swap?`,
    );
  });
});
