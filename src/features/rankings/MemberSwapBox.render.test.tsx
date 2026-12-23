// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import type { PersistedSetup, TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { ManageRoster } from './RankingsRoster';

/** The ⇄ box of a member and the fill box of a vacant slot: a name, or an individual reserve's name. */
let current: TournamentState;
let setupNow: PersistedSetup;

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: current,
    setup: setupNow,
    runtime: testRuntime(),
    updateState: (update: TournamentState | ((state: TournamentState) => TournamentState)) => {
      current = typeof update === 'function' ? update(current) : update;
    },
    updateSetup: (update: PersistedSetup | ((setup: PersistedSetup) => PersistedSetup)) => {
      setupNow = typeof update === 'function' ? update(setupNow) : update;
    },
  }),
}));

beforeEach(() => {
  vi.spyOn(window, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const teams = (): TournamentState => {
  const base = generated(8, {
    gameFormat: 'team-2v2',
    scheduleLogic: 'single-elimination',
    poolingPhase: 'none',
  });
  const players = (base.players as TournamentTeam[]).map((team, index) =>
    index === 1 ? { ...team, members: [team.members[0] ?? null, null] } : team,
  );
  return { ...base, players, reserveIndividuals: [{ name: 'Zoe' }] };
};

function show() {
  current = teams();
  setupNow = createDefaultSetup();
  render(<ManageRoster state={current} />);
}

function typeInto(label: string, text: string): string | null {
  const input = screen.getByRole('textbox', { name: label });
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: 'Enter' });
  return screen.queryByRole('alert')?.textContent ?? null;
}

describe('the member box and the vacant slot box', () => {
  it('an individual reserve typed by its name takes the member place, with no browser prompt', () => {
    show();
    const prompt = vi.spyOn(window, 'prompt');
    const member = (current.players as TournamentTeam[])[0]?.members[0]?.name ?? '';
    fireEvent.click(screen.getByRole('button', { name: `Swap ${member}` }));
    expect(typeInto('Replacement for Team 1 · ' + member, 'Zoe')).toBeNull();
    expect((current.players as TournamentTeam[])[0]?.members[0]?.name).toBe('Zoe');
    expect(current.reserveIndividuals.map((reserve) => reserve.name)).toEqual([member]);
    expect(prompt).not.toHaveBeenCalled();
  });

  it('a new name is accepted, a taken name is refused in the box, and Escape closes it', () => {
    show();
    const member = (current.players as TournamentTeam[])[0]?.members[0]?.name ?? '';
    const other = (current.players as TournamentTeam[])[2]?.members[0]?.name ?? '';
    fireEvent.click(screen.getByRole('button', { name: `Swap ${member}` }));
    expect(typeInto('Replacement for Team 1 · ' + member, other)).toBe(
      `"${other}" is already registered in team Team 3 — pick a different name.`,
    );
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Replacement for Team 1 · ' + member }), {
      key: 'Escape',
    });
    expect(screen.queryByRole('textbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: `Swap ${member}` }));
    expect(typeInto('Replacement for Team 1 · ' + member, 'Walk Up')).toBeNull();
    expect((current.players as TournamentTeam[])[0]?.members[0]?.name).toBe('Walk Up');
  });

  it('a reserve name in other capitals is a new player, and the reserve stays on the list', () => {
    show();
    const member = (current.players as TournamentTeam[])[0]?.members[0]?.name ?? '';
    fireEvent.click(screen.getByRole('button', { name: `Swap ${member}` }));
    expect(typeInto('Replacement for Team 1 · ' + member, 'zoe')).toBeNull();
    expect((current.players as TournamentTeam[])[0]?.members[0]?.name).toBe('zoe');
    expect(current.reserveIndividuals.map((reserve) => reserve.name)).toEqual(['Zoe', member]);
  });

  it('a vacant slot is filled by typing a name or an individual reserve name', () => {
    show();
    const label = 'Team 2 slot 2';
    fireEvent.click(screen.getByRole('button', { name: `Fill ${label}` }));
    expect(typeInto(`Replacement for ${label}`, 'Zoe')).toBeNull();
    expect((current.players as TournamentTeam[])[1]?.members[1]?.name).toBe('Zoe');
    expect(current.reserveIndividuals).toEqual([]);
  });
});
