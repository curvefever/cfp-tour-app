import { describe, expect, it } from 'vitest';
import { createDefaultSetup } from '../../../domain/tournament/state-defaults';
import { automaticAdvanceText, WAITING_FOR_ROSTER_TEXT } from './bracket-entry-text';

const textAt = (setup: Parameters<typeof createDefaultSetup>[0], registered: number | null) =>
  automaticAdvanceText(createDefaultSetup(setup), registered);

describe('automaticAdvanceText', () => {
  it('names the number, where it comes from and the rooms it fills: FFA at 37', () => {
    expect(textAt({}, 37)).toEqual({
      placeholder: 'automatic: 28',
      hint: 'Empty: 28, 75-85% of the 33 expected to play (9 in 10 of 37 registered), in 4 rooms of 7.',
    });
  });

  it('names no rooms for a power of two: 1v1 single elimination at 43', () => {
    expect(textAt({ gameFormat: 'individual-1v1' }, 43)).toEqual({
      placeholder: 'automatic: 32',
      hint: 'Empty: 32, 75-85% of the 39 expected to play (9 in 10 of 43 registered).',
    });
  });

  it('says the nearest full rooms when they are outside 75-85%: 2v2v2v2 at 25', () => {
    expect(textAt({ gameFormat: 'team-2v2v2v2' }, 25)).toEqual({
      placeholder: 'automatic: 20',
      hint: 'Empty: 20, the nearest full rooms to 80% of the 23 expected to play (9 in 10 of 25 registered), in 5 rooms of 4.',
    });
  });

  it('keeps 75-85% for full rooms in the range: 2v2v2v2 at 37', () => {
    expect(textAt({ gameFormat: 'team-2v2v2v2' }, 37).hint).toBe(
      'Empty: 28, 75-85% of the 33 expected to play (9 in 10 of 37 registered), in 7 rooms of 4.',
    );
  });

  it('says the nearest the bracket can seat when the count is outside 75-85%: FFA at 14, the floor of 12', () => {
    expect(textAt({}, 14).hint).toBe(
      'Empty: 12, the nearest the bracket can seat to 80% of the 13 expected to play (9 in 10 of 14 registered).',
    );
  });

  it('keeps 75-85% for a count in the range that fills no equal rooms: 1v1 at 12', () => {
    expect(textAt({ gameFormat: 'individual-1v1' }, 12).hint).toBe(
      'Empty: 9, 75-85% of the 11 expected to play (9 in 10 of 12 registered).',
    );
  });

  it.each([null, 0])('waits for a roster (%s registered)', (registered) => {
    expect(textAt({}, registered)).toEqual({ placeholder: 'automatic', hint: WAITING_FOR_ROSTER_TEXT });
  });
});
