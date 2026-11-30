// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ladderAt } from '../../../domain/tournament/__tests__/ladder-test-support';
import {
  rosterFor,
  startedState,
  testRuntime,
  type Setup,
} from '../../../domain/tournament/__tests__/test-fixtures';
import { generateTournament } from '../../../domain/tournament/generation';
import { addWalkUpIndividual } from '../../../domain/tournament/reserves';
import { rosterKeys } from '../../../domain/tournament/roster';
import { upperLowerKeptPlayOf, upperLowerPlayOf } from '../../../domain/tournament/rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { TournamentState } from '../../../domain/tournament/types';
import { removeRosterUnit } from '../../../domain/tournament/unit-removal';
import { RunningWaterfallPanel } from './RunningWaterfallPanel';
import { UpperLowerPlanCard } from './UpperLowerPlanCard';

let current: TournamentState;
/** What the card handed to `updateState`, in order. */
const saved: TournamentState[] = [];

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: current, updateState: (next: TournamentState) => saved.push(next) }),
}));

beforeEach(() => {
  saved.length = 0;
});

afterEach(cleanup);

function built(count: number, setup: Setup = {}): TournamentState {
  const form = createDefaultSetup({
    scheduleLogic: 'upper-lower',
    gameFormat: 'ffa-individual',
    poolingPhase: 'qual-table',
    qualAdv: '32',
    ...setup,
  });
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
      form,
      testRuntime(),
    ),
  );
}

const without = (state: TournamentState) => removeRosterUnit(state, rosterKeys(state.players)[0]);

/** 31 in the bracket, and a late joiner: the plan in use still starts the bracket. */
function oneJoined(): TournamentState {
  const result = addWalkUpIndividual(built(31), 'Newcomer', { allowLateJoin: true });
  if (result.status !== 'added') throw new Error(JSON.stringify(result));
  return result.state;
}

const element = (id: string) => document.getElementById(id) as HTMLElement;
const card = () => document.getElementById('upper-lower-plan-card');
const button = (name: string) => screen.queryByRole('button', { name });

function show(state: TournamentState) {
  current = state;
  return render(<UpperLowerPlanCard state={current} />);
}

describe('the card for a new plan of an upper and lower bracket', () => {
  it('is not shown while the plan in use is the plan, nor for a ladder', () => {
    show(built(31)).unmount();
    show(ladderAt(4));
    expect(card()).toBeNull();
  });

  it('says how many there are, then shows both plans, one above the other', () => {
    show(oneJoined());
    expect(card()?.textContent).toContain(
      'A NEW PLAN FOR THE BRACKET32 players now, and the plan in use was made for 31. Nothing changes until you use the new plan.',
    );
    const inUse = element('upper-lower-plan-in-use');
    const next = element('upper-lower-plan-new');
    // Counted from the units in the roster: no "registered", and no "expected to play", which is Setup's estimate.
    expect(inUse.querySelector('p')?.textContent).toBe('31 players · 31 in the bracket · 0 out at the table');
    expect(next.querySelector('p')?.textContent).toBe('32 players · 32 in the bracket · 0 out at the table');
    expect(inUse.textContent).toContain('upper 8, 8 · lower 8, 7');
    expect(next.textContent).toContain('upper 8, 8 · lower 8, 8');
    expect(next.textContent).toContain('1–4 → Semi-Final A · 5–8 → Round 5 - Lower');
    expect(inUse.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('counts those out at the table from the units, in the format’s own word: 9 teams, then 7', () => {
    const groups = {
      gameFormat: 'team-2v2',
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit: 'fair-cut',
      oddCountStrategy: 'bye',
    } as const;
    show(without(without(built(9, groups))));
    expect(card()?.textContent).toContain('7 teams now, and the plan in use was made for 9.');
    const heading = (id: string) => element(id).querySelector('p')?.textContent;
    expect(heading('upper-lower-plan-in-use')).toBe('9 teams · 8 in the bracket · 1 out at the table');
    expect(heading('upper-lower-plan-new')).toBe('7 teams · 4 in the bracket · 3 out at the table');
  });

  it('has the two buttons and nothing to type', () => {
    show(oneJoined());
    expect(button('Use the new plan')).toBeTruthy();
    expect(button('Keep the current plan')).toBeTruthy();
    expect(document.getElementById('upper-lower-plan-fields')).toBeNull();
    expect(card()?.querySelectorAll('input')).toHaveLength(0);
    expect(card()?.textContent).not.toContain('Typed numbers');
  });

  it('"Use the new plan" saves it; "Keep the current plan" records the number', () => {
    show(oneJoined());
    fireEvent.click(button('Use the new plan') as HTMLElement);
    expect([upperLowerPlayOf(saved[0]), saved[0].cfg.qualAdv]).toEqual([32, 32]);
    fireEvent.click(button('Keep the current plan') as HTMLElement);
    expect([upperLowerPlayOf(saved[1]), upperLowerKeptPlayOf(saved[1])]).toEqual([31, 32]);
  });

  it('where the plan in use cannot start the bracket, says why in place of "Keep the current plan"', () => {
    show(without(built(31)));
    expect(button('Keep the current plan')).toBeNull();
    expect(element('upper-lower-plan-cannot-keep').textContent).toBe(
      "The plan in use takes 31 in the bracket and 30 are left: it can't start the bracket.",
    );
    expect(button('Use the new plan')).toBeTruthy();
  });

  it('says under the new plan that an "Upper rooms" no longer seats, and clears it when used', () => {
    show(without(without(built(29, { upperLowerUpper: '16' }))));
    expect(element('upper-lower-plan-even-split').textContent).toBe(
      "Upper rooms (16) can't be seated with 27 in the bracket: the new plan splits the rooms evenly, and using it clears that number.",
    );
    expect(element('upper-lower-plan-new').textContent).toContain('upper 7, 7 · lower 7, 6');
    fireEvent.click(button('Use the new plan') as HTMLElement);
    expect(saved[0].settings?.upperLowerUpper).toBe('');
  });

  it('says nothing of "Upper rooms" where none was lost', () => {
    show(oneJoined());
    expect(document.getElementById('upper-lower-plan-even-split')).toBeNull();
  });

  it('sits under the live fields in the running Admin, which say a new plan is offered there', () => {
    current = without(built(29, { upperLowerUpper: '16' }));
    current = without(current);
    render(<RunningWaterfallPanel state={current} />);
    const fields = element('upper-lower-live-fields');
    expect(fields.textContent).toContain('When it changes, a new plan is offered below');
    expect(element('upper-lower-fallback').textContent).toMatch(/The new plan splits the rooms evenly\.$/);
    expect(fields.compareDocumentPosition(card() as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
