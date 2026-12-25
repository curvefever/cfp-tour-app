import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { buildAdvancementTiers, computeQualificationStandings } from '../advancement';
import { rankingPoints } from '../standing-compare';
import { seedOrder } from '../room-seed-order';
import { generateTournament } from '../generation';
import { freeWinCounts } from '../swiss-pairing';
import { lateJoinersOf } from '../late-joiners';
import { isLikelyAbsent } from '../likely-absentees';
import { addReserveIndividual, unitNameInUse } from '../member-swaps';
import { pointsByHandKey, pointsByHandOf } from '../hand-points';
import { setPointsByHand, withHand } from '../points-by-hand';
import { computeRankings } from '../rankings';
import { canUndoRemoval, undoRemoval } from '../removal-undo';
import { addWalkUpIndividual, missedCountedRounds, type ReserveAddResult } from '../reserves';
import { renameIndividual } from '../roster-edits';
import { rosterKeys } from '../roster';
import { resetRoster, withoutDrawnSchedule } from '../tournament-resets';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { removeRosterUnit } from '../unit-removal';
import { KEPT_POINTS_REASON, returnRefusal, returnUnit, type ReturnResult } from '../unit-return';
import { swapIndividual } from '../unit-swaps';
import type { TournamentState, TournamentTeam } from '../types';
import { currentUnit } from '../bracket-replay';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { normalizeLiveTournamentState } from '../../../lib/persistence/live-state';
import { roundCells } from '../../../features/tournament/components/standings-text';
import { scoreCurrentRound, scoreThenPress, pressNextRound } from './play-through';
import { ALL_ROUTED_GRAPHS, buildQualWaterfall, playToQualificationExit } from './qual-waterfall';
import { startedState, testRuntime } from './test-fixtures';

/**
 * A unit that left comes back under its own name while the pooling phase is open, as a late joiner: its earlier results
 * count again, the rounds it missed count 0, and its withdrawal moves to `returnedUnits`.
 */

type Setup = Parameters<typeof createDefaultSetup>[0];

/** Drawn from a fixed seed, so every run plays the same rounds. */
function build(count: number, setup: Setup, teams = false): TournamentState {
  const players = teams
    ? Array.from({ length: count }, (_, index): TournamentTeam => ({
        teamId: `t${index + 1}`,
        teamName: `Team ${index + 1}`,
        members: [{ name: `a${index}` }, { name: `b${index}` }],
      }))
    : Array.from({ length: count }, (_, index) => `P${index + 1}`);
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players }),
      createDefaultSetup(setup),
      testRuntime(),
    ),
  );
}

/** Five counted rounds, so there is room to leave in round 3 and come back in round 4. */
const FFA_FIVE = {
  poolingPhase: 'qual-table',
  qualAdv: '16',
  qualRoundsOverride: '5',
  nonCountingRounds: '0',
} as const;

const playRounds = (state: TournamentState, count: number, teamSize = 0) =>
  Array.from({ length: count }).reduce<TournamentState>(
    (current) => scoreThenPress(current, teamSize),
    state,
  );

function added(result: ReserveAddResult): TournamentState {
  if (result.status !== 'added') throw new Error(`expected an add, got ${JSON.stringify(result)}`);
  return result.state;
}

function returned(result: ReturnResult): TournamentState {
  if (result.status !== 'added') throw new Error(`expected a return, got ${JSON.stringify(result)}`);
  return result.state;
}

/** Back, past the confirm for rounds it missed, as the organiser would accept it. */
const comeBack = (state: TournamentState, name: string) =>
  returned(returnUnit(state, name, { allowLateJoin: true }, testRuntime()));

const totalOf = (state: TournamentState, name: string) =>
  computeQualificationStandings(state).find((entry) => entry.name === name)?.totalFP ?? null;

/** The unit seated in the room of the round in play at the place (both counted from 0, the room from 1). */
const seatedAt = (state: TournamentState, room: number, position: number) =>
  state.assignments[state.curRound].filter((entry) => entry.room === room)[position].name;

const placed = (state: TournamentState, round: number) =>
  (state.assignments[round] ?? []).map((entry) => entry.name);

