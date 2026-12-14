import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { doubleEliminationContributions } from '../bracket-replay';
import { goBack } from '../go-back';
import { pointsByHandOf } from '../hand-points';
import { type LineupEditResult } from '../lineup-edit';
import { setPointsByHand } from '../points-by-hand';
import { rebuildFixedDrawHistory } from '../fixed-draws';
import { stageMatchFields } from '../match-format';
import { recordRoomHistory } from '../room-history';
import { canUndoRemoval } from '../removal-undo';
import { roundsInPlay } from '../round-columns';
import { roomKeyPrefix } from '../scoring';
import { seatSwapClears, seatSwapProblem, seatSwapRefusal, swapSeats } from '../seat-swap';
import { advanceTournamentRound } from '../transitions';
import { removeRosterUnit } from '../unit-removal';
import { rosterKeys } from '../roster';
import { finalsMatchOf, serializeWaterfallDraft, waterfallDraftFromRounds } from '../waterfall-draft';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import type { RoundAssignment, TournamentState } from '../types';
import { pressed, scoreRound } from './dependency-play-fixtures';
import { built } from './layered-test-support';
import { buildState, scoreCurrentRound, scoreThenPress, type SweepConfig } from './play-through';
import { swiss } from './swiss-source-fixtures';
import { seatOf } from './past-room-fixtures';

/**
 * Swapping two units of a round in play (`seat-swap.ts`): the seats trade, nobody else moves, the rooms with results lose
 * them, and the replays that read line-ups as sets still explain the pools.
 */

const FFA = { gameFormat: 'ffa-individual', scheduleLogic: 'single-elimination' } as const;

const config = (count: number, setup: SweepConfig['setup'], teams = false): SweepConfig => ({
  label: `${count}`,
  count,
  teams,
  setup,
});

const started = (count: number, setup: SweepConfig['setup'], teams = false): TournamentState => {
  const state = buildState(config(count, setup, teams));
  if (!state) throw new Error('generation refused');
  return state;
};

const swappedOk = (result: LineupEditResult): TournamentState => {
  if (!result.ok) throw new Error(result.error);
  return result.state;
};

const entryOf = (state: TournamentState, roundIndex: number, name: string): RoundAssignment =>
  (state.assignments[roundIndex] ?? []).find((entry) => entry.name === name) as RoundAssignment;

const unitsIn = (state: TournamentState, roundIndex: number, room: number | null): string[] =>
  (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).map((entry) => entry.name);

/** The room history folded from the line-ups, round by round: what recording each round once would give. */
function foldedHistory(state: TournamentState, upTo: number): TournamentState['roomHistory'] {
  let history: TournamentState['roomHistory'] = {};
  for (let roundIndex = 0; roundIndex <= upTo; roundIndex += 1) {
    history = recordRoomHistory(history, state.assignments[roundIndex] ?? [], roundIndex);
  }
  return history;
}

/** The graph text "Edit graph" opens on: read back off the rounds as they stand. */
function graphTextOf(state: TournamentState): string {
  const { finalsGames, finalsBestOf } = state.gamemodeConfig;
  return serializeWaterfallDraft(
    waterfallDraftFromRounds(state.rounds, {
      rankCount: rosterKeys(state.players).length,
      finalsMatch: finalsMatchOf(finalsGames, finalsBestOf),
    }),
  );
}

/** FFA of 37 into a single elimination, round 2 of the qualification table in play (rooms 8, 8, 7, 7, 7). */
const ffa37Round2 = (): TournamentState =>
  scoreThenPress(started(37, { ...FFA, poolingPhase: 'qual-table', qualAdv: '24' }));

