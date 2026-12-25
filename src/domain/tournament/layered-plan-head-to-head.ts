import type { EntryLevel } from './layered-search';

/**
 * The layered bracket's plan in head to head (rooms of two, `headToHeadRooms`): the entry shapes, the numbers and the
 * words that differ from the plan of larger rooms (`docs/rules.md`, "Layered bracket", "Head to head"). Pure, and
 * nothing here names a game format; `layered-plan.ts` reads it wherever the room size is head to head.
 */

/** The usual floor in head to head, an Upper level of 4 over a Lower level of 4: under it the bracket is a short one. */
export const HEAD_TO_HEAD_MIN_IN_BRACKET = 8;
/** The top levels a head-to-head bracket can start with. */
export const HEAD_TO_HEAD_TOP_LEVELS = [4, 8, 16];
/** Under this many in the bracket the Upper level is 4, from it 8 or 16. */
const SMALL_BRACKET_UNDER = 16;
/** The bracket rounds (Semi-Final B and the Final included) a head-to-head bracket may have, typed or tried by "Games in all". */
export const HEAD_TO_HEAD_BRACKET_ROUNDS = { from: 5, to: 12 } as const;
/** Each level starts with at least this many. */
const LEAST_IN_A_LEVEL = 4;

/** The level below the top starts with at least 3/4 of the top level. */
const bigEnough = (top: number, below: number): boolean => 4 * below >= 3 * top;

/**
 * The entry shapes of `size` in the bracket, in the order they are tried. Every level is even and at least 4; the Upper
 * level is the typed one, else 4 under 16 in the bracket and 8 or 16 from it; the level below it at least 3/4 of it.
 * Two levels: the Lower is the rest. Three levels: every even Middle from that least, the smaller first, the Lower the rest.
 */
export function headToHeadShapes(size: number, levelCount: 2 | 3, typedTop?: number): EntryLevel[][] {
  const tops = typedTop !== undefined ? [typedTop] : size < SMALL_BRACKET_UNDER ? [4] : [8, 16];
  return tops.flatMap((top) => (levelCount === 2 ? twoLevels(size, top) : threeLevels(size, top)));
}

const even = (count: number): boolean => count % 2 === 0;

function twoLevels(size: number, top: number): EntryLevel[][] {
  const rest = size - top;
  if (!even(rest) || rest < LEAST_IN_A_LEVEL || !bigEnough(top, rest)) return [];
  return [
    [
      { name: 'Upper', players: top },
      { name: 'Lower', players: rest },
    ],
  ];
}

function threeLevels(size: number, top: number): EntryLevel[][] {
  const rest = size - top;
  const shapes: EntryLevel[][] = [];
  const leastMiddle = Math.max(LEAST_IN_A_LEVEL, Math.ceil((3 * top) / 4));
  for (let middle = leastMiddle + (leastMiddle % 2); middle <= rest - LEAST_IN_A_LEVEL; middle += 2) {
    if (!even(rest - middle)) continue;
    shapes.push([
      { name: 'Upper', players: top },
      { name: 'Middle', players: middle },
      { name: 'Lower', players: rest - middle },
    ]);
  }
  return shapes;
}

/** The size a bracket of everyone who plays has: everyone, or one fewer on an odd number, so that it is even. */
export const everyoneInEven = (play: number): number => play - (play % 2);

const LAST_RESORT = 'Best losers are the last resort';

/** The words of the head-to-head plan: the reasons of the app's numbers, the refusals of typed ones and the warning. */
export const HEAD_TO_HEAD_WORDS = {
  levels: 'two levels: three take 8 to 10 bracket rounds in head to head',
  everyoneInOdd:
    'everyone who plays goes on after the entry round, but the last of it, so the bracket is even',
  cleanSize: (play: number) => `the clean size nearest 75-85% of the ${play} who play`,
  bestFit: (play: number) =>
    `the best fit of 75-85% of the ${play} who play: no size near it runs without best losers`,
  rounds: (rounds: number) => `${rounds} bracket rounds: as many as this bracket's shape takes`,
  topLevel: (top: number) =>
    top === 4
      ? '4 on top: a bracket under 16 starts its Upper level with 4'
      : `${top} on top: the better bracket of 8 and 16 on top`,
  topLevelRefusal: (unit: string) => `In head to head the top level is 4, 8 or 16 ${unit}.`,
  oddRefusal: (unit: string) => `In head to head the bracket takes an even number of ${unit}.`,
  topCountsRefusal: "In head to head every match's winner stays: there are no top places to type.",
  roundsRefusal: `In head to head a bracket has from ${HEAD_TO_HEAD_BRACKET_ROUNDS.from} to ${HEAD_TO_HEAD_BRACKET_ROUNDS.to} bracket rounds (Semi-Final B and the Final included).`,
  lastResort: `${LAST_RESORT}.`,
  lastResortWithout: (ways: string) => `${LAST_RESORT}. Without them: ${ways}.`,
  lastResortEverywhere: `${LAST_RESORT}: no size near this one runs without them.`,
  tooFew: (least: number, unit: string) =>
    `A layered bracket for head to head needs at least ${least} ${unit} who play.`,
};