describe('FFA qualification table: removed in round 3, back in round 4', () => {
  it.each([31, 37, 43, 53])('%i registered: results kept, round 3 is 0, drawn into round 5 once', (count) => {
    const atRound3 = playRounds(build(count, FFA_FIVE), 2);
    const ann = seatedAt(atRound3, 2, 1);
    const earned = totalOf(atRound3, ann);
    expect(earned).toBeGreaterThan(0);

    const removed = removeRosterUnit(atRound3, ann);
    const atRound4 = scoreThenPress(removed);
    expect(returnUnit(atRound4, ann, {}, testRuntime())).toEqual({
      status: 'confirm-late-join',
      missedRounds: 2,
    });

    const back = comeBack(atRound4, ann);
    expect(rosterKeys(back.players)).toContain(ann);
    expect(back.withdrawnUnits.map((unit) => unit.name)).not.toContain(ann);
    expect(back.returnedUnits).toEqual([
      { name: ann, label: ann, reason: 'removed', round: 2, returnedRound: 4 },
    ]);
    expect(lateJoinersOf(back, 3)).toContain(ann);
    expect(totalOf(back, ann)).toBeCloseTo(earned as number);

    const atRound5 = scoreThenPress(back);
    expect(placed(atRound5, 4).filter((name) => name === ann)).toHaveLength(1);
    expect(placed(atRound5, 4).sort()).toEqual(rosterKeys(atRound5.players).sort());
  });

  it('is not a likely absentee and the rounds it missed are the ones it has nothing in', () => {
    const atRound3 = playRounds(build(37, FFA_FIVE), 2);
    const ann = seatedAt(atRound3, 1, 0);
    const atRound4 = scoreThenPress(removeRosterUnit(atRound3, ann));
    const back = comeBack(atRound4, ann);
    expect(isLikelyAbsent(back, ann)).toBe(false);
    expect(missedCountedRounds(back, ann)).toBe(2);
    expect(missedCountedRounds(back)).toBe(4);
  });
});

describe('a unit that never played: absent in round 1, removed in round 2, back in round 3', () => {
  it('is no likely absentee and is in neither list of who left', () => {
    const start = build(37, FFA_FIVE);
    const scored = scoreCurrentRound(start, 0);
    const key = 'r0-rm3-p5';
    const ann = start.assignments[0].filter((entry) => entry.room === 3)[5].name;
    const absent = answerAbsence({ ...scored, scores: { ...scored.scores, [key]: 0 } }, [key], 'absent');
    const atRound2 = pressNextRound(absent);
    expect(isLikelyAbsent(atRound2, ann)).toBe(true);

    const atRound3 = scoreThenPress(removeRosterUnit(atRound2, ann));
    const back = comeBack(atRound3, ann);

    expect(isLikelyAbsent(back, ann)).toBe(false);
    expect(back.confirmations[ann]).toBe(true);
    const rankings = computeRankings(back);
    expect(rankings?.dnfList.map((unit) => unit.name)).not.toContain(ann);
    expect(rankings?.absentFromStart.map((unit) => unit.name)).not.toContain(ann);
  });
});

describe('the points of the round it left in', () => {
  const atEndOfRound1 = () => scoreCurrentRound(build(37, FFA_FIVE), 0);

  it('come back by hand when its room was complete, and nobody else is moved', () => {
    const scored = atEndOfRound1();
    const ann = seatedAt(scored, 1, 0);
    const earned = totalOf(scored, ann) as number;
    expect(earned).toBeGreaterThan(0);

    const atRound2 = pressNextRound(removeRosterUnit(scored, ann));
    const others = computeQualificationStandings(atRound2).filter((entry) => entry.name !== ann);
    const back = returned(returnUnit(atRound2, ann, {}, testRuntime()));

    expect(pointsByHandOf(back, 0, ann)).toEqual({ points: earned, reason: KEPT_POINTS_REASON });
    expect(totalOf(back, ann)).toBeCloseTo(earned);
    for (const entry of others) expect(totalOf(back, entry.name)).toBe(entry.totalFP);
  });

  it('read in the standings as a dash for the score, with the kept points and the by-hand mark', () => {
    const scored = atEndOfRound1();
    const ann = seatedAt(scored, 1, 0);
    const earned = totalOf(scored, ann) as number;
    const back = returned(returnUnit(pressNextRound(removeRosterUnit(scored, ann)), ann, {}, testRuntime()));

    const kept = computeQualificationStandings(back)
      .find((entry) => entry.name === ann)
      ?.rounds?.find((result) => result.roundIndex === 0);

    expect(kept?.byHand?.reason).toBe(KEPT_POINTS_REASON);
    expect(roundCells(kept).score).toBe('—');
    expect(roundCells(kept, false, 3).score).toBe('—');
    expect(roundCells(kept).points).toBe(String(earned));
  });

  const swissWithBye = () =>
    build(31, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      qualAdv: '16',
      oddCountStrategy: 'bye',
    });

  it('are none for a bye: it comes back as a bye, with its points and counted as one it was given', () => {
    const scored = scoreCurrentRound(swissWithBye(), 0);
    const [ann] = scored.byes[0];
    const earned = totalOf(scored, ann) as number;
    expect(earned).toBeGreaterThan(0);

    const removed = pressNextRound(removeRosterUnit(scored, ann));
    const back = returned(returnUnit(removed, ann, {}, testRuntime()));
    expect(back.pointsByHand ?? {}).toEqual({});
    expect(back.byes[0]).toEqual([ann]);
    expect(placed(back, 0)).toContain(ann);
    expect(totalOf(back, ann)).toBe(earned);
    expect(freeWinCounts(back, 1)[ann]).toBe(1);
  });

  it('keep a bye taken while absent worth 0', () => {
    const start = swissWithBye();
    const [ann] = start.byes[0];
    const absentBye = {
      ...start,
      assignments: start.assignments.map((list, round) =>
        round === 0
          ? list.map((entry) => (entry.name === ann ? { ...entry, absentBye: true as const } : entry))
          : list,
      ),
    };
    const scored = scoreCurrentRound(absentBye, 0);
    expect(totalOf(scored, ann)).toBe(0);
    const back = returned(returnUnit(pressNextRound(removeRosterUnit(scored, ann)), ann, {}, testRuntime()));
    expect(totalOf(back, ann)).toBe(0);
    expect(placed(back, 0).filter((name) => name === ann)).toHaveLength(1);
    expect(back.assignments[0].find((entry) => entry.name === ann)?.absentBye).toBe(true);
  });

  it('are none when its room was not complete', () => {
    const start = build(37, FFA_FIVE);
    const ann = seatedAt(start, 1, 0);
    const atRound2 = scoreThenPress(removeRosterUnit(start, ann));
    const back = comeBack(atRound2, ann);
    expect(back.pointsByHand ?? {}).toEqual({});
    expect(missedCountedRounds(back, ann)).toBe(2);
  });

  it('keep a value the organiser set for that round', () => {
    const scored = atEndOfRound1();
    const ann = seatedAt(scored, 1, 0);
    const byHand = setPointsByHand(scored, 0, ann, { points: 3, reason: 'Late start' });
    const back = returned(returnUnit(pressNextRound(removeRosterUnit(byHand, ann)), ann, {}, testRuntime()));
    expect(pointsByHandOf(back, 0, ann)).toEqual({ points: 3, reason: 'Late start' });
  });
});