describe('swapping two units of different rooms', () => {
  it('trades the two seats, keeps every room size and moves nobody else (FFA 37, round 2)', () => {
    const state = ffa37Round2();
    expect(state.curRound).toBe(1);
    expect(state.rounds[1].rooms).toEqual([8, 8, 7, 7, 7]);
    expect(foldedHistory(state, 1)).toEqual(state.roomHistory);
    const [first, second] = [unitsIn(state, 1, 1)[3], unitsIn(state, 1, 3)[2]];

    const after = swappedOk(swapSeats(state, 1, first, second));

    expect(after.rounds[1].rooms).toEqual([8, 8, 7, 7, 7]);
    expect(entryOf(after, 1, first).room).toBe(3);
    expect(entryOf(after, 1, second).room).toBe(1);
    expect(after.assignments[1].filter((entry) => entry.manual).map((entry) => entry.name)).toEqual(
      expect.arrayContaining([first, second]),
    );
    expect(after.assignments[1].filter((entry) => entry.manual)).toHaveLength(2);
    for (const entry of state.assignments[1].filter((unit) => ![first, second].includes(unit.name))) {
      expect(entryOf(after, 1, entry.name)).toEqual(entry);
    }
    expect(after.assignments[1]).toHaveLength(state.assignments[1].length);
    // Each takes the other's seat: a room's order is the old one with the unit replaced.
    const replaced = (room: number, out: string, into: string) =>
      unitsIn(state, 1, room).map((name) => (name === out ? into : name));
    expect(unitsIn(after, 1, 1)).toEqual(replaced(1, first, second));
    expect(unitsIn(after, 1, 3)).toEqual(replaced(3, second, first));
    expect(after.roomHistory).toEqual(foldedHistory(after, 1));
    expect(after.roomHistory).not.toEqual(state.roomHistory);
    expect(after.rounds[1].advTotal).toBe(state.rounds[1].advTotal);
    expect(after.assignments[0]).toEqual(state.assignments[0]);
  });

  it('trades back with a second swap: the line-up and the history are the first ones again, both units still marked', () => {
    const state = ffa37Round2();
    const [first, second] = [unitsIn(state, 1, 2)[0], unitsIn(state, 1, 5)[0]];
    const there = swappedOk(swapSeats(state, 1, first, second));
    const back = swappedOk(swapSeats(there, 1, first, second));
    expect(back.assignments[1].map(({ name, room }) => [name, room])).toEqual(
      state.assignments[1].map(({ name, room }) => [name, room]),
    );
    expect(back.roomHistory).toEqual(state.roomHistory);
  });

  it('leaves the seed and lucky-loser mark with the unit', () => {
    const state = ffa37Round2();
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 4)[0]];
    const marked: TournamentState = {
      ...state,
      assignments: state.assignments.map((entries, index) =>
        index === 1
          ? entries.map((entry) =>
              entry.name === first ? { ...entry, seed: 3, isLucky: true } : { ...entry, seed: 9 },
            )
          : entries,
      ),
    };
    const after = swappedOk(swapSeats(marked, 1, first, second));
    expect(entryOf(after, 1, first)).toMatchObject({ seed: 3, isLucky: true, room: 4 });
    expect(entryOf(after, 1, second)).toMatchObject({ seed: 9, room: 1 });
  });

  it("leaves a unit's points by hand with the unit", () => {
    const state = ffa37Round2();
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0]];
    const withHand = setPointsByHand(state, 1, first, { points: '7', reason: 'Played the whole game' });
    expect(pointsByHandOf(withHand, 1, first)).not.toBeNull();
    const after = swappedOk(swapSeats(withHand, 1, first, second));
    expect(pointsByHandOf(after, 1, first)).toEqual(pointsByHandOf(withHand, 1, first));
    expect(pointsByHandOf(after, 1, second)).toBeNull();
    expect(after.pointsByHand).toEqual(withHand.pointsByHand);
  });
});

/** Room 1 holds a tie decision, a 0 answered "played" and its scores; room 3 a 0 answered "played" too. */
function withResults(state: TournamentState): TournamentState {
  const scored = scoreCurrentRound(state, 0);
  const keyOf = (room: number, position: number) => seatOf(scored, 1, unitsIn(scored, 1, room)[position]);
  const zeroed = {
    ...scored,
    scores: { ...scored.scores, [keyOf(1, 2)]: 0, [keyOf(3, 1)]: 0 },
  };
  const answered = answerAbsence(zeroed, [keyOf(1, 2), keyOf(3, 1)], 'played');
  return {
    ...answered,
    tieResolutions: { ...answered.tieResolutions, [`${roomKeyPrefix(1, 1)}s500`]: [unitsIn(state, 1, 1)[0]] },
  };
}

