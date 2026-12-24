// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useDraftText } from './useDraftText';

/** The hook as its box uses it: entered, typed in and left, with no blur while the box is shut. */
const box = (stored: string) =>
  renderHook(({ stored }) => useDraftText(stored), { initialProps: { stored } });

describe('the text of a box that is saved when it is left', () => {
  it('saves what was typed before the box was shut without being left', () => {
    const { result, rerender } = box('old');
    act(() => result.current.enter());
    act(() => result.current.setDraft('typed'));
    // Shut: no blur comes. Meanwhile the stored text changes, which does not cut into the box.
    rerender({ stored: 'theirs' });
    act(() => result.current.enter());

    let saved: string | null = null;
    act(() => void (saved = result.current.leave()));

    expect(saved).toBe('typed');
  });

  it('saves nothing for a box left as it was entered, and shows the newer text', () => {
    const { result, rerender } = box('old');
    act(() => result.current.enter());
    rerender({ stored: 'theirs' });
    act(() => result.current.enter());

    let saved: string | null = 'unset';
    act(() => void (saved = result.current.leave()));

    expect(saved).toBeNull();
    expect(result.current.draft).toBe('theirs');
  });
});