describe('swapped out while absent, then back', () => {
  it('has its earlier results, and the replacement keeps the seat and is not a likely absentee', () => {
    const atRound2 = scoreThenPress(build(37, FFA_FIVE));
    const scored = scoreCurrentRound(atRound2, 0);
    const key = 'r1-rm3-p5';
    const ann = atRound2.assignments[1].filter((entry) => entry.room === 3)[5].name;
    const earned = totalOf(atRound2, ann);
    const absent = answerAbsence({ ...scored, scores: { ...scored.scores, [key]: 0 } }, [key], 'absent');

    const swapped = swapIndividual(absent, ann, 'Bob');
    expect(isLikelyAbsent(swapped, 'Bob')).toBe(false);
    const back = returned(returnUnit(swapped, ann, {}, testRuntime()));

    expect(back.returnedUnits).toEqual([
      {
        name: ann,
        label: ann,
        reason: 'swapped',
        round: 1,
        returnedRound: 2,
        replacedBy: 'Bob',
        absentRound: 1,
      },
    ]);
    expect(totalOf(back, ann)).toBeCloseTo(earned as number);
    expect(placed(back, 1)).toContain('Bob');
    expect(placed(back, 1)).not.toContain(ann);
    expect(rosterKeys(back.players)).toEqual(expect.arrayContaining([ann, 'Bob']));
    expect(isLikelyAbsent(back, 'Bob')).toBe(false);
  });
});

describe('swapped out in pooling and back, then a Custom bracket graph is edited live', () => {
  it('reads the unit that was swapped out as itself and its replacement as itself', () => {
    const start = { ...buildQualWaterfall(37, ALL_ROUTED_GRAPHS[37]), reserves: ['Sub'] };
    const atRound2 = scoreThenPress(start);
    const ann = seatedAt(atRound2, 1, 0);
    const swapped = swapIndividual(atRound2, ann, 'Sub');
    const back = returned(returnUnit(swapped, ann, {}, testRuntime()));
    const roster = new Set(rosterKeys(back.players));
    expect(currentUnit(back, roster, ann)).toBe(ann);
    expect(currentUnit(back, roster, 'Sub')).toBe('Sub');
    expect(currentUnit(swapped, new Set(rosterKeys(swapped.players)), ann)).toBe('Sub');

    const atBracket = pressNextRound(playToQualificationExit(back));
    const saved = applyWaterfallGraphEdit(atBracket, ALL_ROUTED_GRAPHS[37]);
    expect(saved.ok).toBe(true);
  });
});

