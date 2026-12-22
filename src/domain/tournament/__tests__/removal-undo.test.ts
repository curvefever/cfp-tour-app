import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { sameStoredValue } from '../app-written-bracket';
import { getAllColumnTies, hasPendingColumnTies } from '../advancement';
import { goBack } from '../go-back';
import { drawnAheadStatus } from '../redraw';
import { roundsInPlay } from '../round-columns';
import { canUndoRemoval, undoRemoval } from '../removal-undo';
import { resolveTournamentTie, setRoundScore } from '../score-edits';
import { removeUnitBeforeStart, undoRemovalBeforeStart } from '../pre-start-edits';
import { rosterKeys } from '../roster';
import { createDefaultTournamentState } from '../state-defaults';
import { removeRosterUnit } from '../unit-removal';
import { swapIndividual } from '../unit-swaps';
import type { TournamentState, TournamentTeam } from '../types';
import { renameChecked } from './consistency';
import { atEntry, pressed, scoreRound, THREE_CHAIN_GRAPH } from './dependency-play-fixtures';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { withDependencyPlay } from './qual-waterfall';
import { generated, rosterFor, testRuntime } from './test-fixtures';

/**
 * Undoing a removal puts back what the removal changed, so the state is the one before it (the withdrawal entry aside),
 * for as long as the round in play is the one the unit left and nothing the removal touched has changed since.
 */

const QUAL_ONE_ROUND = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '1',
  nonCountingRounds: '0',
} as const;

/** What a stored tournament has lost: the database drops nulls, empty lists and empty objects, so the record is read back without them. */
function throughDatabase<T>(value: T): T {
  const keep = (item: unknown): unknown => {
    if (item === null || item === undefined) return undefined;
    if (Array.isArray(item)) {
      const items = item.map(keep);
      return items.every((entry) => entry === undefined) ? undefined : items;
    }
    if (typeof item === 'object') {
      const entries = Object.entries(item).flatMap(([key, entry]) => {
        const kept = keep(entry);
        return kept === undefined ? [] : [[key, kept] as const];
      });
      return entries.length ? Object.fromEntries(entries) : undefined;
    }
    return item;
  };
  return JSON.parse(JSON.stringify(keep(value))) as T;
}

const withoutWithdrawals = (state: TournamentState): TournamentState => ({ ...state, withdrawnUnits: [] });

/** Removes `name`, undoes it, and expects the state before the removal back. Returns the state after the removal. */
function expectBack(state: TournamentState, name: string): TournamentState {
  const removed = removeRosterUnit(state, name);
  expect(canUndoRemoval(removed, name)).toBe(true);
  const back = undoRemoval(removed, name);
  expect(back.withdrawnUnits).toEqual(state.withdrawnUnits);
  expect(sameStoredValue(withoutWithdrawals(back), withoutWithdrawals(state))).toBe(true);
  return removed;
}

const seatedIn = (state: TournamentState, room: number, roundIndex = state.curRound) =>
  state.assignments[roundIndex].filter((entry) => entry.room === room).map((entry) => entry.name);

/** FFA of 37 (rooms 8, 8, 7, 7, 7), round 1 in play and scored, a 0 answered "absent" in room 3. */
function ffa37(): TournamentState {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { ...QUAL_ONE_ROUND, qualAdv: '24' },
  }) as TournamentState;
  const scored = scoreCurrentRound(built, 0);
  const zeroed = { ...scored, scores: { ...scored.scores, 'r0-rm3-p5': 0 } };
  return answerAbsence(zeroed, ['r0-rm3-p5'], 'absent');
}

