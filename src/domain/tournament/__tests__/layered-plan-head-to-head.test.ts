import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { layeredToGames } from '../layered-form';
import { planLayered, type LayeredInput, type LayeredPlan, type LayeredResult } from '../layered-plan';
import type { BracketRound } from '../layered-search';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered plan in head to head (rooms of two). Every number is the scratch model's
 * (`plans/b3-model/h2h-layered-model.mjs`, its output in `plans/b3-model/expected.txt`).
 */

const ROOMS_OF_TWO: RoomSize = { min: 2, max: 2, ideal: 2, fullRooms: true };

function result(input: Partial<LayeredInput> & { registered: number }): LayeredResult {
  return planLayered({ roomSize: ROOMS_OF_TWO, unitPlural: 'teams', ...input });
}

function planned(input: Partial<LayeredInput> & { registered: number }): LayeredPlan {
  const outcome = result(input);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
}

const refusal = (input: Partial<LayeredInput> & { registered: number }): string => {
  const outcome = result(input);
  return outcome.ok ? '' : outcome.message;
};

const bestLosers = (plan: LayeredPlan): number =>
  plan.rounds.reduce((total, round) => total + round.levels.reduce((sum, level) => sum + level.best, 0), 0);

/** A plan as the model prints it: who play, in the bracket, the levels, out at the table, bracket rounds, best losers. */
type Row = [
  registered: number,
  play: number,
  size: number,
  levels: string,
  out: number,
  rounds: number,
  best: number,
];
const rowOf = (plan: LayeredPlan): Row => [
  plan.registered,
  plan.play.value,
  plan.inBracket.value,
  plan.levels.map((level) => level.players).join('/'),
  plan.outAtTable,
  plan.bracketRounds.value,
  bestLosers(plan),
];

/**
 * Each round as the model writes it: Semi-Final A, a resting level with the losers it holds, each level's players (`~`:
 * its losers are held) and its best losers, then who waits.
 */
const roundText = (round: BracketRound): string => {
  const levels = round.levels.map(
    (level) =>
      `${level.level} ${level.players}${level.downLater ? '~' : ''}${level.best ? ` +${level.best}` : ''}`,
  );
  const semi = round.firstSemiFinal ? ['Semi-Final A'] : [];
  const { resting } = round;
  const rest = resting ? [`${resting.level} ${resting.players} rests, ${resting.held} held`] : [];
  return [...semi, ...rest, ...levels].join(' / ') + (round.waiting ? ` (${round.waiting} waiting)` : '');
};

/** After a table (or a Swiss or a group stage), two levels: `expected.txt`, its first section. */
const AFTER_A_TABLE: Row[] = [
  [9, 8, 8, '4/4', 0, 5, 0],
  [10, 9, 8, '4/4', 1, 5, 0],
  [11, 10, 8, '4/4', 2, 5, 0],
  [12, 11, 8, '4/4', 3, 5, 0],
  [13, 12, 12, '4/8', 0, 5, 0],
  [14, 13, 12, '4/8', 1, 5, 0],
  [15, 14, 12, '4/8', 2, 5, 0],
  [16, 14, 12, '4/8', 2, 5, 0],
  [17, 15, 12, '4/8', 3, 5, 0],
  [18, 16, 12, '4/8', 4, 5, 0],
  [19, 17, 12, '4/8', 5, 5, 0],
  [20, 18, 16, '8/8', 2, 6, 0],
  [21, 19, 16, '8/8', 3, 6, 0],
  [22, 20, 16, '8/8', 4, 6, 0],
  [23, 21, 16, '8/8', 5, 6, 0],
  [24, 22, 16, '8/8', 6, 6, 0],
  [25, 23, 18, '8/10', 5, 7, 3],
  [26, 23, 18, '8/10', 5, 7, 3],
  [27, 24, 20, '8/12', 4, 7, 2],
  [28, 25, 24, '8/16', 1, 7, 0],
  [29, 26, 24, '8/16', 2, 7, 0],
  [30, 27, 24, '8/16', 3, 7, 0],
  [31, 28, 24, '8/16', 4, 7, 0],
  [32, 29, 24, '8/16', 5, 7, 0],
  [33, 30, 24, '8/16', 6, 7, 0],
  [34, 31, 24, '8/16', 7, 7, 0],
  [35, 32, 24, '8/16', 8, 7, 0],
  [36, 32, 24, '8/16', 8, 7, 0],
  [37, 33, 24, '8/16', 9, 7, 0],
  [38, 34, 24, '8/16', 10, 7, 0],
  [39, 35, 32, '16/16', 3, 8, 0],
  [40, 36, 32, '16/16', 4, 8, 0],
  [41, 37, 32, '16/16', 5, 8, 0],
  [42, 38, 32, '16/16', 6, 8, 0],
  [43, 39, 32, '16/16', 7, 8, 0],
  [44, 40, 32, '16/16', 8, 8, 0],
  [45, 41, 32, '16/16', 9, 8, 0],
  [46, 41, 32, '16/16', 9, 8, 0],
  [47, 42, 32, '16/16', 10, 8, 0],
  [48, 43, 32, '16/16', 11, 8, 0],
  [49, 44, 32, '16/16', 12, 8, 0],
  [50, 45, 32, '16/16', 13, 8, 0],
  [51, 46, 38, '8/30', 8, 7, 5],
  [52, 47, 38, '8/30', 9, 7, 5],
  [53, 48, 40, '8/32', 8, 7, 4],
  [54, 49, 40, '8/32', 9, 7, 4],
  [55, 50, 42, '8/34', 8, 7, 3],
  [56, 50, 42, '8/34', 8, 7, 3],
  [57, 51, 42, '8/34', 9, 7, 3],
  [58, 52, 44, '8/36', 8, 7, 2],
  [59, 53, 48, '8/40', 5, 7, 0],
  [60, 54, 48, '8/40', 6, 7, 0],
  [61, 55, 48, '8/40', 7, 7, 0],
  [62, 56, 48, '8/40', 8, 7, 0],
  [63, 57, 48, '8/40', 9, 7, 0],
  [64, 58, 48, '8/40', 10, 7, 0],
];

