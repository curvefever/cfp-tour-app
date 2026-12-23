import { describe, expect, it } from 'vitest';
import {
  isStale,
  kindsOf,
  knownStamps,
  neededStamps,
  newWriteId,
  WRITE_ID_PATTERN,
  writtenStamps,
} from './write-kinds';

const patchOf = (...paths: string[]) => Object.fromEntries(paths.map((path) => [path, 1]));

describe('kindsOf and the stamps of a patch', () => {
  it.each([
    ['free', ['title', 'info', 'info/rulesText', 'info/roundNotes/Final', 'confirmations/Ann'], [], []],
    ['notes', ['annotations', 'annotations/0'], ['notes'], ['notes']],
    [
      'scores',
      ['scores/a', 'finalScores/a', 'absences/a', 'tieResolutions/r0-x', 'scores/__ffaEmptyObject'],
      ['draw'],
      ['scores'],
    ],
    [
      'draw',
      [
        'curRound',
        'players/2',
        'assignments/1',
        'declaredAbsent/Ann',
        'backFromAbsence/Ann',
        'scores',
        'finalScores',
        'absences',
        'tieResolutions',
        'confirmations',
      ],
      ['draw', 'scores'],
      ['draw', 'scores'],
    ],
  ])('%s', (kind, paths, needed, written) => {
    for (const path of paths) {
      const kinds = kindsOf(patchOf(path));
      expect([path, kinds]).toEqual([path, [kind]]);
      expect(neededStamps(kinds)).toEqual(needed);
      expect(writtenStamps(kinds)).toEqual(written);
    }
  });

  it('needs and sets the union of a mixed patch', () => {
    const kinds = kindsOf(patchOf('title', 'scores/a', 'scores/b', 'annotations'));
    expect(kinds).toEqual(['free', 'scores', 'notes']);
    expect(neededStamps(kinds)).toEqual(['draw', 'notes']);
    expect(writtenStamps(kinds)).toEqual(['scores', 'notes']);
  });
});

describe('isStale', () => {
  it('takes a missing, a null and an empty stamp as the same', () => {
    const empty = { draw: '', scores: null as unknown as string };
    expect(isStale(['draw', 'scores'], {}, empty)).toBe(false);
    expect(isStale(['draw', 'scores'], empty, {})).toBe(false);
  });

  it('compares the needed stamps only', () => {
    const builtOn = { draw: 'aaaaaaaa', scores: 'bbbbbbbb' };
    const stored = { draw: 'aaaaaaaa', scores: 'cccccccc', notes: 'dddddddd' };
    expect(isStale(['draw'], builtOn, stored)).toBe(false);
    expect(isStale(['draw', 'scores'], builtOn, stored)).toBe(true);
    expect(isStale(['notes'], builtOn, stored)).toBe(true);
    expect(isStale(['draw'], {}, stored)).toBe(true);
    expect(isStale(['draw'], builtOn, {})).toBe(true);
    expect(isStale([], {}, stored)).toBe(false);
  });
});

describe('newWriteId', () => {
  it('makes ids the server accepts, a new one each time', () => {
    const ids = Array.from({ length: 50 }, newWriteId);
    for (const id of ids) expect(id).toMatch(WRITE_ID_PATTERN);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('knownStamps', () => {
  it.each([
    [['free'], []],
    [['scores'], []],
    [['notes'], ['notes']],
    [['draw'], ['draw', 'scores']],
    [['scores', 'notes'], ['notes']],
  ] as const)('a saved write of %j leaves %j known', (kinds, stamps) => {
    expect(knownStamps([...kinds])).toEqual(stamps);
  });
});