describe('FFA of 37, round 1 in play', () => {
  it('a unit seated third of a scored room: its seat, scores, answers and roster place are back', () => {
    const state = ffa37();
    const third = seatedIn(state, 3)[2];
    const removed = expectBack(state, third);
    // The removal moved the later seats up: the 0 of the sixth seat sat at the fifth.
    expect(removed.absences['r0-rm3-p4']).toBe('absent');
    expect(removed.absences['r0-rm3-p5']).toBeUndefined();
  });

  it('the last seat of a room', () => {
    const state = ffa37();
    const last = seatedIn(state, 2).at(-1) as string;
    expectBack(state, last);
  });

  it('the first seat of the first room', () => {
    const state = ffa37();
    expectBack(state, seatedIn(state, 1)[0]);
  });

  it('works when the record has been through the database', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    const stored = { ...removed, withdrawnUnits: throughDatabase(removed.withdrawnUnits) };
    expect(canUndoRemoval(stored, name)).toBe(true);
    const back = undoRemoval(stored, name);
    // The stored tournament has lost its empty lists too, on both sides of the comparison.
    expect(
      sameStoredValue(throughDatabase(withoutWithdrawals(back)), throughDatabase(withoutWithdrawals(state))),
    ).toBe(true);
  });

  it('a score typed in another seat of the room after the removal does not stop it', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    const edited = setRoundScore(removed, 'r0-rm3-p0', 111, 0, 3);
    expect(canUndoRemoval(edited, name)).toBe(true);
    const back = undoRemoval(edited, name);
    expect(back.scores['r0-rm3-p0']).toBe(111);
    expect(seatedIn(back, 3)[2]).toBe(name);
  });
});

describe('refused', () => {
  it('after Next Round', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    const answered = answerAbsence(removed, ['r0-rm3-p4'], 'played');
    const sentOn = pressNextRound(answered);
    expect(sentOn.curRound).toBe(1);
    expect(canUndoRemoval(sentOn, name)).toBe(false);
    expect(undoRemoval(sentOn, name)).toBe(sentOn);
  });

  it('after another removal from the same room', () => {
    const state = ffa37();
    const [first, second] = seatedIn(state, 3);
    const removed = removeRosterUnit(removeRosterUnit(state, first), second);
    expect(canUndoRemoval(removed, first)).toBe(false);
    expect(undoRemoval(removed, first)).toBe(removed);
    expect(canUndoRemoval(removed, second)).toBe(true);
  });

  it('a swapped-out unit', () => {
    const base = ffa37();
    const withReserve = { ...base, reserves: ['Reserve'] };
    const name = seatedIn(withReserve, 3)[2];
    const swapped = swapIndividual(withReserve, name, 'Reserve');
    expect(swapped.withdrawnUnits.at(-1)).toMatchObject({ name, reason: 'swapped' });
    expect(canUndoRemoval(swapped, name)).toBe(false);
  });

  it('a removal stored without the undo record', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    const bare = {
      ...removed,
      withdrawnUnits: removed.withdrawnUnits.map(({ undo: _undo, ...unit }) => unit),
    };
    expect(canUndoRemoval(bare, name)).toBe(false);
    expect(undoRemoval(bare, name)).toBe(bare);
  });

  it('a name the roster holds again, and a unit that was never removed', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    expect(canUndoRemoval({ ...removed, reserves: [name] }, name)).toBe(false);
    expect(canUndoRemoval(state, name)).toBe(false);
  });

  it('after a live change of the rounds after the one in play', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = removeRosterUnit(state, name);
    const rounds = removed.rounds.map((round, index) =>
      index === removed.curRound + 1 ? { ...round, advTotal: round.advTotal - 1 } : round,
    );
    expect(canUndoRemoval({ ...removed, rounds }, name)).toBe(false);
  });
});

describe.each([31, 37, 43, 53])('a head-to-head group stage of %i teams', (count) => {
  const start = () =>
    buildState({
      label: `groups ${count}`,
      count,
      teams: true,
      setup: { gameFormat: 'team-2v2', poolingPhase: 'group-stage', groupSize: '4', qualAdv: '8' },
    }) as TournamentState;

  it('the later matches, the groups and the round in play are as before', () => {
    const state = start();
    const name = state.groups[1].members[2];
    const removed = expectBack(state, name);
    expect(removed.groups.flatMap((group) => group.members)).not.toContain(name);
  });

  it('a unit that plays in the first round, once the round is scored', () => {
    const state = scoreCurrentRound(start(), 2);
    const seated = state.assignments[0].find((entry) => entry.room !== null) as { name: string };
    expectBack(state, seated.name);
  });
});

