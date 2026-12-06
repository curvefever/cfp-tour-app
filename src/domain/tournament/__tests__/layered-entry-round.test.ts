import { describe, expect, it } from 'vitest';
import { layeredGateRefusal, planLayeredFor } from '../layered-form';
import { checkLayeredPlan, layeredPlayNow } from '../layered-replan';
import { poolingRoundsOf } from '../pooling-rounds';
import { hasEntryRound } from '../rule-versions';
import { createDefaultSetup } from '../state-defaults';
import { built, players, playRound } from './layered-test-support';
import type { Setup } from './test-fixtures';

/** A layered bracket with no pooling phase: a warm-up, then the entry round, and everyone who plays in the bracket. */

const NONE_LAYERED: Setup = { gameFormat: 'ffa-individual', poolingPhase: 'none' };

const formOf = (setup: Setup = {}) =>
  createDefaultSetup({ scheduleLogic: 'layered', ...NONE_LAYERED, ...setup });

function planOf(registered: number, setup: Setup = {}) {
  const planned = planLayeredFor(formOf(setup), registered);
  if (!planned.ok) throw new Error(planned.message);
  return planned;
}

const levelsOf = (registered: number, setup: Setup = {}): string =>
  planOf(registered, setup)
    .plan.levels.map((level) => level.players)
    .join('/');

describe('the plan with no pooling phase', () => {
  it.each([
    // registered, play, bracket rounds, levels
    [31, 28, 5, '16/12'],
    [37, 33, 5, '12/21'],
    [43, 39, 5, '16/23'],
    [53, 48, 8, '16/16/16'],
    [64, 58, 8, '16/16/26'],
  ])(
    '%i registered: %i play and all are in the bracket, %i bracket rounds, levels %s',
    (registered, play, rounds, levels) => {
      const { plan, firstRound } = planOf(registered);
      expect(plan.play.value).toBe(play);
      expect(plan.inBracket.value).toBe(play);
      expect(plan.inBracket.reason).toBe('everyone who plays goes on after the entry round');
      expect(plan.outAtTable).toBe(0);
      expect(plan.bracketRounds.value).toBe(rounds);
      expect(levelsOf(registered)).toBe(levels);
      expect(plan.lastResortRooms).toBe(0);
      expect(plan.longShotRooms).toBe(0);
      expect(firstRound).toBe(3);
    },
  );
});

describe('typed numbers', () => {
  it('"In the bracket" below those who play cuts the rest after the entry round', () => {
    const { plan } = planOf(37, { layeredInBracket: '30' });
    expect(plan.play.value).toBe(33);
    expect(plan.inBracket.value).toBe(30);
    expect(plan.outAtTable).toBe(3);
  });

  it('a typed number of bracket rounds turns the longer bracket off: 53 registered with 6 keeps its 4 long-shot rooms', () => {
    const { plan } = planOf(53, { layeredRounds: '6' });
    expect(plan.bracketRounds.value).toBe(6);
    expect(plan.inBracket.value).toBe(48);
    expect(plan.longShotRooms).toBe(4);
  });

  it('the longer bracket says why it is longer', () => {
    expect(planOf(53).plan.bracketRounds.reason).toBe(
      '8 bracket rounds, more than the usual 6 for three levels, so that no room loses more than half',
    );
  });

  it('a field too small for a bracket is refused in words', () => {
    const planned = planLayeredFor(formOf(), 17);
    expect(planned.ok).toBe(false);
  });
});

describe('the gate', () => {
  it('accepts no pooling phase and still refuses a Swiss and a group stage', () => {
    expect(layeredGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'none' })).toBeNull();
    expect(layeredGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'swiss' })).not.toBeNull();
    expect(layeredGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'group-stage' })).not.toBeNull();
  });
});

describe.each([31, 37, 43, 53])('generated with no pooling phase at %i registered', (registered) => {
  const state = built(registered, NONE_LAYERED);
  const { plan } = planOf(registered);

  it('plays a warm-up and an entry round, then the bracket of the plan from Round 3', () => {
    expect(state.rounds.filter((round) => round.isQual)).toHaveLength(2);
    expect(state.gamemodeConfig.qualRounds).toBe(2);
    expect(state.gamemodeConfig.nonCountingRounds).toBe(1);
    expect(state.rounds[2].customLabel).toMatch(/^Round 3 - /);
  });

  it('keeps "None" in its settings and marks the entry round and the layered plan', () => {
    expect(state.settings?.poolingPhase).toBe('none');
    expect(hasEntryRound(state)).toBe(true);
    expect(state.gamemodeConfig.layeredVersion).toBe(1);
    expect(state.gamemodeConfig.layeredPlay).toBe(plan.play.value);
    expect(poolingRoundsOf(state.settings!, registered).rounds.value).toBe(2);
  });

  it('routes everyone who plays into the first bracket rounds', () => {
    const firstRound = state.rounds.filter((round) => round.customLabel?.startsWith('Round 3 - '));
    const seats = firstRound.reduce((total, round) => total + round.rooms.reduce((a, b) => a + b, 0), 0);
    expect(seats).toBe(plan.inBracket.value);
  });
});

describe('the plan again while the warm-up is scored', () => {
  it('shows the card at 37 registered when two absent and 35 playing change the shape', () => {
    const state = built(37, NONE_LAYERED);
    expect(checkLayeredPlan(state)).toMatchObject({ kind: 'current', playNow: 33 });
    const after = playRound(state, players(state).slice(0, 2));
    expect(layeredPlayNow(after)).toBe(35);
    expect(checkLayeredPlan(after)).toMatchObject({ kind: 'new', playNow: 35 });
  });

  it('shows no card at 31 registered when only the first Lower rooms change (29 and 28 play)', () => {
    const state = built(31, NONE_LAYERED);
    for (const absent of [2, 3]) {
      const after = playRound(state, players(state).slice(0, absent));
      expect(checkLayeredPlan(after)).toMatchObject({ kind: 'current' });
    }
  });

  it('shows the card again when the shape changes (five absent, 26 play)', () => {
    const state = built(31, NONE_LAYERED);
    const after = playRound(state, players(state).slice(0, 5));
    expect(checkLayeredPlan(after)).toMatchObject({ kind: 'new', playNow: 26 });
  });
});