describe('a 2v2 team with a vacant slot', () => {
  const setup = { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '8' } as const;
  const vacant = (state: TournamentState): TournamentState => ({
    ...state,
    players: (state.players as TournamentTeam[]).map((team) =>
      team.teamId === 't4' ? { ...team, members: [team.members[0], null] } : team,
    ),
  });
  /** What the database keeps: the vacant slot is dropped from the end of the list. */
  const throughDatabase = (state: TournamentState): TournamentState =>
    JSON.parse(
      JSON.stringify(state, (_key, value: unknown) =>
        Array.isArray(value) && value.at(-1) === null ? value.slice(0, -1) : value,
      ),
    ) as TournamentState;

  const atRound2 = () => scoreThenPress(vacant(build(31, setup, true)), 2);

  it('comes back as it left: same id, name, members and vacant slot', () => {
    const removed = removeRosterUnit(atRound2(), 't4');
    const stored = throughDatabase(removed);
    expect(returnRefusal(stored, 't4')).toBeNull();
    const back = comeBack(stored, 't4');
    const team = (back.players as TournamentTeam[]).find((entry) => entry.teamId === 't4');
    expect(team).toEqual({ teamId: 't4', teamName: 'Team 4', members: [{ name: 'a3' }, null] });
    expect(back.returnedUnits).toMatchObject([{ name: 't4', label: 'Team 4', reason: 'removed', round: 1 }]);
    expect(back.withdrawnUnits).toEqual([]);
  });

  it('is refused while a member is an individual reserve, and so is the undo', () => {
    const removed = removeRosterUnit(atRound2(), 't4');
    expect(canUndoRemoval(removed, 't4')).toBe(true);
    const taken = addReserveIndividual(removed, { name: 'a3' });
    expect(taken).not.toBe(removed);
    expect(returnRefusal(taken, 't4')).toEqual({ reason: 'name-in-use', name: 'a3' });
    expect(returnUnit(taken, 't4', {}, testRuntime()).status).toBe('refused');
    expect(canUndoRemoval(taken, 't4')).toBe(false);
    expect(undoRemoval(taken, 't4')).toBe(taken);
  });

  it('is refused while a member plays in another team, or its team name is in use', () => {
    const removed = removeRosterUnit(atRound2(), 't4');
    const memberElsewhere = {
      ...removed,
      players: (removed.players as TournamentTeam[]).map((team) =>
        team.teamId === 't5' ? { ...team, members: [{ name: 'a3' }, team.members[1]] } : team,
      ),
    };
    expect(returnRefusal(memberElsewhere, 't4')).toEqual({ reason: 'name-in-use', name: 'a3' });
    expect(canUndoRemoval(memberElsewhere, 't4')).toBe(false);
    const nameElsewhere = {
      ...removed,
      reserves: [{ teamId: 'x', teamName: 'Team 4', members: [{ name: 'z' }, null] }],
    };
    expect(returnRefusal(nameElsewhere as TournamentState, 't4')).toEqual({
      reason: 'name-in-use',
      name: 'Team 4',
    });
  });

  it('is not stopped by another spelling, or by a player called like the team', () => {
    const removed = removeRosterUnit(atRound2(), 't4');
    const others = {
      ...removed,
      reserveIndividuals: [{ name: 'A3' }, { name: 'Team 4' }],
      reserves: [{ teamId: 'x', teamName: 'a3', members: [{ name: 'z' }, null] }],
    };
    expect(returnRefusal(others, 't4')).toBeNull();
  });

  it('is refused when a swapped-out team was stored without its unit', () => {
    const swapped = swapIndividualTeamWithoutUnit(atRound2());
    expect(returnRefusal(swapped, 't4')).toEqual({ reason: 'unit-unknown' });
  });

  it('comes back after a removal at round 2 even when stored with its slots as an object', () => {
    const removed = removeRosterUnit(atRound2(), 't4');
    const stored = JSON.parse(JSON.stringify(removed)) as TournamentState;
    const entry = stored.withdrawnUnits[0];
    const unit = entry.undo?.unit as TournamentTeam;
    (unit as unknown as { members: unknown }).members = { 0: { name: 'a3' } };
    const back = comeBack(stored, 't4');
    expect((back.players as TournamentTeam[]).find((team) => team.teamId === 't4')?.members).toEqual([
      { name: 'a3' },
      null,
    ]);
  });
});

/** A swap recorded before the unit was kept on the withdrawal. */
function swapIndividualTeamWithoutUnit(state: TournamentState): TournamentState {
  const withdrawn = {
    name: 't4',
    label: 'Team 4',
    members: ['a3'],
    playedAnyMatch: true,
    reason: 'swapped' as const,
    round: 1,
    replacedBy: 't99',
  };
  return {
    ...state,
    players: (state.players as TournamentTeam[]).filter((team) => team.teamId !== 't4'),
    withdrawnUnits: [withdrawn],
  };
}

describe('returning in the last qualifying round', () => {
  it('lets the standings decide: a unit with enough points goes through', () => {
    const atRound3 = playRounds(build(37, { ...FFA_FIVE, qualRoundsOverride: '3' }), 2);
    expect(atRound3.curRound).toBe(2);
    const [{ name: ann }] = computeQualificationStandings(atRound3);
    const back = returned(returnUnit(removeRosterUnit(atRound3, ann), ann, {}, testRuntime()));
    const scored = scoreCurrentRound(back, 0);
    const ranked = computeQualificationStandings(scored).map((entry) => entry.name);
    expect(ranked.indexOf(ann)).toBeLessThan(16);

    const bracket = pressNextRound(scored);
    expect(bracket.curRound).toBe(3);
    expect(placed(bracket, 3)).toContain(ann);
  });
});

