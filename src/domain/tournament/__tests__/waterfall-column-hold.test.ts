import { describe, expect, it } from 'vitest';
import { goBack } from '../go-back';
import { roundsInPlay, undrawnRounds } from '../round-columns';
import { advanceTournamentRound } from '../transitions';
import { nextRoundPlan } from '../waterfall-steps';
import { indexOf, indexes, onlyFinalInPlay, pressed, scoreRound } from './dependency-play-fixtures';
import { SETUP, atBracketEntry, columnRemovedAfterQuarter, quarterSentOn } from './column-hold-fixtures';
import { buildState } from './play-through';

/**
 * `COLUMN` in dependency play. From `dependencyPlayVersion` 2 it only places a round in the layout; below 2 it also
 * holds the round until every earlier column is sent on. The graph is the organiser's own, from the stored run
 * 1796907604309 (2v2, One score per team, Swiss of 4): Semi A is set to column 4, after Round 7 Lower's column.
 */

describe.each([19, 20, 23])('the organiser graph with %i teams', (count) => {
  it('is generated with dependencyPlayVersion 2', () => {
    const generated = buildState({ label: 'column-hold', count, teams: true, setup: SETUP });
    expect(generated?.gamemodeConfig.dependencyPlayVersion).toBe(2);
  });

  it('version 2: Semi A is drawn when the Quarter is sent on, with Round 6 Lower still in play and Round 7 Lower to come', () => {
    const after = quarterSentOn(atBracketEntry(count, 2));
    const at = (label: string) => indexOf(after, label);
    expect(after.waterfallSteps.at(-1)?.drew).toEqual([at('Semi A')]);
    expect(roundsInPlay(after)).toEqual(indexes(after, 'Round 6 Lower', 'Semi A'));
    expect(undrawnRounds(after)).toContain(at('Round 7 Lower'));
    expect(nextRoundPlan(after).held).toEqual([]);
  });

  it('version 1: Semi A stays undrawn behind its column, and the plan names what it waits for once Round 6 Lower is sent', () => {
    const after = quarterSentOn(atBracketEntry(count, 1));
    const at = (label: string) => indexOf(after, label);
    expect(after.waterfallSteps.at(-1)?.drew ?? []).toEqual([]);
    expect(undrawnRounds(after)).toContain(at('Semi A'));
    expect(nextRoundPlan(after).held).toEqual([
      { round: at('Semi A'), waitsFor: [at('Round 7 Lower')], column: 4 },
    ]);
  });
});

describe('the Final and the rest of the order stay as they were', () => {
  it('version 2: the Final still waits for every other round', () => {
    let state = atBracketEntry(20, 2);
    for (let guard = 0; guard < 20 && !onlyFinalInPlay(state); guard += 1) {
      const final = state.rounds.findIndex((round) => round.isFinal);
      expect(roundsInPlay(state)).not.toContain(final === -1 ? -1 : final);
      const others = roundsInPlay(state).filter((index) => !state.rounds[index].isFinal);
      for (const index of others) state = scoreRound(state, index);
      state = pressed(state);
    }
    expect(onlyFinalInPlay(state)).toBe(true);
    expect(undrawnRounds(state)).toEqual([]);
  });
});

describe('a press that only draws', () => {
  it('draws Semi A, sends nothing, and the plan says the same', () => {
    const state = columnRemovedAfterQuarter();
    const at = (label: string) => indexOf(state, label);
    const plan = nextRoundPlan(state);
    expect(plan).toMatchObject({
      hidden: false,
      sends: [],
      draws: [at('Semi A')],
      staysInPlay: [at('Round 6 Lower')],
      confirm: false,
      roomsToConfirm: [],
      blocked: null,
      held: [],
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    expect(result.state.waterfallSteps.at(-1)).toEqual({ sent: [], drew: [at('Semi A')] });
    expect(roundsInPlay(result.state)).toEqual(indexes(state, 'Round 6 Lower', 'Semi A'));
    expect(result.state.pendingBracketSeeds[at('Round 7 Lower')] ?? []).toEqual(
      state.pendingBracketSeeds[at('Round 7 Lower')] ?? [],
    );
  });

  it('Previous undoes it and leaves the state as it was', () => {
    const state = columnRemovedAfterQuarter();
    const result = advanceTournamentRound(state);
    if (result.status !== 'advanced') throw new Error('the press did not advance');
    const back = goBack(result.state);
    expect(back.waterfallSteps).toEqual(state.waterfallSteps);
    expect(roundsInPlay(back)).toEqual(roundsInPlay(state));
    expect(nextRoundPlan(back).draws).toEqual(nextRoundPlan(state).draws);
  });

  it('is not offered while a round in play is finished: the finished round is sent first, as before', () => {
    const state = columnRemovedAfterQuarter();
    const scored = scoreRound(state, indexOf(state, 'Round 6 Lower'));
    const plan = nextRoundPlan(scored);
    expect(plan.sends).toEqual([indexOf(state, 'Round 6 Lower')]);
  });
});
