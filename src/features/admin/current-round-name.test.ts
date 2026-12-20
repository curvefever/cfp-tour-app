import { describe, expect, it } from 'vitest';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { liveTournament } from '../../domain/tournament/__tests__/qual-waterfall';
import { fixtureTournaments, loadedState } from '../../../e2e/screens/fixtures';
import { currentRoundName } from './current-round-name';

function ffa37(): TournamentState {
  const state = buildState({
    label: 'ffa-37',
    count: 37,
    setup: { poolingPhase: 'qual-table', qualAdv: '24', scheduleLogic: 'single-elimination' },
    teams: false,
  });
  if (!state) throw new Error('the 37-player tournament was not generated');
  return state;
}

describe('currentRoundName', () => {
  it('names the one round in play: Round 1 at the start', () => {
    expect(currentRoundName(ffa37())).toBe('Round 1');
  });
});

describe('currentRoundName -- a waterfall column of two rounds', () => {
  it('names the column by its rounds', () => {
    let state = liveTournament(19);
    for (let guard = 0; guard < 20 && !state.rounds[state.curRound].isWaterfall; guard += 1) {
      const result = advanceTournamentRound(scoreCurrentRound(state, 2));
      if (result.status !== 'advanced') throw new Error('could not advance');
      state = result.state;
    }
    expect(currentRoundName(state)).toBe('Round 5 Upper + Round 5 Lower');
  });
});

describe('currentRoundName in dependency play', () => {
  it('names every round in play, whichever column it is in', () => {
    const found = fixtureTournaments().find((entry) => entry.id === 'dependency-play-in-play');
    if (!found) throw new Error('the dependency play fixture is missing');
    expect(currentRoundName(loadedState(found))).toBe('SemiA + R6R + R6L');
  });
});
