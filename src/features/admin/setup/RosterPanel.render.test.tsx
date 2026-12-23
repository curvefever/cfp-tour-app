// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generated, testRuntime } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { PersistedSetup, TournamentState } from '../../../domain/tournament/types';
import { RosterPanel } from './RosterPanel';

let current: { state: TournamentState; setup: PersistedSetup };
/** What the panel handed to `updateState`, in order. */
const saved: TournamentState[] = [];
/** What the panel wrote into Setup's form after a Load, in order. */
const boxes: PersistedSetup[] = [];
let loaded: number;
let alerts: string[];

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    ...current,
    runtime: testRuntime(),
    updateState: (next: TournamentState) => saved.push(next),
    updateSetup: (update: (setup: PersistedSetup) => PersistedSetup) => {
      boxes.push(update(current.setup));
    },
  }),
}));

beforeEach(() => {
  saved.length = 0;
  boxes.length = 0;
  loaded = 0;
  alerts = [];
  vi.spyOn(window, 'alert').mockImplementation((message) => void alerts.push(String(message)));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function load(setup: Partial<PersistedSetup>) {
  current = { state: createDefaultTournamentState(), setup: createDefaultSetup(setup) };
  render(<RosterPanel onLoaded={() => (loaded += 1)} />);
  fireEvent.click(screen.getByRole('button', { name: 'Load roster & reserves' }));
}

const unstorable = (name: string) =>
  `"${name}" contains a character that can't be used (. # $ / [ ]) — pick a different name.`;

describe('Load roster & reserves, players: the first problem of a typed roster', () => {
  const players = (roster: string, reserves = '') => load({ gameFormat: 'ffa-individual', roster, reserves });

  it('loads a good roster and says how many', () => {
    players('Ann\nBob\nCy', 'Dee');
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect(saved[0].players).toEqual(['Ann', 'Bob', 'Cy']);
    expect(saved[0].reserves).toEqual(['Dee']);
    expect(loaded).toBe(1);
  });

  it('refuses a name that cannot be stored, in the roster or in the reserves', () => {
    players('Ann\nB.ob');
    expect(alerts).toEqual([unstorable('B.ob')]);
    cleanup();
    alerts.length = 0;
    players('Ann\nBob', 'Cy/x');
    expect(alerts).toEqual([unstorable('Cy/x')]);
    expect(saved).toHaveLength(0);
    expect(loaded).toBe(0);
  });

  it('refuses a name used twice across the roster and the reserves', () => {
    players('Ann\nBob', 'Ann');
    expect(alerts).toEqual([
      'These name(s) are used more than once across the roster and reserves — every player needs a unique name:\n\nAnn',
    ]);
    expect(saved).toHaveLength(0);
  });

  it('names a name that cannot be stored before a name used twice', () => {
    players('A.b\nA.b\nBob\nBob');
    expect(alerts).toEqual([unstorable('A.b')]);
  });
});

describe('Load roster & reserves, teams: the first problem of a typed roster', () => {
  const teams = (roster: string, reserves = '', reserveIndividuals = '') =>
    load({ gameFormat: 'team-2v2', roster, reserves, reserveIndividuals });
  const duplicateMessage = (names: string) =>
    `These team name(s) are used more than once across the roster and reserves — every team needs a unique name:\n\n${names}`;
  const emptyMessage = (names: string) =>
    `These team(s) have no players listed at all — add at least one "TeamName, Player1, ..." member, or remove the line:\n\n${names}`;

  it('loads good teams', () => {
    teams('Red, Ann, Bob\nBlue, Cy, Dee', 'Green, Eve, Fay', 'Gus');
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect(loaded).toBe(1);
  });

  it('refuses a team, member or individual reserve name that cannot be stored', () => {
    teams('Red, An.n, Bob');
    expect(alerts).toEqual([unstorable('An.n')]);
    cleanup();
    alerts.length = 0;
    teams('Red, Ann, Bob', '', 'Gu#s');
    expect(alerts).toEqual([unstorable('Gu#s')]);
    cleanup();
    alerts.length = 0;
    teams('Re/d, Ann, Bob');
    expect(alerts).toEqual([unstorable('Re/d')]);
    expect(saved).toHaveLength(0);
  });

  it('refuses a team with no players listed, naming each such team', () => {
    teams('Red\nBlue, Cy, Dee', 'Green');
    expect(alerts).toEqual([emptyMessage('Red\nGreen')]);
    expect(saved).toHaveLength(0);
  });

  it('refuses a team name used twice across the roster and the reserves', () => {
    teams('Red, Ann, Bob\nBlue, Cy, Dee', 'Red, Eve, Fay');
    expect(alerts).toEqual([duplicateMessage('Red')]);
    expect(saved).toHaveLength(0);
  });

  it('puts the checks in this order when a typed roster has two problems: stored names, empty teams, duplicates', () => {
    teams('Re.d\nRe.d');
    expect(alerts).toEqual([unstorable('Re.d')]);
    cleanup();
    alerts.length = 0;
    teams('Red\nRed');
    expect(alerts).toEqual([emptyMessage('Red\nRed')]);
    cleanup();
    alerts.length = 0;
    teams('Red, Ann, Bob\nRed, Cy, Dee');
    expect(alerts).toEqual([duplicateMessage('Red')]);
  });
});

describe('Load roster & reserves, teams: a player is listed once', () => {
  const teams = (roster: string, reserves = '', reserveIndividuals = '') =>
    load({ gameFormat: 'team-2v2', roster, reserves, reserveIndividuals });

  it.each([
    ['twice in one team', 'Red, Ann, Ann', '', '', 'Ann — Red (2 times)'],
    ['in two teams', 'Red, Ann, Bob\nBlue, Ann, Dee', '', '', 'Ann — Red, Blue'],
    [
      'in a team and a reserve team',
      'Red, Ann, Bob',
      'Green, Ann, Fay',
      '',
      'Ann — Red, Green (reserve team)',
    ],
    [
      'in a reserve team and among the individual reserves',
      'Red, Cy, Bob',
      'Green, Ann, Fay',
      'Ann',
      'Ann — Green (reserve team), individual reserves',
    ],
    [
      'twice among the individual reserves',
      'Red, Cy, Bob',
      '',
      'Ann\nAnn',
      'Ann — individual reserves (2 times)',
    ],
  ])('refuses a player listed %s, and stores nothing', (_, roster, reserves, individuals, line) => {
    teams(roster, reserves, individuals);
    expect(alerts).toEqual([
      `These player(s) are listed more than once across the roster and reserves — every player can be listed only once:\n\n${line}`,
    ]);
    expect(saved).toHaveLength(0);
    expect(loaded).toBe(0);
  });

  it.each([
    ['names that differ only in capitals', 'Red, Ann, ann\nBlue, ANN, Dee'],
    ['teams called like their own player or another team’s', 'Ann, Ann, Bob\nBlue, Red, Dee\nRed, Blue'],
    ['vacant slots', 'Red, Ann\nBlue, Cy'],
  ])('loads %s', (_, roster) => {
    teams(roster);
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
  });
});

describe('Load roster & reserves compares with the roster in use', () => {
  const inUse = createDefaultTournamentState({
    players: ['Ann', 'Bob', 'Cy'],
    reserves: ['Dee'],
    confirmedCount: 3,
    withdrawnUnits: [{ name: 'Eve', label: 'Eve', members: null, playedAnyMatch: false, reason: 'removed' }],
  });
  const loadOver = (setup: Partial<PersistedSetup>) => {
    current = { state: inUse, setup: createDefaultSetup({ gameFormat: 'ffa-individual', ...setup }) };
    render(<RosterPanel onLoaded={() => (loaded += 1)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load roster & reserves' }));
  };

  it('says nothing changed, and stores nothing, when the boxes show the roster in use', () => {
    loadOver({ roster: 'Ann\nBob\nCy', reserves: 'Dee' });
    expect(saved).toHaveLength(0);
    expect(screen.getByText(/nothing changed/)).toBeTruthy();
  });

  it('skips a unit removed earlier, names it, and rewrites the boxes from the stored roster', () => {
    loadOver({ roster: 'Ann\nEve\nBob\nCy\nFay', reserves: 'Dee' });
    expect(saved[0].players).toEqual(['Ann', 'Bob', 'Cy', 'Fay']);
    expect(screen.getByText(/skipped, removed or swapped out earlier: Eve/)).toBeTruthy();
    expect(boxes.at(-1)).toMatchObject({ roster: 'Ann\nBob\nCy\nFay', reserves: 'Dee' });
  });
});

describe('Load roster & reserves when the drawn schedule cannot be redone', () => {
  const eight = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].join('\n');
  const loadEight = () => {
    current = {
      state: generated(12, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
      setup: createDefaultSetup({ gameFormat: 'ffa-individual', roster: eight }),
    };
    render(<RosterPanel onLoaded={() => (loaded += 1)} />);
    fireEvent.click(screen.getByRole('button', { name: 'Load roster & reserves' }));
  };

  it('asks first, and Cancel loads nothing and keeps the boxes as typed', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    loadEight();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(String(confirm.mock.calls[0][0])).toContain('at least 12');
    expect(saved).toHaveLength(0);
    expect(boxes).toHaveLength(0);
    expect(screen.getByText(/Roster not loaded/)).toBeTruthy();
  });

  it('OK loads the roster and clears the schedule', () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    loadEight();
    expect(saved).toHaveLength(1);
    expect(saved[0].rounds).toEqual([]);
    expect(saved[0].players).toHaveLength(8);
    expect(screen.getByText(/schedule cleared: .*at least 12/)).toBeTruthy();
  });
});
