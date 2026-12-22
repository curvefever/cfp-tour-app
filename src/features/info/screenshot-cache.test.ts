// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { createMemoryStorage } from '../../lib/persistence/test-fixtures';
import { cacheScreenshot, readCachedScreenshot, trimScreenshotCache } from './screenshot-cache';

describe('screenshot cache', () => {
  it('returns what was cached under an id, and nothing for another id', () => {
    const storage = createMemoryStorage();
    cacheScreenshot(storage, 'image0001', 'data:image/webp;base64,AAAA');
    expect(readCachedScreenshot(storage, 'image0001')).toBe('data:image/webp;base64,AAAA');
    expect(readCachedScreenshot(storage, 'image0002')).toBeNull();
  });

  it('does not fail when the storage is full', () => {
    const storage = createMemoryStorage();
    storage.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    expect(() => cacheScreenshot(storage, 'image0001', 'data')).not.toThrow();
    expect(readCachedScreenshot(storage, 'image0001')).toBeNull();
  });

  it('does not fail when the storage cannot be read', () => {
    const storage = createMemoryStorage();
    storage.getItem = () => {
      throw new Error('blocked');
    };
    expect(readCachedScreenshot(storage, 'image0001')).toBeNull();
  });
});

describe('trimming the screenshot cache', () => {
  const { localStorage } = window;
  beforeEach(() => localStorage.clear());

  it('keeps the listed images and every key that is no image', () => {
    for (const imageId of ['image0001', 'image0002', 'image0003', 'image0004']) {
      cacheScreenshot(localStorage, imageId, 'data');
    }
    localStorage.setItem('curveFFA_state_v1', 'state');
    localStorage.setItem('curveFFA_last_view', 'view');
    trimScreenshotCache(localStorage, ['image0002', 'image0009']);
    expect(Object.keys(localStorage).sort()).toEqual([
      'curveFFA_img_image0002',
      'curveFFA_last_view',
      'curveFFA_state_v1',
    ]);
  });

  it('does not fail when the storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    const storage = { length: 1, key: blocked, removeItem: blocked };
    expect(() => trimScreenshotCache(storage, [])).not.toThrow();
  });
});