describe('refused, and the state stays as it was', () => {
  const left = (state: TournamentState) => {
    const name = seatedAt(state, 1, 0);
    return { removed: removeRosterUnit(state, name), name };
  };

  it('in a group stage whose group has no free match in the rounds left', () => {
    const lastRound = playRounds(build(16, GROUPS_1V1), 2);
    const name = seatedAt(lastRound, 1, 0);
    const removed = removeRosterUnit(lastRound, name);
    expect(returnUnit(removed, name, {}, testRuntime())).toEqual({
      status: 'refused',
      refusal: { reason: 'group-no-rest' },
    });
  });

  it('not in a fixed draw: it comes back like anywhere else', () => {
    const { removed, name } = left(build(37, { ...FFA_FIVE, drawPublication: 'fixed' }));
    expect(returnRefusal(removed, name)).toBeNull();
  });

  it('once the reserve window is closed', () => {
    const { removed, name } = left(build(37, FFA_FIVE));
    expect(returnRefusal({ ...removed, reserveOpen: false }, name)).toEqual({ reason: 'closed' });
  });

  it('for a unit that never left, or is on the roster', () => {
    const start = build(37, FFA_FIVE);
    expect(returnRefusal(start, 'P1')).toEqual({ reason: 'not-left' });
    expect(returnRefusal(start, 'Nobody')).toEqual({ reason: 'not-left' });
  });

  it('with the strict odd-count strategy "None", where one more would leave a unit out of every pairing', () => {
    const start = build(32, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'qual-table',
      qualAdv: '16',
      oddCountStrategy: 'none',
    });
    const twice = removeRosterUnit(removeRosterUnit(start, 'P1'), 'P2');
    expect(returnUnit(twice, 'P1', {}, testRuntime())).toEqual({ status: 'blocked', reason: 'strict-room' });
  });
});

describe('leaving and coming back twice', () => {
  it('keeps two records and one roster entry, and the second removal can be undone', () => {
    const atRound2 = playRounds(build(37, FFA_FIVE), 1);
    const ann = seatedAt(atRound2, 3, 2);
    const first = comeBack(scoreThenPress(removeRosterUnit(atRound2, ann)), ann);
    const atRound4 = scoreThenPress(first);
    expect(placed(atRound4, 3)).toContain(ann);

    const removedAgain = removeRosterUnit(atRound4, ann);
    expect(canUndoRemoval(removedAgain, ann)).toBe(true);
    const second = comeBack(scoreThenPress(removedAgain), ann);

    expect(second.returnedUnits.map((unit) => [unit.name, unit.round, unit.returnedRound])).toEqual([
      [ann, 1, 3],
      [ann, 3, 5],
    ]);
    expect(rosterKeys(second.players).filter((name) => name === ann)).toHaveLength(1);
    expect(second.withdrawnUnits).toEqual([]);
  });
});

describe('before the start', () => {
  it('a swapped-out unit joins the roster again and no record is written', () => {
    const swapped = swapIndividual({ ...build(37, FFA_FIVE), started: false }, 'P7', 'Sub');
    const back = returned(returnUnit(swapped, 'P7', {}, testRuntime()));
    expect(rosterKeys(back.players)).toEqual(expect.arrayContaining(['P7', 'Sub']));
    expect(back.withdrawnUnits).toEqual([]);
    expect(back.returnedUnits).toEqual([]);
    expect(placed(back, 0).sort()).toEqual(rosterKeys(back.players).sort());
  });
});

describe('what a tournament stored earlier does not have', () => {
  it('loads without returnedUnits, and an individual stored without its unit can come back', () => {
    const atRound3 = playRounds(build(37, FFA_FIVE), 2);
    const ann = seatedAt(atRound3, 2, 1);
    const removed = removeRosterUnit(atRound3, ann);
    const { returnedUnits: _none, ...stored } = removed;
    const older = {
      ...stored,
      withdrawnUnits: removed.withdrawnUnits.map(({ undo: _undo, ...entry }) => entry),
    };
    const loaded = normalizeLiveTournamentState(JSON.parse(JSON.stringify(older)), {
      tournamentId: () => 'x',
    });
    expect(loaded.returnedUnits).toEqual([]);
    const back = comeBack(scoreThenPress(loaded), ann);
    expect(rosterKeys(back.players)).toContain(ann);
    expect(back.returnedUnits).toHaveLength(1);
  });
});

describe('the record follows the schedule and the names', () => {
  const backAt4 = () => {
    const atRound3 = playRounds(build(37, FFA_FIVE), 2);
    const ann = seatedAt(atRound3, 2, 1);
    return { ann, state: comeBack(scoreThenPress(removeRosterUnit(atRound3, ann)), ann) };
  };

  it('is renamed with the unit', () => {
    const { ann, state } = backAt4();
    const renamed = renameIndividual(state, ann, 'Anna');
    expect(renamed.returnedUnits).toMatchObject([{ name: 'Anna', label: 'Anna' }]);
  });

  it('is dropped with the schedule and with Clear roster', () => {
    const { state } = backAt4();
    expect(withoutDrawnSchedule(state).returnedUnits).toEqual([]);
    expect(resetRoster(state).returnedUnits).toEqual([]);
  });
});

