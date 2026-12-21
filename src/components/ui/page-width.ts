/**
 * The one width of the page: the header, the spectator band and the content of every tab line up on it (1232 px).
 * Whole class literals, so Tailwind finds them.
 */

/** A block as wide as the page's content, centred; its parent supplies the side margins. */
export const PAGE_WIDTH = 'mx-auto max-w-308';

/** `<main>`: `PAGE_WIDTH` plus the page's side margins (24 px, 12 px on a phone). */
export const PAGE_BOX = 'mx-auto max-w-7xl px-6 max-[700px]:px-3';

/** A banner outside `<main>`: at most the page's width, inside the page's side margins. */
export const BANNER_WIDTH = 'mx-auto w-[min(1232px,calc(100%-48px))] max-[700px]:w-[calc(100%-24px)]';