/** No pooling phase: everyone who plays, one fewer on an odd number. */
const NO_POOLING: Row[] = [
  [9, 8, 8, '4/4', 0, 5, 0],
  [10, 9, 8, '4/4', 1, 5, 0],
  [12, 11, 10, '4/6', 1, 5, 1],
  [14, 13, 12, '4/8', 1, 5, 0],
  [17, 15, 14, '4/10', 1, 6, 1],
  [20, 18, 18, '8/10', 0, 7, 3],
  [26, 23, 22, '8/14', 1, 7, 1],
  [31, 28, 28, '16/12', 0, 8, 2],
  [37, 33, 32, '16/16', 1, 8, 0],
  [43, 39, 38, '8/30', 1, 7, 5],
  [53, 48, 48, '8/40', 0, 7, 0],
  [64, 58, 58, '16/42', 0, 8, 11],
];

/** Three levels (typed Levels 3, or the versions panel's second line). */
const THREE_LEVELS: Row[] = [
  [20, 18, 14, '4/6/4', 4, 8, 3],
  [24, 22, 18, '8/6/4', 4, 9, 2],
  [28, 25, 20, '8/8/4', 5, 9, 2],
  [31, 28, 22, '8/8/6', 6, 9, 2],
  [37, 33, 28, '8/8/12', 5, 9, 2],
  [43, 39, 32, '8/8/16', 7, 9, 0],
  [53, 48, 36, '8/20/8', 12, 10, 3],
  [64, 58, 44, '8/16/20', 14, 10, 4],
];

describe('the head-to-head layered plan after a table', () => {
  it.each(AFTER_A_TABLE)('%i registered: the model’s plan', (registered, ...expected) => {
    expect(rowOf(planned({ registered }))).toEqual([registered, ...expected]);
  });

  it.each([
    [
      31,
      [
        'Upper 8 / Lower 16',
        'Upper 4 / Lower 12',
        'Semi-Final A / Lower 8',
        'Lower 4 (1 waiting)',
        'Lower 2 (1 waiting)',
      ],
    ],
    [
      37,
      [
        'Upper 8 / Lower 16',
        'Upper 4 / Lower 12',
        'Semi-Final A / Lower 8',
        'Lower 4 (1 waiting)',
        'Lower 2 (1 waiting)',
      ],
    ],
    [
      43,
      [
        'Upper 16 / Lower 16',
        'Upper 8 / Lower 16',
        'Upper 4 / Lower 12',
        'Semi-Final A / Lower 8',
        'Lower 4 (1 waiting)',
        'Lower 2 (1 waiting)',
      ],
    ],
    [53, ['Upper 8 / Lower 32 +4', 'Upper 4 / Lower 24', 'Semi-Final A / Lower 14', 'Lower 8', 'Lower 4']],
  ])('%i registered: the model’s rounds', (registered, rounds) => {
    expect(planned({ registered }).rounds.map(roundText)).toEqual(rounds);
  });

  it('has two levels, every match’s winner staying, and says why', () => {
    const plan = planned({ registered: 37 });
    expect(plan.levelCount).toMatchObject({ value: 2, setBy: 'app' });
    expect(plan.levelCount.reason).toBe('two levels: three take 8 to 10 bracket rounds in head to head');
    expect(plan.rounds.flatMap((round) => round.levels).every((level) => level.top === 1)).toBe(true);
  });

  it.each([
    [37, 'the clean size nearest 75-85% of the 33 who play'],
    [53, 'the best fit of 75-85% of the 48 who play: no size near it runs without best losers'],
  ])('%i registered: the reason of the size', (registered, reason) => {
    expect(planned({ registered }).inBracket.reason).toBe(reason);
  });
});

