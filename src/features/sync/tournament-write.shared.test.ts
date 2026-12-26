import { describe, expect, it } from 'vitest';
import { isValidPathSegment, validatePatchInput, validateSetupPatchInput } from './tournament-write.shared';

const STAMP = { writeId: 'write001', builtOn: {} };

describe('validatePatchInput', () => {
  it('passes through one- and two-step paths', () => {
    const patch = { curRound: 2, 'scores/r0-rm0-p0': 5, title: null };
    expect(validatePatchInput({ ...STAMP, tournamentId: ' t1 ', patch })).toEqual({
      ...STAMP,
      tournamentId: 't1',
      patch,
    });
  });

  it('passes through one round of the notes, three steps deep', () => {
    const patch = { 'info/roundNotes/Round 1': 'x', 'info/gameNotes/Final': { g1: 'y' } };
    expect(validatePatchInput({ ...STAMP, tournamentId: 't1', patch }).patch).toEqual(patch);
  });

  it('rejects a path of more than two steps outside the notes, or an empty step', () => {
    for (const path of [
      'a/b/c',
      'info/rulesText/a',
      'info/screenshots/0',
      'info/notePictures/Final',
      'info/roundNotes/Final/g1',
      'scores/roundNotes/a',
      'info/roundNotes/',
      '',
      'a//b',
      '/a',
      'a/',
    ]) {
      expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { [path]: 1 } })).toThrow(
        'Invalid tournament patch path',
      );
    }
  });

  it('rejects a step with a character Firebase refuses', () => {
    for (const path of ['a.b', 'a#', 'a$', 'a[0]', 'scores/a.b', 'x\u0001']) {
      expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { [path]: 1 } })).toThrow(
        'Invalid tournament patch path',
      );
    }
  });

  it('rejects a patch of the tournament id, at the top level only', () => {
    expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { tournamentId: 'x' } })).toThrow(
      'Invalid tournament patch path',
    );
    expect(() =>
      validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { 'scores/tournamentId': 1 } }),
    ).not.toThrow();
  });

  it('rejects a bad tournament id or a missing, array or empty patch', () => {
    expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1/../t2', patch: { a: 1 } })).toThrow(
      'Invalid tournament ID.',
    );
    expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: null as never })).toThrow(
      'Invalid tournament patch.',
    );
    expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: [1] as never })).toThrow(
      'Invalid tournament patch.',
    );
    expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: {} })).toThrow(
      'Invalid tournament patch.',
    );
    expect(() => validatePatchInput(null as never)).toThrow('Invalid tournament update.');
  });
});

describe('validatePatchInput and what a patch was built on', () => {
  const validate = (stamp: unknown) =>
    validatePatchInput({ tournamentId: 't1', patch: { a: 1 }, ...(stamp as typeof STAMP) });

  it('keeps the three stamps it knows, each optional', () => {
    const builtOn = { draw: 'abcd1234', notes: 'zzzz0000', other: 'x' };
    expect(validate({ writeId: 'write001', builtOn }).builtOn).toEqual({
      draw: 'abcd1234',
      notes: 'zzzz0000',
    });
    expect(validate({ writeId: 'write001', builtOn: {} }).builtOn).toEqual({});
  });

  it('passes on the mark of a send after a failed one, and nothing else in its place', () => {
    const marked = (afterFailed: unknown) => validate({ writeId: 'write001', builtOn: {}, afterFailed });
    expect(marked(true).afterFailed).toBe(true);
    for (const other of [false, 'true', 1, null, undefined])
      expect(marked(other)).not.toHaveProperty('afterFailed');
  });

  it('refuses a missing or malformed write id or stamp', () => {
    for (const stamp of [
      { builtOn: {} },
      { writeId: 'short', builtOn: {} },
      { writeId: 'UPPER001', builtOn: {} },
      { writeId: 'write001' },
      { writeId: 'write001', builtOn: 'abcd1234' },
      { writeId: 'write001', builtOn: { scores: 5 } },
      { writeId: 'write001', builtOn: { draw: 'a/b/c/de' } },
    ]) {
      expect(() => validate(stamp)).toThrow('Invalid tournament update.');
    }
  });

  it('refuses a patch of the stamps, which only the server writes', () => {
    for (const path of ['revision', 'revision/draw']) {
      expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { [path]: 'x' } })).toThrow(
        'patch path',
      );
    }
  });
});

describe('isValidPathSegment', () => {
  it('accepts ordinary keys and refuses empty ones', () => {
    expect(isValidPathSegment('r0-rm1-p2-m0')).toBe(true);
    expect(isValidPathSegment('')).toBe(false);
  });
});

