// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { ManageRoster } from './RankingsRoster';

/** The "Removed: … ↺ Undo" lines of the Manage panels: what they list, what a click does, and what the removal asks first. */
const saved: TournamentState[] = [];
let current: TournamentState;

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: current,
    runtime: testRuntime(),
    updateState: (update: TournamentState | ((state: TournamentState) => TournamentState)) =>
      saved.push(typeof update === 'function' ? update(current) : update),
    // A pre-start roster edit also rewrites Setup's roster boxes (`useRosterApp`); these tests don't read them.
    updateSetup: () => {},
  }),
}));

let alerts: string[];
let confirms: boolean[];
let confirmTexts: string[];

beforeEach(() => {
  saved.length = 0;
  alerts = [];
  confirms = [];
  confirmTexts = [];
  vi.spyOn(window, 'alert').mockImplementation((message) => void alerts.push(String(message)));
  vi.spyOn(window, 'confirm').mockImplementation((message) => {
    confirmTexts.push(String(message));
    return confirms.shift() ?? false;
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const FFA = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '1',
  nonCountingRounds: '0',
  qualAdv: '24',
} as const;

function show(state: TournamentState) {
  cleanup();
  current = state;
  render(<ManageRoster state={state} />);
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const removedLines = () => screen.queryByRole('group', { name: 'Removed' });
const started37 = () => ({ ...scoreCurrentRound(generated(37, FFA), 0), started: true });

describe('the removal confirmation', () => {
  it('says that a removal before the start can be undone until the start', () => {
    show(generated(37, FFA));
    confirms = [true];
    click('Remove P5');
    expect(confirmTexts).toEqual(['Remove "P5" from the tournament? You can undo it until the start.']);
  });

  it('says that a removal after the start can be undone while the round is in play', () => {
    show(started37());
    confirms = [false];
    click('Remove P5');
    expect(confirmTexts).toEqual([
      'Remove "P5" from the tournament? You can undo it while this round is in play.',
    ]);
    expect(saved).toHaveLength(0);
  });
});

describe('a removal in the round in play', () => {
  it('lists the removed player, and the undo puts the player back with their score', () => {
    const state = started37();
    show(state);
    expect(removedLines()).toBeNull();
    confirms = [true];
    click('Remove P5');
    const removed = saved[0];
    show(removed);
    expect(removedLines()?.textContent).toContain('Removed:');
    expect(removedLines()?.textContent).toContain('P5');
    click('Undo the removal of P5');
    const back = saved[1];
    expect(back.withdrawnUnits).toEqual([]);
    expect(sameStoredValue(back, state)).toBe(true);
    show(back);
    expect(removedLines()).toBeNull();
  });

  it('lists the newest removal first, one line each', () => {
    const state = started37();
    const removed = removeRosterUnit(removeRosterUnit(state, 'P5'), 'P30');
    show(removed);
    const lines = removedLines()?.textContent ?? '';
    expect(lines.indexOf('P30')).toBeGreaterThan(-1);
    expect(lines.indexOf('P30')).toBeLessThan(lines.indexOf('P5'));
  });

  it('shows no line once the round has moved on', () => {
    const removed = removeRosterUnit(started37(), 'P5');
    show(removed);
    expect(removedLines()).not.toBeNull();
    show(pressNextRound(removed));
    expect(removedLines()).toBeNull();
  });
});

describe('a removal before Confirm & Start', () => {
  it('puts the player back in the roster and the redrawn schedule', () => {
    const start = generated(37, FFA);
    show(start);
    confirms = [true];
    click('Remove P5');
    show(saved[0]);
    click('Undo the removal of P5');
    const back = saved[1];
    expect(back.players).toEqual(start.players);
    expect(back.confirmedCount).toBe(37);
    expect(back.assignments[0].some((entry) => entry.name === 'P5')).toBe(true);
    expect(back.withdrawnUnits).toEqual([]);
  });

  it('a removed team is listed by its team name, and comes back whole', () => {
    const start = generated(8, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination' });
    show(start);
    confirms = [true];
    click('Remove team Team 1');
    show(saved[0]);
    expect(removedLines()?.textContent).toContain('Team 1');
    click('Undo the removal of Team 1');
    const back = saved[1];
    expect((back.players as TournamentTeam[]).map((team) => team.teamId)).toEqual(
      (start.players as TournamentTeam[]).map((team) => team.teamId),
    );
  });
});

describe('a removal before Confirm & Start that cannot be undone as drawn', () => {
  it('tells why and changes nothing when the schedule cannot be redone', () => {
    show(generated(37, FFA));
    confirms = [true];
    click('Remove P5');
    const { settings: _settings, ...withoutSettings } = saved[0];
    show(withoutSettings);
    click('Undo the removal of P5');
    expect(saved).toHaveLength(1);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('"P5" could not be put back');
  });
});