describe('the head-to-head layered plan with no pooling phase', () => {
  it.each(NO_POOLING)('%i registered: everyone who plays, the model’s plan', (registered, ...expected) => {
    expect(rowOf(planned({ registered, everyoneIn: true }))).toEqual([registered, ...expected]);
  });

  it('leaves the last of the entry round out on an odd number, and says so', () => {
    const plan = planned({ registered: 60, typed: { play: 27 }, everyoneIn: true });
    expect(plan.inBracket.value).toBe(26);
    expect(plan.inBracket.reason).toBe(
      'everyone who plays goes on after the entry round, but the last of it, so the bracket is even',
    );
    expect(planned({ registered: 31, everyoneIn: true }).inBracket.reason).toBe(
      'everyone who plays goes on after the entry round',
    );
  });
});

describe('the head-to-head layered plan with three levels', () => {
  it.each(THREE_LEVELS)('%i registered: the model’s plan', (registered, ...expected) => {
    expect(rowOf(planned({ registered, typed: { levels: 3 } }))).toEqual([registered, ...expected]);
  });

  it.each([
    [
      31,
      [
        'Upper 8 / Middle 8 / Lower 6 +1',
        'Upper 4 / Middle 8 / Lower 8',
        'Semi-Final A / Middle 6 / Lower 8 +1',
        'Middle 4 / Lower 8',
        'Middle 2 / Lower 6',
        'Lower 4 (1 waiting)',
        'Lower 2 (1 waiting)',
      ],
    ],
    [
      43,
      [
        'Upper 8 / Middle 8 / Lower 16',
        'Upper 4 / Middle 8 / Lower 12',
        'Semi-Final A / Middle 6 / Lower 10',
        'Middle 4 / Lower 8',
        'Middle 2 / Lower 6',
        'Lower 4 (1 waiting)',
        'Lower 2 (1 waiting)',
      ],
    ],
  ])('%i registered: the model’s rounds', (registered, rounds) => {
    expect(planned({ registered, typed: { levels: 3 } }).rounds.map(roundText)).toEqual(rounds);
  });
});

describe('typed numbers in head to head', () => {
  it('takes a typed top level of 4 at 31 and 16 at 37', () => {
    expect(planned({ registered: 31, typed: { topLevel: 4 } }).levels[0]).toEqual({
      name: 'Upper',
      players: 4,
    });
    expect(planned({ registered: 37, typed: { topLevel: 16 } }).levels[0]).toEqual({
      name: 'Upper',
      players: 16,
    });
  });

  it('refuses another top level, in the format’s units', () => {
    expect(refusal({ registered: 37, typed: { topLevel: 12 } })).toBe(
      'In head to head the top level is 4, 8 or 16 teams.',
    );
    expect(refusal({ registered: 37, typed: { topLevel: 6 }, unitPlural: 'players' })).toBe(
      'In head to head the top level is 4, 8 or 16 players.',
    );
  });

  it('refuses an odd number in the bracket', () => {
    expect(refusal({ registered: 37, typed: { inBracket: 25 } })).toBe(
      'In head to head the bracket takes an even number of teams.',
    );
  });

  it('refuses top places of a room', () => {
    expect(refusal({ registered: 37, typed: { topCounts: [{ round: 0, level: 'Lower', top: 1 }] } })).toBe(
      "In head to head every match's winner stays: there are no top places to type.",
    );
  });

  it('takes a typed even number in the bracket', () => {
    expect(
      planned({ registered: 43, typed: { inBracket: 24 } }).levels.map((level) => level.players),
    ).toEqual([8, 16]);
  });

  it('takes a typed number of bracket rounds, and refuses one outside 5 to 12', () => {
    expect(planned({ registered: 43, typed: { bracketRounds: 7 } }).bracketRounds.value).toBe(7);
    expect(refusal({ registered: 43, typed: { bracketRounds: 13 } })).toBe(
      'In head to head a bracket has from 5 to 12 bracket rounds (Semi-Final B and the Final included).',
    );
  });
});

