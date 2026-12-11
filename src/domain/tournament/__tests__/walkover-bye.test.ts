import { describe, expect, it } from 'vitest';
import { computeQualificationStandings } from '../advancement';
import { rosterKeys } from '../roster';
import { freeWinCounts, swissPair } from '../swiss-pairing';
import type { RoundAssignment, TournamentState } from '../types';
import { removeRosterUnit } from '../unit-removal';
import {
  absentIn,
  type Meeting,
  playedRounds,
  swissOf,
  withPointsVersion6,
} from './qual-head-to-head-fixtures';

/**
 * A walkover win counts as a bye when the Swiss picks the bye (`pointsVersion` 7, `countsWalkoverAsBye`): the bye goes to
 * the lowest-ranked unit among those with the fewest free wins, a bye it was present for or a walkover win. A Swiss of
 * 17 (a bye every round), three rounds played, round 4 to draw. P1 is the lowest ranked from round 1 on (it loses big
 * twice); P3, P4 and P5 take the byes of rounds 1 to 3.
 */

const roomSize = { min: 2, max: 2, ideal: 2 };

/** Narrow wins (a Tie Win) for each first-named unit: no other unit than P1 falls far down the table. */
const narrow = (...pairs: Array<[string, string]>): Meeting[] =>
  pairs.map(([winner, loser]) => [winner, 51, loser, 50]);

const ROUNDS: Meeting[][] = [
  [
    ['P2', 100, 'P1', 1],
    ...narrow(
      ['P4', 'P5'],
      ['P6', 'P7'],
      ['P8', 'P9'],
      ['P10', 'P11'],
      ['P12', 'P13'],
      ['P14', 'P15'],
      ['P16', 'P17'],
    ),
  ],
  [
    ['P1', 51, 'P2', 50],
    ...narrow(
      ['P3', 'P5'],
      ['P6', 'P7'],
      ['P8', 'P9'],
      ['P10', 'P11'],
      ['P12', 'P13'],
      ['P14', 'P15'],
      ['P16', 'P17'],
    ),
  ],
  [
    ['P6', 100, 'P1', 1],
    ...narrow(
      ['P2', 'P3'],
      ['P4', 'P7'],
      ['P8', 'P9'],
      ['P10', 'P11'],
      ['P12', 'P13'],
      ['P14', 'P15'],
      ['P16', 'P17'],
    ),
  ],
];

/** The three rounds played; in round 2 P2 was absent, so P1 won that room by walkover. */
const withWalkover = () => absentIn(playedRounds(swissOf(17, 6), ROUNDS), 1, 'P2');

const byeOf = (state: TournamentState, throughRoundIndex = 2) =>
  swissPair({ activeNames: rosterKeys(state.players), throughRoundIndex, roomSize, state }).byeName;

/** The standings order of the units given. */
const rankedAmong = (state: TournamentState, names: string[]) =>
  computeQualificationStandings(state)
    .map((entry) => entry.name)
    .filter((name) => names.includes(name));

describe('the Swiss bye with the walkover win counted (pointsVersion 7)', () => {
  const state = withWalkover();

  it('counts the byes and the walkover win as free wins, and nothing else', () => {
    expect(freeWinCounts(state, 2)).toEqual({ P1: 1, P3: 1, P4: 1, P5: 1 });
    expect(freeWinCounts(state, 0)).toEqual({ P3: 1 });
  });

  it('passes over the lowest-ranked unit that already had a walkover win: the bye goes to the next lowest without a free win', () => {
    const withoutFreeWin = rosterKeys(state.players).filter((name) => !(name in freeWinCounts(state, 2)));
    expect(rankedAmong(state, ['P1', ...withoutFreeWin])[withoutFreeWin.length]).toBe('P1');
    const bye = byeOf(state);
    expect(bye).toBe(rankedAmong(state, withoutFreeWin).at(-1));
    expect(['P1', 'P3', 'P4', 'P5']).not.toContain(bye);
  });

  it('gives it to that unit under pointsVersion 6, which counts only the byes', () => {
    expect(byeOf(withPointsVersion6(state))).toBe('P1');
  });

  it('counts a unit left alone in its room by a removal as a walkover win', () => {
    const played = playedRounds(swissOf(17, 6), ROUNDS);
    const removed = removeRosterUnit(played, 'P3');
    expect(freeWinCounts(removed, 2).P2).toBe(1);
    expect(freeWinCounts(played, 2).P2).toBeUndefined();
  });

  it('does not count a bye taken while likely absent', () => {
    const flagged: TournamentState = {
      ...state,
      assignments: state.assignments.map((round, roundIndex) =>
        roundIndex === 0
          ? round.map((entry): RoundAssignment =>
              entry.room === null ? { ...entry, absentBye: true } : entry,
            )
          : round,
      ),
    };
    expect(freeWinCounts(flagged, 2)).toEqual({ P1: 1, P4: 1, P5: 1 });
  });

  it('counts a room both units missed for neither', () => {
    const both = absentIn(state, 1, 'P1');
    expect(freeWinCounts(both, 2)).toEqual({ P3: 1, P4: 1, P5: 1 });
  });

  it('with every unit holding a free win, takes the fewest and then the lowest ranked', () => {
    const everyone = rosterKeys(state.players);
    const crowded: TournamentState = {
      ...state,
      byes: state.byes.map((round, index) =>
        index === 0 ? everyone : index === 1 ? [...round, 'P1'] : round,
      ),
    };
    const counts = freeWinCounts(crowded, 2);
    expect(Math.min(...everyone.map((name) => counts[name] ?? 0))).toBe(1);
    const fewest = everyone.filter((name) => (counts[name] ?? 0) === 1);
    expect(fewest).not.toContain('P1');
    expect(byeOf(crowded)).toBe(rankedAmong(crowded, fewest).at(-1));
  });
});
