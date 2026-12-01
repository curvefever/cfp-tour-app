/** The results file's hand-written parts: the summary and the notes of the appendix. Written from the full runs. */

export const SUMMARY = `## Summary

**How to read it.** The “true top” is the units that are really the strongest among those who play; the true top k is as many of them as the bracket takes. +0.25 means that one more of them gets through in every fourth event. A random ranking already gets 68% to 80% of the true top k into the bracket; most systems here get 83% to 95%. A finding below holds at both predictability levels of its mode, beyond twice its standard error, and its size is the range across the levels and the two modes named. 10% of the units miss round 1. These are findings, not a recommendation for the app.

### FFA and 2v2v2v2 (qualification table)

- **Which ranks best.** With one game a round, today’s draw with every round counted keeps the most of the true top k at every length from 3 to 6 rounds, at every awkward count and level but one (2v2v2v2, 25 teams, 5 rounds, team-like level, where the standings draw shows ahead). 2 rounds were only played with 2 games each.
- **One more round** (from 3 up to 6): +0.19 to +0.30 of the true top k, +0.21 to +0.29 of the true top 8 in the first 8, and the true best finishes in the first 2 in 3 to 7 more events in 100.
- **Not counting round 1** (same rounds): −0.09 to −0.19 of the true top k, −0.07 to −0.19 of the true top 8, and the true best is less often in the first 2. In exchange, those of the true top k who miss round 1 and come back get through 11 to 17 points more often (FFA, 37, 4 rounds, FFA-like level: 93% against 82% with round 1 counted; the whole true top k: 93%). One more round gains more than not counting round 1 loses.
- **2 games a round.** At the same 3 rounds they add +0.22 to +0.46 (top 8: +0.25 to +0.39), for twice the games. For the same games, more rounds of 1 game are better: 2 rounds of 2 games against 4 of 1 lose 0.31 to 0.48, 3 of 2 against 6 of 1 lose 0.34 to 0.37 (top 8: 0.33 to 0.46), and late arrivals get through 6 to 17 points less often. 3 rounds of 2 games end up about where 4 rounds of 1 game do. With 2 rounds of 2 games and round 1 not counted, a single round counts and nearly every entry is decided between units level on points.
- **Rooms by standings every round** (a prototype, round 1 not counted; against today’s draw over as many rounds): the true best is in the first 2 more often (+2 to +7 events in 100), but fewer of the true top 8 are in the first 8 (−0.03 to −0.26). In FFA fewer of the true top k get through (−0.12 to −0.29), and the shortfall grows with the number of rounds; in 2v2v2v2 that shows at one level only.
- **Only the last round by standings** (4 rounds): no finding on who gets through or on the top 8 in either mode (a difference at one level at most). In FFA the true best is in the first 2 more often (+3 to +5 events in 100).

### Head to head (1v1 and 3v3)

- **Which ranks best**, with one game a round: the Swiss at 3, 5, 6 and 7 rounds, at every count (at 6 rounds sometimes the Swiss that does not count round 1). At 4 rounds the Swiss and the table are close and the leader depends on the count. With 5 longer rounds, the Swiss with a Best of 3 ranks best.
- **Swiss against a table** (4 to 7 rounds, all counted): the Swiss is better: +0.06 to +0.14 of the true top k, +0.10 to +0.16 of the true top 8, the true best in the first 2 in 5 to 8 more events in 100, and late arrivals through 4 to 6 points more often. With round 1 not counted its lead is smaller (+0.03 to +0.07 of the true top k).
- **Groups against a Swiss** of as many rounds: fewer of the true top k get through (fair cut −0.26 to −0.36, even split −0.30 to −0.42), and fewer late arrivals (2 to 5 points). The fair cut beats the even split by 0.03 to 0.06. Part of the gap is games (5 rounds of groups of 5 are about 3.1 games each, against 4.7), but at about equal games the Swiss stays ahead on average: by 1 to 2 points of the share kept, for single round robins of 4 against 3 Swiss rounds and double ones against 6.
- **One more round** (Swiss or table): +0.11 to +0.12 of the true top k, +0.14 to +0.16 of the true top 8.
- **Not counting round 1:** under a Swiss −0.13 to −0.16 of the true top k (top 8: about −0.14), under a table −0.03 to −0.06 (top 8: −0.06 to −0.09). Late arrivals gain 5 to 7 points under a table, and only 0.5 to 3.5 under a Swiss.
- **Longer rounds** (same rounds): 2 games a round +0.26 to +0.33 (top 8: +0.38 to +0.43), a Best of 3 +0.30 to +0.39 (top 8: +0.43 to +0.53). Game for game an extra round gives more: one more round, about 1 game each, is worth +0.11 to +0.12, while 2 games a round add about 3 to 5 games each for +0.26 to +0.33.

### In every mode

Equal points at the bracket’s entry line are common: a tie-break decides the entry in about a fifth to a half of the events with rooms, and in about a half to three quarters head to head (the main systems, averaged over the awkward counts at each mode’s own level).

**Two indications**, each from one level only, so not findings. With 0%, 10% or 20% missing round 1 (one count per mode), more rounds still help, and most gaps between systems shrink as more miss it. Removing the no-shows before round 2 (rooms, 4 rounds) changed little: at most +0.14 of the true top k in 2v2v2v2, nothing in FFA.

### Where this differs from the 2026-10-23 seeding simulation

FFA and 2v2v2v2 against today’s setup (4 rounds, the first not counted), in units of the true top 16 and 24, averaged over the awkward counts that have the cut, at each level:

| compared with today’s | 2026-10-23 | now |
| --- | --- | --- |
| 4 rounds, all counted | +0.2 to +0.4 | +0.13 to +0.28: same direction, smaller |
| 3 rounds, all counted | −0.1 to −0.2 | −0.13 to −0.33: same direction, partly further behind |
| rooms by standings every round (4 rounds) | −0.4 to −0.8, the least accurate everywhere | −0.03 to −0.44, not always the least accurate (2v2v2v2 at the team-like level: 3 rounds are further behind) |
| only the last round by standings | about equal | −0.16 to +0.08 (the low end: FFA at the FFA-like level) |

That study had no absentees, used the points of its time, other score noise and its own counts; which of these makes the difference was not tested.`;

