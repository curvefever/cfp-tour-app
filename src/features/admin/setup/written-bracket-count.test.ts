import { describe, expect, it } from 'vitest';
import { builtLadder, ladderForm } from '../../../domain/tournament/__tests__/ladder-test-support';
import { rosterFor, testRuntime } from '../../../domain/tournament/__tests__/test-fixtures';
import { generateTournament } from '../../../domain/tournament/generation';
import { removeUnitBeforeStart, reloadRosterBeforeStart } from '../../../domain/tournament/pre-start-edits';
import { addReserveUnit, addWalkUpIndividual } from '../../../domain/tournament/reserves';
import { loadedUnitCount, rosterKeys } from '../../../domain/tournament/roster';
import { createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import { resetTournamentState, withLoadedRoster } from '../../../domain/tournament/tournament-resets';
import type { TournamentState } from '../../../domain/tournament/types';
import { removeRosterUnit } from '../../../domain/tournament/unit-removal';
import { swapIndividualResult } from '../../../domain/tournament/unit-swaps';
import { upperLowerSummary } from './upper-lower-summary';
import { NO_TYPED_COUNT, writtenBracketCount } from './useAppPlan';

/**
 * The number the layered and ladder panels plan for, against the roster's units, which generation counts: after every
 * way the app changes a roster while Setup can be on screen.
 */

const panelsCount = (state: TournamentState) => writtenBracketCount(loadedUnitCount(state), NO_TYPED_COUNT);

function expectTheRosterCounted(state: TournamentState, units: number) {
  expect(rosterKeys(state.players)).toHaveLength(units);
  expect(panelsCount(state)).toBe(units);
}

function loaded(count: number, reserves: string[] = ['Larch', 'Nimbus']): TournamentState {
  return withLoadedRoster(createDefaultTournamentState(), 'ffa-individual', {
    players: rosterFor('ffa-individual', count),
    reserves,
    reserveIndividuals: [],
  });
}

/** The roster loaded and a ladder generated from it, not started. */
function drawn(count: number): TournamentState {
  const result = generateTournament(loaded(count), ladderForm(), testRuntime());
  if (result.status !== 'generated') throw new Error(JSON.stringify(result));
  return result.state;
}

const first = (state: TournamentState) => rosterKeys(state.players)[0];

function added(result: ReturnType<typeof addReserveUnit>): TournamentState {
  if (result.status !== 'added') throw new Error(JSON.stringify(result));
  return result.state;
}

describe('the number of units of a roster', () => {
  it('is none before a roster is loaded, whatever the players say', () => {
    expect(loadedUnitCount(createDefaultTournamentState())).toBeNull();
    expect(
      loadedUnitCount(createDefaultTournamentState({ players: ['Ann'], confirmedCount: null })),
    ).toBeNull();
    expect(panelsCount(createDefaultTournamentState())).toBeNull();
  });
});

describe('before Confirm & Start', () => {
  it.each([
    ['no schedule drawn', loaded(31)],
    ['a ladder drawn', drawn(31)],
  ])('%s: a removal on the Players tab', (_label, state) => {
    expectTheRosterCounted(removeUnitBeforeStart(state, first(state), testRuntime()).state, 30);
  });

  it('a removal after which the draw cannot be redone (a ladder of 21 down to 20)', () => {
    const state = drawn(21);
    const asked = removeUnitBeforeStart(state, first(state), testRuntime());
    expect(asked.confirmClear).toMatch(/^A ladder needs at least 18/);
    expect(asked.state).toBe(state);
    const edit = removeUnitBeforeStart(state, first(state), testRuntime(), { allowClear: true });
    expect(edit.redrawRefusal).toMatch(/^A ladder needs at least 18/);
    expectTheRosterCounted(edit.state, 20);
  });

  it.each([
    ['no schedule drawn', loaded(31)],
    ['a ladder drawn', drawn(31)],
  ])('%s: a reserve admitted, then a walk-up', (_label, state) => {
    const admitted = added(addReserveUnit(state, 'Larch', {}, testRuntime()));
    expectTheRosterCounted(admitted, 32);
    expectTheRosterCounted(added(addWalkUpIndividual(admitted, 'Walker', {}, testRuntime())), 33);
  });

  it('a swap with a reserve in a drawn ladder, and a roster loaded again', () => {
    const state = drawn(31);
    const swapped = swapIndividualResult(state, first(state), 'Larch');
    if (swapped.status !== 'done') throw new Error(JSON.stringify(swapped));
    expectTheRosterCounted(swapped.state, 31);
    const again = reloadRosterBeforeStart(
      drawn(31),
      'ffa-individual',
      { players: rosterFor('ffa-individual', 37), reserves: [], reserveIndividuals: [] },
      testRuntime(),
    );
    expectTheRosterCounted(again.state, 37);
  });
});

describe('after "Back to draft", with the roster changed during play', () => {
  /** The draft the reset builds, whose stored count every reader of Setup can trust. */
  function backToDraft(running: TournamentState, units: number): TournamentState {
    const draft = resetTournamentState(running);
    expect(draft.confirmedCount).toBe(units);
    expectTheRosterCounted(draft, units);
    return draft;
  }

  it('a player removed while the tournament ran: the stored count is the roster’s', () => {
    const running = builtLadder(31);
    backToDraft(removeRosterUnit(running, first(running)), 30);
  });

  it('a late joiner admitted while the table ran: the stored count is the roster’s', () => {
    const running = builtLadder(31);
    backToDraft(added(addWalkUpIndividual(running, 'Walker', { allowLateJoin: true }, testRuntime())), 32);
  });

  it('is what the upper and lower summary, which reads the stored count, plans for', () => {
    const running = builtLadder(31);
    const draft = backToDraft(removeRosterUnit(running, first(running)), 30);
    const form = ladderForm({ scheduleLogic: 'upper-lower' });
    expect(upperLowerSummary(form, draft.confirmedCount)).toMatchObject({
      kind: 'ready',
      heading: expect.stringMatching(/^30 registered · /),
    });
  });

  it('leaves a tournament with no roster loaded without a count', () => {
    expect(resetTournamentState(createDefaultTournamentState()).confirmedCount).toBeNull();
  });
});
