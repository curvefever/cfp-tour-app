import { describe, expect, it } from 'vitest';
import { PushRetry } from './push-retry';

describe('PushRetry', () => {
  it('hands out 2 s, 5 s and 15 s, then nothing', () => {
    const retry = new PushRetry();
    expect([retry.next(), retry.next(), retry.next(), retry.next(), retry.next()]).toEqual([
      2_000,
      5_000,
      15_000,
      null,
      null,
    ]);
  });

  it('starts over after a reset', () => {
    const retry = new PushRetry();
    retry.next();
    retry.next();
    retry.reset();
    expect(retry.next()).toBe(2_000);
  });
});
