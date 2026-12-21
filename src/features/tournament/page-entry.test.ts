import { describe, expect, it } from 'vitest';
import { pageOfAddress, readPageEntry, samePage, writePageEntry, type PageEntry } from './page-entry';

const valid: PageEntry = { tournamentId: 'abc', tab: 'standings', scrollY: 312 };

describe('the history entry', () => {
  it('reads back what was written, for a tournament and for none', () => {
    expect(readPageEntry(writePageEntry(null, valid))).toEqual(valid);
    const none: PageEntry = { tournamentId: null, tab: 'tournaments', scrollY: 0 };
    expect(readPageEntry(writePageEntry({}, none))).toEqual(none);
  });

  it('keeps the id of the window an entry was pushed for, and refuses one that is not text', () => {
    const withWindow: PageEntry = { ...valid, window: 'w1' };
    expect(readPageEntry(writePageEntry(null, withWindow))).toEqual(withWindow);
    expect(readPageEntry(writePageEntry(null, valid))).not.toHaveProperty('window');
    expect(readPageEntry({ tourPage: { ...valid, window: 4 } })).toBeNull();
  });

  it("keeps the router's own keys, and replaces an entry of ours", () => {
    const routers = { key: 'k1', __TSR_key: 'k1', __TSR_index: 3 };
    const written = writePageEntry(writePageEntry(routers, valid), { ...valid, tab: 'info' });
    expect(written).toMatchObject(routers);
    expect(readPageEntry(written)?.tab).toBe('info');
  });

  it('is null for anything that is not an entry', () => {
    expect(readPageEntry(null)).toBeNull();
    expect(readPageEntry('x')).toBeNull();
    expect(readPageEntry([])).toBeNull();
    expect(readPageEntry({ key: 'k' })).toBeNull();
    expect(readPageEntry({ tourPage: 'bracket' })).toBeNull();
    expect(readPageEntry({ tourPage: { ...valid, tournamentId: 7 } })).toBeNull();
    expect(readPageEntry({ tourPage: { ...valid, tab: 'players' } })).toBeNull();
    expect(readPageEntry({ tourPage: { ...valid, scrollY: '10' } })).toBeNull();
    expect(readPageEntry({ tourPage: { ...valid, scrollY: -1 } })).toBeNull();
    expect(readPageEntry({ tourPage: { ...valid, scrollY: Number.NaN } })).toBeNull();
  });
});

describe('comparing two pages', () => {
  it('is the same page for the same tournament and tab, whatever the scroll', () => {
    const scrolledElsewhere: PageEntry = { ...valid, scrollY: 0 };
    expect(samePage(valid, scrolledElsewhere)).toBe(true);
    expect(samePage(valid, { ...valid, tab: 'info' })).toBe(false);
    expect(samePage(valid, { ...valid, tournamentId: 'other' })).toBe(false);
    expect(samePage(valid, { ...valid, tournamentId: null })).toBe(false);
  });
});

describe('a history entry without one of ours', () => {
  it('is Info of the tournament in the address, or Tournaments with none', () => {
    expect(pageOfAddress('?t=abc')).toEqual({ tournamentId: 'abc', tab: 'info', scrollY: 0 });
    expect(pageOfAddress('')).toEqual({ tournamentId: null, tab: 'tournaments', scrollY: 0 });
  });
});
