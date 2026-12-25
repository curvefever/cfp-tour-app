import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { planLayeredFor, type LayeredForm } from '../layered-form';
import {
  minInBracket,
  minRegistered,
  planLayered,
  type LayeredInput,
  type LayeredPlan,
  type LayeredResult,
} from '../layered-plan';
import { checkLayeredPlan } from '../layered-replan';
import { createDefaultSetup } from '../state-defaults';
import type { GameFormatKey, RoomSize } from '../types';
import { layeredGraphText } from '../layered-graph';
import { expectPlaysToTheFinal } from './dependency-play-fixtures';
import { built, playRound, players, withLateJoiners } from './layered-test-support';
import { requireGameFormat } from './test-fixtures';

/**
 * The short layered bracket (`docs/rules.md`, "Layered bracket", "The short bracket"): one full room on top,
 * Semi-Final A in the first bracket round, and the rest in the Lower level.
 */

const roomSizeOf = (key: GameFormatKey): RoomSize => deriveRoomSize(requireGameFormat(key));
const FFA = roomSizeOf('ffa-individual');
const THREE = roomSizeOf('team-2v2v2');
const FOUR = roomSizeOf('team-2v2v2v2');
const FIVE = roomSizeOf('team-2v2v2v2v2');
const TWO: RoomSize = { min: 2, max: 2, ideal: 2, fullRooms: true };

const planOf = (outcome: LayeredResult): LayeredPlan => {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
};

const typedPlay = (roomSize: RoomSize, play: number, everyoneIn: boolean): LayeredResult =>
  planLayered({ registered: 60, roomSize, typed: { play }, everyoneIn });

/** "who play>in the bracket(bracket rounds)", or "who play>none". */
const row = (roomSize: RoomSize, play: number, everyoneIn: boolean): string => {
  const outcome = typedPlay(roomSize, play, everyoneIn);
  if (!outcome.ok) return `${play}>none`;
  const { inBracket, bracketRounds } = outcome.plan;
  return `${play}>${inBracket.value}(${bracketRounds.value})`;
};

const rows = (roomSize: RoomSize, from: number, to: number, everyoneIn: boolean): string =>
  Array.from({ length: to - from + 1 }, (_, index) => row(roomSize, from + index, everyoneIn)).join(' ');

const ffaForm = (typed: Partial<LayeredForm> = {}): LayeredForm =>
  createDefaultSetup({
    scheduleLogic: 'layered',
    gameFormat: 'ffa-individual',
    poolingPhase: 'qual-table',
    ...typed,
  });

const refusalOf = (input: LayeredInput): string => {
  const outcome = planLayered(input);
  return outcome.ok ? '' : outcome.message;
};

describe('who play and how many are in the bracket', () => {
  it.each([
    ['FFA, table', FFA, false, 14, 17, '14>14(3) 15>14(3) 16>14(3) 17>14(3)'],
    ['FFA, none', FFA, true, 14, 17, '14>14(3) 15>15(3) 16>16(3) 17>16(3)'],
    ['rooms of 3, table', THREE, false, 6, 11, '6>6(3) 7>6(3) 8>6(3) 9>9(3) 10>9(3) 11>9(3)'],
    ['rooms of 3, none', THREE, true, 6, 10, '6>6(3) 7>7(3) 8>8(3) 9>9(3) 10>10(4)'],
    ['rooms of 4, table', FOUR, false, 8, 11, '8>8(3) 9>8(3) 10>8(3) 11>8(3)'],
    ['rooms of 4, none', FOUR, true, 7, 9, '7>7(3) 8>8(3) 9>8(3)'],
    ['rooms of 5, table', FIVE, false, 10, 14, '10>10(3) 11>10(3) 12>10(3) 13>10(3) 14>10(3)'],
    ['rooms of 5, none', FIVE, true, 10, 12, '10>10(3) 11>10(3) 12>10(3)'],
    ['head to head, table', TWO, false, 4, 7, '4>4(3) 5>4(3) 6>6(4) 7>6(4)'],
    ['head to head, none', TWO, true, 4, 7, '4>4(3) 5>4(3) 6>6(4) 7>6(4)'],
  ])('%s', (_name, roomSize, everyoneIn, from, to, expected) => {
    expect(rows(roomSize, from, to, everyoneIn)).toBe(expected);
  });

  it('is Semi-Final A on top of the Lower level, with its reasons', () => {
    const plan = planOf(planLayered({ registered: 18, roomSize: FFA }));
    expect(plan.levels).toEqual([
      { name: 'Upper', players: 8 },
      { name: 'Lower', players: 6 },
    ]);
    expect(plan.inBracket.reason).toBe(
      'the size nearest 80% of the 16 who play: a short bracket of two rooms',
    );
    expect(plan.topLevel.reason).toBe(
      '8 in one room, which is Semi-Final A: a short bracket has one room on top',
    );
    expect(layeredGraphText(plan, 5)).toContain('Semi-Final A');
    expect(layeredGraphText(plan, 5)).toContain('Round 5 - Lower = 6');
  });

  it('keeps "even" in the reason in head to head', () => {
    expect(planOf(typedPlay(TWO, 7, false)).inBracket.reason).toBe(
      'the even size nearest 80% of the 7 who play: a short bracket of three matches',
    );
  });
});

