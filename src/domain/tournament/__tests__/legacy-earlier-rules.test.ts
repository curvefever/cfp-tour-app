import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { computeGroupStandings, roomBasedComputeAdvancement } from '../advancement';
import { usesFairCut } from '../fair-cut';
import {
  earlierFairCutSwitch,
  earlierGroupAverageSwitch,
  earlierGroupStandings,
} from '../legacy/earlier-rules';
import type { TournamentState } from '../types';
import { scoreCurrentRound } from './play-through';
import { generated } from './test-fixtures';

/** The state as a tournament stored before the two stamps holds it: neither `cutVersion` nor `groupAverageVersion`. */
function withoutStamps(state: TournamentState): TournamentState {
  const {
    cutVersion: _cut,
    groupAverageVersion: _group,
    ...gamemodeConfig
  } = storedBeforeRulesVersion(state.gamemodeConfig);
  return { ...state, gamemodeConfig };
}

describe('the switches of the earlier rules (legacy/earlier-rules.ts)', () => {
  it('earlierFairCutSwitch asks only the cutVersion field, and answers false for a state with no config', () => {
    expect(earlierFairCutSwitch({ gamemodeConfig: { cutVersion: 2 } })).toBe(true);
    expect(earlierFairCutSwitch({ gamemodeConfig: {} })).toBe(false);
    expect(earlierFairCutSwitch({})).toBe(false);
  });

  it('earlierGroupAverageSwitch asks only the groupAverageVersion field', () => {
    expect(earlierGroupAverageSwitch({ gamemodeConfig: { groupAverageVersion: 2 } })).toBe(true);
    expect(earlierGroupAverageSwitch({ gamemodeConfig: {} })).toBe(false);
  });

  it('both answer true for a config with a rules version and no stamps', () => {
    const state = { gamemodeConfig: { rulesVersion: 1 as const } } as Pick<TournamentState, 'gamemodeConfig'>;
    expect(earlierFairCutSwitch(state)).toBe(true);
    expect(earlierGroupAverageSwitch(state)).toBe(true);
  });

  it('a generated tournament answers true through its rules version, which holds both rules', () => {
    const elimination = generated(31, { gameFormat: 'team-2v2v2v2', scheduleLogic: 'single-elimination' });
    expect(earlierFairCutSwitch(elimination)).toBe(true);
    const groups = generated(13, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage' });
    expect(earlierGroupAverageSwitch(groups)).toBe(true);
  });
});

describe('a tournament stored without the two stamps is read as the stamped one is', () => {
  it('cuts every covered round by the fair cut, 2v2v2v2 at 31', () => {
    const stamped = generated(31, { gameFormat: 'team-2v2v2v2', scheduleLogic: 'single-elimination' });
    const stored = withoutStamps(stamped);
    const covered = stored.rounds.map((_, index) => usesFairCut(stored, index));
    expect(covered).toEqual(stamped.rounds.map((_, index) => usesFairCut(stamped, index)));
    expect(covered).toContain(true);
    const index = covered.indexOf(true);
    expect(roomBasedComputeAdvancement(scoreCurrentRound(stored, 0), index)).toEqual(
      roomBasedComputeAdvancement(scoreCurrentRound(stamped, 0), index),
    );
  });

  it('ranks a group stage by points per match, 13 in groups', () => {
    const stamped = scoreCurrentRound(
      generated(13, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage', groupSize: '4' }),
      0,
    );
    const stored = withoutStamps(stamped);
    expect(computeGroupStandings(stored)).toEqual(computeGroupStandings(stamped));
    const [entry] = Object.values(computeGroupStandings(stored)).flat();
    expect(entry).toHaveProperty('matches');
  });
});

describe('earlierGroupStandings', () => {
  it('is the total-points table of the earlier rule: no matches and no averages are written', () => {
    const state = scoreCurrentRound(
      generated(13, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage', groupSize: '4' }),
      0,
    );
    const tables = Object.values(earlierGroupStandings(state)).flat();
    expect(tables.length).toBe(13);
    for (const entry of tables) {
      expect(entry).not.toHaveProperty('matches');
      expect(entry).not.toHaveProperty('averagePoints');
    }
  });
});
