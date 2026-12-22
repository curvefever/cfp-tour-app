import type { BrowserStorage } from '../../lib/persistence/storage';

const PREFIX = 'curveFFA_img_';

/**
 * A screenshot never changes under its id, so a browser keeps what it has read. Best effort: a full or unavailable
 * storage just means the next visit reads the image again.
 */
export function readCachedScreenshot(storage: BrowserStorage, imageId: string): string | null {
  try {
    return storage.getItem(`${PREFIX}${imageId}`);
  } catch {
    return null;
  }
}

export function cacheScreenshot(storage: BrowserStorage, imageId: string, dataUrl: string): void {
  try {
    storage.setItem(`${PREFIX}${imageId}`, dataUrl);
  } catch {
    // Storage full or blocked: the image is simply not cached.
  }
}

/**
 * Removes the cached images whose id isn't in `keepIds`, and no other key: they share the storage with the admin's
 * saved tournament. Best effort, as above.
 */
export function trimScreenshotCache(
  storage: Pick<Storage, 'length' | 'key' | 'removeItem'>,
  keepIds: readonly string[],
): void {
  try {
    const keep = new Set(keepIds.map((imageId) => `${PREFIX}${imageId}`));
    const stale: string[] = [];
    // Collected before any is removed: removing shifts the keys that follow.
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(PREFIX) && !keep.has(key)) stale.push(key);
    }
    for (const key of stale) storage.removeItem(key);
  } catch {
    // Storage blocked: nothing is trimmed.
  }
}
