import { describe, expect, it } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import {
  loadImportedState,
  validateCreateInput,
  validateStartInput,
  validateTransitionInput,
} from './tournament-lifecycle.shared';

describe('loadImportedState', () => {
  it("leaves the original tournament's stamps out of the copy", () => {
    const state = createDefaultTournamentState({ players: ['A', 'B'] });
    const loaded = loadImportedState({ ...state, revision: { draw: 'abcd1234' } }, 'copy');
    expect(loaded).not.toHaveProperty('revision');
    expect(loaded.players).toEqual(['A', 'B']);
  });
});

describe('validateCreateInput', () => {
  const state = createDefaultTournamentState({ players: ['A', 'B'] });

  it('passes a valid tournament, completing the setup and dropping adminProof', () => {
    const result = validateCreateInput({
      tournamentId: ' t1 ',
      state: { ...state, adminProof: 'secret' } as never,
      setup: { qualAdv: '16' } as never,
      testRun: true,
    });
    expect(result.tournamentId).toBe('t1');
    expect(result.state).not.toHaveProperty('adminProof');
    expect(result.setup).toEqual({ ...createDefaultSetup(), qualAdv: '16' });
    expect(result.testRun).toBe(true);
  });

  it('treats anything but true as not a test run', () => {
    const base = { tournamentId: 't1', state, setup: createDefaultSetup() };
    expect(validateCreateInput({ ...base, testRun: 'yes' as never }).testRun).toBe(false);
  });

  it('drops setup fields it does not know and rejects non-text values', () => {
    const setup = { ...createDefaultSetup(), extra: 'x' } as never;
    expect(
      validateCreateInput({ tournamentId: 't1', state, setup, testRun: false }).setup,
    ).not.toHaveProperty('extra');
    expect(() =>
      validateCreateInput({ tournamentId: 't1', state, setup: { qualAdv: 16 } as never, testRun: false }),
    ).toThrow('qualAdv');
  });

  it('rejects a bad id, a missing roster or a missing setup', () => {
    const base = { tournamentId: 't1', state, setup: createDefaultSetup(), testRun: false };
    expect(() => validateCreateInput({ ...base, tournamentId: 'a/b' })).toThrow('Invalid tournament ID.');
    expect(() => validateCreateInput({ ...base, state: {} as never })).toThrow('Invalid tournament data.');
    expect(() => validateCreateInput({ ...base, setup: null as never })).toThrow('Invalid setup.');
    expect(() => validateCreateInput(null as never)).toThrow('Invalid tournament.');
  });
});

describe('validateTransitionInput', () => {
  it('passes an id alone', () => {
    expect(validateTransitionInput({ tournamentId: 't1' })).toEqual({ tournamentId: 't1' });
  });

  it('checks the paths of an optional patch', () => {
    expect(
      validateTransitionInput({ tournamentId: 't1', patch: { rounds: [], 'scores/a': null } }).patch,
    ).toEqual({
      rounds: [],
      'scores/a': null,
    });
    expect(() => validateTransitionInput({ tournamentId: 't1', patch: { 'a.b': 1 } })).toThrow('patch path');
  });

  it('refuses a patch that touches the status fields', () => {
    expect(() => validateTransitionInput({ tournamentId: 't1', patch: { started: false } })).toThrow(
      'patch path',
    );
    expect(() =>
      validateTransitionInput({ tournamentId: 't1', patch: { 'lifecycle/status': 'draft' } }),
    ).toThrow('patch path');
  });
});

describe('validateStartInput', () => {
  it('needs a patch with something in it', () => {
    expect(validateStartInput({ tournamentId: 't1', patch: { curRound: 0 } })).toEqual({
      tournamentId: 't1',
      patch: { curRound: 0 },
    });
    expect(() => validateStartInput({ tournamentId: 't1', patch: {} })).toThrow('Invalid tournament patch.');
    expect(() => validateStartInput({ tournamentId: 't1' } as never)).toThrow('Invalid tournament patch.');
  });
});

describe('the write id of a status change', () => {
  const starts = (writeId: string) =>
    validateStartInput({ tournamentId: 't1', patch: { curRound: 0 }, writeId });

  it('is passed on when it has the form of one', () => {
    expect(starts('abcd1234').writeId).toBe('abcd1234');
    expect(validateTransitionInput({ tournamentId: 't1', writeId: 'abcd1234' }).writeId).toBe('abcd1234');
  });

  it('is refused otherwise', () => {
    expect(() => starts('a/b')).toThrow('Invalid tournament update.');
    expect(() => validateTransitionInput({ tournamentId: 't1', writeId: '' })).toThrow(
      'Invalid tournament update.',
    );
  });
});
