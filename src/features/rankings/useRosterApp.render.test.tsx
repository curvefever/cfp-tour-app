// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TournamentState } from '../../domain/tournament/types';
import { useRosterApp } from './useRosterApp';

let state: TournamentState;
const updateState = vi.fn();
const updateSetup = vi.fn();

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state, setup: createDefaultSetup(), updateState, updateSetup }),
}));

beforeEach(() => {
  updateState.mockReset();
  updateSetup.mockReset();
});

const rename = (current: TournamentState): TournamentState => ({ ...current, players: ['Zed'] });

describe("useRosterApp hands the caller's own update on, so the latest state is what it runs on", () => {
  it.each([false, true])('the same function reaches updateState (started: %s)', (started) => {
    state = createDefaultTournamentState({ players: ['Ann'], started });
    const { result } = renderHook(() => useRosterApp());
    result.current.updateState(rename);
    expect(updateState).toHaveBeenCalledTimes(1);
    expect(updateState.mock.calls[0]?.[0]).toBe(rename);
  });

  it('a given state object is passed on as it is', () => {
    state = createDefaultTournamentState({ players: ['Ann'] });
    const next = rename(state);
    const { result } = renderHook(() => useRosterApp());
    result.current.updateState(next);
    expect(updateState.mock.calls[0]?.[0]).toBe(next);
  });

  it('mirrors into the boxes before the start only', () => {
    state = createDefaultTournamentState({ players: ['Ann'] });
    renderHook(() => useRosterApp()).result.current.updateState(rename);
    expect(updateSetup).toHaveBeenCalledTimes(1);
    state = createDefaultTournamentState({ players: ['Ann'], started: true });
    updateSetup.mockReset();
    renderHook(() => useRosterApp()).result.current.updateState(rename);
    expect(updateSetup).not.toHaveBeenCalled();
  });
});
