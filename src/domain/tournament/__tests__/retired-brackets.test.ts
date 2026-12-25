import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { generateTournament } from '../generation';
import { checkLadderPlan } from '../ladder-replan';
import { checkLayeredPlan } from '../layered-replan';
import { removeUnitBeforeStart } from '../pre-start-edits';
import { isFinalComplete } from '../rankings';
import { addWalkUpIndividual } from '../reserves';
import { retiredLogicRefusal, withoutRetiredLogic } from '../retired-brackets';
import { withFormMatchFormats } from '../round-match-formats';
import { isUpperLowerBracket } from '../rule-versions';
import { applyStageMatchEdit, stageMatchScope } from '../stage-match-edit';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { applyHandGraphEdit } from '../waterfall-live-edit';
import { playToBracketEntry, pressed, resolveEveryTie, scoreRound } from './dependency-play-fixtures';
import { loadStored } from './old-tournaments-pins';
import {
  retiredUpperLower,
  retiredUpperLowerForm,
  retiredUpperLowerText,
} from './retired-brackets/retired-upper-lower';
import { rosterFor, testRuntime } from './test-fixtures';

/** The brackets the app no longer makes (`retired-brackets.ts`): what a stored one still does, and what a form reads. */

const REFUSAL =
  'The upper and lower bracket is no longer in the app. Choose the layered bracket in Setup and generate again.';

/** A tournament stored before the code went, as the app loads it. */
const frozen = (name: string): TournamentState =>
  loadStored(JSON.parse(readFileSync(new URL(`./retired-brackets/${name}.json`, import.meta.url), 'utf8')));

const bracketRounds = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);

const firstName = (state: TournamentState) => (state.players as string[])[0];

const addLate = (state: TournamentState) => {
  const joined = addWalkUpIndividual(state, 'Late', { allowLateJoin: true }, testRuntime());
  if (joined.status !== 'added') throw new Error(JSON.stringify(joined));
  return joined.state;
};

/** The last table round scored and ready to be sent on, the state Next Round goes into the bracket from. */
function onTheLastTableRound(start: TournamentState): TournamentState {
  const first = start.rounds.findIndex((round) => round.isWaterfall);
  let state = start;
  while (state.curRound < first - 1) {
    state = pressed(resolveEveryTie(scoreRound(state, state.curRound), state.curRound));
  }
  return resolveEveryTie(scoreRound(state, state.curRound), state.curRound);
}

describe.each(['upper-lower-31-table', 'upper-lower-31-table-v1'])('%s, stored in its table', (name) => {
  it('is an upper and lower bracket, with 31 in it', () => {
    const state = frozen(name);
    expect(bracketLogicOf(state)).toBe('upper-lower');
    expect(state.players).toHaveLength(31);
    expect(state.settings?.scheduleLogic).toBe('upper-lower');
  });

  it('takes a removal and a late joiner with no re-work and no card, and goes on to its bracket', () => {
    const state = frozen(name);
    const removed = removeRosterUnit(state, firstName(state));
    const joined = addLate(removed);
    for (const edited of [removed, joined]) {
      expect(bracketRounds(edited)).toEqual(bracketRounds(state));
      expect(edited.gamemodeConfig).toEqual(state.gamemodeConfig);
      expect([checkLayeredPlan(edited).kind, checkLadderPlan(edited).kind]).toEqual(['none', 'none']);
    }
    const entered = playToBracketEntry(joined);
    expect(entered.rounds[entered.curRound].isWaterfall).toBe(true);
  });

  it('refuses Next Round at the entry where fewer are left than it takes', () => {
    const state = onTheLastTableRound(frozen(name));
    const short = removeRosterUnit(state, firstName(state));
    expect(advanceTournamentRound(short)).toMatchObject({ status: 'blocked', reason: 'too-few-units' });
  });
});

describe('a stored upper and lower bracket', () => {
  it('opens in the middle of its bracket and plays on', () => {
    const state = frozen('upper-lower-37-bracket');
    expect(state.rounds[state.curRound].isWaterfall).toBe(true);
    const next = pressed(resolveEveryTie(scoreRound(state, state.curRound), state.curRound));
    expect(next.curRound).toBeGreaterThan(state.curRound);
  });

  it('opens finished, its uneven-wins Final decided', () => {
    const state = frozen('upper-lower-1v1-uneven-wins-finished');
    expect(isFinalComplete(state)).toBe(true);
    expect(state.rounds.at(-1)?.winTargets?.map((target) => target.wins)).toEqual([1, 2]);
  });

  it('names its bracket rounds as before, and changes their formats live', () => {
    const state = frozen('upper-lower-31-table');
    const scope = stageMatchScope(state);
    expect(scope.kind === 'stages' && scope.stages.map((stage) => stage.label)).toContain(
      'Upper and lower rounds',
    );
    const changed = applyStageMatchEdit(state, { semis: { games: 1, bestOf: 3 } });
    if (!changed.ok) throw new Error(changed.error);
    const semis = bracketRounds(changed.state).filter((round) => round.customLabel?.startsWith('Semi-Final'));
    expect(semis.map((round) => round.bestOf)).toEqual([3, 3]);
  });

  it('drawn and not started, keeps a Semis format taken from the Setup form', () => {
    const state = retiredUpperLower(31, { qualAdv: '32' });
    const form = retiredUpperLowerForm({ qualAdv: '32', semisBestOf: '3' });
    expect(withFormMatchFormats(state, form).gamemodeConfig.semisBestOf).toBe(3);
  });

  it('becomes a Custom bracket by a hand edit of its graph', () => {
    const state = frozen('upper-lower-31-table');
    const text = retiredUpperLowerText(31, retiredUpperLowerForm({ qualAdv: '32' }));
    const edited = applyHandGraphEdit(state, text);
    if (!edited.ok) throw new Error(edited.error);
    expect(isUpperLowerBracket(edited.state)).toBe(false);
  });
});

describe('generating with a retired logic', () => {
  it('is refused, in words that name the layered bracket', () => {
    const form = retiredUpperLowerForm();
    const current = createDefaultTournamentState({
      confirmedCount: 31,
      players: rosterFor(form.gameFormat, 31),
    });
    expect(generateTournament(current, form, testRuntime())).toEqual({ status: 'invalid', message: REFUSAL });
  });

  it('is refused too when a roster change before the start would draw a stored one again', () => {
    const state = retiredUpperLower(31, { qualAdv: '32' });
    const edit = removeUnitBeforeStart(state, firstName(state), testRuntime());
    expect(edit.confirmClear).toBe(REFUSAL);
    expect(edit.state).toBe(state);
  });

  it('refuses no logic the app still has', () => {
    expect(retiredLogicRefusal('layered')).toBeNull();
    expect(retiredLogicRefusal('single-elimination')).toBeNull();
  });
});

describe('a Setup form that names a retired logic', () => {
  it('reads as the logic that took its place, the form given left as it was', () => {
    const form = createDefaultSetup({ scheduleLogic: 'upper-lower' });
    expect(withoutRetiredLogic(form).scheduleLogic).toBe('layered');
    expect(form.scheduleLogic).toBe('upper-lower');
    const layered = createDefaultSetup({ scheduleLogic: 'layered' });
    expect(withoutRetiredLogic(layered)).toBe(layered);
  });
});
