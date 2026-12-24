// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotSavedNotice } from './NotSavedNotice';
import type { NotSavedSection } from './not-saved-text';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** The notice with a text `text` px tall in a box of 192, as jsdom lays nothing out. */
function noticeOf(text: number) {
  const size = { text };
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(() => size.text);
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => Math.min(size.text, 192));
  const sections = [{ heading: 'Not saved.', lines: ['Room A, P1: 1'] }];
  const view = render(<NotSavedNotice onDismiss={() => {}} sections={sections} />);
  const region = view.getByRole('region', { name: 'What was not saved' });
  return {
    fades: () => region.hasAttribute('data-more-below'),
    scrollTo(top: number) {
      region.scrollTop = top;
      fireEvent.scroll(region);
    },
    grow(height: number, added: NotSavedSection[] = sections) {
      size.text = height;
      view.rerender(<NotSavedNotice onDismiss={() => {}} sections={added} />);
    },
  };
}

describe('the lower edge of the Not saved notice', () => {
  it('fades while there is more to read, and not at the end of the text', () => {
    const notice = noticeOf(236);
    expect(notice.fades()).toBe(true);

    notice.scrollTo(44);
    expect(notice.fades()).toBe(false);

    notice.scrollTo(0);
    expect(notice.fades()).toBe(true);
  });

  it('does not fade a text that fits, until a later report makes it longer', () => {
    const notice = noticeOf(100);
    expect(notice.fades()).toBe(false);

    notice.grow(236);
    expect(notice.fades()).toBe(true);
  });

  it('is measured again when the window changes size', () => {
    const notice = noticeOf(192);
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(236);

    fireEvent(window, new Event('resize'));

    expect(notice.fades()).toBe(true);
  });
});
