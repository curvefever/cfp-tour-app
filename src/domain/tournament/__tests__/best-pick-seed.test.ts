import { seedsBestLosersLast, storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { bestPlaceChoice, bestPlaceTieKey } from '../best-place';
import { replayBracketPools, routeWaterfallRound } from '../bracket-replay';
import { expectedRounds } from '../expected-draw';
import { goBack } from '../go-back';
import { resolveTournamentTie } from '../score-edits';
import type { TournamentState } from '../types';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { roomRows } from '../room-rows';
import { A, B, C, EXAMPLE as FFA_EXAMPLE, scoreRooms } from './best-place-fixtures';
import { withDependencyPlay } from './qual-waterfall';
import {
  atBracketEntry,
  exitOrder,
  K2_GRAPH,
  round5Scored,
  round6Pairs,
  scoreByName,
} from './best-pick-fixtures';
import { atEntry, indexOf, pressed, scoreRound } from './dependency-play-fixtures';

/**
 * K2: a unit a BEST line sends on is seeded after every other arrival of the round it joins, the picks in the order their
 * race picked them (`bestPickSeedVersion` 1), on the organiser's run 1797073128742.
 */

const entry = atBracketEntry();
const withoutMark = (state: TournamentState): TournamentState => {
  const { bestPickSeedVersion: _mark, ...gamemodeConfig } = storedBeforeRulesVersion(state.gamemodeConfig);
  return { ...state, gamemodeConfig };
};
const r5 = (state: TournamentState) => indexOf(state, 'Round 5 Lower');
const r6 = (state: TournamentState) => indexOf(state, 'Round 6 Lower');
const seat = (state: TournamentState, rank: number) =>
  (state.assignments[r6(state)] ?? []).find((unit) => unit.name === exitOrder(state)[rank - 1]);

describe('the organiser’s case: Round 6 Lower after Round 5', () => {
  const scored = round5Scored(entry);
  const sent = pressed(scored);

  it('generation turns the rule on', () => {
    expect(seedsBestLosersLast(entry)).toBe(true);
  });

  it('draws Q1 v Q12, Q3 v Q7, Q5 v Q8 and Q11 v Q10: the picks are the last two seeds, Q7 first', () => {
    expect(round6Pairs(sent)).toEqual([
      [1, 12],
      [3, 7],
      [5, 8],
      [10, 11],
    ]);
  });

  it('stores each pick’s race rank on its seat, and its source room’s seed as before', () => {
    expect([seat(sent, 7), seat(sent, 12)].map((unit) => [unit?.seed, unit?.pick])).toEqual([
      [7, 1],
      [5, 2],
    ]);
    expect(seat(sent, 5)).toMatchObject({ seed: 5 });
    expect(seat(sent, 5)?.pick).toBeUndefined();
  });

  it('draws today’s rooms when the tournament has no mark', () => {
    const old = pressed(round5Scored(withoutMark(entry)));
    expect(round6Pairs(old)).toEqual([
      [1, 8],
      [3, 7],
      [5, 10],
      [11, 12],
    ]);
    expect((old.assignments[r6(old)] ?? []).every((unit) => unit.pick === undefined)).toBe(true);
  });

  it('puts the race order, not the table order, first: the 1st pick with the worse place plays Q3', () => {
    // Q12 loses closest (96 of 100), Q7 further (35): Q12 is the 1st pick whatever the table says.
    const flipped = pressed(round5Scored(entry, { q7: 35, q12: 96 }));
    expect(round6Pairs(flipped)).toEqual([
      [1, 7],
      [3, 12],
      [5, 8],
      [10, 11],
    ]);
    expect([seat(flipped, 12)?.pick, seat(flipped, 7)?.pick]).toEqual([1, 2]);
  });

  it('puts the organiser’s tie card pick first in the race', () => {
    // Q7, Q12 and Q9 lose by the same share and two of the three go on: the card decides, in the order picked.
    const level = round5Scored(entry, { q7: 50, q12: 50, q9: 50 });
    const key = bestPlaceTieKey(r5(level));
    const [q7, q9, q12] = [7, 9, 12].map((rank) => exitOrder(level)[rank - 1]);
    const decided = resolveTournamentTie(resolveTournamentTie(level, key, q12), key, q7);
    expect(bestPlaceChoice(decided, r5(decided))?.chosen).toEqual([q12, q7]);
    const after = pressed(decided);
    expect([seat(after, 12)?.pick, seat(after, 7)?.pick]).toEqual([1, 2]);
    expect(seat(after, 9)).toBeUndefined();
    expect(q9).toBeDefined();
  });

  it('shows the same draw as the expected one before Round 5 is sent on', () => {
    const expected = expectedRounds(scored)?.get(r6(scored));
    const rooms = new Map<number, number[]>();
    for (const unit of expected?.assignments ?? []) {
      if (unit.room === null) continue;
      rooms.set(unit.room, [...(rooms.get(unit.room) ?? []), exitOrder(scored).indexOf(unit.name) + 1]);
    }
    expect([...rooms.values()].map((places) => places.sort((first, second) => first - second))).toEqual(
      round6Pairs(sent),
    );
  });

  it('restores the pool and draws the same again after Previous', () => {
    const again = pressed(goBack(sent));
    expect(again.assignments[r6(again)]).toEqual(sent.assignments[r6(sent)]);
  });

  it('replays the picks it stored, and a live graph edit that changes nothing keeps the line-up', () => {
    const pools = replayBracketPools(sent, new Set([indexOf(sent, 'Round 5 Upper'), r5(sent)]));
    const replayed = pools.pools.get(r6(sent)) ?? [];
    expect(replayed.filter((unit) => unit.pick !== undefined).map((unit) => [unit.name, unit.pick])).toEqual(
      [7, 12].map((rank, index) => [exitOrder(sent)[rank - 1], index + 1]),
    );
    const edited = applyWaterfallGraphEdit(
      sent,
      K2_GRAPH.replace('Semi B = 2 GAMES 4', 'Semi B = 2 GAMES 2'),
    );
    if (!edited.ok) throw new Error(edited.error);
    expect(edited.state.assignments[r6(edited.state)]).toEqual(sent.assignments[r6(sent)]);
  });

  it('replays a tournament without the mark with no pick', () => {
    const old = pressed(round5Scored(withoutMark(entry)));
    const pools = replayBracketPools(old, new Set([indexOf(old, 'Round 5 Upper'), r5(old)]));
    expect((pools.pools.get(r6(old)) ?? []).every((unit) => unit.pick === undefined)).toBe(true);
  });
});

/** Round 6 Lower with Q12 (a pick, carried seed 5) seated beside Q8 (seed 8) instead of Q1, by hand. */
function q12BesideQ8(sent: TournamentState) {
  const [q1, q8, q12] = [1, 8, 12].map((rank) => exitOrder(sent)[rank - 1]);
  const roomOf = (name: string) => seat(sent, exitOrder(sent).indexOf(name) + 1)?.room ?? null;
  const swapped: TournamentState = {
    ...sent,
    assignments: sent.assignments.map((round, index) =>
      index !== r6(sent)
        ? round
        : round.map((unit) =>
            unit.name === q8
              ? { ...unit, room: roomOf(q1) }
              : unit.name === q1
                ? { ...unit, room: roomOf(q8) }
                : unit,
          ),
    ),
  };
  return { swapped, q8, q12 };
}

describe('the next round’s lines follow the units that came by a line', () => {
  it('gives a room with a pick the seed of its non-pick unit, not the pick’s carried seed', () => {
    const sent = pressed(round5Scored(entry));
    const { swapped, q8, q12 } = q12BesideQ8(sent);
    const played = scoreByName(swapped, 'Round 6 Lower', { [q12]: 100, [q8]: 10 });
    const routed = routeWaterfallRound(played, r6(played), played.rounds[r6(played)]);
    const seeds = Object.fromEntries([...routed.values()].flat().map((unit) => [unit.name, unit.seed]));
    expect(seeds[q12]).toBe(8);
  });
});

/** 12 qualify into 6 rooms of two; the 6 winners and the 2 best losers by score play R2 in 4 rooms of two. */
const BEST_LOSERS_GRAPH = `ROUNDS:
R1 = 6x2
R2 = 4x2
Final = 2 FINAL

ROUTES:
Qual: 1-12->R1
R1.A: 1->R2
R1.B: 1->R2
R1.C: 1->R2
R1.D: 1->R2
R1.E: 1->R2
R1.F: 1->R2
R1.BEST: 2 OF 2->R2
R2.A: 1->Final
R2.B: 1->Final`;

describe.each([31, 37, 43, 53])('a BEST line of 2 best losers at %i registered', (registered) => {
  it('seeds the 2 picks last, the 1st pick against the 2nd best of the others', () => {
    const start = withDependencyPlay(
      atEntry(registered, BEST_LOSERS_GRAPH, { gameFormat: 'individual-1v1' }),
    );
    const sent = pressed(scoreRound(start, indexOf(start, 'R1')));
    const seats = (sent.assignments[indexOf(sent, 'R2')] ?? []).filter((unit) => unit.room !== null);
    expect(seats).toHaveLength(8);
    const picks = seats
      .filter((unit) => unit.pick !== undefined)
      .sort((a, b) => (a.pick ?? 0) - (b.pick ?? 0));
    expect(picks.map((unit) => unit.pick)).toEqual([1, 2]);
    expect(picks.map((unit) => unit.name)).toEqual(
      bestPlaceChoice(scoreRound(start, indexOf(start, 'R1')), indexOf(start, 'R1'))?.chosen,
    );
    const others = seats
      .filter((unit) => unit.pick === undefined)
      .map((unit) => unit.seed ?? 0)
      .sort((first, second) => first - second);
    const opponentSeed = (name: string) => {
      const mine = seats.find((unit) => unit.name === name);
      return seats.find((unit) => unit.room === mine?.room && unit.name !== name)?.seed;
    };
    expect(opponentSeed(picks[0].name)).toBe(others[1]);
    expect(opponentSeed(picks[1].name)).toBe(others[0]);
  });
});

describe('the room’s listed order: a pick is listed after the other units of its room', () => {
  const sent = pressed(round5Scored(entry));
  const listed = (state: TournamentState, room: number) =>
    roomRows(state, r6(state), room).rows.map((row) => exitOrder(state).indexOf(row.name) + 1);

  it('lists the better seed first in every room of Round 6 Lower: Q1 over Q12, Q3 over Q7, Q5 over Q8, Q11 over Q10', () => {
    const rooms = sent.rounds[r6(sent)].rooms.map((_, index) => listed(sent, index + 1));
    expect(rooms.map((places) => places.join(' '))).toEqual(['1 12', '3 7', '5 8', '11 10']);
  });

  it('lists Q8 (seed 8) above the pick Q12 (carried seed 5) when they share a room', () => {
    const { swapped, q8, q12 } = q12BesideQ8(sent);
    const room = swapped.assignments[r6(swapped)].find((unit) => unit.name === q12)?.room ?? 0;
    expect(roomRows(swapped, r6(swapped), room).rows.map((row) => row.name)).toEqual([q8, q12]);
  });

  it('lists two picks of one room by their race rank, the 1st pick above the 2nd', () => {
    // Q7 (carried seed 7, 1st pick) is seated in Q12's room (carried seed 5, 2nd pick) by hand: the race, not the seed, orders them.
    const together = (state: TournamentState) => {
      const [q7, q12] = [7, 12].map((rank) => exitOrder(state)[rank - 1]);
      const room = state.assignments[r6(state)].find((unit) => unit.name === q12)?.room ?? 0;
      const moved = state.assignments.map((round, index) =>
        index === r6(state) ? round.map((unit) => (unit.name === q7 ? { ...unit, room } : unit)) : round,
      );
      return listed({ ...state, assignments: moved }, room);
    };
    expect(together(sent)).toEqual([1, 7, 12]);
    expect(together(pressed(round5Scored(entry, { q7: 35, q12: 96 })))).toEqual([3, 12, 7]);
  });

  it('lists a pick last even when a unit of its room has no stored seed', () => {
    // Q3 lost its last round by less than Q7 did (a better last result than the pick), and has no seed here.
    const q = exitOrder(sent);
    const room = sent.assignments[r6(sent)].find((unit) => unit.name === q[6])?.room ?? 0;
    const unseeded: TournamentState = {
      ...sent,
      assignments: sent.assignments.map((round, index) =>
        index === r6(sent)
          ? round.map((unit) => (unit.name === q[2] ? { ...unit, seed: undefined } : unit))
          : round,
      ),
    };
    expect(listed(unseeded, room)).toEqual([3, 7]);
  });

  it('keeps the old order of a tournament without the mark: the pick that carried seed 5 is listed first', () => {
    const old = pressed(round5Scored(withoutMark(entry)));
    // The old draw seats Q11 with Q12: Q12 carried seed 5 and was listed first; with the mark Q12 would come last.
    expect(listed(old, 4)).toEqual([12, 11]);
  });

  it('lists the pick last of its room in an FFA round fed by a BEST 3rd as well', () => {
    const start = withDependencyPlay(atEntry(37, FFA_EXAMPLE));
    const r4 = indexOf(start, 'R4');
    const scoredFfa = scoreRooms(start, r4, [A, B, C]);
    const pick = bestPlaceChoice(scoredFfa, r4)?.chosen[0];
    const after = pressed(scoredFfa);
    const r5 = indexOf(after, 'R5');
    const room = (after.assignments[r5] ?? []).find((unit) => unit.name === pick)?.room ?? 0;
    expect(pick).toBeDefined();
    expect(roomRows(after, r5, room).rows.at(-1)?.name).toBe(pick);
  });
});