describe('the rooms with results', () => {
  it('names the rooms of the two units that hold scores, absence answers or tie decisions', () => {
    const scored = withResults(ffa37Round2());
    const [first, second, third] = [
      unitsIn(scored, 1, 1)[0],
      unitsIn(scored, 1, 2)[0],
      unitsIn(scored, 1, 4)[0],
    ];
    expect(seatSwapClears(scored, 1, first, second)).toEqual([
      { room: 1, units: unitsIn(scored, 1, 1) },
      { room: 2, units: unitsIn(scored, 1, 2) },
    ]);
    expect(seatSwapClears(scored, 1, second, third).map((room) => room.room)).toEqual([2, 4]);
  });

  it('is empty when neither room has a result', () => {
    const state = ffa37Round2();
    expect(seatSwapClears(state, 1, unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0])).toEqual([]);
  });

  it('clears the two rooms and keeps the three others (scores, answers and tie decisions)', () => {
    const scored = withResults(ffa37Round2());
    const [first, second] = [unitsIn(scored, 1, 1)[0], unitsIn(scored, 1, 2)[0]];
    const after = swappedOk(swapSeats(scored, 1, first, second));
    const inRooms = (record: Record<string, unknown>, rooms: number[]) =>
      Object.keys(record).filter((key) => rooms.some((room) => key.startsWith(roomKeyPrefix(1, room))));
    for (const record of [after.scores, after.absences, after.tieResolutions]) {
      expect(inRooms(record, [1, 2])).toEqual([]);
    }
    const keptKeys = (record: Record<string, unknown>) => inRooms(record, [3, 4, 5]).sort();
    expect(keptKeys(after.scores)).toEqual(keptKeys(scored.scores));
    expect(keptKeys(after.scores)).not.toEqual([]);
    expect(keptKeys(after.absences)).toEqual(keptKeys(scored.absences));
    expect(keptKeys(after.absences)).not.toEqual([]);
    expect(after.scores['r0-rm1-p0']).toBe(scored.scores['r0-rm1-p0']);
  });

  it('equals clearing those rooms by hand and then swapping', () => {
    const unscored = ffa37Round2();
    const scored = withResults(unscored);
    const [first, second] = [unitsIn(scored, 1, 1)[0], unitsIn(scored, 1, 3)[0]];
    const after = swappedOk(swapSeats(scored, 1, first, second));
    const bareSwap = swappedOk(swapSeats(unscored, 1, first, second));
    expect(after.assignments).toEqual(bareSwap.assignments);
    expect(after.roomHistory).toEqual(bareSwap.roomHistory);
    expect(Object.keys(after.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 1)))).toEqual([]);
    expect(Object.keys(after.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 3)))).toEqual([]);
  });
});

describe('a bye is a seat', () => {
  it('goes to the room unit, whose old room is played by the bye holder (head to head single elimination, 43)', () => {
    const state = started(43, {
      gameFormat: 'individual-1v1',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
      qualAdv: '16',
    });
    const at = scoreThenPress(scoreThenPress(state));
    const round = at.curRound;
    expect(at.rounds[round].isNoElim).toBeFalsy();
    const holder = at.byes[round][0];
    const roomUnit = unitsIn(at, round, 3)[0];
    const mate = unitsIn(at, round, 3)[1];

    const after = swappedOk(swapSeats(at, round, holder, roomUnit));

    expect(after.byes[round]).toEqual([roomUnit]);
    expect(entryOf(after, round, roomUnit).room).toBeNull();
    expect(entryOf(after, round, holder).room).toBe(3);
    expect(entryOf(after, round, mate).room).toBe(3);
    expect(after.rounds[round].rooms).toEqual(at.rounds[round].rooms);
    expect(after.rounds[round].byeCount).toBe(1);
    // An elimination round's bye is not counted in the pooling byes.
    expect(after.poolingByeCounts).toEqual(at.poolingByeCounts);

    const next = advanceTournamentRound(scoreCurrentRound(after, 0));
    if (next.status !== 'advanced') throw new Error(`stopped: ${JSON.stringify(next).slice(0, 200)}`);
    const names = next.state.assignments[round + 1].map((entry) => entry.name);
    expect(names).toContain(roomUnit);
    const winner = [holder, mate].find((unit) => names.includes(unit));
    expect(winner).toBeDefined();
    expect(names.filter((name) => [holder, mate].includes(name))).toHaveLength(1);
  });
});

