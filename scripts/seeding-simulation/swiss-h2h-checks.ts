import { orderGroup, VARIANTS, type GroupUnit, type Meeting, type Variant } from './swiss-h2h-variants';

/**
 * The hand-built check of the four head-to-head variants (D5): groups of units level on points whose every order was
 * worked out by hand from the definitions in `swiss-h2h-variants.ts`, asserted for each variant. A Win is 3-0, a Tie
 * Win 2-1 (the points the two units took); the most a unit takes from a meeting is 3. Units are listed in room share's
 * order (the roomShare given is only the order: 1.3 best).
 */

const WIN = 3;
const unit = (name: string, roomShare: number): GroupUnit => ({ name, roomShare });
const meeting = (first: string, firstPoints: number, second: string, secondPoints: number): Meeting => ({
  first,
  second,
  firstPoints,
  secondPoints,
});

interface Case {
  title: string;
  units: GroupUnit[];
  meetings: Meeting[];
  expected: Record<Variant, string>;
}

const CASES: Case[] = [
  {
    // A beat B, B beat C, A and C never met. Mini-table A 3, B 3, C 0: nobody alone on top (A against B is level before
    // the unplayed meeting counts); nobody beat or lost to everyone (A and C unmet). Room share order C A B stays, but
    // PAIR obeys both meetings: A over B over C.
    title: 'a group of 3: A beat B, B beat C, A and C never met',
    units: [unit('C', 1.2), unit('A', 1.0), unit('B', 0.8)],
    meetings: [meeting('A', 3, 'B', 0), meeting('B', 3, 'C', 0)],
    expected: { TODAY: 'C A B', F63: 'C A B', SWEEP: 'C A B', PAIR: 'A B C', 'PAIR-UP': 'A B C' },
  },
  {
    // A beat B and C, B and C never met. A 6, B 0, C 0: even when B and C both win their unplayed meeting against
    // each other, nothing changes A's 6 against at most 3: A is alone on top. A beat both: a sweep.
    title: 'a group of 3: A beat B and C, B and C never met',
    units: [unit('C', 1.2), unit('B', 1.0), unit('A', 0.8)],
    meetings: [meeting('A', 3, 'B', 0), meeting('A', 3, 'C', 0)],
    expected: { TODAY: 'C B A', F63: 'A C B', SWEEP: 'A C B', PAIR: 'A C B', 'PAIR-UP': 'A C B' },
  },
  {
    // Every pair met: A beat B and C, B beat C. A 6, B 3, C 0: all four rules agree on the table's order.
    title: 'a group of 3, every pair met, A beat B and C and B beat C',
    units: [unit('C', 1.2), unit('B', 1.0), unit('A', 0.8)],
    meetings: [meeting('A', 3, 'B', 0), meeting('A', 3, 'C', 0), meeting('B', 3, 'C', 0)],
    expected: { TODAY: 'A B C', F63: 'A B C', SWEEP: 'A B C', PAIR: 'A B C', 'PAIR-UP': 'A B C' },
  },
  {
    // A beat B, C and D (the sweep winner); C beat B; B and D, C and D never met. TODAY: not every pair met, room share
    // D C B A. F63: A is alone on top (A 9; B 0 and at most 3 more, C 3 and at most 3 more, D 0 and at most 6 more);
    // among B, C, D: C 3, B 0, D 0, but C against B is 3 and B could take 3 from D: not alone, so room share: D C B.
    // SWEEP: A first, nobody else beat all. PAIR: A over B, C, D and C over B: A D C B.
    title: 'a group of 4 with a sweep winner: A beat B, C, D; C beat B; the rest unmet',
    units: [unit('D', 1.3), unit('C', 1.1), unit('B', 0.9), unit('A', 0.7)],
    meetings: [
      meeting('A', 3, 'B', 0),
      meeting('A', 3, 'C', 0),
      meeting('A', 3, 'D', 0),
      meeting('C', 3, 'B', 0),
    ],
    expected: { TODAY: 'D C B A', F63: 'A D C B', SWEEP: 'A D C B', PAIR: 'A D C B', 'PAIR-UP': 'A D C B' },
  },
  {
    // Every pair met, a loop and a last place: A beat B and C but lost to D (Tie Win 2-1: A took 1); D beat C, lost
    // to B; B beat C. Mini-table A 3+3+1 = 7, B 0+3+3 = 6, D 2+3+0 = 5, C 0. TODAY and F63 order by it: A B D C (F63:
    // A alone on top by 1, then B, then D). SWEEP: nobody beat all; C lost to all, so last; then A beat B, B beat D, D
    // beat A is a loop: room share D B A. PAIR: the loop is not compared, C below all: D B A C.
    title: 'a group of 4, every pair met, a loop of A, B, D and C last',
    units: [unit('D', 1.3), unit('B', 1.1), unit('A', 0.9), unit('C', 0.5)],
    meetings: [
      meeting('A', 3, 'B', 0),
      meeting('A', 3, 'C', 0),
      meeting('A', 1, 'D', 2),
      meeting('B', 3, 'C', 0),
      meeting('B', 3, 'D', 0),
      meeting('C', 0, 'D', 3),
    ],
    expected: { TODAY: 'A B D C', F63: 'A B D C', SWEEP: 'D B A C', PAIR: 'D B A C', 'PAIR-UP': 'D B A C' },
  },
  {
    // A beat B, B beat C, C beat A: every table is level, nothing is decided, room share B C A stays under all four.
    title: 'a loop of 3: A beat B, B beat C, C beat A',
    units: [unit('B', 1.2), unit('C', 1.0), unit('A', 0.8)],
    meetings: [meeting('A', 3, 'B', 0), meeting('B', 3, 'C', 0), meeting('A', 0, 'C', 3)],
    expected: { TODAY: 'B C A', F63: 'B C A', SWEEP: 'B C A', PAIR: 'B C A', 'PAIR-UP': 'B C A' },
  },
  {
    // A and B met and the match was level (a Tie, or 0-0): no verdict. Room share A B stays under every variant.
    title: 'a group of 2 that drew',
    units: [unit('A', 1.1), unit('B', 0.9)],
    meetings: [meeting('A', 1.5, 'B', 1.5)],
    expected: { TODAY: 'A B', F63: 'A B', SWEEP: 'A B', PAIR: 'A B', 'PAIR-UP': 'A B' },
  },
  {
    // The same draw with a 0-0 meeting and room share B A: still B A (a level meeting is nobody's win or loss).
    title: 'a group of 3 where two drew 0-0 and the third beat neither',
    units: [unit('B', 1.2), unit('A', 1.0), unit('C', 0.8)],
    meetings: [meeting('A', 0, 'B', 0)],
    expected: { TODAY: 'B A C', F63: 'B A C', SWEEP: 'B A C', PAIR: 'B A C', 'PAIR-UP': 'B A C' },
  },
  {
    // Only D beat A, room share A B C D. TODAY, F63 and SWEEP: nothing decided (not every pair met; D is not alone on
    // top once its unplayed meetings go the other way; D did not beat every unit). PAIR sinks the loser just below the
    // winner: B C D A. PAIR-UP lifts the winner just above the loser: D A B C.
    title: 'a group of 4 where only D beat A',
    units: [unit('A', 1.3), unit('B', 1.1), unit('C', 0.9), unit('D', 0.7)],
    meetings: [meeting('A', 0, 'D', 3)],
    expected: { TODAY: 'A B C D', F63: 'A B C D', SWEEP: 'A B C D', PAIR: 'B C D A', 'PAIR-UP': 'D A B C' },
  },
];

/** The cases' failures, by hand's order against each variant's. */
export function variantFailures(): string[] {
  return CASES.flatMap(({ title, units, meetings, expected }) =>
    VARIANTS.flatMap((variant) => {
      const order = orderGroup(variant, { units, meetings, win: WIN }).join(' ');
      return order === expected[variant]
        ? []
        : [`${title}: ${variant} ${order}, by hand ${expected[variant]}`];
    }),
  );
}

export function checkVariants(): void {
  const failures = variantFailures();
  if (failures.length) throw new Error(`variants check failed:\n  ${failures.join('\n  ')}`);
  console.log(
    `Variants check: ${CASES.length} hand-built groups, every variant's order as worked out by hand.`,
  );
}
