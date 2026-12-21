// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { StrictMode, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPageEntry } from '../../features/tournament/page-entry';
import { usePageHistory } from '../../features/tournament/usePageHistory';
import { useCloseOnBack } from './useCloseOnBack';
import { useCloseOnEscape } from './useCloseOnEscape';

function Window({ onClose }: { onClose: () => void }) {
  useCloseOnEscape(onClose);
  useCloseOnBack(onClose);
  return <button onClick={onClose}>Close</button>;
}

/** A page with a button that opens the window; the window exists only while it is open, as in the app. */
function Page() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open ? <Window onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** Runs `action` and waits for the `popstate` it causes. */
async function untilPopstate(action: () => void) {
  const popped = new Promise<void>((resolve) =>
    window.addEventListener('popstate', () => resolve(), { once: true }),
  );
  await act(async () => {
    action();
    await popped;
  });
}

const windowOfEntry = () => readPageEntry(window.history.state)?.window;

beforeEach(() => window.history.replaceState(null, '', '/'));
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

describe.each([
  ['plain', (children: ReactNode) => children],
  ['in StrictMode', (children: ReactNode) => <StrictMode>{children}</StrictMode>],
])('useCloseOnBack %s', (_name, wrap) => {
  it('adds one entry when the window opens, and keeps the window open', async () => {
    const view = render(wrap(<Page />));
    const entries = window.history.length;

    fireEvent.click(view.getByText('Open'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(window.history.length).toBe(entries + 1);
    expect(windowOfEntry()).toBeTruthy();
    expect(view.queryByText('Close')).not.toBeNull();
  });

  it('closes the window on Back, and leaves the entry before as it was', async () => {
    const view = render(wrap(<Page />));
    fireEvent.click(view.getByText('Open'));

    await untilPopstate(() => window.history.back());

    expect(view.queryByText('Close')).toBeNull();
    expect(windowOfEntry()).toBeUndefined();
  });

  it('removes its entry when the Close button closes it', async () => {
    const view = render(wrap(<Page />));
    fireEvent.click(view.getByText('Open'));

    await untilPopstate(() => fireEvent.click(view.getByText('Close')));

    expect(view.queryByText('Close')).toBeNull();
    expect(windowOfEntry()).toBeUndefined();
  });

  it('removes its entry when Escape closes it', async () => {
    const view = render(wrap(<Page />));
    fireEvent.click(view.getByText('Open'));

    await untilPopstate(() => fireEvent.keyDown(document, { key: 'Escape' }));

    expect(view.queryByText('Close')).toBeNull();
    expect(windowOfEntry()).toBeUndefined();
  });

  it('adds no entry when the page that holds the window renders again', async () => {
    const view = render(wrap(<Page />));
    fireEvent.click(view.getByText('Open'));
    const entries = window.history.length;

    view.rerender(wrap(<Page />));
    view.rerender(wrap(<Page />));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(window.history.length).toBe(entries);
    expect(view.queryByText('Close')).not.toBeNull();
  });

  it('goes with the page when a page change replaces its entry: no Back press is left behind', async () => {
    const view = render(wrap(<Page />));
    const history = renderHook(() => usePageHistory(true));
    fireEvent.click(view.getByText('Open'));
    const entries = window.history.length;

    act(() => history.result.current.record({ tournamentId: 'cup', tab: 'admin' }, 'push'));
    // The window is told by the page that replaced its entry, as the app's own state change would.
    fireEvent.click(view.getByText('Close'));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(window.history.length).toBe(entries);
    expect(readPageEntry(window.history.state)).toMatchObject({ tournamentId: 'cup', tab: 'admin' });
    expect(windowOfEntry()).toBeUndefined();
  });
});
