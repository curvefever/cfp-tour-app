import { describe, expect, it } from 'vitest';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import {
  expectEveryUnitRankedOnce,
  expectPlaysToTheFinal,
  indexOf,
  playDependency,
  playToBracketEntry,
  STRATEGIES,
} from './dependency-play-fixtures';
import { builtLadder, ladderPlanFor, ladderRoomName } from './ladder-test-support';

/** A ladder played on the real engine: who moves where is what the plan says (`plans/2026-11-29-ladder.md`, stage 3). */

/** The units of a round of one room, the best total over its games first. */
function ranked(state: TournamentState, label: string): string[] {
  const round = indexOf(state, label);
  const numGames = state.rounds[round].numGames ?? 1;
  const seats = (state.assignments[round] ?? []).filter((entry) => entry.room === 1);
  const scored = seats.map((entry, position) => {
    const keys = scoreKeysForPosition({ roundIndex: round, room: 1, position, numGames });
    return { name: entry.name, score: keys.reduce((total, key) => total + Number(state.scores[key]), 0) };
  });
  const totals = scored.map((unit) => unit.score);
  expect(new Set(totals).size, `${label} has no tie`).toBe(totals.length);
  return scored.sort((first, second) => second.score - first.score).map((unit) => unit.name);
}

const seatedIn = (state: TournamentState, label: string): string[] =>
  (state.assignments[indexOf(state, label)] ?? [])
    .filter((entry) => entry.room !== null)
    .map((entry) => entry.name);

/** Where each unit of a round plays next: the first later round of the bracket it is seated in, or null when it is out. */
function nextRoundsOf(state: TournamentState, label: string, units: string[]): Array<string | null> {
  const after = state.rounds.slice(indexOf(state, label) + 1);
  return units.map(
    (unit) =>
      after.find((round) => seatedIn(state, round.customLabel ?? '').includes(unit))?.customLabel ?? null,
  );
}

/** The destinations of a room's players in rank order: so many to each in turn, and the rest out. */
const destinations = (size: number, groups: Array<[count: number, to: string]>): Array<string | null> => {
  const going = groups.flatMap(([count, to]) => Array.from({ length: count }, () => to));
  return [...going, ...Array.from({ length: size - going.length }, () => null)];
};

describe.each([31, 43])('a ladder of %i registered, played to the Final', (count) => {
  const plan = ladderPlanFor(count);
  const played = playDependency(playToBracketEntry(builtLadder(count)), STRATEGIES['all at once']);

  it('draws every ladder room at the planned size', () => {
    plan.rounds.forEach((round, index) => {
      round.rooms.forEach((move, room) => {
        const name = ladderRoomName(plan, index, room);
        expect(seatedIn(played, name), name).toHaveLength(move.size);
      });
    });
  });

  it('moves each room’s players up, to the same room, down or out by their places, as planned', () => {
    let left = plan.inLadder.value;
    plan.rounds.forEach((round, index) => {
      const gone: string[] = [];
      round.rooms.forEach((move, room) => {
        const name = ladderRoomName(plan, index, room);
        const units = ranked(played, name);
        const went = nextRoundsOf(played, name, units);
        const next = (to: number) => (to < 0 ? '' : ladderRoomName(plan, index + 1, to));
        expect(went, name).toEqual(
          destinations(move.size, [
            [move.up, next(room - 1)],
            [move.stay, next(room)],
            [move.down, next(room + 1)],
          ]),
        );
        gone.push(...units.filter((_, place) => went[place] === null));
      });
      expect(gone, `out of ladder round ${index + 1}`).toHaveLength(round.out);
      left -= round.out;
    });
    expect(left).toBe(2 * plan.ending.room);
  });

  it('sends places 1 to 4 of Semi-Final A to the Final and 5 to 8 to Semi-Final B, with half of Room 2', () => {
    const secondRoom = ladderRoomName(plan, plan.rounds.length, 1);
    expect(nextRoundsOf(played, 'Semi-Final A', ranked(played, 'Semi-Final A'))).toEqual(
      destinations(8, [
        [4, 'Final'],
        [4, 'Semi-Final B'],
      ]),
    );
    expect(nextRoundsOf(played, secondRoom, ranked(played, secondRoom))).toEqual(
      destinations(8, [[4, 'Semi-Final B']]),
    );
    expect(nextRoundsOf(played, 'Semi-Final B', ranked(played, 'Semi-Final B'))).toEqual(
      destinations(8, [[4, 'Final']]),
    );
    expect(seatedIn(played, 'Final')).toHaveLength(8);
  });

  it(`ranks all ${count}`, () => {
    expectEveryUnitRankedOnce(played, count);
  });

  it('plays to the Final in any order of play, with everyone ranked all the way', () => {
    expectPlaysToTheFinal(builtLadder(count));
  });
});