describe('the floors', () => {
  it.each([
    ['FFA', FFA, false, 14, 15],
    ['FFA, none', FFA, true, 14, 15],
    ['rooms of 3', THREE, false, 6, 7],
    ['rooms of 3, none', THREE, true, 6, 7],
    ['rooms of 4', FOUR, false, 8, 9],
    ['rooms of 4, none', FOUR, true, 7, 8],
    ['rooms of 5', FIVE, false, 10, 11],
    ['head to head', TWO, false, 4, 4],
  ])('%s: %s who play and %s registered, not one fewer', (_name, roomSize, everyoneIn, play, registered) => {
    expect(minInBracket(roomSize, everyoneIn)).toBe(play);
    expect(minRegistered(roomSize, everyoneIn)).toBe(registered);
    expect(typedPlay(roomSize, play, everyoneIn).ok).toBe(true);
    expect(typedPlay(roomSize, play - 1, everyoneIn).ok).toBe(false);
    expect(planLayered({ registered, roomSize, everyoneIn }).ok).toBe(true);
    expect(planLayered({ registered: registered - 1, roomSize, everyoneIn }).ok).toBe(false);
  });

  it('names the single elimination, and the double elimination in head to head', () => {
    expect(refusalOf({ registered: 14, roomSize: FFA })).toBe(
      'A layered bracket needs at least 15 players registered. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    );
    expect(refusalOf({ registered: 3, roomSize: TWO })).toContain('use a double elimination');
  });

  it('skips the registered floor in FFA too when "Expected to play" is typed', () => {
    expect(planOf(planLayered({ registered: 14, roomSize: FFA, typed: { play: 14 } })).inBracket.value).toBe(
      14,
    );
  });
});

describe('the typed numbers of a short bracket', () => {
  it.each([31, 37, 43, 53])('takes 16 in the bracket at %i registered', (registered) => {
    const plan = planOf(planLayered({ registered, roomSize: FFA, typed: { inBracket: 16 } }));
    expect(plan.short).toBe(true);
    expect(plan.levels.map((level) => level.players)).toEqual([8, 8]);
    expect(plan.inBracket.setBy).toBe('organiser');
  });

  it('refuses a size that does not seat, naming the nearest that do, those of the usual bracket included', () => {
    expect(refusalOf({ registered: 31, roomSize: FFA, typed: { inBracket: 17 } })).toBe(
      'No layered bracket seats 17 in the bracket. 16 or 18 in the bracket can be seated.',
    );
    expect(refusalOf({ registered: 31, roomSize: FFA, typed: { inBracket: 13 } })).toContain(
      'from 14 up to the 31 registered',
    );
  });

  it('takes only its own bracket rounds, two levels and one room on top', () => {
    const at = (typed: LayeredInput['typed']) => refusalOf({ registered: 18, roomSize: FFA, typed });
    expect(at({ bracketRounds: 3 })).toBe('');
    expect(at({ bracketRounds: 4 })).toBe(
      'A short bracket of 14 in the bracket has 3 bracket rounds (Semi-Final B and the Final included), not 4: clear Bracket rounds or type 3.',
    );
    expect(at({ levels: 2 })).toBe('');
    expect(at({ levels: 3 })).toBe('A short bracket has two levels.');
    expect(at({ topLevel: 8 })).toBe('');
    expect(at({ topLevel: 16 })).toBe('A short bracket has one room on top: the top level is 8 players.');
  });

  it.each<[string, LayeredInput, string]>([
    [
      'no pooling phase, 6 who play',
      { registered: 7, roomSize: TWO, everyoneIn: true, typed: { bracketRounds: 3 } },
      'A short bracket of 6 in the bracket has 4 bracket rounds (Semi-Final B and the Final included), not 3: clear Bracket rounds or type 4.',
    ],
    [
      'after a Swiss, 5 who play',
      { registered: 6, roomSize: TWO, typed: { bracketRounds: 4 } },
      'A short bracket of 4 in the bracket has 3 bracket rounds (Semi-Final B and the Final included), not 4: clear Bracket rounds or type 3.',
    ],
    [
      'after a Swiss, 4 typed in the bracket',
      { registered: 31, roomSize: TWO, typed: { inBracket: 4, bracketRounds: 4 } },
      'A short bracket of 4 in the bracket has 3 bracket rounds (Semi-Final B and the Final included), not 4: clear Bracket rounds or type 3.',
    ],
  ])('lets no typed bracket rounds choose the size in head to head: %s', (_name, input, message) => {
    expect(refusalOf(input)).toBe(message);
  });

  it('names no size whose bracket rounds or top level it would then refuse', () => {
    expect(refusalOf({ registered: 31, roomSize: FFA, typed: { inBracket: 17, bracketRounds: 5 } })).toBe(
      'No layered bracket seats 17 in the bracket. 18 in the bracket can be seated.',
    );
    expect(refusalOf({ registered: 31, roomSize: FFA, typed: { inBracket: 17, bracketRounds: 3 } })).toBe(
      'No layered bracket seats 17 in the bracket. 16 in the bracket can be seated.',
    );
    expect(refusalOf({ registered: 53, roomSize: FFA, typed: { inBracket: 18, topLevel: 16 } })).toBe(
      'No layered bracket seats 18 in the bracket in 4 or 5 bracket rounds. 21 in the bracket can be seated; or try another number of bracket rounds.',
    );
  });

  it('still takes a usual number in the bracket with fewer than 14 expected to play, in FFA', () => {
    const typed = { play: 10, inBracket: 18 };
    expect(planOf(planLayered({ registered: 31, roomSize: FFA, typed })).inBracket.value).toBe(18);
  });

  it('has one plan whatever "Games in all" says', () => {
    const plain = planLayeredFor(ffaForm(), 18);
    const targeted = planLayeredFor(ffaForm({ gamesTarget: '14' }), 18);
    expect(targeted).toEqual(plain);
  });
});

describe('the sizes a group stage can send', () => {
  const only = (size: number) => ({ accepts: (other: number) => other === size, refusal: 'Not sent.' });

  it('plans the size the groups can send', () => {
    const plan = planOf(planLayered({ registered: 6, roomSize: TWO, sendable: only(4) }));
    expect(plan.inBracket.value).toBe(4);
  });

  it('refuses in the group exit’s words when none can be sent', () => {
    expect(refusalOf({ registered: 6, roomSize: TWO, sendable: only(99) })).toBe('Not sent.');
  });
});

describe('a full play-through to the Final', () => {
  it.each([
    ['FFA', 17, { gameFormat: 'ffa-individual' }],
    ['2v2v2v2', 9, { gameFormat: 'team-2v2v2v2' }],
    ['1v1', 7, { gameFormat: 'individual-1v1' }],
  ] as const)('%s at %i registered: everyone placed, nobody lost', (_name, count, setup) => {
    const state = built(count, { poolingPhase: 'qual-table', ...setup });
    expectPlaysToTheFinal(state);
  });
});

describe('planned again while the table runs', () => {
  const newPlanOf = (state: Parameters<typeof checkLayeredPlan>[0]) => {
    const check = checkLayeredPlan(state);
    if (check.kind !== 'new') throw new Error(`expected a new plan, got ${check.kind}`);
    return check.next;
  };

  it('offers the short bracket when a plan for 18 has 17 left to play', () => {
    const state = built(20);
    expect(planOf(planLayered({ registered: 20, roomSize: FFA })).inBracket.value).toBe(18);
    const fewer = playRound(state, players(state).slice(0, 3));
    const next = newPlanOf(fewer);
    expect([next.short, next.inBracket.value]).toEqual([true, 14]);
  });

  it('offers the longer bracket when late joiners take a short one past the floor', () => {
    const state = built(18);
    const more = playRound(withLateJoiners(state, 6), []);
    const next = newPlanOf(more);
    expect(next.short).toBeUndefined();
    expect(next.inBracket.value).toBeGreaterThanOrEqual(18);
  });
});