describe.each([43, 37])('a fixed draw of %i', (count) => {
  const start = () =>
    buildState({
      label: `fixed ${count}`,
      count,
      teams: false,
      setup: { poolingPhase: 'qual-table', qualAdv: '24', drawPublication: 'fixed' },
    }) as TournamentState;

  it('the published rooms of the later rounds and the room history are as before', () => {
    const state = start();
    expect(state.rounds.some((round, index) => index > 0 && round.fixedRoomAssignments)).toBe(true);
    const removed = expectBack(state, state.assignments[0].filter((entry) => entry.room === 2)[1].name);
    expect(removed.roomHistory).not.toEqual(state.roomHistory);
  });
});

describe('a unit waiting in a pool', () => {
  it('goes back into the pool of the round it was sent to, at its place', () => {
    const entry = withDependencyPlay(atEntry(31, THREE_CHAIN_GRAPH, { qualAdv: '24' }));
    const sent = pressed(scoreRound(entry, roundsInPlay(entry)[0]));
    const [destination, seeds] = Object.entries(sent.pendingBracketSeeds)[0];
    const waiting = seeds[1].name;
    const removed = expectBack(sent, waiting);
    expect(removed.pendingBracketSeeds[destination].map((seed) => seed.name)).not.toContain(waiting);
  });

  it('is refused once the pool has been drawn', () => {
    const entry = withDependencyPlay(atEntry(31, THREE_CHAIN_GRAPH, { qualAdv: '24' }));
    const sent = pressed(scoreRound(entry, roundsInPlay(entry)[0]));
    const waiting = Object.values(sent.pendingBracketSeeds)[0][1].name;
    const removed = removeRosterUnit(sent, waiting);
    const further = pressed(scoreRound(removed, roundsInPlay(removed)[0]));
    expect(canUndoRemoval(further, waiting)).toBe(false);
  });
});

describe('before Confirm & Start', () => {
  const FFA_QUAL = { poolingPhase: 'qual-table', qualAdv: '16' } as const;
  const rosterOf = (state: TournamentState) => rosterKeys(state.players);

  it.each([31, 37, 43, 53])(
    'after Generate, at %i: the unit is back in the roster and in the redrawn schedule',
    (count) => {
      const start = generated(count, FFA_QUAL);
      const { state: removed } = removeUnitBeforeStart(start, 'P5', testRuntime());
      expect(canUndoRemoval(removed, 'P5')).toBe(true);
      const { state, redrawRefusal } = undoRemovalBeforeStart(removed, 'P5', testRuntime());
      expect(redrawRefusal).toBeUndefined();
      expect(rosterOf(state)).toEqual(rosterOf(start));
      expect(state.confirmedCount).toBe(count);
      expect(state.withdrawnUnits).toEqual([]);
      expect(state.assignments[0].filter((entry) => entry.room !== null)).toHaveLength(count);
      expect(state.rounds[0].rooms).toEqual(start.rounds[0].rooms);
    },
  );

  it('before Generate: the roster alone, in its place', () => {
    const start = createDefaultTournamentState({
      players: rosterFor('ffa-individual', 12),
      confirmedCount: 12,
    });
    const { state: removed } = removeUnitBeforeStart(start, 'P5', testRuntime());
    expect(removed.players).toHaveLength(11);
    const { state } = undoRemovalBeforeStart(removed, 'P5', testRuntime());
    expect(state.players).toEqual(start.players);
    expect(state.confirmedCount).toBe(12);
    expect(state.withdrawnUnits).toEqual([]);
    expect(state.rounds).toEqual([]);
  });

  it('a team keeps its members and its place', () => {
    const start = generated(21, { gameFormat: 'team-2v2v2v2' });
    const team = start.players[4] as TournamentTeam;
    const { state: removed } = removeUnitBeforeStart(start, team.teamId, testRuntime());
    const { state } = undoRemovalBeforeStart(removed, team.teamId, testRuntime());
    expect(state.players[4]).toEqual(team);
    expect(state.players).toHaveLength(21);
  });

  it('a group stage whose schedule the removal cleared stays cleared, and the unit is back', () => {
    const start = generated(38, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      oddCountStrategy: 'bye',
    });
    const { state: removed, scheduleCleared } = removeUnitBeforeStart(start, 'P5', testRuntime(), {
      allowClear: true,
    });
    const { state } = undoRemovalBeforeStart(removed, 'P5', testRuntime());
    expect(rosterOf(state)).toEqual(rosterOf(start));
    if (scheduleCleared) expect(state.rounds).toEqual([]);
    expect(state.withdrawnUnits).toEqual([]);
  });

  it('refused after the start, for a swap, and when the name is taken', () => {
    const start = generated(20, FFA_QUAL);
    const { state: removed } = removeUnitBeforeStart(start, 'P5', testRuntime());
    expect(undoRemovalBeforeStart({ ...removed, started: true }, 'P5', testRuntime()).state).toEqual({
      ...removed,
      started: true,
    });
    const taken = { ...removed, reserves: ['P5'] };
    expect(canUndoRemoval(taken, 'P5')).toBe(false);
    expect(undoRemovalBeforeStart(taken, 'P5', testRuntime()).state).toBe(taken);
  });
});

