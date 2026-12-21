import { useEffect, useState } from 'react';

/** The window is at most this share of the page's width. */
const WINDOW_SHARE = 0.95;
/** The overlay around the window: 20 px on each side. */
const OVERLAY_MARGIN = 40;
/** The window's border, both sides. */
const WINDOW_BORDER = 2;
/** The window's padding on each side; it is narrower on a phone (`SchedulePreviewWindow`). */
const WINDOW_PADDING = 22;
const PHONE_WINDOW_PADDING = 12;
/** The widest page that is a phone, as `max-[700px]` reads it. */
const PHONE_MAX_WIDTH = 700;
/** What a vertical scrollbar of the frame takes. */
const SCROLLBAR = 16;
const RESIZE_DELAY_MS = 150;

/** The width the schedule picture may take in its window on a page `pageWidth` wide. */
export function pictureWidthFor(pageWidth: number): number {
  const padding = pageWidth <= PHONE_MAX_WIDTH ? PHONE_WINDOW_PADDING : WINDOW_PADDING;
  const windowWidth = Math.min(WINDOW_SHARE * pageWidth, pageWidth - OVERLAY_MARGIN);
  return Math.floor(windowWidth - 2 * padding - WINDOW_BORDER - SCROLLBAR);
}

/** The width the picture may take, following the page's width (a resize is settled for 150 ms first). */
export function useSchedulePictureWidth(): number {
  const [width, setWidth] = useState(() => pictureWidthFor(window.innerWidth));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const follow = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setWidth(pictureWidthFor(window.innerWidth)), RESIZE_DELAY_MS);
    };
    window.addEventListener('resize', follow);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', follow);
    };
  }, []);
  return width;
}
