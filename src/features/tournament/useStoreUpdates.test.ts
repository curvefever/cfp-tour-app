// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TournamentState } from '../../domain/tournament/types';
import { useStoreUpdates } from './useStoreUpdates';

/** The hook over a held state, with what it tells the database sync. */
function setUp() {
  const current = createDefaultTournamentState({ title: 'Before' });
  const updateLocal = vi.fn();
  const { result } = renderHook(() =>
    useStoreUpdates({
      setState: (update) => void (typeof update === 'function' ? update(current) : update),
      setSetup: vi.fn(),
      persist: vi.fn(),
      state: current,
      setup: createDefaultSetup(),
      activeTab: 'admin',
      sync: { current: { updateLocal } as never },
      setupSync: { current: null },
    }),
  );
  return { current, updateLocal, update: result.current.updateState };
}

describe('useStoreUpdates', () => {
  const rename = (state: TournamentState) => ({ ...state, title: 'After' });

  it('hands a change given as a function to the sync, so it can be run again on a newer tournament', () => {
    const { current, updateLocal, update } = setUp();
    update(rename);
    expect(updateLocal).toHaveBeenCalledWith(current, rename(current), rename);
  });

  it('hands none for a finished state', () => {
    const { current, updateLocal, update } = setUp();
    update(rename(current));
    expect(updateLocal).toHaveBeenCalledWith(current, rename(current), undefined);
  });
});