describe('a Swiss with a bye (head to head, 31)', () => {
  it('moves the bye count to the new holder, and the next bye follows the new counts', () => {
    const start = swiss(31, { gameFormat: 'individual-1v1' });
    const state = pressed(scoreRound(start, start.curRound));
    const round = state.curRound;
    const holder = state.byes[round][0];
    const roomUnit = unitsIn(state, round, 4)[0];
    const holderCount = state.poolingByeCounts[holder] ?? 0;
    expect(holderCount).toBeGreaterThan(0);
    expect(state.poolingByeCounts[roomUnit] ?? 0).toBe(0);

    const after = swappedOk(swapSeats(state, round, holder, roomUnit));

    expect(after.byes[round]).toEqual([roomUnit]);
    expect(after.poolingByeCounts[roomUnit]).toBe(1);
    expect(after.poolingByeCounts[holder] ?? 0).toBe(holderCount - 1);
    expect(entryOf(after, round, holder).room).toBe(4);
    expect(entryOf(after, round, holder).absentBye).toBeUndefined();

    const next = pressed(scoreRound(after, round));
    const nextBye = next.byes[next.curRound][0];
    expect(nextBye).not.toBe(roomUnit);
    expect(after.poolingByeCounts[nextBye] ?? 0).toBe(0);
  });
});

describe('the race double elimination (head to head, 37)', () => {
  const race = () =>
    started(37, { gameFormat: 'individual-1v1', poolingPhase: 'none', scheduleLogic: 'double-elimination' });
  const atRound = (target: number) => {
    let state = race();
    while (state.curRound < target) state = scoreThenPress(state);
    return state;
  };

  it('routes a winners round by the new pairs, and Previous then Next Round draws again without locking', () => {
    const state = atRound(2);
    expect(state.rounds[2].bracket).toBe('winners');
    const [first, second] = [unitsIn(state, 2, 1)[0], unitsIn(state, 2, 3)[1]];
    const after = swappedOk(swapSeats(state, 2, first, second));
    expect(after.rounds[2].rooms).toEqual(state.rounds[2].rooms);

    const scored = scoreCurrentRound(after, 0);
    const advanced = advanceTournamentRound(scored);
    if (advanced.status !== 'advanced') throw new Error('did not advance');
    const winnersOf = (room: number) =>
      unitsIn(scored, 2, room)
        .map((name) => [name, scored.scores[seatOf(scored, 2, name)] ?? 0] as const)
        .sort((left, right) => right[1] - left[1])[0][0];
    const destinationOf = (name: string) =>
      [...doubleEliminationContributions(scored, 2).additions].find(([, seeds]) =>
        seeds.some((seed) => seed.name === name),
      )?.[0];
    const losersOf = (room: number) =>
      unitsIn(scored, 2, room).find((name) => name !== winnersOf(room)) as string;
    expect(destinationOf(winnersOf(1))).toBeDefined();
    expect(destinationOf(winnersOf(1))).toBe(destinationOf(winnersOf(3)));
    expect(destinationOf(winnersOf(1))).not.toBe(destinationOf(losersOf(1)));

    const back = goBack(advanced.state);
    expect(back.assignments[2].map(({ name, room }) => [name, room])).toEqual(
      after.assignments[2].map(({ name, room }) => [name, room]),
    );
    expect(advanceTournamentRound(back).status).toBe('advanced');
  });

  it('swaps in a losers round too', () => {
    const state = atRound(5);
    expect(state.rounds[state.curRound].bracket).toBe('losers');
    const [first, second] = [unitsIn(state, state.curRound, 1)[0], unitsIn(state, state.curRound, 2)[1]];
    const after = swappedOk(swapSeats(state, state.curRound, first, second));
    expect(entryOf(after, state.curRound, first).room).toBe(2);
    expect(entryOf(after, state.curRound, second).room).toBe(1);
    expect(advanceTournamentRound(scoreCurrentRound(after, 0)).status).toBe('advanced');
  });
});

describe('the shared-Final double elimination (FFA 53)', () => {
  it('swaps in a losers round', () => {
    let state = started(53, {
      gameFormat: 'ffa-individual',
      poolingPhase: 'none',
      scheduleLogic: 'double-elimination-shared-final',
      qualAdv: '16',
    });
    while (state.rounds[state.curRound].bracket !== 'losers') state = scoreThenPress(state);
    const round = state.curRound;
    const [first, second] = [unitsIn(state, round, 1)[0], unitsIn(state, round, 2)[0]];
    const after = swappedOk(swapSeats(state, round, first, second));
    expect(after.rounds[round].rooms).toEqual(state.rounds[round].rooms);
    expect(entryOf(after, round, first).room).toBe(2);
    expect(advanceTournamentRound(scoreCurrentRound(after, 0)).status).toBe('advanced');
  });
});