describe('a bye held before the round it left in', () => {
  it('counts again: the points are back and it is not first in line for another bye', () => {
    const swiss = build(31, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      qualAdv: '16',
      oddCountStrategy: 'bye',
    });
    const [ann] = swiss.byes[0];
    const atRound2 = scoreThenPress(swiss);
    const earned = totalOf(atRound2, ann);
    expect(earned).toBeGreaterThan(0);
    expect(freeWinCounts(atRound2, 1)[ann]).toBe(1);

    const atRound3 = scoreThenPress(removeRosterUnit(atRound2, ann));
    expect(atRound3.byes[0]).not.toContain(ann);
    const back = comeBack(atRound3, ann);

    expect(back.byes[0]).toContain(ann);
    expect(totalOf(back, ann)).toBe(earned);
    expect(freeWinCounts(back, 2)[ann]).toBe(1);
  });
});

describe('a room only partly scored when the unit left', () => {
  it('gives no points to keep', () => {
    const scored = scoreCurrentRound(build(37, FFA_FIVE), 0);
    const { 'r0-rm1-p3': _dropped, ...scores } = scored.scores;
    const ann = seatedAt(scored, 1, 0);
    const removed = removeRosterUnit({ ...scored, scores }, ann);
    expect(removed.withdrawnUnits[0].undo?.inPlay?.points).toBeUndefined();
    const back = comeBack(pressNextRound(removed), ann);
    expect(back.pointsByHand ?? {}).toEqual({});
  });
});

describe('a name that was shared when the unit left', () => {
  it('is not one for "Ann" and "ann": they are two players, and either comes back', () => {
    const start = build(37, FFA_FIVE);
    const both = renameIndividual(renameIndividual(start, 'P1', 'Ann'), 'P2', 'ann');
    const removed = removeRosterUnit(both, 'Ann');
    expect(removed.withdrawnUnits[0].sharedNames).toBeUndefined();
    expect(canUndoRemoval(removed, 'Ann')).toBe(true);
    expect(returnRefusal(removed, 'Ann')).toBeNull();
  });

  it('does the same for a team whose member plays in another team too', () => {
    const start = build(31, { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '8' }, true);
    const shared = {
      ...start,
      players: (start.players as TournamentTeam[]).map((team) =>
        team.teamId === 't5' ? { ...team, members: [{ name: 'a3' }, team.members[1]] } : team,
      ),
    };
    const removed = removeRosterUnit(shared, 't4');
    expect(removed.withdrawnUnits[0].sharedNames).toEqual(['a3']);
    expect(canUndoRemoval(removed, 't4')).toBe(true);
    expect(returnRefusal(removed, 't4')).toBeNull();
  });

  it('records none for a team whose member differs only in capitals from another', () => {
    const start = build(31, { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '8' }, true);
    const players = (start.players as TournamentTeam[]).map((team) =>
      team.teamId === 't5' ? { ...team, members: [{ name: 'A3' }, team.members[1]] } : team,
    );
    const removed = removeRosterUnit({ ...start, players }, 't4');
    expect(removed.withdrawnUnits[0].sharedNames).toBeUndefined();
  });

  it('does not take "ann" registered since for "Ann", but does take "Ann"', () => {
    const start = build(37, FFA_FIVE);
    const renamed = renameIndividual(start, 'P1', 'Ann');
    const swapped = swapIndividual(renamed, 'Ann', 'ann');
    expect(returnRefusal(swapped, 'Ann')).toBeNull();
    expect(unitNameInUse(swapped, 'Ann')).toBeUndefined();
    expect(unitNameInUse(renamed, 'Ann')).toBe('Ann');
  });
});

const GROUPS_1V1 = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'group-stage',
  oddCountStrategy: 'bye',
  groupSize: '4',
} as const;

