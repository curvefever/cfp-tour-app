/** How long a failed save waits before it is tried again: three retries, then it waits for the next edit or update. */
export const PUSH_RETRY_DELAYS_MS = [2_000, 5_000, 15_000] as const;

/**
 * The retry schedule of one sync: counts the failures since the last fresh start and hands out the delay of the
 * next retry, or `null` once the three are used. Anything new (an edit, a snapshot, the user's own flush) calls
 * `reset()`, and so does a push that succeeds.
 */
export class PushRetry {
  private failures = 0;

  /** The delay before the next retry, or `null` when the three are used. Calling it counts a failure. */
  next(): number | null {
    if (this.failures >= PUSH_RETRY_DELAYS_MS.length) return null;
    return PUSH_RETRY_DELAYS_MS[this.failures++];
  }

  reset(): void {
    this.failures = 0;
  }
}
