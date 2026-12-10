/** The fixed text of the Swiss tie-break review (D5): the method, its limits, and how each variant is worked out. */

export const METHOD_LINES = [
  '### Method',
  '',
  "Every run is played once by the engine as it is today and each variant then re-orders the same finished Swiss, so the differences are paired run by run. Head to head, 1v1 and 2v2, each at its own level of A1's score model (1v1: the 1v1 event; 2v2: the 3v3 event's team level, the only team head-to-head data there is). Match results (Win 3, Tie Win 2, Tie Loss 1, Loss 0; a bye or a walkover a Tie Win), `pointsVersion` 6: two games a round scored as one match, every Swiss round counted, the engine's own Swiss pairing. Swiss of 4 and 5 rounds; counts 12, 17, 20, 23 and 31; scenario `main` (10% miss round 1, half of them come back), `absent0` (nobody misses; count 20) and `absent20` (a fifth of the field absent, the walkovers that happen in the middle of a tournament); 3000 runs a cell, every cell played under both bye rules.",
  '',
  "**The tie margin.** A round of two games is one match, whose result is the gap of the two games added up against a tie margin. 1v1 uses 77 a game (the 1v1 sheet's rule), so 154 for a round of two games. 2v2 uses the prod run's own margin, 50, read on the model's scale: the fully played rooms of the 4 Swiss rounds of tournament 1796907604309 had a median total of 684 over the two games (28 of 34 rooms; over all 34, the rooms with an absent team included, it is 525), so 50 × 4000 / 684 = 292 on the model's scale for a round of two games (146 for one game). An earlier figure of 406 (from 492, twice the per-game median of 246) was wrong and is corrected here. Two games a round is fixed in this grid, so the scaling is only that conversion.",
  '',
  "**Reading a figure.** Each difference is the variant's measure less today's rule's, run by run, pooled by averaging over every run of the cells behind it; ± one standard error. A finding is stated only where both modes agree, each beyond 2 standard errors and the same way. A **group** is the units that played and are level on points; **all met** means every two of them played each other.",
  '',
  "**Limits.** The variants re-rank finished Swiss runs: during play room share also orders each score group for the pairing and picks the bye, and a Swiss run with another tie-break would pair a little differently later. This is not measured here. The 2v2 team level rests on one small event. The walkover rule (below) is run through the engine's own pairing by giving it the free wins in place of the bye counts for one press; nothing in `src/` changes.",
  '',
];

export const VARIANT_LINES = [
  '### The five ways to use head to head',
  '',
  "All of them order only units **level on points**, after the points and before room share: a meeting is beaten by the unit that took more points in it (a Win and a Tie Win beat; a Tie Loss and a Loss lose; a level meeting, a Tie or 0-0, is nobody's), a pair that met twice counts once with its points summed, a walkover or a room where both were absent is no meeting. Where a variant leaves units level, room share orders them, then the engine's own order.",
  '',
  "- **TODAY** (the engine's rule): head to head only when every two units of the group met: the units' mini-table, then each smaller group still level on it by a mini-table of only its own meetings; else room share.",
  "- **F63** (FIDE 6.3, as the organiser defined it): a unit is placed first when it stays alone on top of the mini-table of the units still in the group **whatever the unplayed meetings would have been** (its worst case beats every other unit's best case); then the next place among the rest the same way; when no unit can be placed, room share orders the rest. It is nearly room share: see how often it places anybody below.",
  '- **SWEEP**: a unit that beat every other unit of the group goes first, one that lost to every other goes last; repeat on the rest; then room share.',
  "- **PAIR**: room share's order, then every meeting that says the opposite is obeyed, units in a loop (A beat B, B beat C, C beat A) not compared with each other. With several conflicting meetings the result of a swap is not unique, so the order is built one unit at a time: each the highest in room share's order among those no unplaced unit beat. Room share A B C D with only D having beaten A gives B C D A: the loser sinks just below the winner.",
  "- **PAIR-UP**: the same obeyed meetings built from the bottom: at each step the lowest unit in room share's order among those that beat no unplaced unit goes last of what is left. The same case gives D A B C: the winner rises just above the loser. The two differ only when a lower unit beat a higher one with units between them.",
  '- A literal swap of the two units is not computed: with several conflicting meetings it is not well defined (the same case gives D B C A).',
  "- **RS, BH, BH-C1, BH-M, SB, OMW**: room share alone, and E2's opponent-strength keys (Buchholz, Buchholz Cut 1, median Buchholz, Sonneborn-Berger, opponents' match-win %), shown for reference only. E2 settled room share above them.",
  '',
];