describe('a layered bracket of 53 in dependency play', () => {
  /** Rounds 5 (Semi-Final A) and 6 (Round 5 - Lower) are in play. */
  function twoInPlay(): TournamentState {
    let state = built(53);
    while (!roundsInPlay(state).includes(6) || !roundsInPlay(state).includes(5)) {
      for (const index of roundsInPlay(state)) state = scoreRound(state, index);
      state = pressed(state);
    }
    return state;
  }

  it('swaps in the later of two rounds in play; a graph edit then still saves and keeps the swap', () => {
    const state = twoInPlay();
    expect(roundsInPlay(state)).toEqual([5, 6]);
    expect(seatSwapRefusal(state, 6)).toBeNull();
    const [first, second] = [unitsIn(state, 6, 1)[0], unitsIn(state, 6, 3)[0]];
    const after = swappedOk(swapSeats(state, 6, first, second));
    expect(after.rounds[6].rooms).toEqual(state.rounds[6].rooms);
    expect(after.assignments[5]).toEqual(state.assignments[5]);

    const edit = applyWaterfallGraphEdit(after, graphTextOf(after));
    if (!edit.ok) throw new Error(edit.error);
    expect(edit.state.assignments[6].map(({ name, room }) => [name, room])).toEqual(
      after.assignments[6].map(({ name, room }) => [name, room]),
    );
  });

  it('refuses a round that has one room', () => {
    const state = twoInPlay();
    expect(seatSwapRefusal(state, 5)).toBe('Semi-Final A has one room: there is nothing to swap.');
  });
});

describe('a fixed draw (FFA 43, qualification table)', () => {
  it('changes only the round in play: the history is the fold with the swapped pairs, the published rounds stay', () => {
    const state = scoreThenPress(
      started(43, { ...FFA, poolingPhase: 'qual-table', qualAdv: '16', drawPublication: 'fixed' }),
    );
    expect(state.curRound).toBe(1);
    expect(state.rounds[1].fixedRoomAssignments).toBeDefined();
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 4)[0]];
    const after = swappedOk(swapSeats(state, 1, first, second));

    const refolded = rebuildFixedDrawHistory(after.rounds, after.assignments, after.curRound);
    expect(after.roomHistory).toEqual(refolded.roomHistory);
    expect(after.poolingByeCounts).toEqual(refolded.poolingByeCounts);
    expect(after.rounds[2].fixedRoomAssignments).toEqual(state.rounds[2].fixedRoomAssignments);
    expect(entryOf(after, 1, first).room).toBe(4);
  });
});

describe('a team format (2v2v2v2, 31 teams) played as Best of 3', () => {
  it('clears every score key of a scored room: the members and the games', () => {
    const base = scoreThenPress(
      started(
        31,
        {
          gameFormat: 'team-2v2v2v2',
          poolingPhase: 'qual-table',
          qualAdv: '16',
          scheduleLogic: 'single-elimination',
        },
        true,
      ),
      2,
    );
    const round = base.rounds[1];
    const rounds = [...base.rounds];
    rounds[1] = { ...round, ...stageMatchFields(1, 3, Math.max(...round.rooms)) };
    const state = scoreCurrentRound({ ...base, rounds }, 2);
    expect(
      Object.keys(state.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 1))).length,
    ).toBeGreaterThan(8);
    const [first, second] = [unitsIn(state, 1, 1)[1], unitsIn(state, 1, 2)[0]];
    expect(seatSwapClears(state, 1, first, second).map((room) => room.room)).toEqual([1, 2]);
    const after = swappedOk(swapSeats(state, 1, first, second));
    for (const room of [1, 2]) {
      expect(Object.keys(after.scores).filter((key) => key.startsWith(roomKeyPrefix(1, room)))).toEqual([]);
    }
    expect(
      Object.keys(after.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 3))).length,
    ).toBeGreaterThan(8);
  });
});

