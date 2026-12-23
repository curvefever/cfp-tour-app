// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import {
  deleteTournament,
  returnTournamentToDraft,
  startTournament,
} from '../tournaments/tournament-lifecycle.server-fns';
import { useStatusActions } from './useStatusActions';

vi.mock('../tournaments/tournament-lifecycle.server-fns', () => ({
  startTournament: vi.fn(),
  returnTournamentToDraft: vi.fn(),
  publishTournament: vi.fn(),
  unpublishTournament: vi.fn(),
  finishTournament: vi.fn(),
  reopenTournament: vi.fn(),
  deleteTournament: vi.fn(),
}));

/** The hook over a loaded tournament, with a sync that hands out one write id. */
function setUp() {
  const saved = vi.fn();
  const coordinator = { storedState: () => null, ownWrite: () => ({ writeId: 'tabwrite', saved }) };
  const { result } = renderHook(() =>
    useStatusActions({
      stateRef: { current: createDefaultTournamentState({ tournamentId: 't1' }) },
      sync: { current: coordinator as never },
      updateState: vi.fn(),
      flushPending: vi.fn(),
      unloadDeletedTournament: vi.fn(),
    }),
  );
  return { saved, actions: result.current };
}

describe.each([
  ['Start', startTournament, 'startTournamentNow'],
  ['back to draft', returnTournamentToDraft, 'backToDraft'],
] as const)('useStatusActions: %s', (_name, call, action) => {
  // In braces: a function returned from beforeEach is run as the teardown.
  beforeEach(() => {
    vi.mocked(call).mockReset();
  });

  it("sends the tab's write id and records the write once it is stored", async () => {
    const { saved, actions } = setUp();
    await actions[action]();
    expect(call).toHaveBeenCalledWith({ data: expect.objectContaining({ writeId: 'tabwrite' }) });
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it('records nothing when the server refuses', async () => {
    vi.mocked(call).mockRejectedValue(new Error('No.'));
    const { saved, actions } = setUp();
    await actions[action]();
    expect(saved).not.toHaveBeenCalled();
  });
});

describe.each([
  ['Start', startTournament, 'startTournamentNow'],
  ['back to draft', returnTournamentToDraft, 'backToDraft'],
] as const)('useStatusActions: %s answered after another tournament was opened', (_name, call, action) => {
  const played = { ...createDefaultTournamentState({ tournamentId: 't2' }), curRound: 2, started: true };

  /** The hook on one tournament, with another one open by the time the call answers. */
  function setUpSwitch(answer: () => Promise<void>) {
    const stateRef = { current: createDefaultTournamentState({ tournamentId: 't1' }) };
    const saved = vi.fn();
    const updateState = vi.fn();
    const coordinator = { storedState: () => null, ownWrite: () => ({ writeId: 'tabwrite', saved }) };
    vi.mocked(call).mockReset();
    vi.mocked(call).mockImplementation(() => {
      stateRef.current = played;
      return answer();
    });
    const { result } = renderHook(() =>
      useStatusActions({
        stateRef,
        sync: { current: coordinator as never },
        updateState,
        flushPending: vi.fn(),
        unloadDeletedTournament: vi.fn(),
      }),
    );
    return { saved, updateState, actions: result.current };
  }

  it.each([
    ['stored', () => Promise.resolve()],
    ['refused', () => Promise.reject(new Error('No.'))],
  ])('leaves the open one alone when the call is %s', async (_answer, answer) => {
    const { saved, updateState, actions } = setUpSwitch(answer);
    expect(await actions[action]()).toBeNull();
    expect(updateState).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
  });
});

describe.each([
  ['answered', () => Promise.resolve(), null],
  ['refused', () => Promise.reject(new Error('No.')), 'No.'],
])('useStatusActions: a delete %s', (_name, answer, shown) => {
  /** The hook on one tournament; with `opened`, another one is open by the time the delete answers. */
  async function remove(opened: boolean) {
    const stateRef = { current: createDefaultTournamentState({ tournamentId: 't1' }) };
    const unloadDeletedTournament = vi.fn(() => Promise.resolve());
    vi.mocked(deleteTournament).mockReset();
    vi.mocked(deleteTournament).mockImplementation(() => {
      if (opened) stateRef.current = createDefaultTournamentState({ tournamentId: 't2' });
      return answer();
    });
    const { result } = renderHook(() =>
      useStatusActions({
        stateRef,
        sync: { current: null },
        updateState: vi.fn(),
        flushPending: vi.fn(() => Promise.resolve()),
        unloadDeletedTournament,
      }),
    );
    return { text: await result.current.changeStatus('delete'), unloadDeletedTournament };
  }

  it('unloads the deleted tournament or shows the refusal while it is still open', async () => {
    const { text, unloadDeletedTournament } = await remove(false);
    expect(text).toBe(shown);
    expect(unloadDeletedTournament).toHaveBeenCalledTimes(shown ? 0 : 1);
  });

  it('leaves another tournament opened meanwhile alone', async () => {
    const { text, unloadDeletedTournament } = await remove(true);
    expect(text).toBeNull();
    expect(unloadDeletedTournament).not.toHaveBeenCalled();
  });
});
