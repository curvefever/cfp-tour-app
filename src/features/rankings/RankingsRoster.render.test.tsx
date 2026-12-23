// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { ManageRoster, ReservePanel } from './RankingsRoster';

/** What the roster panel handed to `updateState`, in order (a state, or the state a function made from the current one). */
const saved: TournamentState[] = [];
let current: TournamentState;

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: current,
    runtime: testRuntime(),
    updateState: (update: TournamentState | ((state: TournamentState) => TournamentState)) =>
      saved.push(typeof update === 'function' ? update(current) : update),
    updateSetup: () => undefined,
    setup: createDefaultSetup(),
  }),
}));

let alerts: string[];
let prompts: Array<string | null>;
let confirms: boolean[];

beforeEach(() => {
  saved.length = 0;
  alerts = [];
  prompts = [];
  confirms = [];
  vi.spyOn(window, 'alert').mockImplementation((message) => void alerts.push(String(message)));
  vi.spyOn(window, 'prompt').mockImplementation(() => prompts.shift() ?? null);
  vi.spyOn(window, 'confirm').mockImplementation(() => confirms.shift() ?? false);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const started = (state: TournamentState): TournamentState => ({ ...state, started: true });

/** Plays on until the round in play is an elimination round: no pooling round, so no late joiners, and nobody out yet. */
function inEliminationRound(state: TournamentState, teamSize: number): TournamentState {
  let next = started(state);
  while (next.rounds[next.curRound].isNoElim) next = pressNextRound(scoreCurrentRound(next, teamSize));
  return next;
}

function show(state: TournamentState) {
  current = state;
  render(<ManageRoster state={state} />);
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

/** Opens the ⇄ box of a unit and swaps with the typed text (Enter); the refusal line under the box, if any. */
function swapWith(unit: string, text: string, button = `Swap ${unit}`): string | null {
  click(button);
  const input = screen.getByRole('textbox', { name: `Replacement for ${unit}` });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  return screen.queryByRole('alert')?.textContent ?? null;
}

const NOT_IN_PLAY = (unit: string) =>
  `Can't swap "${unit}" — it isn't in the current round or waiting for a later one.`;

describe('Manage players: what a refused rename says', () => {
  const players = () => started(generated(20, { scheduleLogic: 'single-elimination' }));

  it('renames to a free name', () => {
    show(players());
    prompts = ['Zed'];
    click('Rename P1');
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect(saved[0].players).toContain('Zed');
    expect(saved[0].players).not.toContain('P1');
  });

  it('says nothing and changes nothing for a cancelled, empty or unchanged name', () => {
    show(players());
    for (const typed of [null, '   ', 'P1']) {
      prompts = [typed];
      click('Rename P1');
    }
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(0);
  });

  it('refuses a name that cannot be stored', () => {
    show(players());
    prompts = ['Bad.Name'];
    click('Rename P1');
    expect(alerts).toEqual([
      `"Bad.Name" contains a character that can't be used (. # $ / [ ]) — pick a different name.`,
    ]);
    expect(saved).toHaveLength(0);
  });

  it('refuses a name another player has', () => {
    show(players());
    prompts = ['  P2 '];
    click('Rename P1');
    expect(alerts).toEqual(['"P2" is already registered — pick a different name.']);
    expect(saved).toHaveLength(0);
  });

  it('refuses the name of a player who left', () => {
    show(removeRosterUnit(players(), 'P3'));
    prompts = ['P3'];
    click('Rename P1');
    expect(alerts).toEqual([
      '"P3" left this tournament earlier — a new player needs a different name (for example "P3 2"). To bring them back instead, use the Absent panel.',
    ]);
    expect(saved).toHaveLength(0);
  });
});

describe('Manage players: what a refused swap says', () => {
  const players = () => started(generated(20, { scheduleLogic: 'single-elimination' }));

  it('swaps for a free name, and the box closes', () => {
    show(players());
    expect(swapWith('P1', 'Zed')).toBeNull();
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect(saved[0].players).toContain('Zed');
    expect(saved[0].withdrawnUnits.map((unit) => unit.name)).toEqual(['P1']);
    expect(screen.queryByRole('textbox', { name: 'Replacement for P1' })).toBeNull();
  });

  it('closes on Cancel and on Escape without a swap, and asks for a name when Enter finds none', () => {
    show(players());
    click('Swap P1');
    click('Cancel swap of P1');
    expect(screen.queryByRole('textbox', { name: 'Replacement for P1' })).toBeNull();
    click('Swap P1');
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Replacement for P1' }), { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Replacement for P1' })).toBeNull();
    expect(swapWith('P1', '  ')).toBe('Enter a name.');
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(0);
  });

  it('refuses a name that cannot be stored, in the box and not in an alert', () => {
    show(players());
    expect(swapWith('P1', 'a/b')).toBe(
      `"a/b" contains a character that can't be used (. # $ / [ ]) — pick a different name.`,
    );
    expect(alerts).toEqual([]);
    expect(screen.getByRole('textbox', { name: 'Replacement for P1' })).toBeTruthy();
  });

  it('refuses a name on the roster, but takes one from the reserves', () => {
    show(players());
    expect(swapWith('P1', 'P2')).toBe('"P2" is already registered — pick a different name.');
    expect(saved).toHaveLength(0);
    cleanup();
    show({ ...players(), reserves: ['Res1'] });
    expect(swapWith('P1', 'Res1')).toBeNull();
    expect(saved).toHaveLength(1);
    expect(saved[0].reserves).toEqual([]);
  });

  it('refuses the name of a player who left', () => {
    show(removeRosterUnit(players(), 'P3'));
    expect(swapWith('P1', 'P3')).toBe(
      '"P3" left this tournament earlier — a new player needs a different name (for example "P3 2"). To bring them back instead, use the Absent panel.',
    );
  });

  it('says the unit is not in play when the engine refuses the swap', () => {
    // An elimination round in play: a unit on the roster that has no seat is not in play.
    const state = inEliminationRound(
      generated(24, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
      0,
    );
    show({ ...state, players: [...(state.players as string[]), 'Ghost'] });
    expect(swapWith('Ghost', 'Zed')).toBe(NOT_IN_PLAY('Ghost'));
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(0);
  });
});

describe('Manage teams: the team box', () => {
  const teamsOf8 = () => generated(8, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination' });
  const members = (state: TournamentState) =>
    (state.players as TournamentTeam[])[0].members.map((m) => m?.name);

  it('before the start a click confirms every member of the team', () => {
    const state = teamsOf8();
    show({ ...state, started: false });
    click('All of Team 1 present');
    expect(Object.keys(saved[0].confirmations).sort()).toEqual(members(state).sort());
    expect(saved[0].declaredAbsent).toEqual({});
  });

  it('after the start a click declares every member absent from the round in play', () => {
    const state = started(teamsOf8());
    show(state);
    click('All of Team 1 present');
    expect(saved[0].declaredAbsent).toEqual(Object.fromEntries(members(state).map((name) => [name, 0])));
  });

  it('a team with every member declared reads absent, and a click marks it back', () => {
    const state = started(teamsOf8());
    const declared = { ...state, declaredAbsent: Object.fromEntries(members(state).map((n) => [n, 0])) };
    show(declared);
    const box = screen.getByRole('button', { name: 'Team 1 absent' });
    expect(box.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(box);
    expect(saved[0].declaredAbsent).toEqual({});
  });

  it('a team with one member declared is present: its box still reads present', () => {
    const state = started(teamsOf8());
    show({ ...state, declaredAbsent: { [members(state)[0] as string]: 0 } });
    expect(screen.getByRole('button', { name: 'All of Team 1 present' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });
});

describe('Manage teams: what a refused change says', () => {
  const teamState = (extra: Partial<TournamentState> = {}) =>
    started({
      ...generated(8, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination' }),
      ...extra,
    });
  const reserveTeam = (id: string, name: string): TournamentTeam => ({
    teamId: id,
    teamName: name,
    members: [{ name: `${id}a` }, { name: `${id}b` }],
  });

  it('renames a team to a free name', () => {
    show(teamState());
    prompts = ['Reds'];
    click('Rename team Team 1');
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[])[0].teamName).toBe('Reds');
  });

  it('refuses a team name that cannot be stored, or is taken, and stays silent for a cancelled name', () => {
    show(teamState());
    prompts = ['Bad#Name'];
    click('Rename team Team 1');
    prompts = ['Team 2'];
    click('Rename team Team 1');
    prompts = [null];
    click('Rename team Team 1');
    expect(alerts).toEqual([
      `"Bad#Name" contains a character that can't be used (. # $ / [ ]) — pick a different name.`,
      'A team called "Team 2" is already registered — pick a different name.',
    ]);
    expect(saved).toHaveLength(0);
  });

  it('swaps a team for a reserve team typed by its name', () => {
    show(teamState({ reserves: [reserveTeam('rt1', 'Reserve 1')] }));
    expect(swapWith('Team 1', 'Reserve 1', 'Swap team Team 1')).toBeNull();
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[]).map((team) => team.teamId)).toContain('rt1');
  });

  it('takes a reserve team only by its exact name', () => {
    show(teamState({ reserves: [reserveTeam('rt1', 'Reserve 1')] }));
    expect(swapWith('Team 1', 'reserve 1', 'Swap team Team 1')).toMatch(/no players/i);
    expect(saved).toHaveLength(0);
  });

  it('refuses a walk-up team with a player of another team, but not of the team that goes out', () => {
    show(teamState());
    expect(swapWith('Team 1', 'Newcomers, a1, Bo', 'Swap team Team 1')).toBe(
      '"a1" is already registered in team Team 2 — pick a different name.',
    );
    expect(saved).toHaveLength(0);
    const input = screen.getByRole('textbox', { name: 'Replacement for Team 1' });
    fireEvent.change(input, { target: { value: 'Newcomers, a0, Bo' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(saved).toHaveLength(1);
  });

  it('refuses a member name another player has, and takes it in other capitals', () => {
    show(teamState());
    prompts = ['a1'];
    click('Rename a0');
    expect(alerts).toEqual(['"a1" is already registered in team Team 2 — pick a different name.']);
    prompts = [' a0 '];
    click('Rename a0');
    expect(alerts).toHaveLength(1);
    expect(saved).toHaveLength(0);
    prompts = ['A1'];
    click('Rename a0');
    expect((saved[0].players as TournamentTeam[])[0].members[0]?.name).toBe('A1');
  });

  it('says why a walk-up team with a registered player is not added', () => {
    current = teamState();
    render(<ReservePanel state={current} />);
    fireEvent.change(screen.getByRole('textbox', { name: 'A new team: name and players' }), {
      target: { value: 'Newcomers, a1, Bo' },
    });
    click('＋ Add new team');
    expect(alerts).toEqual(['"a1" is already registered in team Team 2 — pick a different name.']);
    expect(saved).toHaveLength(0);
  });

  it('swaps a team for a walk-up team typed as a line', () => {
    show(teamState());
    expect(swapWith('Team 1', 'Newcomers, Anna, Bo', 'Swap team Team 1')).toBeNull();
    expect((saved[0].players as TournamentTeam[]).map((team) => team.teamName)).toContain('Newcomers');
  });

  it('refuses a walk-up team with no players, one that cannot be stored, and one with a taken name', () => {
    show(teamState());
    expect(swapWith('Team 1', 'Newcomers', 'Swap team Team 1')).toMatch(/no players/i);
    const input = screen.getByRole('textbox', { name: 'Replacement for Team 1' });
    const type = (value: string) => {
      fireEvent.change(input, { target: { value } });
      fireEvent.keyDown(input, { key: 'Enter' });
      return screen.getByRole('alert').textContent;
    };
    expect(type('Newcomers, A.b, C')).toBe(
      `"A.b" contains a character that can't be used (. # $ / [ ]) — pick a different name.`,
    );
    expect(type('Team 2, Anna, Bo')).toBe(
      'A team called "Team 2" is already registered — pick a different name.',
    );
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(0);
  });

  it('says the team is not in play when the engine refuses the swap', () => {
    const state = inEliminationRound(
      generated(8, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
      2,
    );
    const ghost = reserveTeam('ghost', 'Ghost team');
    show({ ...state, players: [...(state.players as TournamentTeam[]), ghost] });
    expect(swapWith('Ghost team', 'Fresh, Anna, Bo', 'Swap team Ghost team')).toBe(NOT_IN_PLAY('Ghost team'));
    expect(alerts).toEqual([]);
    expect(saved).toHaveLength(0);
  });

  it('never refuses a team removal: the strict odd-count setting governs generation only', () => {
    const state = teamState();
    const strict = {
      ...state,
      gamemodeConfig: { ...state.gamemodeConfig, oddCountStrategy: 'none' as const },
    };
    expect(strict.assignments[strict.curRound].some((entry) => entry.name === 't1')).toBe(true);
    show(strict);
    confirms = [true];
    click('Remove team Team 1');
    expect(alerts).toEqual([]);
    expect(window.confirm).toHaveBeenCalledTimes(1);
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[]).map((team) => team.teamId)).not.toContain('t1');
  });

  it('asks before it removes a team, and removes it once confirmed', () => {
    show(teamState());
    confirms = [false];
    click('Remove team Team 1');
    expect(saved).toHaveLength(0);
    confirms = [true];
    click('Remove team Team 1');
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[]).map((team) => team.teamId)).not.toContain('t1');
  });

  it('renames a member, and refuses a member name that cannot be stored', () => {
    show(teamState());
    prompts = ['Bad$Name'];
    click('Rename a0');
    expect(alerts).toEqual([
      `"Bad$Name" contains a character that can't be used (. # $ / [ ]) — pick a different name.`,
    ]);
    expect(saved).toHaveLength(0);
    prompts = ['Zara'];
    click('Rename a0');
    expect(saved).toHaveLength(1);
    expect((saved[0].players as TournamentTeam[])[0].members[0]?.name).toBe('Zara');
  });
});

describe('Manage players before the start: a removal whose redraw is refused', () => {
  /** 12 players, single elimination with no pooling: the draw can't be redone for 11. */
  const drawn = () => generated(12, { scheduleLogic: 'single-elimination', poolingPhase: 'none' });

  it('Cancel on the second question changes nothing: the unit stays, the schedule stays drawn, no alert', () => {
    show(drawn());
    confirms = [true, false];
    click('Remove P3');
    expect(window.confirm).toHaveBeenCalledTimes(2);
    expect(String(vi.mocked(window.confirm).mock.calls[1][0])).toContain('at least 12');
    expect(saved).toHaveLength(0);
    expect(alerts).toEqual([]);
  });

  it('OK withdraws the unit, clears the schedule and says so', () => {
    show(drawn());
    confirms = [true, true];
    click('Remove P3');
    expect(saved).toHaveLength(1);
    expect(saved[0].players).toHaveLength(11);
    expect(saved[0].players).not.toContain('P3');
    expect(saved[0].withdrawnUnits).toMatchObject([{ name: 'P3', reason: 'removed' }]);
    expect(saved[0].rounds).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain('The schedule was cleared');
  });
});
