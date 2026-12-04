/** The fixed text of the Swiss tie-break report (E2): how each candidate is worked out, the method and its limits. */

export const INTRO = [
  '# The Swiss tie-break compared (simulation, report only)',
  '',
  "Which tie-break ranks units level on points best after a Swiss, against known true strengths. Head to head (1v1 and 3v3), Match results (Win 3, Tie Win 2, Tie Loss 1, Loss 0; a bye and a walkover a Tie Win), one game a round, every Swiss round counted, the engine's own Swiss pairing; A1's score model at both head-to-head levels; 10% miss round 1 and half of them come back. Every run is played once by the engine as it is today and each candidate then re-ranks the same finished Swiss, so the differences are paired run by run. A finding is stated only where both levels agree (each pooled difference beyond 2 standard errors, the same way).",
  '',
];

/** One plain line per candidate, each with a worked example from tournament 1795369383748 (with 🚜's agreed point). */
export const CANDIDATE_LINES = [
  '## How each candidate is worked out',
  '',
  "Every candidate orders units **level on points** only: points first, then the candidate, then room share, then the engine's own order (its tie picks). An **unplayed round** is a bye, a walkover win, a round missed or a likely absentee's bye; a **real match** is a room of two where both turned up. The examples are tournament 1795369383748 with 🚜's round 1 bye counted as a Win (Waky's Angels and 🚜 on 12 points).",
  '',
  "- **RS, room share** (today): per real match, your score ÷ the room's total × 2, averaged. Waky's 1.031, 🚜 1.062: 🚜 above.",
  "- **BH, Buchholz**: add up your opponents' final points, one per round; an unplayed round counts your own points. Waky's 12 + 2 + 9 + 15 + 4 + 15 = 57; 🚜 12 (its bye: its own points) + 6 + 12 + 9 + 6 + 4 = 49: Waky's above.",
  "- **BH-C1, Buchholz Cut 1**: Buchholz without the lowest entry. Waky's 57 − 2 = 55.",
  "- **BH-M, median Buchholz**: Buchholz without the lowest and the highest entry. Waky's 57 − 2 − 15 = 40.",
  "- **SB, Sonneborn-Berger**: per round, the opponent's points × the share of the round's points you took (a Win all, a Tie Win 2/3, a Tie Loss 1/3, a Loss nothing); an unplayed round counts your own points × the share you took, so a walkover winner gets its own full points. Waky's won against holy trinity (2), BRZ (9), Boozing (4) and barca (15): 30; pudding: its walkover 9 × 3/3, holy trinity 2, line game 9: 20.",
  "- **OMW, opponents' match-win %**: for each real opponent, the points it took in its own real matches ÷ the most it could have taken (3 a game), at least 1/3; averaged over your real opponents (unplayed rounds left out). barca 15 of 18 = 0.83; Waky's 0.583, 🚜 0.433.",
  "- **H2H, head to head**: inside a group level on points, only if every pair of the group met: the points each took from those meetings. On 12 the three (SSMCTS, 🚜, Waky's) did not all meet, so it does nothing and room share decides; as stored, SSMCTS and Waky's alone on 12 had met and SSMCTS won.",
  '',
  '**The limit of this study.** During play, room share also orders each score group for the pairing and picks the bye. A Swiss run with another tie-break would pair a little differently in later rounds; this study re-ranks finished Swiss runs and does not measure that. If two candidates come out within a hair of each other, an in-play run (an engine hook) can settle it.',
  '',
];

export const MEASURE_LINES = [
  '## Measures',
  '',
  '- **Tie accuracy**: of the pairs of playing units level on points, the share the full order puts in their true order (runs with no level pair skipped). Higher is better.',
  '- **Kept**: of the true top k (k = the units the engine sent to the bracket), how many are in the first k. **Top 4**, **Top 8**: the same for the true top 4 and 8. Higher is better.',
  "- **Rank error**: the mean distance, in places, between a unit's place and its true place. Lower is better.",
  '- Figures are paired differences from room share (candidate − RS), pooled by averaging the per-run differences of every cell in the group; ± one standard error; the cells behind each figure are named in its heading.',
  '',
];
