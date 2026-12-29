/** The report's hand-written words, read from the full run of 2026-12-29: check them against the tables of another. */

export const INTRO = [
  '# Which bracket ranks best: whole tournaments to the Final',
  '',
  'Simulation, 2026-12-29. The app’s engine played single elimination, double elimination, the layered bracket and the',
  'ladder to their Finals, for five families of modes, 1000 runs a field. A bracket is judged on three results:',
  'how many of the true 8 strongest finish in the top 8 (**right top 8**), the same for 16 (**right top 16**), and the',
  'share of the Final’s places held by those who deserve them (**best in the Final**). “Player” means a player or a',
  'team. Differences are against the layered bracket, run by run on the same field, ± 2 standard errors (SE).',
];

export const WHAT_TO_USE = [
  '- **FFA: the ladder.** Most of the true top 16 from 31 registered (+0.4 to +1.0 against the layered bracket) and of',
  '  the true top 8 from 43 (+0.2 to +0.3); below that it is level on the top 8 with the layered bracket and double',
  '  elimination. Its finalists play 0 to 4.5 games more than in the layered bracket, over up to 4 more rounds. More',
  '  pooling rounds for the layered bracket did not close the gap.',
  '- **2v2v2v2: the ladder from 25 registered**; the layered bracket at 17, where it is ahead on the top 8 and the',
  '  Final. From 25 the ladder is level on those two and ahead on the top 16 (+0.1 to +0.5). Its finalists play 1.6 to',
  '  3.6 games more, over 1 to 3 more rounds. Whether that is only the extra games is partly open (see below).',
  '- **2v2v2 and 3v3v3: the ladder from 31 registered.** Ahead on the top 16 from 31 (+0.3 to +0.8) and on the top 8',
  '  from 37 (+0.3 to +0.6), level on the Final. At 25 the layered bracket has 0.1 more of the true top 8; at 17 the two',
  '  are level. Ladder finalists play 0.7 to 5.4 games more, over up to 4 more rounds. At 31 the lead goes when the',
  '  layered bracket gets as many games; at 43 mostly not.',
  '- **1v1: the ladder**, level or ahead on all three results at every count (the Final at 37: 61% against 54%). The',
  '  price grows with the field: finalists play 1 to 8.5 games more than in the layered bracket, over up to 7 more',
  '  rounds (at 37: 20 games and 19 rounds, against 12 and 12).',
  '- **2v2, 3v3 and 4v4: the ladder**, level or ahead on all three results at every count (the Final at 37: 49% against',
  '  41%), at the same price as in 1v1.',
  '',
  'Behind the ladder:',
  '',
  '- **Single elimination** is behind the ladder and the layered bracket in every family, on nearly every result and',
  '  count.',
  '- **Double elimination** takes the most rounds (up to 21). In FFA it is level with the layered bracket or slightly',
  '  ahead (the top 16 at 31 and 53, the top 8 at 37). In 2v2v2v2 the layered bracket is a little ahead on the top 8 and',
  '  the top 16 from 31. In 2v2v2 and 3v3v3 double elimination is behind even single elimination on the top 8 from 25.',
  '  Head to head the three results disagree (at 31 the layered bracket has more of the true top 8, double elimination',
  '  more of the true top 16), so there is no pick between those two.',
  '- The ladder also brings far more repeat meetings, which does not count here (see “For information”).',
];

export const TABLES_INTRO = [
  'In brackets the difference to the layered bracket ± 2 SE, **bold** where it is beyond 2 SE at both levels of',
  'predictability (head to head has one level: read 1v1 and the team modes side by side). In FFA the Final has 8',
  'places, so “best in the Final” is the right top 8 divided by 8 and is not shown twice. The top 16 is left out under',
  '23 registered, and says “decided by the pooling” where no bracket takes more than 16. “Games each that plays”',
  'counts everyone who came; “rounds” are rounds played one after another, the Final included.',
];

export const LENGTH_INTRO = [
  'Where one bracket beats another and also takes more games, is it better, or only longer? For two counts in each',
  'family the side behind was made longer and compared again: more pooling rounds (as many as the games it was short,',
  'at most 4), and for the layered bracket and the ladder also a typed “Games in all”. 500 runs, at one level of',
  'predictability. A gap is **worth comparing at equal length** when the longer version closes at least half of it or',
  'leaves it within 2 SE; otherwise longer play does not explain it. All figures of one verdict come from the same 500',
  'runs. The targets came from a 60-run trial; the full run’s finalists’ games are within 0.1 of it. Not covered:',
  'shortening a long bracket, and playing 2 games a round. Every figure is in the appendix.',
];

export const LENGTH_CLOSING = [
  '**What is worth a run of its own:** the ladder against the layered bracket with the same number of games, in 2v2v2',
  'and 3v3v3, 2v2v2v2 and head to head, where some of the ladder’s lead goes when the layered bracket plays more. Head',
  'to head at larger counts this check could not reach the ladder’s length (at 37: about 16 games against 20), so it',
  'stays open there. **What can be skipped:** single elimination against the ladder or the layered bracket (no gap of',
  'theirs was closed), FFA’s ladder against the layered bracket (more games did not close it), and double elimination',
  'against the ladder (one exception, head-to-head teams at 37 on the top 16). Double elimination’s lead over the',
  'layered bracket on the top 16 (FFA, and 1v1 at 37) does go with more pooling rounds.',
];