describe('the floors in head to head', () => {
  it('needs 4 registered, and 4 who play, and names the double elimination', () => {
    expect(planned({ registered: 4 }).inBracket.value).toBe(4);
    expect(refusal({ registered: 3 })).toBe(
      'A layered bracket needs at least 4 teams registered. For a smaller field use a double elimination, or build the bracket by hand with the Custom bracket.',
    );
    expect(refusal({ registered: 20, typed: { play: 3 } })).toBe(
      'A layered bracket for head to head needs at least 4 teams who play. For a smaller field use a double elimination, or build the bracket by hand with the Custom bracket.',
    );
  });
});

describe('the sizes a group stage can send', () => {
  const byFour = {
    accepts: (size: number) => size % 4 === 0,
    refusal: 'The groups cannot send it: choose Even split or Fair cut.',
  };

  it('takes only those sizes', () => {
    // 53 registered: 40 is a multiple of 4 already; 37: 24 is too.
    expect(planned({ registered: 53, sendable: byFour }).inBracket.value % 4).toBe(0);
    const bySix = { accepts: (size: number) => size % 6 === 0, refusal: byFour.refusal };
    expect(planned({ registered: 37, sendable: bySix }).inBracket.value % 6).toBe(0);
  });

  it('refuses in the group exit’s words when none of them is sendable', () => {
    const none = { accepts: () => false, refusal: byFour.refusal };
    expect(refusal({ registered: 37, sendable: none })).toBe(byFour.refusal);
    expect(refusal({ registered: 37, sendable: byFour, typed: { inBracket: 26 } })).toBe(byFour.refusal);
  });
});

describe('Games in all in head to head', () => {
  // 43 registered, 39 play: the app's own plan is 32 (16/16) in 8 bracket rounds, 15 games. 7 bracket rounds make 14:
  // 32 as 8/24, where the Upper level rests a round, is clean. Asking for fewer than 14 gives that plan too.
  const games = (target: number) => {
    const outcome = layeredToGames({ registered: 43, roomSize: ROOMS_OF_TWO, unitPlural: 'teams' }, target);
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.plan;
  };

  it.each([11, 12, 13])(
    'keeps the clean plan closest to a target of %i, and says why it is not closer',
    (target) => {
      const plan = games(target);
      expect(planned({ registered: 43 }).games).toBe(15);
      expect(rowOf(plan)).toEqual([43, 39, 32, '8/24', 7, 7, 0]);
      expect(plan.bracketRounds.reason).toBe(
        `14 games: the closest to your ${target} games in all with no best losers (7 bracket rounds)`,
      );
    },
  );

  it('meets 14 games with 7 bracket rounds, a rest and no best loser', () => {
    const plan = games(14);
    expect(plan.bracketRounds.reason).toBe('7 bracket rounds make 14 games, your games in all');
    expect(rowOf(plan)).toEqual(rowOf(planned({ registered: 43, typed: { bracketRounds: 7 } })));
  });

  it('meets a target a clean plan makes, with the usual words', () => {
    expect(games(15).bracketRounds.reason).toBe('8 bracket rounds make 15 games, your games in all');
  });
});

describe('the size rule’s edges', () => {
  it('takes the larger of two sizes whose brackets tie on the whole key: three levels at 27 registered, 20 over 18', () => {
    expect(planned({ registered: 27, typed: { levels: 3 } }).inBracket.value).toBe(20);
  });

  it('keeps the level below a typed top level at 3/4 of it: 16 on top needs 12 below', () => {
    expect(refusal({ registered: 43, typed: { topLevel: 16, inBracket: 26 } })).toContain(
      'No layered bracket seats 26 in the bracket',
    );
    expect(
      planned({ registered: 43, typed: { topLevel: 16, inBracket: 28 } }).levels.map(
        (level) => level.players,
      ),
    ).toEqual([16, 12]);
  });
});

/** The bracket of 56: the Upper level rests twice. */
const FIFTY_SIX = [
  'Upper 8~ / Lower 48',
  'Upper 4 rests, 4 held / Lower 24',
  'Upper 4~ / Lower 16',
  'Upper 2 rests, 2 held / Lower 8',
  'Semi-Final A / Lower 6',
  'Lower 4',
];

