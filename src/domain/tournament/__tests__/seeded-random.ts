import { vi } from 'vitest';
import { mulberry32 } from './fair-cut-fixtures';

/**
 * Builds a fixture with `Math.random` replaced by a seeded source, so a draw (and a lucky-loser pick, a seeding
 * tie-break) comes out the same on every run. `buildState` and the presses draw through the system random source.
 */
export function withSeededRandom<Built>(seed: number, build: () => Built): Built {
  const spy = vi.spyOn(Math, 'random').mockImplementation(mulberry32(seed));
  try {
    return build();
  } finally {
    spy.mockRestore();
  }
}