export const INFO_PARAGRAPHS = [
  '**These do not count in “what to use”.** A difference is called big when it is beyond 2 SE and at least a fifth of',
  'the criterion’s own run-to-run spread, at both levels and in most of the family’s counts.',
  '',
  '**Single elimination places the strong players worse.** The true top 8 finish further from their true places in',
  'every family, and more of the true top 3 end below 8th (FFA: 0.56 of 3, against 0.31); outside FFA fewer of them',
  'finish in the top 3 too. In a tournament this is the strong player who has one bad room and ends far down. How often',
  'the best wins is not different enough to count.',
  '',
  '**Double elimination does the same in 2v2v2 and 3v3v3**: places off 4.10 against 3.45 in the layered bracket, and',
  '0.54 of the true top 3 below 8th against 0.35.',
  '',
  '**The ladder places the top 8 closer to where they belong** in FFA, 2v2v2v2 and head to head at the larger counts,',
  'and in head-to-head teams it also leaves fewer of the true top 3 below 8th.',
  '',
  '**The ladder repeats opponents far more.** Pairs meeting again in the bracket: 177 against 72 in the layered bracket',
  'in FFA, 40 against 13 in 2v2v2v2, 33 against 6 in 2v2v2 and 3v3v3, 14 to 15 against 1 head to head. Players would',
  'notice: the same faces come round again. Double elimination repeats even more than the ladder in FFA (242).',
  '',
  'Late arrivals, the share playing fewer than 5 games and the fewest games anyone plays show no big difference.',
];

export const OPTIONS_PROSE = [
  '**Little of it is left at the end.** The pooling study found that more counted rounds send more of the true best',
  'into the bracket (against the app’s own 4 rounds with the first not counted: about +0.1 to +0.4). By the Final the',
  'top 8 and the Final’s places do not move measurably with any option. What shows is small and on the top 16: in',
  '2v2v2 and 3v3v3 at 31, 4 rounds keep 0.06 to 0.15 fewer of the true top 16 than 5 rounds with the first not',
  'counted. As that study found, **late arrivals end high less often when round 1 counts**: with 4 rounds all counted,',
  '64% to 74% of those in the true top 16, against 78% to 81% with 4 rounds and the first not counted.',
];

export const TRUST = [
  '- **Thin score data** for 2v2v2 and 3v3v3 (only the 10 real rooms of three among 2v2v2v2’s) and for head-to-head',
  '  teams (3v3’s one event).',
  '- **Borrowed scores:** 2v2v2 and 3v3v3 are scored from 2v2v2v2’s rooms of three, 2v2 and 4v4 stand on 3v3. 2v2 on',
  '  its own, at 23 teams, gives the same verdicts as 3v3 (the layered bracket’s right top 8: 5.39 against 5.37; the',
  '  60-run trial’s 5.22 against 5.60 was chance).',
  '- **No tactics:** every player plays each game as well as they can.',
  '- **Brackets as the app plans them today** for a new tournament: a 3-game Final (head to head with a race Grand',
  '  Final, 2 wins against 3), 1 game in every other round, “Advance to bracket” left empty.',
  '- **One pooling:** 5 qualification rounds with the first not counted (one more than the app’s own 4), a 5-round Swiss',
  '  head to head.',
  '- **Team scoring is one exception to the app’s own setup.** Teams of two are scored “One score per team”, teams of',
  '  three or four “Sum of members”, as in the pooling study; the app’s default is the sum for every size. For 2v2v2v2',
  '  this is not quite neutral: about a quarter of runs get different pooling standings, though at 31 registered, over',
  '  150 runs, the averages did not move measurably (one of 36 comparisons just beyond 2 SE). For the other team modes',
  '  it changes nothing.',
  '- **Longer versions with more pooling rounds** share only strengths and absentees with what they are compared to, so',
  '  their differences are noisier.',
  '- **The length verdicts lean on 500 runs.** Had each gap’s size been judged on the 1000 runs of the planned brackets,',
  '  9 of the 156 would start differently: 7 “no difference” would be a gap, and 2 “worth comparing” (the ladder over',
  '  the layered bracket, 2v2v2 and 3v3v3 at 31 on the top 8 and 1v1 at 23 on the Final) would be no difference.',
  '- Only absences in round 1: no withdrawals, reserves or later no-shows.',
];

export const METHOD = [
  '- **Play:** every round in play is scored before the next press, the Final game by game; ties that stop a round are',
  '  decided at random before the press, as an organiser would.',
  '- **Fairness:** the four brackets of a run share strengths, absentees and the whole pooling; from the press into the',
  '  bracket each has random streams of its own.',
  '- **Absentees:** 10% miss round 1; half of them come back for round 2, the rest never come and are left out of the',
  '  true order.',
  '- **Shared places:** units level across a limit count by their share of the places left.',
  '- **Checks before any figure was read:** the seven-point gate passed; across the saved cells every field has one set',
  '  of strengths and absentees and every pooling setup one set of standings; the trial’s 5440 columns are identical to',
  '  the full run’s first 60 runs. Of its 5440 means, 13 are more than 3 SE from the full run’s (chance alone: about',
  '  15), with the SE taken from the full run’s spread; with the trial’s own spread 130 are, mostly events its 60 runs',
  '  never saw.',
  '- **Size:** 272 cells, 1000 runs (500 in the length check), 62 minutes on 6 shards.',
];