describe('a removal in the round', () => {
  it('can no longer be undone after a swap that touches its room', () => {
    const state = ffa37Round2();
    const removedName = unitsIn(state, 1, 2)[2];
    const removed = removeRosterUnit(state, removedName);
    expect(canUndoRemoval(removed, removedName)).toBe(true);
    const [first, second] = [unitsIn(removed, 1, 2)[0], unitsIn(removed, 1, 4)[0]];
    const after = swappedOk(swapSeats(removed, 1, first, second));
    expect(canUndoRemoval(after, removedName)).toBe(false);
  });

  it('can still be undone after a swap in other rooms', () => {
    const state = ffa37Round2();
    const removedName = unitsIn(state, 1, 2)[2];
    const removed = removeRosterUnit(state, removedName);
    const [first, second] = [unitsIn(removed, 1, 1)[0], unitsIn(removed, 1, 4)[0]];
    const after = swappedOk(swapSeats(removed, 1, first, second));
    expect(canUndoRemoval(after, removedName)).toBe(true);
  });
});

describe('the refusals', () => {
  const state = ffa37Round2();
  const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0]];
  const refused = (target: TournamentState, roundIndex: number, a: string, b: string) => {
    const result = swapSeats(target, roundIndex, a, b);
    if (result.ok) throw new Error('expected a refusal');
    return result.error;
  };

  it('before the start', () => {
    expect(refused({ ...state, started: false }, 1, first, second)).toBe('The tournament has not started.');
  });

  it('a past round, and a round drawn ahead after Previous', () => {
    expect(refused(state, 0, unitsIn(state, 0, 1)[0], unitsIn(state, 0, 2)[0])).toBe(
      'Round 1 is not in play.',
    );
    const back = goBack(state);
    expect(back.curRound).toBe(0);
    expect(seatSwapRefusal(back, 1)).toBe('Round 2 is not in play.');
  });

  it('Kings Valley, the upper and lower bracket and the Final', () => {
    const own = "A swap isn't available in this kind of round.";
    expect(seatSwapRefusal({ ...state, scheduleLogic: 'kings-valley' }, 1)).toBe(own);
    const kingsRound = {
      ...state,
      rounds: state.rounds.map((round, index) => (index === 1 ? { ...round, isKingsValley: true } : round)),
    };
    expect(seatSwapRefusal(kingsRound, 1)).toBe(own);
    const upperLower = { ...state, gamemodeConfig: { ...state.gamemodeConfig, upperLowerVersion: 2 } };
    expect(seatSwapRefusal(upperLower as TournamentState, 1)).toBe(own);
    const final = {
      ...state,
      rounds: state.rounds.map((round, index) => (index === 1 ? { ...round, isFinal: true } : round)),
    };
    expect(seatSwapRefusal(final, 1)).toBe(own);
  });

  it('a one-room round', () => {
    const one: TournamentState = {
      ...state,
      assignments: state.assignments.map((entries, index) =>
        index === 1 ? entries.map((entry) => ({ ...entry, room: 1 })) : entries,
      ),
    };
    expect(seatSwapRefusal(one, 1)).toBe('Round 2 has one room: there is nothing to swap.');
  });

  it('two units of one room, the same unit twice, an unknown name', () => {
    const [mate] = unitsIn(state, 1, 1).slice(1);
    expect(refused(state, 1, first, mate)).toBe(`${first} and ${mate} are in the same room.`);
    expect(refused(state, 1, first, first)).toBe('Pick two different units.');
    expect(refused(state, 1, first, 'P99')).toBe('P99 is not in Round 2.');
    expect(seatSwapProblem(state, 1, 'P99', first)).toBe('P99 is not in Round 2.');
    expect(seatSwapProblem(state, 1, first, second)).toBeNull();
  });

  it('two units on byes', () => {
    const twoByes: TournamentState = {
      ...state,
      assignments: state.assignments.map((entries, index) =>
        index === 1
          ? entries.map((entry) =>
              entry.name === first || entry.name === second ? { ...entry, room: null } : entry,
            )
          : entries,
      ),
    };
    expect(refused(twoByes, 1, first, second)).toBe(`${first} and ${second} both have a bye.`);
  });

  it('a group stage round, with the group swap window open and closed', () => {
    const groups = started(8, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      groupSize: '4',
      qualifiersPerGroup: '2',
      scheduleLogic: 'single-elimination',
    });
    expect(groups.rounds[0].isGroupStage).toBe(true);
    expect(seatSwapRefusal(groups, 0)).toBe('In a group stage, use ⇄ Swap groups on the Standings tab.');
    const later = pressed(scoreRound(groups, 0));
    expect(seatSwapRefusal(later, later.curRound)).toBe(
      'Groups are fixed from here: a swap would break the round robin.',
    );
  });
});