describe('a reserve', () => {
  it('goes back to the reserves at its place, and not once the round moved on', () => {
    const base = ffa37();
    const state = { ...base, reserves: ['R1', 'R2', 'R3'] };
    const removed = expectBack(state, 'R2');
    expect(removed.reserves).toEqual(['R1', 'R3']);
    const sentOn = pressNextRound(answerAbsence(removed, ['r0-rm3-p5'], 'played'));
    expect(canUndoRemoval(sentOn, 'R2')).toBe(false);
  });
});

describe('what the undo has to put right', () => {
  it('a fixed draw of 43: after Next Round and Previous', () => {
    const built = buildState({
      label: 'fixed 43',
      count: 43,
      teams: false,
      setup: { poolingPhase: 'qual-table', qualAdv: '24', drawPublication: 'fixed' },
    }) as TournamentState;
    const state = scoreCurrentRound(built, 0);
    const name = seatedIn(state, 2)[1];
    const previous = goBack(pressNextRound(removeRosterUnit(state, name)));
    expect(previous.curRound).toBe(0);
    expect(drawnAheadStatus(previous, 0)).toBe('redraw');
    expect(canUndoRemoval(previous, name)).toBe(true);
    const back = undoRemoval(previous, name);
    expect(back.rounds.map((round) => round.fixedRoomAssignments)).toEqual(
      state.rounds.map((round) => round.fixedRoomAssignments),
    );
  });

  /** FFA of 37 with round 1 scored: the units of room 1 in seat order, nothing tied. */
  const scored37 = () => {
    const built = buildState({
      label: 'FFA 37',
      count: 37,
      teams: false,
      setup: { ...QUAL_ONE_ROUND, qualAdv: '24' },
    }) as TournamentState;
    return scoreCurrentRound(built, 0);
  };

  it('an unscored unit in the middle of a scored room: its seat stays empty and the later seats keep their scores', () => {
    const scored = scored37();
    const { 'r0-rm1-p2': _unscored, ...scores } = scored.scores;
    // Seat 5 of room 1 holds a 0 that was answered "absent".
    const state = answerAbsence(
      { ...scored, scores: { ...scores, 'r0-rm1-p5': 0 } },
      ['r0-rm1-p5'],
      'absent',
    );
    const name = seatedIn(state, 1)[2];
    const removed = expectBack(state, name);
    expect(removed.scores['r0-rm1-p2']).toBe(state.scores['r0-rm1-p3']);
    const back = undoRemoval(removed, name);
    expect(back.scores['r0-rm1-p2']).toBeUndefined();
    expect(back.scores['r0-rm1-p3']).toBe(state.scores['r0-rm1-p3']);
    expect(back.absences['r0-rm1-p5']).toBe('absent');
    expect(back.absences['r0-rm1-p4']).toBeUndefined();
  });

  it('a decided room tie that the returning unit joins is asked again', () => {
    const scored = scored37();
    // Seats 1, 2 and 3 of room 1 are level; the unit at seat 3 leaves, the other two stay tied.
    const level = scored.scores['r0-rm1-p1'];
    const state = { ...scored, scores: { ...scored.scores, 'r0-rm1-p2': level, 'r0-rm1-p3': level } };
    const name = seatedIn(state, 1)[3];
    const keyIn = (of: TournamentState) =>
      Object.keys(getAllColumnTies(of)).find((key) => key.startsWith('r0-rm1-')) as string;
    const removed = removeRosterUnit(state, name);
    const pair = getAllColumnTies(removed)[keyIn(removed)];
    expect(pair.players).toHaveLength(2);
    const decided = resolveTournamentTie(removed, keyIn(removed), pair.players[0].name);
    expect(hasPendingColumnTies(decided)).toBe(false);
    expect(canUndoRemoval(decided, name)).toBe(true);
    const back = undoRemoval(decided, name);
    expect(getAllColumnTies(back)[keyIn(back)].players).toHaveLength(3);
    expect(hasPendingColumnTies(back)).toBe(true);
    // The decision made for the pair is gone, not left behind to be read as a decision on the three.
    expect(Object.keys(back.tieResolutions).filter((key) => key.startsWith('r0-rm1-'))).toEqual([]);
  });

  it('after Next Round and Previous, while round 2 has no scores: undone, and the next press draws round 2 with the unit in it', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const settled = answerAbsence(state, ['r0-rm3-p5'], 'played');
    const removed = removeRosterUnit(settled, name);
    const previous = goBack(pressNextRound(removed));
    expect(previous.curRound).toBe(0);
    expect(previous.assignments.length).toBeGreaterThan(removed.assignments.length);
    expect(canUndoRemoval(previous, name)).toBe(true);
    const back = undoRemoval(previous, name);
    expect(back.assignments.length).toBe(settled.assignments.length);
    // What the press and Previous leave behind is not the removal's: the standings and the room history are
    // worked out again by the next press, and the reserve window is read from the round.
    const {
      roomHistory: _history,
      qualTable: _table,
      reserveOpen: _open,
      ...kept
    } = withoutWithdrawals(back);
    const { roomHistory: _h, qualTable: _t, reserveOpen: _o, ...expected } = withoutWithdrawals(settled);
    expect(sameStoredValue(kept, expected)).toBe(true);
    const sentOn = pressNextRound(back);
    expect(sentOn.curRound).toBe(1);
    expect(sentOn.assignments[1].map((entry) => entry.name)).toContain(name);
  });

  it('a removal made after Next Round and Previous, round 2 drawn ahead: undone at once, and the state is as before', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const settled = answerAbsence(state, ['r0-rm3-p5'], 'played');
    const previous = goBack(pressNextRound(settled));
    expect(drawnAheadStatus(previous, 0)).toBe('redraw');
    const removed = removeRosterUnit(previous, name);
    expect(canUndoRemoval(removed, name)).toBe(true);
    const back = undoRemoval(removed, name);
    expect(back.withdrawnUnits).toEqual([]);
    expect(sameStoredValue(withoutWithdrawals(back), withoutWithdrawals(previous))).toBe(true);
  });

  it('a fixed draw of 43: a removal made with round 2 drawn ahead is undone at once', () => {
    const built = buildState({
      label: 'fixed 43',
      count: 43,
      teams: false,
      setup: { poolingPhase: 'qual-table', qualAdv: '24', drawPublication: 'fixed' },
    }) as TournamentState;
    const state = scoreCurrentRound(built, 0);
    const previous = goBack(pressNextRound(state));
    const name = seatedIn(previous, 2)[1];
    const removed = removeRosterUnit(previous, name);
    expect(canUndoRemoval(removed, name)).toBe(true);
    const back = undoRemoval(removed, name);
    expect(sameStoredValue(withoutWithdrawals(back), withoutWithdrawals(previous))).toBe(true);
  });

  it('after Next Round and Previous, once a room of round 2 has a score: refused', () => {
    const state = ffa37();
    const name = seatedIn(state, 3)[2];
    const removed = answerAbsence(removeRosterUnit(state, name), ['r0-rm3-p4'], 'played');
    const sentOn = pressNextRound(removed);
    const scoredAhead = { ...sentOn, scores: { ...sentOn.scores, 'r1-rm1-p0': 500 } };
    const previous = goBack(scoredAhead);
    expect(drawnAheadStatus(previous, 0)).toBe('locked');
    expect(canUndoRemoval(previous, name)).toBe(false);
  });
});

