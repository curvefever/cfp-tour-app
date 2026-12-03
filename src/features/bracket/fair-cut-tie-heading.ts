/** The card of a fair-cut tie: the round and how many of the tied units still go on as lucky losers. */
export function fairCutTieHeading(
  tie: { roundIndex: number; spots: number },
  labels: ReadonlyArray<{ label: string }>,
): string {
  const spots = `${tie.spots} spot${tie.spots === 1 ? '' : 's'}`;
  const round = labels[tie.roundIndex]?.label ?? '';
  return `⚠ Tie-break required — ${round} · lucky losers (${spots})`;
}