describe('validatePatchInput and the status fields', () => {
  it('refuses lifecycle and started at the top level, but not deeper', () => {
    for (const path of ['lifecycle', 'lifecycle/status', 'started']) {
      expect(() => validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { [path]: 1 } })).toThrow(
        'patch path',
      );
    }
    expect(() =>
      validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { 'scores/started': 1 } }),
    ).not.toThrow();
  });

  it('keeps only the known descriptive fields of a summary', () => {
    const result = validatePatchInput({
      ...STAMP,
      tournamentId: 't1',
      patch: { title: 'Cup' },
      summary: { title: 'Cup', unitCount: 37, status: 'finished' } as never,
    });
    expect(result.summary).toEqual({ title: 'Cup', unitCount: 37 });
  });

  it('rejects a badly typed summary', () => {
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { a: 1 },
        summary: { unitCount: 'many' } as never,
      }),
    ).toThrow('unitCount');
  });

  it('leaves the summary out when none was sent', () => {
    expect(validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { a: 1 } })).not.toHaveProperty(
      'summary',
    );
  });
});

describe('validateSetupPatchInput', () => {
  it('passes setup fields with text values', () => {
    const patch = { qualAdv: '16', waterfallGraph: 'ROUNDS:\n1: 8' };
    expect(validateSetupPatchInput({ tournamentId: ' t1 ', patch })).toEqual({ tournamentId: 't1', patch });
  });

  it('rejects unknown fields, non-text values and paths below a field', () => {
    expect(() => validateSetupPatchInput({ tournamentId: 't1', patch: { nope: 'x' } })).toThrow('nope');
    expect(() => validateSetupPatchInput({ tournamentId: 't1', patch: { qualAdv: 16 } as never })).toThrow(
      'qualAdv',
    );
    expect(() => validateSetupPatchInput({ tournamentId: 't1', patch: { 'roster/0': 'x' } })).toThrow(
      'roster/0',
    );
  });

  it('keeps the known list fields of a summary and rejects a badly typed one', () => {
    const result = validateSetupPatchInput({
      tournamentId: 't1',
      patch: { poolingPhase: 'swiss' },
      summary: { poolingPhase: 'swiss', status: 'x' } as never,
    });
    expect(result.summary).toEqual({ poolingPhase: 'swiss' });
    expect(() =>
      validateSetupPatchInput({
        tournamentId: 't1',
        patch: { qualAdv: '1' },
        summary: { unitCount: 'a' } as never,
      }),
    ).toThrow('unitCount');
  });

  it('rejects an empty or missing patch and a bad id', () => {
    expect(() => validateSetupPatchInput({ tournamentId: 't1', patch: {} })).toThrow('Invalid setup patch.');
    expect(() => validateSetupPatchInput({ tournamentId: 't1', patch: null as never })).toThrow(
      'Invalid setup patch.',
    );
    expect(() => validateSetupPatchInput({ tournamentId: 'a b', patch: { qualAdv: '1' } })).toThrow(
      'Invalid tournament ID.',
    );
  });
});

describe('validatePatchInput and the lists only the server writes', () => {
  it('refuses a patch that writes the screenshot list, as a path or inside the info block', () => {
    expect(() =>
      validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { 'info/screenshots': ['a'] } }),
    ).toThrow('patch path');
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { info: { rulesText: '', screenshots: ['a'] } },
      }),
    ).toThrow('patch path');
  });

  it('refuses a patch that writes the settings pictures, as a path or inside the info block', () => {
    const pictures = { 'Round 1': { round: 'image00000001' } };
    expect(() =>
      validatePatchInput({ ...STAMP, tournamentId: 't1', patch: { 'info/notePictures': pictures } }),
    ).toThrow('patch path');
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { info: { rulesText: '', notePictures: pictures } },
      }),
    ).toThrow('patch path');
  });

  it('still accepts the round and game notes, which the client writes', () => {
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { 'info/roundNotes': { Final: 'x' }, 'info/gameNotes': { Final: { g1: 'y' } } },
      }),
    ).not.toThrow();
  });

  it('still accepts the other parts of the info block', () => {
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { 'info/rulesText': 'No pause', 'info/scheduledAt': 5 },
      }),
    ).not.toThrow();
    expect(() =>
      validatePatchInput({
        ...STAMP,
        tournamentId: 't1',
        patch: { info: { rulesText: '', scheduledAt: null } },
      }),
    ).not.toThrow();
  });
});
