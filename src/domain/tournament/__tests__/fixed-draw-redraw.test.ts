import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { generatedConfig } from '../generated-config';
import { lateJoinersOf } from '../late-joiners';
import { redrawFixedRoundsLeft } from '../fixed-draw-redraw';
import { rebuildFixedDrawHistory } from '../fixed-draws';
import { goBack } from '../go-back';
import { addReserveUnit, addWalkUpIndividual, type ReserveAddResult } from '../reserves';
import { distributeRoomsWithBye } from '../room-distribution';
import { roomPairKey } from '../room-history';
import { rosterKeys } from '../roster';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { removeRosterUnit } from '../unit-removal';
import { withUnit } from '../roster';
import { returnUnit } from '../unit-return';
import type { RoundAssignment, TournamentState } from '../types';
import { mulberry32 } from './fair-cut-fixtures';
import { scoreCurrentRound, scoreThenPress } from './play-through';
import { fixedIdSource, startedState, testRuntime } from './test-fixtures';

type Setup = Parameters<typeof createDefaultSetup>[0];

const FFA_FIXED: Setup = {
  poolingPhase: 'qual-table',
  qualAdv: '16',
  drawPublication: 'fixed',
  qualRoundsOverride: '4',
};
const SWISS_FIXED: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'swiss',
  qualAdv: '8',
  drawPublication: 'fixed',
  swissRoundsOverride: '5',
};
const HEAD_TO_HEAD_TABLE_FIXED: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'qual-table',
  qualAdv: '16',
  drawPublication: 'fixed',
  qualRoundsOverride: '5',
};

function build(count: number, setup: Setup, seed?: number): TournamentState {
  const players = Array.from({ length: count }, (_, index) => `P${index + 1}`);
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players }),
      createDefaultSetup(setup),
      seed === undefined
        ? testRuntime()
        : createTournamentRuntime({ ids: fixedIdSource(), random: { next: mulberry32(seed) } }),
    ),
  );
}

function added(result: ReserveAddResult): TournamentState {
  if (result.status !== 'added') throw new Error(`expected an add, got ${JSON.stringify(result)}`);
  return result.state;
}

/** A walk-up added past the late-join confirm. */
const join = (state: TournamentState, name = 'Late') =>
  added(addWalkUpIndividual(state, name, { allowLateJoin: true }, testRuntime()));

const press = (state: TournamentState, times: number) =>
  Array.from({ length: times }).reduce<TournamentState>((current) => scoreThenPress(current), state);

/** The rounds after the one in play that carry a published draw. */
const fixedLeft = (state: TournamentState) =>
  state.rounds.flatMap((round, index) =>
    index > state.curRound && round.fixedRoomAssignments ? [{ round, index }] : [],
  );

const namesOf = (entries: RoundAssignment[]) => entries.map((entry) => entry.name).sort();

const sizesOf = (entries: RoundAssignment[]): number[] => {
  const byRoom = new Map<number, number>();
  for (const { room } of entries) if (room !== null) byRoom.set(room, (byRoom.get(room) ?? 0) + 1);
  return [...byRoom.entries()].sort(([first], [second]) => first - second).map(([, size]) => size);
};

/** Every round left seats every roster unit exactly once, and says so in its own `rooms`, `byeCount` and `players`. */
function expectEveryRoundLeftSeatsTheRoster(state: TournamentState): void {
  const roster = [...rosterKeys(state.players)].sort();
  const left = fixedLeft(state);
  expect(left.length).toBeGreaterThan(0);
  for (const { round } of left) {
    const entries = round.fixedRoomAssignments ?? [];
    expect(namesOf(entries)).toEqual(roster);
    expect(sizesOf(entries)).toEqual(round.rooms);
    expect(entries.filter((entry) => entry.room === null)).toHaveLength(round.byeCount);
    expect(round.players).toBe(roster.length);
  }
}