const ABSENTEES = `### Method note: absentees, and check 3 read with it

In these runs each system picked its own absentees: the same number, at random whatever their strength, but not the same units. (The runner now picks them from the roster’s order, the same in every system.) The means are not biased by it. The paired differences carry extra noise, so their standard errors, computed run by run from that noise, are wider than planned: a small real difference may not clear them. The share of runs in which a system sends the same units to the bracket as the reference (check 7) is also lower than it would be with shared absentees.

Check 3 read with this: its two runs of the reference also had different absentees. That widens a difference and its standard error together, so it does not by itself put more cells outside 2 standard errors. About 2 or 3 of 52 cells are expected outside by chance; the true top k has 7, the true top 16 has 3 of 32, the true top 8 has 2 of 48. The means (−0.20 to −0.11) and standard deviations (1.02 to 1.14) of the differences in standard errors are near the 0 and 1 expected, no cell is beyond 3, and the largest difference is 0.07 units. No cause was found; a difference of that size in a single cell should be read as chance.`;

const CALIBRATION = `### Head-to-head levels and scores

The two head-to-head levels are predictability levels, run for both 1v1 and 3v3. Each is fitted on its real event’s field under the app’s table of rooms of 2, to the correlation of a unit’s result between consecutive rounds (90% intervals):

| level | real correlation | pairs | noise | weight |
| --- | --- | --- | --- | --- |
| 1v1 | 0.41 [0.23, 0.56] | 128 | 0.882 | one event |
| head-to-head team | 0.22 [−0.10, 0.50] | 36 | 1.419 | weak: the interval includes 0 |

The team event’s first two rounds were drawn as a Swiss. Inside a Swiss score group half the units win whatever their strength, so their pairs say nothing, and no level can be fitted on a Swiss. Its one table-like pair of rounds (0.67) would point to a more predictable level: 1.419 is the less predictable end of the head-to-head range, 0.882 the other. In the acceptance runs the correlation is within 0.014 of the target, and the scores by place and their spread within 0.011 of the real rooms they are drawn from (within 0.028 of each event’s own).

Under a Swiss the pairs are closer, so the scores are closer: that is the model doing its job. A room of 2 takes its margin from a half-normal curve, so that the closest real games can come up.

**Close games and points.** A game is close when its winning margin is at most 77 (1v1; the sheet’s rule is a win by 10 or less, on a median total of 260) or 87 (3v3; a win by 50 or less, on 1156), on the model’s total of 2000. Close games simulated: 1v1 8.4% to 8.7% (its sheet 6.5%), 3v3 8.4% to 8.9% (its sheet 10.0%). Rooms of 2 draw their margins from both events together (8.5% close), so each mode lands near that, between the two sheets. Scoring is the app’s Match results, 3 / 2 / 1 / 0; the sheets use 4 / 2.5 / 1.5 / 0 (1v1) and 6 / 4 / 2 / 0 (3v3).

**Scoring in the other modes:** FFA, Standard points as a new tournament gets them (points version 3); 2v2v2v2, Survival (teams); a group stage ranks by its own rule (points per match, head to head, room average).`;

const NOTES = `### October reproduced: what is left

With October’s points forced on, 8 of the 10 figures are within 2 standard errors. FFA 37, top 16 (−0.07), and 2v2v2v2 25, top 16 (+0.05), are outside but under the 0.3 limit: what is left is the changes to the draw since. With today’s points the largest gap is −0.12.

### The standings draws are prototypes

Rooms are consecutive runs of the standings, with no rematch avoidance and no spreading of smaller-room seats; likely absentees are placed as the app places them. Their repeat pairings are in check 8 (FFA 37, 4 rounds: 107 against 72 with today’s draw; 2v2v2v2 37: 14 against 3). A real standings draw could do better or worse.

### A bracket one team short in 7 runs

In 7 runs (the 6 cells listed in check 7: 2v2v2v2, 2 rounds of 2 games, the first not counted) the bracket got one team fewer than planned. The script of these runs read all open ties before deciding any; a room tie then changed who was tied at the entry line, and the decision made from the old list still counted. The effect on any figure is under 0.001 units. The runner now reads the ties again after each decision, and the 7 runs replayed that way fill the bracket.`;

const LEFT_OUT = `### What the model leaves out

- Brackets are not played: only who reaches them and in what order.
- No recommendation for the app, and no change to it.
- No Swiss for rooms of 3 or more with its own pairing rule and Buchholz; rooms by standings with today’s points only.
- No pooling at all (everyone starting in a bracket).
- Absentees: only those who miss round 1 (half of them come back for round 2). No later arrivals, one-round absences later on, units leaving mid-event, absentees that depend on strength, or reserves and walk-ups added during the pooling.
- No tactics, and no form over an evening: every game is independent.
- No other team formats (2v2 head to head, 3v3v3, 4v4), and no level where margins add nothing to places.
- One margin model (“margins add a little”). Room sizes with fewer than 5 real rooms read the nearest size with enough (check 6).`;

export const APPENDIX_NOTES: string[] = [ABSENTEES, CALIBRATION, NOTES, LEFT_OUT];
