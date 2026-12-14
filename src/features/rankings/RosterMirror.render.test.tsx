// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { rosterBoxTexts } from '../../domain/tournament/roster-box';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import type { PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { withoutDrawnSchedule } from '../../domain/tournament/tournament-resets';
import { ManageRoster, ReservePanel } from './RankingsRoster';
import { RosterDragScope } from './RosterDrag';

/** Setup's roster boxes mirror the roster: an edit made on the Players tab before the start rewrites them. */
let current: TournamentState;
let setupNow: PersistedSetup;
let setupWrites: number;

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: current,
    setup: setupNow,
    runtime: testRuntime(),
    updateState: (update: TournamentState | ((state: TournamentState) => TournamentState)) => {
      current = typeof update === 'function' ? update(current) : update;
    },
    updateSetup: (update: PersistedSetup | ((setup: PersistedSetup) => PersistedSetup)) => {
      setupWrites += 1;
      setupNow = typeof update === 'function' ? update(setupNow) : update;
    },
  }),
}));

beforeEach(() => {
  setupWrites = 0;
  vi.spyOn(window, 'alert').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function show(state: TournamentState, typed: Partial<PersistedSetup>) {
  current = state;
  setupNow = createDefaultSetup({ ...rosterBoxTexts(state), ...typed });
  render(<ManageRoster state={state} />);
}

function renameP1To(name: string) {
  vi.spyOn(window, 'prompt').mockImplementation(() => name);
  fireEvent.click(screen.getByRole('button', { name: 'Rename P1' }));
}

const pooled = () => generated(20, { scheduleLogic: 'single-elimination' });

describe('the roster boxes follow an edit made on the Players tab', () => {
  it('a rename before the start rewrites the roster box from the new roster', () => {
    show(pooled(), {});
    renameP1To('Zed');
    expect(setupNow.roster.split('\n')[0]).toBe('Zed');
    expect(setupNow.roster.split('\n')).toHaveLength(20);
    expect(setupNow.roster).not.toContain('P1\n');
  });

  it('a line typed in the box and not loaded yet survives, after the roster lines', () => {
    show(pooled(), { roster: `${rosterBoxTexts(pooled()).roster}\nTyped Later`, reserves: 'Spare' });
    renameP1To('Zed');
    const lines = setupNow.roster.split('\n');
    expect(lines).toHaveLength(21);
    expect(lines[0]).toBe('Zed');
    expect(lines.at(-1)).toBe('Typed Later');
    expect(setupNow.reserves).toBe('Spare');
  });

  it('an edit made after the start leaves the boxes alone', () => {
    show({ ...pooled(), started: true }, {});
    renameP1To('Zed');
    expect(current.players).toContain('Zed');
    expect(setupWrites).toBe(0);
  });
});

describe('a swap before Generate', () => {
  it('shows the replacement on the outgoing player’s line in the roster box', () => {
    const state = { ...withoutDrawnSchedule(pooled()), reserves: ['Res1'] };
    current = state;
    setupNow = createDefaultSetup({ ...rosterBoxTexts(state) });
    render(
      <RosterDragScope state={state}>
        <ManageRoster state={state} />
        <ReservePanel state={state} />
      </RosterDragScope>,
    );
    const chip = screen.getByText('Res1').closest('[draggable="true"]');
    if (!chip) throw new Error('no chip for Res1');
    const transfer = { setData: vi.fn(), effectAllowed: '', dropEffect: '' };
    fireEvent.dragStart(chip, { dataTransfer: transfer });
    fireEvent.drop(screen.getByText('P3'), { dataTransfer: transfer });
    const lines = setupNow.roster.split('\n');
    expect(lines[2]).toBe('Res1');
    expect(lines).toHaveLength(20);
    expect(lines).not.toContain('P3');
  });
});
