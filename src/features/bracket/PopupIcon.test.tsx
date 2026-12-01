// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { PopupIcon, usePopupPin } from './PopupIcon';

/** Makes `matchMedia('(hover: none)')` answer for a phone (true) or a mouse (false). */
function setHoverNone(hoverNone: boolean) {
  window.matchMedia = (query) =>
    ({
      matches: hoverNone && query === '(hover: none)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
}

afterEach(cleanup);

/** What a full-size picture does in a pop-up: pins it while it shows. */
function PinningContent() {
  const [shown, setShown] = useState(false);
  usePopupPin(shown);
  return (
    <button onClick={() => setShown((current) => !current)} type='button'>
      {shown ? 'Close picture' : 'Open picture'}
    </button>
  );
}

function renderPopup() {
  return render(
    <PopupIcon icon='i' label='Settings'>
      <PinningContent />
    </PopupIcon>,
  );
}

/** Lets the effects of the last click run, the unpin among them, and React apply what they set. */
const flush = () => act(async () => {});

const popup = () => screen.queryByRole('tooltip');

describe('PopupIcon with something pinning it', () => {
  it('on a phone: a tapped pop-up stays open when the pin ends, and closes with its own button', async () => {
    setHoverNone(true);
    renderPopup();
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open picture' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close picture' }));
    await flush();
    expect(popup()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(popup()).toBeNull();
  });

  it('with a mouse: a pop-up opened by hover closes when the pin ends and nothing hovers it', async () => {
    setHoverNone(false);
    const view = renderPopup();
    const container = view.container.firstElementChild as Element;
    fireEvent.mouseEnter(container);
    expect(popup()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open picture' }));
    // The mouse moves onto the picture's view: off the pop-up, which the pin keeps open.
    fireEvent.mouseLeave(container);
    fireEvent.click(screen.getByRole('button', { name: 'Close picture' }));
    await flush();
    expect(popup()).toBeNull();
  });

  it('with a mouse: the pin keeps the pop-up open while the mouse leaves', async () => {
    setHoverNone(false);
    const view = renderPopup();
    const container = view.container.firstElementChild as Element;
    fireEvent.mouseEnter(container);
    fireEvent.click(screen.getByRole('button', { name: 'Open picture' }));
    fireEvent.mouseLeave(container);
    await flush();
    expect(popup()).not.toBeNull();
  });
});
