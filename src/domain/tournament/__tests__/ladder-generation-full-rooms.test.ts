import { describe, expect, it } from 'vitest';
import { planLadderFor } from '../ladder-form';
import type { LadderPlan } from '../ladder-plan';
import { scoreKeysForPosition } from '../scoring';
import type { TournamentState } from '../types';
import {
  expectEveryUnitRankedOnce,
  indexOf,
  playDependency,
  playToBracketEntry,
  STRATEGIES,
} from './dependency-play-fixtures';
import { builtLadder, ladderForm } from './ladder-test-support';
import type { Setup } from './test-fixtures';

/** A ladder of full rooms of teams, generated from the Setup form and played on the real engine. */

const FORMATS = ['team-2v2v2', 'team-3v3v3', 'team-2v2v2v2', 'team-2v2v2v2v2'] as const;

function planOf(count: number, setup: Setup) {
  const planned = planLadderFor(ladderForm(setup), count);
  if (!planned.ok) throw new Error(planned.message);
  return planned.plan;
}

/** What a generated ladder calls room `room` of ladder round `round`, counted on from the table rounds it has. */
function roomNames(plan: LadderPlan, state: TournamentState) {
  const first = state.rounds.findIndex((each) => each.isWaterfall) + 1;
  return (round: number, room: number): string =>
    round === plan.rounds.length && room === 0 ? 'Semi-Final A' : `Round ${first + round} - Room ${room + 1}`;
}

describe.each(['qual-table', 'none'] as const)('generated after the pooling phase "%s"', (poolingPhase) => {
  describe.each(FORMATS)('%s', (gameFormat) => {
    it.each([31, 37, 43, 53])('draws every planned room at %i registered', (count) => {
      const setup = { gameFormat, poolingPhase };
      const plan = planOf(count, setup);
      const state = builtLadder(count, setup);
      const nameOf = roomNames(plan, state);
      plan.rounds.forEach((round, index) => {
        round.rooms.forEach((move, room) => {
          const name = nameOf(index, room);
          expect(state.rounds[indexOf(state, name)].rooms, name).toEqual([move.size]);
        });
      });
      expect(state.cfg.qualAdv).toBe(plan.inLadder.value);
    });
  });
});

/** The units of a round of one room, the best total over its games first. */
function ranked(state: TournamentState, label: string): string[] {
  const round = indexOf(state, label);
  const numGames = state.rounds[round].numGames ?? 1;
  const seats = (state.assignments[round] ?? []).filter((entry) => entry.room === 1);
  const scored = seats.map((entry, position) => {
    const keys = scoreKeysForPosition({ roundIndex: round, room: 1, position, numGames });
    return { name: entry.name, score: keys.reduce((total, key) => total + Number(state.scores[key]), 0) };
  });
  expect(new Set(scored.map((unit) => unit.score)).size, `${label} has no tie`).toBe(scored.length);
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

/** The destinations of a room's teams in rank order: so many to each in turn, and the rest out. */
const destinations = (size: number, groups: Array<[count: number, to: string]>): Array<string | null> => {
  const going = groups.flatMap(([count, to]) => Array.from({ length: count }, () => to));
  return [...going, ...Array.from({ length: size - going.length }, () => null)];
};

const ONE_SCORE = { teamScoringRule: 'survival-teams' } as const;

describe.each([
  ['2v2v2, after a table', 31, { gameFormat: 'team-2v2v2', ...ONE_SCORE }],
  [
    '2v2v2v2 with an uneven first round',
    37,
    { gameFormat: 'team-2v2v2v2', poolingPhase: 'none', ...ONE_SCORE },
  ],
  ['2v2v2v2v2, after a table', 43, { gameFormat: 'team-2v2v2v2v2', ...ONE_SCORE }],
] as Array<[string, number, Setup]>)('%s, %i registered, played to the Final', (_case, count, setup) => {
  const plan = planOf(count, setup);
  const start = builtLadder(count, setup);
  const played = playDependency(playToBracketEntry(start), STRATEGIES['all at once']);
  const nameOf = roomNames(plan, start);

  it('moves each room’s teams up two rooms, up, to the same room, down or out by their places, as planned', () => {
    plan.rounds.forEach((round, index) => {
      const gone: string[] = [];
      round.rooms.forEach((move, room) => {
        const name = nameOf(index, room);
        const units = ranked(played, name);
        const went = nextRoundsOf(played, name, units);
        const next = (to: number) => (to < 0 ? '' : nameOf(index + 1, to));
        expect(went, name).toEqual(
          destinations(move.size, [
            [move.upTwo ?? 0, next(room - 2)],
            [move.up, next(room - 1)],
            [move.stay, next(room)],
            [move.down, next(room + 1)],
          ]),
        );
        gone.push(...units.filter((_, place) => went[place] === null));
      });
      expect(gone, `out of ladder round ${index + 1}`).toHaveLength(round.out);
    });
    expect(plan.rounds.some((round) => round.rooms.some((move) => move.upTwo))).toBe(true);
  });

  it('fills the Semi-Final and the Final from the two-room stage', () => {
    const { room, fromSemiFinalA, fromRoom2, fromSemiFinalB } = plan.ending;
    const secondRoom = nameOf(plan.rounds.length, 1);
    expect(nextRoundsOf(played, 'Semi-Final A', ranked(played, 'Semi-Final A'))).toEqual(
      destinations(room, [
        [fromSemiFinalA, 'Final'],
        [room - fromSemiFinalA, 'Semi-Final B'],
      ]),
    );
    expect(nextRoundsOf(played, secondRoom, ranked(played, secondRoom))).toEqual(
      destinations(room, [[fromRoom2, 'Semi-Final B']]),
    );
    expect(nextRoundsOf(played, 'Semi-Final B', ranked(played, 'Semi-Final B'))).toEqual(
      destinations(room, [[fromSemiFinalB, 'Final']]),
    );
    expect(seatedIn(played, 'Final')).toHaveLength(room);
  });

  it(`ranks all ${count}`, () => {
    expectEveryUnitRankedOnce(played, count);
  });
});