describe('a head-to-head plan where the top level rests a round', () => {
  const sixteen = { registered: 16, typed: { play: 16, inBracket: 16 } };

  it.each([
    [
      '16 in the bracket, 7 rounds typed',
      { registered: 16, typed: { ...sixteen.typed, bracketRounds: 7 } },
      [16, '8/8', 7, 0],
      [
        'Upper 8 / Lower 8',
        'Upper 4~ / Lower 8',
        'Upper 2 rests, 2 held / Lower 4',
        'Semi-Final A / Lower 4',
        'Lower 2 (1 waiting)',
      ],
    ],
    [
      '16 in the bracket, nothing typed',
      sixteen,
      [16, '8/8', 6, 0],
      ['Upper 8 / Lower 8', 'Upper 4 / Lower 8', 'Semi-Final A / Lower 6', 'Lower 4'],
    ],
    [
      '12 in the bracket, 6 rounds typed',
      { registered: 16, typed: { play: 16, inBracket: 12, bracketRounds: 6 } },
      [12, '4/8', 6, 0],
      [
        'Upper 4~ / Lower 8',
        'Upper 2 rests, 2 held / Lower 4',
        'Semi-Final A / Lower 4',
        'Lower 2 (1 waiting)',
      ],
    ],
    [
      '43 registered, 7 rounds typed',
      { registered: 43, typed: { bracketRounds: 7 } },
      [32, '8/24', 7, 0],
      [
        'Upper 8 / Lower 24',
        'Upper 4~ / Lower 16',
        'Upper 2 rests, 2 held / Lower 8',
        'Semi-Final A / Lower 6',
        'Lower 4',
      ],
    ],
    [
      '56 typed at 70 registered',
      { registered: 70, typed: { inBracket: 56 } },
      [56, '8/48', 8, 0],
      FIFTY_SIX,
    ],
    [
      '26 typed',
      { registered: 43, typed: { inBracket: 26 } },
      [26, '8/18', 7, 3],
      [
        'Upper 8 / Lower 18 +3',
        'Upper 4~ / Lower 16',
        'Upper 2 rests, 2 held / Lower 8',
        'Semi-Final A / Lower 6',
        'Lower 4',
      ],
    ],
  ])('%s', (_case, input, [size, levels, bracketRounds, best], rounds) => {
    const plan = planned(input);
    expect([
      plan.inBracket.value,
      plan.levels.map((level) => level.players).join('/'),
      plan.bracketRounds.value,
      bestLosers(plan),
    ]).toEqual([size, levels, bracketRounds, best]);
    expect(plan.rounds.map(roundText)).toEqual(rounds);
  });

  it.each([
    [18, 3],
    [20, 2],
    [22, 1],
    [40, 4],
  ])('%i typed keeps its %i best losers and has no rest', (inBracket, best) => {
    const plan = planned({ registered: 70, typed: { inBracket } });
    expect(bestLosers(plan)).toBe(best);
    expect(plan.rounds.some((round) => round.resting)).toBe(false);
  });

  it('takes a clean size without a rest before one with a rest: 73 registered stays 48', () => {
    const plan = planned({ registered: 73 });
    expect(plan.inBracket.value).toBe(48);
    expect(plan.rounds.some((round) => round.resting)).toBe(false);
  });

  it('takes a clean size with a rest before best losers: 77 registered is 56', () => {
    const plan = planned({ registered: 77 });
    expect(rowOf(plan)).toEqual([77, 69, 56, '8/48', 13, 8, 0]);
    expect(plan.rounds.map(roundText)).toEqual(FIFTY_SIX);
  });

  // Here the clean size is only in the widened range, which the best-loser fallback never looks at.
  it.each([
    ['87 registered', { registered: 87 }, 56, '8/48'],
    ['16 registered, 6 rounds typed', { registered: 16, typed: { bracketRounds: 6 } }, 12, '4/8'],
  ])('widens to a clean size with a rest before best losers: %s', (_case, input, size, levels) => {
    const plan = planned(input);
    expect([
      plan.inBracket.value,
      plan.levels.map((level) => level.players).join('/'),
      bestLosers(plan),
    ]).toEqual([size, levels, 0]);
  });

  it.each([31, 53, 80])('an FFA plan at %i registered has no field of a rest', (registered) => {
    const outcome = planLayered({
      registered,
      roomSize: deriveRoomSize(requireGameFormat('ffa-individual')),
    });
    if (!outcome.ok) throw new Error(outcome.message);
    for (const round of outcome.plan.rounds) {
      expect(round).not.toHaveProperty('resting');
      for (const level of round.levels) expect(level).not.toHaveProperty('downLater');
    }
  });
});