/** Every pair that shared a room in the rounds `through` and before, counted over the line-ups. */
function meetings(lineUps: RoundAssignment[][]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const lineUp of lineUps) {
    const byRoom = new Map<number, string[]>();
    for (const { name, room } of lineUp) {
      if (room !== null) byRoom.set(room, [...(byRoom.get(room) ?? []), name]);
    }
    for (const names of byRoom.values()) {
      for (const [index, first] of names.entries()) {
        for (const second of names.slice(index + 1)) {
          const key = [first, second].sort().join('|');
          counts.set(key, (counts.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return counts;
}

/** The line-up of every pooling round: played ones from the assignments, the rest as published. */
const allLineUps = (state: TournamentState): RoundAssignment[][] =>
  state.rounds.flatMap((round, index) => {
    if (index <= state.curRound) return [state.assignments[index] ?? []];
    return round.fixedRoomAssignments ? [round.fixedRoomAssignments] : [];
  });

const hasRematch = (state: TournamentState): boolean =>
  [...meetings(allLineUps(state)).values()].some((count) => count > 1);

describe('a joiner in an FFA qualification table with a fixed draw', () => {
  it.each([31, 37, 43, 53])(
    '%i players: a walk-up during Round 1 is seated once in every round left, in the distribution of one more',
    (count) => {
      const start = build(count, FFA_FIXED);
      const before = fixedLeft(start).length;
      const joined = join(start);
      expect(fixedLeft(joined)).toHaveLength(before);
      expectEveryRoundLeftSeatsTheRoster(joined);
      const config = generatedConfig(joined);
      const { rooms, byeCount } = distributeRoomsWithBye(
        count + 1,
        config!.roomSize,
        joined.gamemodeConfig.oddCountStrategy,
      );
      for (const { round } of fixedLeft(joined)) {
        expect(round.rooms).toEqual(rooms);
        expect(round.byeCount).toBe(byeCount);
      }
    },
  );

  it.each([31, 37, 43, 53])(
    '%i players: the round in play and the rounds reached stay as they were, and the joiner sits the round in play out',
    (count) => {
      const start = press(build(count, FFA_FIXED), 1);
      const joined = join(start);
      expect(joined.curRound).toBe(1);
      expect(joined.assignments).toEqual(start.assignments);
      expect(joined.rounds.slice(0, 2)).toEqual(start.rounds.slice(0, 2));
      expect(joined.byes).toEqual(start.byes);
      expect(lateJoinersOf(joined, 1)).toEqual(['Late']);
      expectEveryRoundLeftSeatsTheRoster(joined);
    },
  );

  it('40 players (5 rooms of 8): the rounds left take 41', () => {
    const joined = join(build(40, FFA_FIXED));
    expectEveryRoundLeftSeatsTheRoster(joined);
    for (const { round } of fixedLeft(joined))
      expect(round.rooms.reduce((sum, size) => sum + size, 0)).toBe(41);
  });

  it('two joiners: the rounds left take both, once each', () => {
    const joined = join(join(build(37, FFA_FIXED), 'Late 1'), 'Late 2');
    expectEveryRoundLeftSeatsTheRoster(joined);
    expect(rosterKeys(joined.players)).toHaveLength(39);
    for (const { round } of fixedLeft(joined)) {
      expect(namesOf(round.fixedRoomAssignments ?? [])).toEqual(expect.arrayContaining(['Late 1', 'Late 2']));
    }
  });

  it('the room history and the bye counts are those of the rounds as they now stand', () => {
    const joined = join(press(build(37, FFA_FIXED), 1));
    const { roomHistory, poolingByeCounts } = rebuildFixedDrawHistory(
      joined.rounds,
      joined.assignments,
      joined.curRound,
    );
    expect(joined.roomHistory).toEqual(roomHistory);
    expect(joined.poolingByeCounts).toEqual(poolingByeCounts);
    const seated = fixedLeft(joined)[0].round.fixedRoomAssignments ?? [];
    const room = seated.find((entry) => entry.name === 'Late')?.room;
    const mate = seated.find((entry) => entry.room === room && entry.name !== 'Late')!.name;
    expect(joined.roomHistory[roomPairKey('Late', mate)]).toBeDefined();
  });

  it('the rounds left avoid a repeat meeting with the rounds reached where the rooms allow it', () => {
    const joined = join(press(build(37, FFA_FIXED), 1));
    const reached = meetings(joined.assignments.slice(0, joined.curRound + 1));
    const leftLineUps = fixedLeft(joined).map(({ round }) => round.fixedRoomAssignments ?? []);
    const repeats = [...meetings(leftLineUps).keys()].filter((pair) => reached.has(pair)).length;
    // Rooms of 7 and 8 over 38 units: some repeats are forced; the redraw keeps them to a minority of the pairs met.
    expect(repeats).toBeLessThan([...meetings(leftLineUps).keys()].length / 2);
  });
});

describe('a joiner in a head-to-head Swiss with a fixed draw', () => {
  it('31 + 1 after Round 1: no byes left, and no pair meets twice over the five rounds', () => {
    const joined = join(press(build(31, SWISS_FIXED), 1));
    expectEveryRoundLeftSeatsTheRoster(joined);
    for (const { round } of fixedLeft(joined)) {
      expect(round.byeCount).toBe(0);
      expect(round.rooms).toEqual(Array.from({ length: 16 }, () => 2));
    }
    expect(hasRematch(joined)).toBe(false);
  });

  it('31 + 1 during Round 1: no pair meets twice either', () => {
    const joined = join(build(31, SWISS_FIXED));
    expectEveryRoundLeftSeatsTheRoster(joined);
    expect(hasRematch(joined)).toBe(false);
  });

  it('32 + 1: one bye per round left, the joiner not on the first round left, no rematch', () => {
    const joined = join(build(32, SWISS_FIXED));
    expectEveryRoundLeftSeatsTheRoster(joined);
    const left = fixedLeft(joined);
    for (const { round } of left) expect(round.byeCount).toBe(1);
    const firstByes = (left[0].round.fixedRoomAssignments ?? []).filter((entry) => entry.room === null);
    expect(firstByes.map((entry) => entry.name)).not.toContain('Late');
    expect(hasRematch(joined)).toBe(false);
  });

  it('32 + 1: the byes go to different units round after round', () => {
    const joined = join(build(32, SWISS_FIXED));
    const byes = fixedLeft(joined).flatMap(({ round }) =>
      (round.fixedRoomAssignments ?? []).filter((entry) => entry.room === null).map((entry) => entry.name),
    );
    expect(new Set(byes).size).toBe(byes.length);
  });
});

describe('a joiner in a head-to-head qualification table with a fixed draw', () => {
  it('37 after Round 2: a pairing with no rematch exists, so the rounds left have none', () => {
    const joined = join(press(build(37, HEAD_TO_HEAD_TABLE_FIXED), 2));
    expectEveryRoundLeftSeatsTheRoster(joined);
    expect(joined.curRound).toBe(2);
    expect(hasRematch(joined)).toBe(false);
  });
});

describe('the byes of a redraw do not follow the roster order', () => {
  const byeOf = (state: TournamentState, roundIndex: number) =>
    (state.rounds[roundIndex].fixedRoomAssignments ?? [])
      .filter((entry) => entry.room === null)
      .map((entry) => entry.name);

  it.each([
    ['swiss', SWISS_FIXED],
    ['qualification table', HEAD_TO_HEAD_TABLE_FIXED],
  ] as const)(
    "%s, 36 + 1 during Round 1: the joiner gets no bye in a round left, Round 2's goes round the field, a second joiner fits",
    (_name, setup) => {
      const byes = Array.from({ length: 40 }, (_, index) => {
        const joined = join(build(36, setup, index + 1));
        expectEveryRoundLeftSeatsTheRoster(joined);
        const [bye, ...more] = byeOf(joined, 1);
        expect(more).toEqual([]);
        const byesLeft = fixedLeft(joined).flatMap(({ index: roundIndex }) => byeOf(joined, roundIndex));
        expect(byesLeft).toHaveLength(fixedLeft(joined).length);
        expect(byesLeft).not.toContain('Late');
        const twice = join(joined, 'Later');
        expectEveryRoundLeftSeatsTheRoster(twice);
        expect(byeOf(twice, 1)).toEqual([]);
        return bye;
      });
      expect(new Set(byes).size).toBeGreaterThanOrEqual(10);
    },
  );
});

describe('a round drawn ahead, then ← Previous', () => {
  const drawnAhead = () => {
    const start = build(37, FFA_FIXED);
    const next = scoreThenPress(start);
    return { start, back: goBack(next) };
  };

  it('with nobody scored in it ("redraw"): the round is drawn again with the joiner in it', () => {
    const { back } = drawnAhead();
    expect(back.curRound).toBe(0);
    expect(back.assignments[1]?.length).toBeGreaterThan(0);
    const joined = join(back);
    expect(joined.assignments[1] ?? []).toEqual([]);
    expectEveryRoundLeftSeatsTheRoster(joined);
    expect(namesOf(joined.rounds[1].fixedRoomAssignments ?? [])).toContain('Late');
  });

  it('after the next press, Round 2 seats the joiner', () => {
    const { back } = drawnAhead();
    const next = scoreThenPress(join(back));
    expect(next.curRound).toBe(1);
    expect(namesOf(next.assignments[1])).toContain('Late');
    expect(next.assignments[1].filter((entry) => entry.room !== null)).toHaveLength(38);
  });

  it('with a score in it ("locked"): the round stays as drawn and the joiner enters the round after it', () => {
    const start = build(37, FFA_FIXED);
    const next = scoreCurrentRound(scoreThenPress(start), 0);
    const back = goBack({ ...next, scores: next.scores });
    expect(back.curRound).toBe(0);
    const drawnBefore = back.assignments[1];
    const roundBefore = back.rounds[1];
    const joined = join(back);
    expect(joined.assignments[1]).toEqual(drawnBefore);
    expect(joined.rounds[1]).toEqual(roundBefore);
    expect(namesOf(drawnBefore)).not.toContain('Late');
    const second = joined.rounds[2].fixedRoomAssignments ?? [];
    expect(namesOf(second)).toContain('Late');
    expect(namesOf(second)).toHaveLength(38);
  });
});

describe('removals and returns in a fixed draw after a redraw', () => {
  it('a removal after a redraw still patches the rounds left', () => {
    const joined = join(build(37, FFA_FIXED));
    const removed = removeRosterUnit(joined, 'P5');
    const left = fixedLeft(removed);
    expect(left.length).toBeGreaterThan(0);
    for (const { round } of left) {
      expect(namesOf(round.fixedRoomAssignments ?? [])).not.toContain('P5');
      expect(round.players).toBe(37);
    }
  });

  it('a unit that left comes back: the rounds left seat it again, once', () => {
    const start = build(37, FFA_FIXED);
    const removed = removeRosterUnit(start, 'P5');
    const result = returnUnit(removed, 'P5', { allowLateJoin: true }, testRuntime());
    if (result.status !== 'added') throw new Error(JSON.stringify(result));
    expectEveryRoundLeftSeatsTheRoster(result.state);
    expect(rosterKeys(result.state.players)).toHaveLength(37);
    for (const { round } of fixedLeft(result.state)) {
      expect(namesOf(round.fixedRoomAssignments ?? [])).toContain('P5');
    }
  });

  it('a reserve added through the bench of the add button is drawn in too', () => {
    const start = build(37, FFA_FIXED);
    const withReserve = { ...start, reserves: ['Res'] };
    const joined = added(addReserveUnit(withReserve, 'Res', { allowLateJoin: true }, testRuntime()));
    expectEveryRoundLeftSeatsTheRoster(joined);
    expect(joined.reserves).toEqual([]);
  });
});

describe('what still refuses in a fixed draw', () => {
  it('the strict odd-count strategy "None": 32 head to head, one more would leave a unit out of every pairing', () => {
    const start = build(32, { ...HEAD_TO_HEAD_TABLE_FIXED, oddCountStrategy: 'none' });
    expect(addWalkUpIndividual(start, 'Late', { allowLateJoin: true })).toMatchObject({
      status: 'blocked',
      reason: 'strict-room',
    });
  });
});

describe('redrawFixedRoundsLeft on its own', () => {
  it('refits every round left to the roster itself: 37 + 1 added to the roster with no replan seats 38 in the shape of 38', () => {
    const start = build(37, FFA_FIXED);
    const stale = fixedLeft(start).map(({ round }) => round.rooms);
    const redrawn = redrawFixedRoundsLeft({ ...start, players: withUnit(start.players, 'Late') });
    expectEveryRoundLeftSeatsTheRoster(redrawn);
    const { rooms } = distributeRoomsWithBye(
      38,
      generatedConfig(redrawn)!.roomSize,
      redrawn.gamemodeConfig.oddCountStrategy,
    );
    for (const [index, { round }] of fixedLeft(redrawn).entries()) {
      expect(round.rooms).toEqual(rooms);
      expect(round.rooms).not.toEqual(stale[index]);
    }
  });
});