describe('a removal undone after another unit was renamed', () => {
  /** The state before the removal, with the rename: what the undo has to give back. */
  function expectBackRenamed(state: TournamentState, removedUnit: string, other: string): void {
    const renamed = renameChecked(removeRosterUnit(state, removedUnit), other, 'Newname');
    expect(canUndoRemoval(renamed, removedUnit)).toBe(true);
    const back = undoRemoval(renamed, removedUnit);
    expect(sameStoredValue(back, renameChecked(state, other, 'Newname'))).toBe(true);
  }

  it('a unit of its room (37)', () => {
    const state = ffa37();
    const [first, , third] = seatedIn(state, 3);
    expectBackRenamed(state, third, first);
  });

  it('a unit of another room, round 2 drawn ahead: the old name does not come back with that draw (37)', () => {
    const settled = answerAbsence(ffa37(), ['r0-rm3-p5'], 'played');
    const previous = goBack(pressNextRound(settled));
    expectBackRenamed(previous, seatedIn(previous, 3)[2], seatedIn(previous, 1)[0]);
  });

  it('a unit the published draw seats in the later rounds (fixed draw of 43)', () => {
    const built = buildState({
      label: 'fixed 43',
      count: 43,
      teams: false,
      setup: { poolingPhase: 'qual-table', qualAdv: '24', drawPublication: 'fixed' },
    }) as TournamentState;
    const state = scoreCurrentRound(built, 0);
    expectBackRenamed(state, seatedIn(state, 2)[1], seatedIn(state, 4)[0]);
  });

  it('in the Final, with the record read back from the database (37)', () => {
    let state = ffa37();
    while (!state.rounds[state.curRound].isFinal) {
      state = pressNextRound(answerAbsence(state, ['r0-rm3-p5'], 'played'));
      state = scoreCurrentRound(state, 0);
    }
    const [first, second] = seatedIn(state, 1);
    const removed = removeRosterUnit(state, first);
    const stored = { ...removed, withdrawnUnits: throughDatabase(removed.withdrawnUnits) };
    expect(stored.withdrawnUnits[0].undo?.inPlay?.future.before).toBeUndefined();
    const renamed = renameChecked(stored, second, 'Newname');
    expect(canUndoRemoval(renamed, first)).toBe(true);
  });

  it('stays refused when the room changed before the rename (37)', () => {
    const state = ffa37();
    const [first, second, third] = seatedIn(state, 3);
    const changed = removeRosterUnit(removeRosterUnit(state, third), second);
    expect(canUndoRemoval(changed, third)).toBe(false);
    expect(canUndoRemoval(renameChecked(changed, first, 'Newname'), third)).toBe(false);
  });
});
