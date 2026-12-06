import { describe, expect, it } from 'vitest';
import { checkLadderPlan, ladderPlayNow } from '../ladder-replan';
import { LADDER_RECOMMENDED_BRACKET_ROUNDS, LADDER_MAX_BRACKET_ROUNDS } from '../ladder-plan';
import { planLadderFor } from '../ladder-form';
import { hasEntryRound } from '../rule-versions';
import { builtLadder, ladderForm } from './ladder-test-support';
import { players, playRound } from './layered-test-support';
import type { Setup } from './test-fixtures';

/** A ladder with no pooling phase: a warm-up, then the entry round, and everyone who plays in the ladder. */

const NONE: Setup = { gameFormat: 'ffa-individual', poolingPhase: 'none' };

function planOf(registered: number, setup: Setup = {}, phase: Setup = NONE) {
  const planned = planLadderFor(ladderForm({ ...phase, ...setup }), registered);
  if (!planned.ok) throw new Error(planned.message);
  return planned;
}

describe('the plan with no pooling phase', () => {
  it.each([
    // registered, play, bracket rounds
    [31, 28, 7],
    [37, 33, 8],
    [43, 39, 10],
    [53, 48, 12],
    [64, 58, 15],
  ])('%i registered: %i play and all are in the ladder, %i bracket rounds', (registered, play, rounds) => {
    const { plan, firstRound } = planOf(registered);
    expect(plan.play.value).toBe(play);
    expect(plan.inLadder.value).toBe(play);
    expect(plan.inLadder.reason).toBe('everyone who plays goes on after the entry round');
    expect(plan.outAtTable).toBe(0);
    expect(plan.bracketRounds.value).toBe(rounds);
    expect(plan.overHalfRounds).toBe(0);
    expect(plan.lastResortRooms).toBe(0);
    expect(firstRound).toBe(3);
  });

  it('goes past the 10 recommended rounds and says why', () => {
    expect(planOf(53).plan.bracketRounds.reason).toBe(
      '12 bracket rounds, more than the 10 recommended, so that everyone who plays is in the ladder with no bottom room losing more than half',
    );
    expect(planOf(64).plan.bracketRounds.value).toBeGreaterThan(LADDER_RECOMMENDED_BRACKET_ROUNDS);
  });

  it('keeps its rounds where one fits in the recommended ten, with the usual reason', () => {
    expect(planOf(43).plan.bracketRounds.reason).toBe(
      '39 in the ladder need 10 bracket rounds so that no bottom room loses more than half',
    );
  });

  it('80 registered keeps 4 rounds whose bottom room loses more than half, and says so', () => {
    const { plan } = planOf(80);
    expect(plan.bracketRounds.value).toBe(LADDER_MAX_BRACKET_ROUNDS);
    expect(plan.overHalfRounds).toBe(4);
    expect(plan.bracketRounds.reason).toBe(
      '16 bracket rounds, more than the 10 recommended, so that everyone who plays is in the ladder with as few bottom rooms losing more than half as it can make: 4 rounds still do',
    );
  });

  it('18 who play are enough with no player out at the table, 17 are refused', () => {
    expect(planOf(20, { ladderExpected: '18' }).plan.inLadder.value).toBe(18);
    const refused = planLadderFor(ladderForm({ ...NONE, ladderExpected: '17' }), 20);
    expect(refused).toMatchObject({ ok: false });
    expect(refused.ok ? '' : refused.message).toMatch(
      /^A ladder needs at least 18 in it: 17 are expected to play/,
    );
  });
});

describe('after a qualification table nothing changes', () => {
  const TABLE: Setup = { poolingPhase: 'qual-table' };

  it('61 registered keeps 44 in the ladder, 10 bracket rounds and one round that loses more than half', () => {
    const { plan } = planOf(61, {}, TABLE);
    expect(plan.inLadder.value).toBe(44);
    expect(plan.outAtTable).toBe(11);
    expect(plan.bracketRounds.value).toBe(10);
    expect(plan.overHalfRounds).toBe(1);
  });

  it('the app never searches past 10 rounds: 80 registered has no ladder', () => {
    const planned = planLadderFor(ladderForm(TABLE), 80);
    expect(planned.ok).toBe(false);
    expect(planned.ok ? '' : planned.message).toMatch(/in 10 bracket rounds/);
  });
});

describe('typed numbers', () => {
  it('a typed 12 bracket rounds is accepted after a table, and up to 16', () => {
    expect(planOf(61, { ladderRounds: '12' }, { poolingPhase: 'qual-table' }).plan.bracketRounds.value).toBe(
      12,
    );
    expect(planOf(53, { ladderRounds: '16' }).plan.bracketRounds.value).toBe(16);
  });

  it("a typed 17 is refused in the ladder's words", () => {
    const planned = planLadderFor(ladderForm({ ...NONE, ladderRounds: '17' }), 53);
    expect(planned.ok ? '' : planned.message).toMatch(/^A ladder has from 4 to 16 bracket rounds/);
  });

  it('"In the ladder" below those who play cuts the rest after the entry round', () => {
    const { plan } = planOf(37, { ladderInLadder: '28' });
    expect(plan.inLadder.value).toBe(28);
    expect(plan.outAtTable).toBe(5);
  });
});

describe.each([31, 37, 43, 53])('generated with no pooling phase at %i registered', (registered) => {
  const state = builtLadder(registered, NONE);
  const { plan } = planOf(registered);

  it('plays a warm-up and an entry round, then the ladder from Round 3', () => {
    expect(state.rounds.filter((round) => round.isQual)).toHaveLength(2);
    expect(state.gamemodeConfig.nonCountingRounds).toBe(1);
    expect(state.rounds[2].customLabel).toBeDefined();
    const ladderRounds = state.rounds.filter((round) => round.isWaterfall);
    expect(ladderRounds.length).toBeGreaterThanOrEqual(plan.rounds.length);
  });

  it('keeps "None" in its settings and marks the entry round and the ladder', () => {
    expect(state.settings?.poolingPhase).toBe('none');
    expect(hasEntryRound(state)).toBe(true);
    expect(state.gamemodeConfig.ladderPlay).toBe(plan.play.value);
    expect(ladderPlayNow(state)).toBe(plan.play.value);
  });
});

describe('the plan again while the warm-up is scored', () => {
  it('shows no card while the number who play is the number planned for', () => {
    expect(checkLadderPlan(builtLadder(31, NONE))).toMatchObject({ kind: 'current', playNow: 28 });
  });

  it('shows a card when the warm-up leaves fewer playing and the ladder changes (31 registered, 8 absent)', () => {
    const state = builtLadder(31, NONE);
    const after = playRound(state, players(state).slice(0, 8));
    expect(ladderPlayNow(after)).toBe(23);
    expect(checkLadderPlan(after)).toMatchObject({ kind: 'new', playNow: 23 });
  });
});

it('a ladder after a table has no entry round', () => {
  expect(hasEntryRound(builtLadder(31))).toBe(false);
});
