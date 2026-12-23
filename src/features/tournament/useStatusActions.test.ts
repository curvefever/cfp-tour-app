// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import { returnTournamentToDraft, startTournament } from '../tournaments/tournament-lifecycle.server-fns';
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
