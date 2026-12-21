// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook } from '@testing-library/react';
import { StrictMode, useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readPageEntry } from '../../lib/page-entry';
import { usePageHistory } from '../../features/tournament/usePageHistory';
import { useCloseOnBack } from './useCloseOnBack';
import { useCloseOnEscape } from './useCloseOnEscape';

function Window({ onClose, canClose = true }: { onClose: () => void; canClose?: boolean }) {
  useCloseOnEscape(onClose);
  useCloseOnBack(onClose, canClose);
  return <button onClick={onClose}>Close</button>;
}

/** A window that can open a second one over itself, as the expired-session sign-in opens over a picture. */
function Stacked({ name, depth = 0, onClose }: { name: string; depth?: number; onClose: () => void }) {
  const [inner, setInner] = useState(false);
  useCloseOnBack(onClose);
  return (
    <>
      <button onClick={() => setInner(true)}>{`Open over ${name}`}</button>
      {inner ? <Stacked depth={depth + 1} name={`${name}+`} onClose={() => setInner(false)} /> : null}
    </>
  );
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

function StackedPage() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open</button>
      {open ? <Stacked name='lower' onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** A page whose window refuses to close until the returned setter says it may (`setCanClose(true)`). */
function lockedPage(): [() => ReactNode, (canClose: boolean) => void] {
  let allow: (canClose: boolean) => void = () => {};
  function LockedPage() {
    const [open, setOpen] = useState(false);
    const [canClose, setCanClose] = useState(false);
    allow = (value) => act(() => setCanClose(value));
    return (
      <>
        <button onClick={() => setOpen(true)}>Open</button>
        {open ? <Window canClose={canClose} onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  return [LockedPage, (value) => allow(value)];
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

beforeEach(() => {
  // The last entry of the history: an earlier test may have left the position in the middle, where a push drops the entries ahead.
  window.history.pushState(null, '', '/');
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

/** Pretends the page is scrolled this far. */
function scrolledTo(y: number) {
  Object.defineProperty(window, 'scrollY', { configurable: true, get: () => y });
}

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
  it('keeps the scroll position of the page: Back from the window finds it in the entry before', async () => {
    const view = render(wrap(<Page />));
    scrolledTo(640);
    fireEvent.click(view.getByText('Open'));

    await untilPopstate(() => window.history.back());

    expect(readPageEntry(window.history.state)?.scrollY).toBe(640);
  });

  it('closes only the top window of two on Back, then the other on the next Back', async () => {
    const view = render(wrap(<StackedPage />));
    fireEvent.click(view.getByText('Open'));
    fireEvent.click(view.getByText('Open over lower'));
    expect(view.queryByText('Open over lower+')).not.toBeNull();

    await untilPopstate(() => window.history.back());
    expect(view.queryByText('Open over lower+')).toBeNull();
    expect(view.queryByText('Open over lower')).not.toBeNull();

    await untilPopstate(() => window.history.back());
    expect(view.queryByText('Open over lower')).toBeNull();
  });

  it('stays open when it cannot close: Back moves on to its entry again, and a later Back closes it', async () => {
    const [Locked, setCanClose] = lockedPage();
    const view = render(wrap(<Locked />));
    fireEvent.click(view.getByText('Open'));
    const own = windowOfEntry();

    await untilPopstate(() => window.history.back());
    await untilPopstate(() => {}); // the hook's `forward()`
    expect(view.queryByText('Close')).not.toBeNull();
    expect(windowOfEntry()).toBe(own);

    setCanClose(true);
    await untilPopstate(() => window.history.back());
    expect(view.queryByText('Close')).toBeNull();
    expect(windowOfEntry()).toBeUndefined();
  });
});
