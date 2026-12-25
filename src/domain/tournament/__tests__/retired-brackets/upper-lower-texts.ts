/**
 * The graph texts the retired upper and lower bracket derived, frozen before its code went: the tests that need a
 * tournament stored as one generate a Custom bracket from them (`retired-upper-lower.ts`). The key is the full room /
 * the number in the bracket / the number of the first bracket round / the pooling line that feeds it.
 */
export const UPPER_LOWER_TEXTS: Readonly<Record<string, string>> = {
  '2/8/4/qual': `
ROUNDS:
Round 4 - Upper = 2x2
Round 4 - Lower = 2x2
Semi-Final A = 2
Round 5 - Lower = 2x2
Round 5 - Ranking = 2 RANKING
Round 6 - Lower = 2
Round 6 - Ranking = 2 RANKING
Semi-Final B = 2
Final = 2 FINAL

ROUTES:
Qual: 1-4->Round 4 - Upper, 5-8->Round 4 - Lower
Round 4 - Upper.A: 1->Semi-Final A, 2->Round 5 - Lower
Round 4 - Upper.B: 1->Semi-Final A, 2->Round 5 - Lower
Round 4 - Lower.A: 1->Round 5 - Lower, 2->Round 5 - Ranking
Round 4 - Lower.B: 1->Round 5 - Lower, 2->Round 5 - Ranking
Semi-Final A: 1->Final, 2->Semi-Final B
Round 5 - Lower.A: 1->Round 6 - Lower, 2->Round 6 - Ranking
Round 5 - Lower.B: 1->Round 6 - Lower, 2->Round 6 - Ranking
Round 6 - Lower: 1->Semi-Final B
Semi-Final B: 1->Final
`,
  '3/6/4/qual': `
ROUNDS:
Round 4 - Upper = 3
Round 4 - Lower = 3
Round 5 - Ranking = 2 RANKING
Semi-Final = 3
Final = 2 FINAL

ROUTES:
Qual: 1-3->Round 4 - Upper, 4-6->Round 4 - Lower
Round 4 - Upper: 1->Final, 2-3->Semi-Final
Round 4 - Lower: 1->Semi-Final, 2-3->Round 5 - Ranking
Semi-Final: 1->Final
`,
  '4/6/4/qual': `
ROUNDS:
Round 4 - Upper = 3
Round 4 - Lower = 3
Semi-Final = 3
Final = 4 FINAL

ROUTES:
Qual: 1-3->Round 4 - Upper, 4-6->Round 4 - Lower
Round 4 - Upper: 1-2->Final, 3->Semi-Final
Round 4 - Lower: 1-2->Semi-Final
Semi-Final: 1-2->Final
`,
  '4/7/4/qual': `
ROUNDS:
Round 4 - Upper = 4
Round 4 - Lower = 3
Semi-Final = 4
Final = 4 FINAL

ROUTES:
Qual: 1-4->Round 4 - Upper, 5-7->Round 4 - Lower
Round 4 - Upper: 1-2->Final, 3-4->Semi-Final
Round 4 - Lower: 1-2->Semi-Final
Semi-Final: 1-2->Final
`,
  '4/8/4/qual': `
ROUNDS:
Round 4 - Upper = 4
Round 4 - Lower = 4
Semi-Final = 4
Final = 4 FINAL

ROUTES:
Qual: 1-4->Round 4 - Upper, 5-8->Round 4 - Lower
Round 4 - Upper: 1-2->Final, 3-4->Semi-Final
Round 4 - Lower: 1-2->Semi-Final
Semi-Final: 1-2->Final
`,
  '4/12/4/qual': `
ROUNDS:
Round 4 - Upper = 2x3
Round 4 - Lower = 2x3
Semi-Final A = 4
Round 5 - Lower = 2x3
Round 6 - Lower = 4
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-6->Round 4 - Upper, 7-12->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower
Round 4 - Lower.B: 1-2->Round 5 - Lower
Semi-Final A: 1-2->Final, 3-4->Semi-Final B
Round 5 - Lower.A: 1-2->Round 6 - Lower
Round 5 - Lower.B: 1-2->Round 6 - Lower
Round 6 - Lower: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`,
  '4/13/4/qual': `
ROUNDS:
Round 4 - Upper = 2x4
Round 4 - Lower = 2x3
Semi-Final A = 4
Round 5 - Lower = 2x4
Round 6 - Lower = 4
Round 6 - Ranking = 3 RANKING
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-7->Round 4 - Upper, 8-13->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower
Round 4 - Lower.B: 1-2->Round 5 - Lower
Semi-Final A: 1-2->Final, 3-4->Semi-Final B
Round 5 - Lower.A: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 5 - Lower.B: 1-2->Round 6 - Lower, 3->Round 6 - Ranking
Round 6 - Lower: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`,
  '4/14/4/qual': `
ROUNDS:
Round 4 - Upper = 2x4
Round 4 - Lower = 2x3
Semi-Final A = 4
Round 5 - Lower = 2x4
Round 6 - Lower = 4
Round 6 - Ranking = 4 RANKING
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-14->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower
Round 4 - Lower.B: 1-2->Round 5 - Lower
Semi-Final A: 1-2->Final, 3-4->Semi-Final B
Round 5 - Lower.A: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 5 - Lower.B: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 6 - Lower: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`,
  '4/15/4/qual': `
ROUNDS:
Round 4 - Upper = 2x4
Round 4 - Lower = 2x4
Semi-Final A = 4
Round 5 - Lower = 2x4
Round 5 - Ranking = 3 RANKING
Round 6 - Lower = 4
Round 6 - Ranking = 4 RANKING
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-15->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower, 3-4->Round 5 - Ranking
Round 4 - Lower.B: 1-2->Round 5 - Lower, 3->Round 5 - Ranking
Semi-Final A: 1-2->Final, 3-4->Semi-Final B
Round 5 - Lower.A: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 5 - Lower.B: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 6 - Lower: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`,
  '4/16/4/qual': `
ROUNDS:
Round 4 - Upper = 2x4
Round 4 - Lower = 2x4
Semi-Final A = 4
Round 5 - Lower = 2x4
Round 5 - Ranking = 4 RANKING
Round 6 - Lower = 4
Round 6 - Ranking = 4 RANKING
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-16->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower, 3-4->Round 5 - Ranking
Round 4 - Lower.B: 1-2->Round 5 - Lower, 3-4->Round 5 - Ranking
Semi-Final A: 1-2->Final, 3-4->Semi-Final B
Round 5 - Lower.A: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 5 - Lower.B: 1-2->Round 6 - Lower, 3-4->Round 6 - Ranking
Round 6 - Lower: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`,
  '8/12/4/qual': `
ROUNDS:
Round 4 - Upper = 6
Round 4 - Lower = 6
Semi-Final = 6
Final = 8 FINAL

ROUTES:
Qual: 1-6->Round 4 - Upper, 7-12->Round 4 - Lower
Round 4 - Upper: 1-4->Final, 5-6->Semi-Final
Round 4 - Lower: 1-4->Semi-Final
Semi-Final: 1-4->Final
`,
  '8/13/4/qual': `
ROUNDS:
Round 4 - Upper = 7
Round 4 - Lower = 6
Semi-Final = 7
Final = 8 FINAL

ROUTES:
Qual: 1-7->Round 4 - Upper, 8-13->Round 4 - Lower
Round 4 - Upper: 1-4->Final, 5-7->Semi-Final
Round 4 - Lower: 1-4->Semi-Final
Semi-Final: 1-4->Final
`,
  '8/14/4/qual': `
ROUNDS:
Round 4 - Upper = 7
Round 4 - Lower = 7
Semi-Final = 7
Final = 8 FINAL

ROUTES:
Qual: 1-7->Round 4 - Upper, 8-14->Round 4 - Lower
Round 4 - Upper: 1-4->Final, 5-7->Semi-Final
Round 4 - Lower: 1-4->Semi-Final
Semi-Final: 1-4->Final
`,
  '8/15/4/qual': `
ROUNDS:
Round 4 - Upper = 8
Round 4 - Lower = 7
Semi-Final = 8
Final = 8 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-15->Round 4 - Lower
Round 4 - Upper: 1-4->Final, 5-8->Semi-Final
Round 4 - Lower: 1-4->Semi-Final
Semi-Final: 1-4->Final
`,
  '8/16/4/qual': `
ROUNDS:
Round 4 - Upper = 8
Round 4 - Lower = 8
Semi-Final = 8
Final = 8 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-16->Round 4 - Lower
Round 4 - Upper: 1-4->Final, 5-8->Semi-Final
Round 4 - Lower: 1-4->Semi-Final
Semi-Final: 1-4->Final
`,
  '8/24/4/qual': `
ROUNDS:
Round 4 - Upper = 2x6
Round 4 - Lower = 2x6
Semi-Final A = 8
Round 5 - Lower = 2x6
Round 6 - Lower = 8
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-12->Round 4 - Upper, 13-24->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-6->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-6->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower
Round 4 - Lower.B: 1-4->Round 5 - Lower
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower
Round 5 - Lower.B: 1-4->Round 6 - Lower
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/25/4/qual': `
ROUNDS:
Round 4 - Upper = 2x7
Round 4 - Lower = 2x6
Semi-Final A = 8
Round 5 - Lower = 2x7
Round 6 - Lower = 8
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-13->Round 4 - Upper, 14-25->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower
Round 4 - Lower.B: 1-4->Round 5 - Lower
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower
Round 5 - Lower.B: 1-4->Round 6 - Lower
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/26/4/qual': `
ROUNDS:
Round 4 - Upper = 2x7
Round 4 - Lower = 2x6
Semi-Final A = 8
Round 5 - Lower = 2x7
Round 6 - Lower = 8
Round 6 - Ranking = 6 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-14->Round 4 - Upper, 15-26->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower
Round 4 - Lower.B: 1-4->Round 5 - Lower
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/27/4/qual': `
ROUNDS:
Round 4 - Upper = 2x7
Round 4 - Lower = 2x7
Semi-Final A = 8
Round 5 - Lower = 2x7
Round 6 - Lower = 8
Round 6 - Ranking = 6 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-14->Round 4 - Upper, 15-27->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower
Round 4 - Lower.B: 1-4->Round 5 - Lower
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/28/4/qual': `
ROUNDS:
Round 4 - Upper = 2x7
Round 4 - Lower = 2x7
Semi-Final A = 8
Round 5 - Lower = 2x7
Round 5 - Ranking = 6 RANKING
Round 6 - Lower = 8
Round 6 - Ranking = 6 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-14->Round 4 - Upper, 15-28->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-7->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Round 4 - Lower.B: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/29/4/qual': `
ROUNDS:
Round 4 - Upper = 2x8
Round 4 - Lower = 2x7
Semi-Final A = 8
Round 5 - Lower = 2x8
Round 5 - Ranking = 6 RANKING
Round 6 - Lower = 8
Round 6 - Ranking = 7 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-15->Round 4 - Upper, 16-29->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Round 4 - Lower.B: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-7->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/30/4/qual': `
ROUNDS:
Round 4 - Upper = 2x8
Round 4 - Lower = 2x7
Semi-Final A = 8
Round 5 - Lower = 2x8
Round 5 - Ranking = 6 RANKING
Round 6 - Lower = 8
Round 6 - Ranking = 8 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->Round 4 - Upper, 17-30->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Round 4 - Lower.B: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/31/4/qual': `
ROUNDS:
Round 4 - Upper = 2x8
Round 4 - Lower = 2x8
Semi-Final A = 8
Round 5 - Lower = 2x8
Round 5 - Ranking = 7 RANKING
Round 6 - Lower = 8
Round 6 - Ranking = 8 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->Round 4 - Upper, 17-31->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower, 5-8->Round 5 - Ranking
Round 4 - Lower.B: 1-4->Round 5 - Lower, 5-7->Round 5 - Ranking
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
  '8/32/4/qual': `
ROUNDS:
Round 4 - Upper = 2x8
Round 4 - Lower = 2x8
Semi-Final A = 8
Round 5 - Lower = 2x8
Round 5 - Ranking = 8 RANKING
Round 6 - Lower = 8
Round 6 - Ranking = 8 RANKING
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->Round 4 - Upper, 17-32->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Lower.A: 1-4->Round 5 - Lower, 5-8->Round 5 - Ranking
Round 4 - Lower.B: 1-4->Round 5 - Lower, 5-8->Round 5 - Ranking
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 5 - Lower.A: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 5 - Lower.B: 1-4->Round 6 - Lower, 5-8->Round 6 - Ranking
Round 6 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`,
};
