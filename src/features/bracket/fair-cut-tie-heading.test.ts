import { describe, expect, it } from 'vitest';
import { fairCutTieHeading } from './fair-cut-tie-heading';

describe('fairCutTieHeading', () => {
  const labels = [{ label: 'Warm-up 1' }, { label: 'Warm-up 2' }, { label: 'Round 1' }];

  it('names the round and the one spot left', () => {
    expect(fairCutTieHeading({ roundIndex: 2, spots: 1 }, labels)).toBe(
      '⚠ Tie-break required — Round 1 · lucky losers (1 spot)',
    );
  });

  it('counts two spots in the plural', () => {
    expect(fairCutTieHeading({ roundIndex: 2, spots: 2 }, labels)).toBe(
      '⚠ Tie-break required — Round 1 · lucky losers (2 spots)',
    );
  });
});
