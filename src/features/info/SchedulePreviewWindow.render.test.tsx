// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { built } from '../../domain/tournament/__tests__/layered-test-support';
import { SchedulePreviewWindow } from './SchedulePreviewWindow';
import { modelOf } from './schedule-picture-test-support';
import { pictureWidthFor } from './useSchedulePictureWidth';

const drawn = vi.hoisted(() => ({ build: vi.fn() }));
vi.mock('./schedule-picture-draw', () => ({ buildSchedulePicture: drawn.build }));

function setPageWidth(width: number): void {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
}

beforeEach(() => {
  vi.useFakeTimers();
  drawn.build.mockReset().mockResolvedValue(null);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const open = () => render(<SchedulePreviewWindow model={modelOf(built(31))} onClose={() => {}} />);
const lastWidth = () => drawn.build.mock.calls.at(-1)?.[1];

describe('the width the picture may take', () => {
  it('is 1154 px in a 1280 px window and 308 px on a phone of 390 px', () => {
    expect(pictureWidthFor(1280)).toBe(1154);
    expect(pictureWidthFor(1440)).toBe(1306);
    expect(pictureWidthFor(390)).toBe(308);
  });

  it('counts a page below 700 px as a phone (12 px padding) and 700 px as not', () => {
    expect(pictureWidthFor(699)).toBe(617); // 659 less 2 × 12, the border and the scrollbar
    expect(pictureWidthFor(700)).toBe(598); // 660 less 2 × 22, the border and the scrollbar
  });
});

describe('SchedulePreviewWindow', () => {
  it('draws the picture for the width its window can give it', () => {
    setPageWidth(1280);
    open();
    expect(lastWidth()).toBe(1154);
    cleanup();
    setPageWidth(390);
    open();
    expect(lastWidth()).toBe(308);
  });

  it('is as wide as its content, at most 95% of the window, and pads 12 px on a phone', () => {
    setPageWidth(1280);
    const view = open();
    const dialog = view.getByRole('dialog');
    expect(dialog.className).toContain('w-fit');
    expect(dialog.className).toContain('max-w-[95vw]');
    expect(dialog.className).not.toContain('1200');
    expect(dialog.className).toContain('max-[700px]:p-3');
  });

  it('follows a resize once it settles for 150 ms', () => {
    setPageWidth(1280);
    open();
    setPageWidth(900);
    act(() => {
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(100);
      window.dispatchEvent(new Event('resize'));
      vi.advanceTimersByTime(100);
    });
    expect(lastWidth()).toBe(1154);
    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(lastWidth()).toBe(pictureWidthFor(900));
  });
});
