/**
 * What the render tests of the race boxes read from a rendered round: the colour of the stripe of each candidate in its
 * room card and in the race box (`RaceCandidateRow`), so a test can say the two never differ. Not production code.
 */

const toneOf = (stripe: Element | null): string =>
  (stripe?.className ?? '')
    .split(' ')
    .find((name) => name.startsWith('bg-cfp-') || name === 'border-dashed') ?? 'none';

/** The stripe tone of each unit by its label: in the room cards (`rows`) and in the race box (`box`). */
export function stripeTones(container: HTMLElement): { rows: Map<string, string>; box: Map<string, string> } {
  const rows = new Map<string, string>();
  const box = new Map<string, string>();
  for (const row of container.querySelectorAll('div.min-h-8')) {
    const name = row.querySelector('span.font-semibold')?.textContent;
    if (name) rows.set(name, toneOf(row.querySelector('span[aria-hidden="true"].w-1')));
  }
  for (const row of container.querySelectorAll('div.text-\\[15px\\]')) {
    const name = row.querySelector('span.wrap-break-word')?.textContent;
    const stripe = row.querySelector('span[aria-hidden="true"].w-1');
    if (name && stripe) box.set(name, toneOf(stripe));
  }
  return { rows, box };
}