describe('in a group stage, after the start', () => {
  const groupOf = (state: TournamentState, name: string) =>
    state.groups.findIndex((group) => group.members.includes(name));
  const roundsWith = (state: TournamentState, name: string) =>
    state.rounds.flatMap((round, index) =>
      (round.matches ?? []).some((match) => match.pair.includes(name)) ? [index] : [],
    );

  it('a removed unit comes back to its own group and plays the members its removal had left resting', () => {
    const start = build(16, GROUPS_1V1);
    const name = seatedAt(start, 1, 0);
    const own = groupOf(start, name);
    const removed = removeRosterUnit(start, name);
    expect(roundsWith(removed, name)).toEqual([0]);
    const back = comeBack(removed, name);
    expect(groupOf(back, name)).toBe(own);
    expect(roundsWith(back, name)).toEqual([0, 1, 2]);
    // The same matches as before it left, each round the same pairs (the returner's now listed second).
    const pairs = (state: TournamentState) =>
      state.rounds
        .filter((round) => round.isGroupStage)
        .map((round) => (round.matches ?? []).map((match) => [...match.pair].sort().join('|')).sort());
    expect(pairs(back)).toEqual(pairs(start));
    // 3 scheduled; it left in Round 1 without a score, so it played 2 of them: the match of the round it left in
    // stays published but has no room seat.
    expect(back.assignments[0].some((entry) => entry.name === name)).toBe(false);
    expect(back.missedGroupMatches).toEqual({ [name]: 1 });
    expect(back.returnedUnits.map((unit) => unit.name)).toEqual([name]);
  });

  it('a unit that left in Round 2 gets Round 3 back, and misses the round it left in', () => {
    const start = playRounds(build(16, GROUPS_1V1), 1);
    const name = seatedAt(start, 1, 0);
    const back = comeBack(removeRosterUnit(start, name), name);
    expect(roundsWith(back, name)).toEqual([0, 1, 2]);
    expect(back.missedGroupMatches).toEqual({ [name]: 1 });
  });

  it('a round it left in that has points set by hand counts as played: nothing missed', () => {
    const scored = scoreCurrentRound(build(16, GROUPS_1V1), 0);
    const name = seatedAt(scored, 1, 0);
    const removed = withHand(removeRosterUnit(scored, name), pointsByHandKey(0), name, {
      points: 3,
      reason: KEPT_POINTS_REASON,
    });
    const back = comeBack(removed, name);
    expect(roundsWith(back, name)).toEqual([0, 1, 2]);
    expect(back.missedGroupMatches ?? {}).toEqual({});
  });

  it('a scored room alone keeps no points in a group stage (F4 keeps them in a table or a Swiss): the round counts as missed', () => {
    const scored = scoreCurrentRound(build(16, GROUPS_1V1), 0);
    const name = seatedAt(scored, 1, 0);
    const back = comeBack(removeRosterUnit(scored, name), name);
    expect(pointsByHandOf(back, 0, name)).toBeNull();
    expect(back.missedGroupMatches).toEqual({ [name]: 1 });
  });

  it('is refused when its own group has no free match left, with a reason of its own', () => {
    const lastRound = playRounds(build(16, GROUPS_1V1), 2);
    const name = seatedAt(lastRound, 1, 0);
    const removed = removeRosterUnit(lastRound, name);
    expect(returnRefusal(removed, name)).toEqual({ reason: 'group-no-rest' });
  });

  it('is refused for a unit swapped out: its replacement holds its group seat', () => {
    const start = build(16, GROUPS_1V1);
    const swapped = swapIndividual(start, 'P7', 'Sub');
    expect(returnRefusal(swapped, 'P7')).toEqual({ reason: 'group-replaced' });
    expect(returnUnit(swapped, 'P7', {}, testRuntime())).toEqual({
      status: 'refused',
      refusal: { reason: 'group-replaced' },
    });
  });

  it('is not refused for the group stage as a whole when other groups have a free match', () => {
    const start = build(17, GROUPS_1V1);
    const name = start.groups[1].members[0];
    expect(returnRefusal(removeRosterUnit(start, name), name)).toBeNull();
  });
});

