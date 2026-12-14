// @vitest-environment jsdom
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import { withoutDrawnSchedule } from '../../domain/tournament/tournament-resets';
import { generated, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import type { PersistedSetup, TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { ManageRoster, ReservePanel } from './RankingsRoster';
import { RosterDragScope } from './RosterDrag';

/** Drag and drop from RESERVES onto the roster: the hint while over a valid target, the swap on the drop, the refusal line. */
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

const dataTransfer = () => ({ setData: vi.fn(), effectAllowed: '', dropEffect: '' });

function show(state: TournamentState) {
  current = state;
  setupNow = createDefaultSetup();
  render(
    <RosterDragScope state={state}>
      <ManageRoster state={state} />
      <ReservePanel state={state} />
    </RosterDragScope>,
  );
}

/** The chip a reserve is dragged by. */
const chip = (name: string) => {
  const found = screen.getByText(name).closest('[draggable="true"]');
  if (!found) throw new Error(`no chip for ${name}`);
  return found;
};

/** Starts dragging a chip. */
const grab = (name: string) => fireEvent.dragStart(chip(name), { dataTransfer: dataTransfer() });

/** Drags over a target; true when the target accepts the drop (it cancelled the event). */
function dragOver(target: Element): boolean {
  const event = createEvent.dragOver(target, { dataTransfer: dataTransfer() });
  fireEvent(target, event);
  return event.defaultPrevented;
}

const drop = (target: Element) => fireEvent.drop(target, { dataTransfer: dataTransfer() });

const teamOf = (state: TournamentState, index: number) => (state.players as TournamentTeam[])[index];

describe('dragging a reserve player onto a player (FFA of 37)', () => {
  const ffa = () => ({
    ...generated(37, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
    reserves: ['Res1', 'Res2'],
  });

  it('shows the hint over a player, takes the place on the drop and leaves the reserve list', () => {
    show(ffa());
    grab('Res1');
    expect(dragOver(screen.getByText('P3'))).toBe(true);
    expect(screen.getByText("Res1 takes P3's place")).toBeTruthy();
    drop(screen.getByText('P3'));
    expect(current.players).toContain('Res1');
    expect(current.players).not.toContain('P3');
    expect(current.reserves).toEqual(['Res2']);
    expect(current.withdrawnUnits.map((unit) => unit.name)).toEqual(['P3']);
  });

  it('accepts nothing without a drag in progress, and shows no hint after the drag ends', () => {
    show(ffa());
    expect(dragOver(screen.getByText('P3'))).toBe(false);
    grab('Res1');
    fireEvent.dragEnd(chip('Res1'));
    expect(dragOver(screen.getByText('P3'))).toBe(false);
    expect(screen.queryByText(/takes P3/)).toBeNull();
  });

  it('shows the engine refusal as one danger line at the top of the panel, and clears it on the next drag', () => {
    const state = ffa();
    show({
      ...state,
      withdrawnUnits: [
        { name: 'Res1', label: 'Res1', members: null, playedAnyMatch: false, reason: 'removed' },
      ],
    });
    grab('Res1');
    drop(screen.getByText('P3'));
    expect(screen.getByRole('alert').textContent).toMatch(/left this tournament earlier/);
    expect(current.players).toContain('P3');
    grab('Res2');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('dragging reserves onto teams (2v2 of 23, a reserve team, three individual reserves)', () => {
  const teams = (): TournamentState => {
    const base = generated(23, {
      gameFormat: 'team-2v2',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
    });
    const players = (base.players as TournamentTeam[]).map((team, index) =>
      index === 1 ? { ...team, members: [team.members[0] ?? null, null] } : team,
    );
    return {
      ...base,
      players,
      reserves: [{ teamId: 'rt1', teamName: 'Reserve 1', members: [{ name: 'r1a' }, { name: 'r1b' }] }],
      reserveIndividuals: [{ name: 'Zoe' }, { name: 'Yan' }, { name: 'Xia' }],
    };
  };

  it('a reserve team on a team', () => {
    const state = teams();
    show(state);
    const target = teamOf(state, 5)?.teamName ?? '';
    grab('Reserve 1');
    expect(dragOver(screen.getByText(target))).toBe(true);
    expect(screen.getByText(`Reserve 1 takes ${target}'s place`)).toBeTruthy();
    drop(screen.getByText(target));
    expect((current.players as TournamentTeam[]).map((team) => team.teamId)).toContain('rt1');
    expect(current.reserves).toEqual([]);
  });

  it('an individual reserve on a member takes the place, and the member joins the individual reserves', () => {
    const state = teams();
    show(state);
    const member = teamOf(state, 3)?.members[0]?.name ?? '';
    grab('Zoe');
    expect(dragOver(screen.getByText(member))).toBe(true);
    expect(screen.getByText(`Zoe takes ${member}'s place`)).toBeTruthy();
    drop(screen.getByText(member));
    expect(teamOf(current, 3)?.members[0]?.name).toBe('Zoe');
    expect(current.reserveIndividuals.map((reserve) => reserve.name)).toEqual(['Yan', 'Xia', member]);
  });

  it('an individual reserve on a vacant slot fills it', () => {
    show(teams());
    grab('Yan');
    const slot = screen.getByText('Vacant slot');
    expect(dragOver(slot)).toBe(true);
    expect(screen.getByText('Yan fills the empty slot')).toBeTruthy();
    drop(slot);
    expect(teamOf(current, 1)?.members[1]?.name).toBe('Yan');
    expect(current.reserveIndividuals.map((reserve) => reserve.name)).toEqual(['Zoe', 'Xia']);
  });

  it('a reserve team over a member of a team is over the team; an individual reserve over a team name is over nothing', () => {
    const state = teams();
    show(state);
    const team = teamOf(state, 3);
    grab('Reserve 1');
    expect(dragOver(screen.getByText(team?.members[0]?.name ?? ''))).toBe(true);
    expect(screen.getByText(`Reserve 1 takes ${team?.teamName}'s place`)).toBeTruthy();
    fireEvent.dragEnd(chip('Reserve 1'));
    grab('Zoe');
    expect(dragOver(screen.getByText(teamOf(state, 5)?.teamName ?? ''))).toBe(false);
    expect(screen.queryByText(/^Zoe (takes|fills)/)).toBeNull();
  });
});

describe('dragging a reserve onto a player before Generate (FFA of 37, no schedule)', () => {
  it('takes the place in the list, with no refusal line', () => {
    show(
      withoutDrawnSchedule({
        ...generated(37, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
        reserves: ['Res1', 'Res2'],
      }),
    );
    grab('Res1');
    expect(dragOver(screen.getByText('P3'))).toBe(true);
    drop(screen.getByText('P3'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(current.players).not.toContain('P3');
    expect((current.players as string[]).indexOf('Res1')).toBe(2);
    expect(current.reserves).toEqual(['Res2']);
    expect(current.rounds).toEqual([]);
  });
});
