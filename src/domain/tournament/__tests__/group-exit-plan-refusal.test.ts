import { describe, expect, it } from 'vitest';
import { whileGroupsRun } from '../group-exit';
import { checkLadderPlan, ladderPlayNow } from '../ladder-replan';
import { planLadderForUncached } from '../ladder-form';
import { checkLayeredPlan, layeredPlayNow } from '../layered-replan';
import { planLayeredForUncached, USUAL_FORM_VALUES } from '../layered-form';
import { createDefaultSetup } from '../state-defaults';
import { builtLadder, ladderForm } from './ladder-test-support';
import { built, playRound, players } from './layered-test-support';
import type { Setup } from './test-fixtures';

/** What the layered bracket and the ladder say when the groups cannot send a size that makes a bracket. */

const groups = (gameFormat: 'team-4v4' | 'team-2v2', groupExit: string, extra: Setup = {}) =>
  ({ gameFormat, poolingPhase: 'group-stage', groupSize: '4', groupExit, ...extra }) as Setup;

const layeredAt = (count: number, setup: Setup) =>
  planLayeredForUncached(
    createDefaultSetup({ scheduleLogic: 'layered', ...USUAL_FORM_VALUES, ...setup }),
    count,
  );
const ladderAt = (count: number, setup: Setup) => planLadderForUncached(ladderForm(setup), count);

const words = (groupCount: number, play: number) =>
  `With ${groupCount} groups each sending the same number of teams, no layered bracket fits the ${play} who play: choose Even split or Fair cut.`;

describe('the layered bracket after groups that send the same number each', () => {
  it.each([
    ['2v2', 20, 5, 18],
    ['4v4', 22, 6, 20],
    ['4v4', 37, 9, 33],
  ] as const)(
    '%s at %i registered: %i groups, no size they can share makes a bracket',
    (_, count, groupCount, play) => {
      const format = _ === '4v4' ? 'team-4v4' : 'team-2v2';
      expect(layeredAt(count, groups(format, 'per-group'))).toEqual({
        ok: false,
        message: words(groupCount, play),
      });
    },
  );

  it.each([24, 31, 37, 22, 20])('Fair cut makes a plan at %i registered', (count) => {
    expect(layeredAt(count, groups('team-4v4', 'fair-cut')).ok).toBe(true);
    expect(layeredAt(count, groups('team-2v2', 'fair-cut')).ok).toBe(true);
  });

  it.each([24, 31])('per group makes a plan at %i registered', (count) => {
    expect(layeredAt(count, groups('team-4v4', 'per-group')).ok).toBe(true);
  });

  it('keeps its own refusal when a typed number of bracket rounds is the cause with Fair cut too', () => {
    for (const layeredRounds of ['5', '12']) {
      const typed = { layeredRounds };
      const own = `No layered bracket fits 20 teams in ${layeredRounds} bracket rounds. Try another number of bracket rounds, or build the bracket by hand with the Custom bracket.`;
      expect(layeredAt(22, groups('team-4v4', 'fair-cut', typed))).toEqual({ ok: false, message: own });
      expect(layeredAt(22, groups('team-4v4', 'per-group', typed))).toEqual({ ok: false, message: own });
    }
    // Rounds only the groups' exit stops: 9 rounds plan with Fair cut.
    expect(layeredAt(22, groups('team-4v4', 'fair-cut', { layeredRounds: '9' })).ok).toBe(true);
    expect(layeredAt(22, groups('team-4v4', 'per-group', { layeredRounds: '9' }))).toEqual({
      ok: false,
      message: words(6, 20),
    });
  });
});

describe('the ladder after groups that send the same number each', () => {
  it.each([
    [20, 5],
    [37, 9],
  ])('2v2 at %i registered names the groups', (count, groupCount) => {
    expect(ladderAt(count, groups('team-2v2', 'per-group'))).toEqual({
      ok: false,
      message: `${groupCount} groups can't each send the same number of teams to a ladder: choose Even split or Fair cut.`,
    });
  });
});

describe('the running Admin', () => {
  it('turns the advice to choose another exit into the plan in use staying', () => {
    expect(whileGroupsRun(words(6, 19))).toBe(
      'With 6 groups each sending the same number of teams, no layered bracket fits the 19 who play; the plan in use stays.',
    );
    expect(whileGroupsRun('Try another number of bracket rounds.')).toBe(
      'Try another number of bracket rounds.',
    );
  });

  it('4v4 at 24 registered with 5 absent from round 1: 19 play, and the card refuses without sending anyone to Setup', () => {
    const start = built(24, groups('team-4v4', 'per-group'));
    const state = playRound(start, players(start).slice(0, 5));
    expect(layeredPlayNow(state)).toBe(19);
    expect(checkLayeredPlan(state)).toEqual({
      kind: 'refused',
      message:
        'With 6 groups each sending the same number of teams, no layered bracket fits the 19 who play; the plan in use stays.',
    });
  });

  it('the same count on a ladder', () => {
    const start = builtLadder(24, groups('team-4v4', 'per-group'));
    const state = playRound(start, players(start).slice(0, 5));
    expect(ladderPlayNow(state)).toBe(19);
    expect(checkLadderPlan(state).kind).not.toBe('refused');
  });

  it('2v2 at 37 registered on a ladder: 3 absent from round 1 leave 34 who play (33 were expected)', () => {
    const start = builtLadder(37, groups('team-2v2', 'fair-cut'));
    const seated = (start.assignments[0] ?? []).filter((entry) => entry.room !== null);
    const state = playRound(
      start,
      seated.slice(0, 3).map((entry) => entry.name),
    );
    expect(ladderPlayNow(start)).toBe(33);
    expect(ladderPlayNow(state)).toBe(34);
  });
});
