import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { bestPlaceChoice, poolingPlaceBestText } from '../best-place';
import { expectedRounds } from '../expected-draw';
import { goBack } from '../go-back';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import { swapIndividualResult } from '../unit-swaps';
import { expectConsistent } from './consistency';
import { BY_POOLING_PLACE, BY_SCORE, namesIn, scoreRoomsOfTwo, seeded } from './best-place-fixtures';
import { atEntry, indexOf, pressed } from './dependency-play-fixtures';
import { withDependencyPlay } from './qual-waterfall';

/**
 * A best of a place "BY POOLING PLACE" (`plans/2026-12-07-b3-h2h-layered.md`, stage 1): in rooms of two after a
 * qualification table, the loser with the best table place goes on, whatever the scores, and every path that
 * routes the round gives the same answer.
 */

const start = (registered: number, graph = BY_POOLING_PLACE): TournamentState =>
  withDependencyPlay(atEntry(registered, graph, { gameFormat: 'individual-1v1' }));
const r4 = (state: TournamentState) => indexOf(state, 'R4');
const chosenOf = (state: TournamentState) => bestPlaceChoice(state, r4(state))?.chosen;

describe.each([13, 31, 37])('the best loser by pooling place at %i registered', (registered) => {
  const scored = scoreRoomsOfTwo(start(registered));

  it('sends the 4th seed, the best-placed loser, though the 6th seed lost closest', () => {
    expect(chosenOf(scored)).toEqual([seeded(scored, 4)]);
    const after = pressed(scored);
    const r5 = namesIn(after, 'R5');
    expect(r5).toContain(seeded(scored, 4));
    expect(r5).not.toContain(seeded(scored, 6));
    expectConsistent(after);
  });

  it('sends the 6th seed, whose share is the highest, when the line chooses by score', () => {
    const byScore = scoreRoomsOfTwo(start(registered, BY_SCORE));
    expect(chosenOf(byScore)).toEqual([seeded(byScore, 6)]);
  });

  it('lists the candidates by pooling place, each with it', () => {
    const candidates = bestPlaceChoice(scored, r4(scored))?.candidates ?? [];
    expect(candidates.map(({ name, poolingPlace }) => [name, poolingPlace])).toEqual([
      [seeded(scored, 4), 4],
      [seeded(scored, 5), 5],
      [seeded(scored, 6), 6],
    ]);
  });

  it('gives no tie card', () => {
    expect(bestPlaceChoice(scored, r4(scored))?.tie).toBeNull();
  });

  it('sends the same unit after Previous and Next Round, and the expected draw names it', () => {
    const expected = expectedRounds(scored)?.get(indexOf(scored, 'R5'));
    expect((expected?.assignments ?? []).map(({ name }) => name)).toContain(seeded(scored, 4));
    const after = pressed(scored);
    const again = pressed(goBack(after));
    expect(namesIn(again, 'R5').sort()).toEqual(namesIn(after, 'R5').sort());
    expect(namesIn(again, 'R5')).toContain(seeded(scored, 4));
  });
});

describe('the candidates of a line ranked by pooling place', () => {
  it('never include an absentee: the next-placed loser goes', () => {
    const scored = scoreRoomsOfTwo(start(37));
    const seats = (scored.assignments[r4(scored)] ?? []).filter((seat) => seat.room !== null);
    const fourth = seats.find((seat) => seat.seed === 4);
    const position = seats.filter((seat) => seat.room === fourth?.room).indexOf(fourth!);
    const key = scoreKeysForPosition({ roundIndex: r4(scored), room: fourth!.room!, position })[0];
    const absent = answerAbsence({ ...scored, scores: { ...scored.scores, [key]: 0 } }, [key], 'absent');
    expect(chosenOf(absent)).toEqual([seeded(scored, 5)]);
  });

  it('give a unit swapped in the place of the seat it took', () => {
    // At 6 registered the table eliminates nobody, so the swap window is still open in R4.
    const scored = scoreRoomsOfTwo(start(6));
    const fourth = seeded(scored, 4);
    const swapped = swapIndividualResult(scored, fourth, 'Zed');
    if (swapped.status !== 'done') throw new Error(swapped.status);
    const candidates = bestPlaceChoice(swapped.state, r4(scored))?.candidates ?? [];
    expect(candidates[0]).toMatchObject({ name: 'Zed', poolingPlace: 4 });
    expect(chosenOf(swapped.state)).toEqual(['Zed']);
  });
});

describe('the words of a line ranked by pooling place', () => {
  it.each([
    [{ count: 4, place: 2 }, true, 'the 4 best-placed losers go on (by pooling place)'],
    [{ count: 1, place: 2 }, true, 'the best-placed loser goes on (by pooling place)'],
    [{ count: 2, place: 3 }, false, 'the 2 best-placed 3rd places go on (by pooling place)'],
    [{ count: 1, place: 3 }, false, 'the best-placed 3rd place goes on (by pooling place)'],
  ])('%j in rooms of two: %s', (best, roomsOfTwo, words) => {
    expect(poolingPlaceBestText(best, roomsOfTwo)).toBe(words);
  });
});