describe('before the start, in a group stage', () => {
  it('a swapped-out unit comes back (only a started draw refuses a newcomer)', () => {
    const start = {
      ...build(37, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage', oddCountStrategy: 'bye' }),
      started: false,
    };
    const swapped = swapIndividual(start, 'P7', 'Sub');
    expect(returnRefusal(swapped, 'P7')).toBeNull();
    expect(returnRefusal({ ...swapped, started: true }, 'P7')).toEqual({ reason: 'group-replaced' });
    expect(rosterKeys(returned(returnUnit(swapped, 'P7', {}, testRuntime())).players)).toContain('P7');
  });
});

describe('its level in the draw', () => {
  const SWISS = {
    gameFormat: 'individual-1v1',
    poolingPhase: 'swiss',
    qualAdv: '16',
    oddCountStrategy: 'bye',
    swissRoundsOverride: '5',
    nonCountingRounds: '0',
  } as const;

  const pointsMap = (state: TournamentState) =>
    new Map(computeQualificationStandings(state).map((entry) => [entry.name, rankingPoints(entry)]));
  const opponentOf = (state: TournamentState, roundIndex: number, name: string) => {
    const room = state.assignments[roundIndex].find((entry) => entry.name === name)?.room;
    return state.assignments[roundIndex].find((entry) => entry.room === room && entry.name !== name)?.name;
  };
  const meetingsBefore = (state: TournamentState, roundIndex: number, name: string) =>
    state.assignments
      .slice(0, roundIndex)
      .map((_, round) => opponentOf(state, round, name))
      .filter((other) => other !== undefined);

  describe.each([31, 37])('Swiss 1v1 at %i', (count) => {
    it('a unit with 2 wins that left and came back is paired in the score group of its points, and meets nobody it met', () => {
      const atRound3 = playRounds(build(count, SWISS), 2);
      const [{ name: ann }] = computeQualificationStandings(atRound3);
      expect(pointsMap(atRound3).get(ann)).toBe(Math.max(...[...pointsMap(atRound3).values()].map(Number)));

      const atRound4 = scoreThenPress(removeRosterUnit(atRound3, ann));
      const back = comeBack(atRound4, ann);
      const standings = pointsMap(scoreCurrentRound(back, 0));
      const next = scoreThenPress(back);

      const opponent = opponentOf(next, 4, ann) as string;
      expect(standings.get(opponent)).toBe(standings.get(ann));
      expect(meetingsBefore(next, 4, ann)).not.toContain(opponent);
    });

    it('one that never played is a joiner: it meets the middle score group', () => {
      const atRound2 = scoreThenPress(removeRosterUnit(build(count, SWISS), 'P1'));
      const back = comeBack(atRound2, 'P1');
      const standings = pointsMap(scoreCurrentRound(back, 0));
      const others = [...standings].filter(([name]) => name !== 'P1').map(([, points]) => points as number);
      const levels = [...new Set(others)].sort((first, second) => second - first);
      const middle = [...others].sort((first, second) => second - first)[Math.floor(others.length / 2)];
      const next = scoreThenPress(back);

      const opponent = opponentOf(next, 2, 'P1') as string;
      const at = levels.indexOf(middle);
      expect([levels[at], levels[at + 1]]).toContain(standings.get(opponent));
    });
  });

  it('a returning unit that played and ranks last takes the bye under the ordinary rule', () => {
    const atRound3 = playRounds(build(31, SWISS), 2);
    const standings = computeQualificationStandings(atRound3);
    const ann = standings.at(-1)?.name as string;
    const atRound4 = scoreThenPress(removeRosterUnit(atRound3, ann));
    const next = scoreThenPress(comeBack(atRound4, ann));
    expect(next.byes[4]).toEqual([ann]);
  });

  describe.each([32, 37])('a warm-up round that counts for nothing, at %i', (count) => {
    const WARM_UP = { ...SWISS, swissRoundsOverride: '6', nonCountingRounds: '1' } as const;

    it('a returning unit that only played the warm-up has no level: a joiner, never given the bye', () => {
      const atRound2 = scoreThenPress(build(count, WARM_UP));
      const ann = seatedAt(atRound2, 2, 0);
      const atRound4 = scoreThenPress(scoreThenPress(removeRosterUnit(atRound2, ann)));
      const joined = added(addWalkUpIndividual(atRound4, 'New', { allowLateJoin: true }));
      const back = comeBack(joined, ann);
      const next = scoreThenPress(back);
      expect(next.byes[4] ?? []).toHaveLength(count % 2 === 0 ? 1 : 0);
      expect(next.byes[4] ?? []).not.toContain(ann);
      expect(next.byes[4] ?? []).not.toContain('New');
    });
  });

  it.each([31, 37])(
    'at %i, a unit that played the warm-up and has 0 points in a counted round keeps its level: it ranks last and takes the bye',
    (count) => {
      const warmUp = { ...SWISS, swissRoundsOverride: '6', nonCountingRounds: '1' } as const;
      const atRound2 = scoreCurrentRound(scoreThenPress(build(count, warmUp)), 0);
      const ann = seatedAt(atRound2, 2, 0);
      const penalised = setPointsByHand(atRound2, 1, ann, { points: 0, reason: 'Penalty' });
      const atRound4 = scoreThenPress(scoreThenPress(removeRosterUnit(penalised, ann)));
      const back = comeBack(atRound4, ann);
      expect(totalOf(back, ann)).toBe(0);
      // A unit that had the warm-up's bye is passed over: the bye goes to the lowest ranked of those with the fewest.
      expect(freeWinCounts(back, 3)[ann] ?? 0).toBe(0);
      expect(scoreThenPress(back).byes[4]).toEqual([ann]);
    },
  );

  it('FFA table at 43: it is an average unit in the draw, and the seed order shown agrees', () => {
    const atRound2 = playRounds(build(43, FFA_FIVE), 1);
    const ann = seatedAt(atRound2, 1, 0);
    const atRound3 = scoreThenPress(atRound2);
    const atRound4 = scoreThenPress(removeRosterUnit(atRound3, ann));
    const joined = added(addWalkUpIndividual(atRound4, 'Late', { allowLateJoin: true }));
    const back = comeBack(joined, ann);

    const names = rosterKeys(back.players).filter((name) => name !== 'Late' && name !== ann);
    const average = Math.floor(Math.max(...back.rounds[3].rooms) / 2);
    const tiers = buildAdvancementTiers(back, 3, [...names, ann, 'Late']);
    const tierOf = (name: string) => tiers.find((tier) => tier.members.some((m) => m.name === name))?.rank;
    expect([tierOf(ann), tierOf('Late')]).toEqual([average, average]);

    const next = scoreThenPress(scoreCurrentRound(back, 0));
    expect(seedOrder(next, 4, ['Late', ann])).toEqual(['Late', ann]);
    expect(seedOrder(next, 4, [ann, 'Late'])).toEqual([ann, 'Late']);
  });
});
