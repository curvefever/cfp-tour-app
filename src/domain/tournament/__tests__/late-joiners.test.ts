import { describe, expect, it } from 'vitest';
import { buildAdvancementTiers, computeQualificationStandings } from '../advancement';
import { rankingPoints, samePoints } from '../standing-compare';
import { generateTournament } from '../generation';
import { lateJoinersOf } from '../late-joiners';
import { swapIndividual, swapTeam } from '../unit-swaps';
import {
  addReserveUnit,
  addWalkUpIndividual,
  addWalkUpTeam,
  missedCountedRounds,
  type ReserveAddResult,
} from '../reserves';
import { removeRosterUnit } from '../unit-removal';
import { distributeRooms } from '../room-distribution';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState, TournamentTeam } from '../types';
import { buildState, scoreCurrentRound, scoreThenPress } from './play-through';
import { buildQualWaterfall } from './qual-waterfall';
import { fixedIdSource, startedState, withoutEntryRound } from './test-fixtures';

type Setup = Parameters<typeof createDefaultSetup>[0];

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
      createTournamentRuntime({ ids: fixedIdSource() }),
    ),
  );
}

function playRounds(state: TournamentState, count: number): TournamentState {
  return Array.from({ length: count }).reduce<TournamentState>((current) => scoreThenPress(current), state);
}

function added(result: ReserveAddResult): TournamentState {
  if (result.status !== 'added') throw new Error(`expected an add, got ${JSON.stringify(result)}`);
  return result.state;
}

/** A walk-up added past the late-join confirm, as the organiser would after accepting it. */
const join = (state: TournamentState, name = 'Late') =>
  added(addWalkUpIndividual(state, name, { allowLateJoin: true }));

const seated = (state: TournamentState, index: number, name: string) =>
  (state.assignments[index] ?? []).filter((entry) => entry.name === name).length;
const seatedCount = (state: TournamentState, index: number) =>
  (state.assignments[index] ?? []).filter((entry) => entry.room !== null).length;
const roomSizeOf = (state: TournamentState) =>
  state.gamemodeConfig.roomSize as { min: number; max: number; ideal: number };

/** The joiner leaves the round in play untouched. */
function expectRoundInPlayUnchanged(before: TournamentState, after: TournamentState) {
  expect(after.assignments).toEqual(before.assignments);
  expect(after.curRound).toBe(before.curRound);
}

const FFA_QUAL = { poolingPhase: 'qual-table', qualAdv: '16' } as const;

describe('a late joiner in a pooling round: FFA qualification table at 37, advance 16', () => {
  it('added at round 1 with no prompt; round 2 is drawn for 38 with the joiner seated once', () => {
    const start = build(37, FFA_QUAL);
    const joined = added(addWalkUpIndividual(start, 'Late'));
    expect(joined.players).toHaveLength(38);
    expectRoundInPlayUnchanged(start, joined);

    const next = scoreThenPress(joined);
    expect(next.curRound).toBe(1);
    expect(seated(next, 1, 'Late')).toBe(1);
    expect(seatedCount(next, 1)).toBe(38);
    expect(next.rounds[1].rooms).toEqual(distributeRooms(38, roomSizeOf(next)));
  });

  it('asks at round 2: 2 missed rounds, and adds once the organiser accepts', () => {
    const atRound2 = scoreThenPress(build(37, FFA_QUAL));
    expect(addWalkUpIndividual(atRound2, 'Late')).toEqual({ status: 'confirm-late-join', missedRounds: 2 });

    const joined = join(atRound2);
    expectRoundInPlayUnchanged(atRound2, joined);
    const next = scoreThenPress(joined);
    expect(seated(next, 2, 'Late')).toBe(1);
    expect(seatedCount(next, 2)).toBe(38);
    expect(next.rounds[2].rooms).toEqual(distributeRooms(38, roomSizeOf(next)));
  });

  it('added in the last qualifying round (3 missed): ranked below everyone with points, cut, bracket unchanged', () => {
    const atRound3 = playRounds(build(37, FFA_QUAL), 2);
    expect(addWalkUpIndividual(atRound3, 'Late')).toEqual({ status: 'confirm-late-join', missedRounds: 3 });

    const joined = join(atRound3);
    expectRoundInPlayUnchanged(atRound3, joined);
    expect(joined.rounds.slice(3)).toEqual(atRound3.rounds.slice(3));

    const next = scoreThenPress(joined);
    expect(next.curRound).toBe(3);
    expect(seated(next, 3, 'Late')).toBe(0);
    expect(seatedCount(next, 3)).toBe(16);
    const ranked = next.qualTable.map((entry) => entry.name);
    expect(ranked).toHaveLength(38);
    expect(ranked.at(-1)).toBe('Late');
  });

  it('counts the rounds missed so far, the one in play included', () => {
    const start = build(37, FFA_QUAL);
    expect(missedCountedRounds(start)).toBe(1);
    expect(missedCountedRounds(scoreThenPress(start))).toBe(2);
  });
});

describe('a late joiner when the first qualifying round does not count (43, advance 16)', () => {
  const setup = { ...FFA_QUAL, nonCountingRounds: '1' } as const;

  it('added at round 2 misses 1 counted round: no prompt', () => {
    const atRound2 = scoreThenPress(build(43, setup));
    expect(missedCountedRounds(atRound2)).toBe(1);
    const joined = added(addWalkUpIndividual(atRound2, 'Late'));
    const next = scoreThenPress(joined);
    expect(seated(next, 2, 'Late')).toBe(1);
    expect(seatedCount(next, 2)).toBe(44);
  });

  it('added at round 3 misses 2 counted rounds: asks', () => {
    const atRound3 = playRounds(build(43, setup), 2);
    expect(addWalkUpIndividual(atRound3, 'Late')).toEqual({ status: 'confirm-late-join', missedRounds: 2 });
  });
});

describe('a late joiner in Swiss, 1v1 with byes', () => {
  const setup = {
    gameFormat: 'individual-1v1',
    poolingPhase: 'swiss',
    qualAdv: '16',
    oddCountStrategy: 'bye',
  } as const;

  it('31 registered: added at round 2, round 3 is 16 rooms with no bye', () => {
    const atRound2 = scoreThenPress(build(31, setup));
    const joined = join(atRound2);
    expectRoundInPlayUnchanged(atRound2, joined);
    const next = scoreThenPress(joined);
    expect(next.rounds[2].rooms).toHaveLength(16);
    expect(next.byes[2] ?? []).toEqual([]);
    expect(seated(next, 2, 'Late')).toBe(1);
    expect(seatedCount(next, 2)).toBe(32);
  });

  it('53 registered: added at round 2, round 3 is 27 rooms with no bye (54 pair evenly)', () => {
    const next = scoreThenPress(join(scoreThenPress(build(53, setup))));
    expect(next.rounds[2].rooms).toHaveLength(27);
    expect(next.byes[2] ?? []).toEqual([]);
    expect(seated(next, 2, 'Late')).toBe(1);
  });

  it('52 registered: the joiner makes 53, so round 3 is 26 rooms and 1 bye, the joiner placed once', () => {
    const next = scoreThenPress(join(scoreThenPress(build(52, setup))));
    expect(next.rounds[2].rooms).toHaveLength(26);
    expect(next.byes[2]).toHaveLength(1);
    expect(seated(next, 2, 'Late')).toBe(1);
  });
});

describe('a late joiner in a waterfall with a Qual source', () => {
  const firstWaterfall = (state: TournamentState) => state.rounds.findIndex((round) => round.isWaterfall);

  function scoreToQualExit(state: TournamentState): TournamentState {
    let current = state;
    while (current.rounds[current.curRound + 1]?.isQual) current = scoreThenPress(current);
    return scoreCurrentRound(current, 0);
  }

  it.each([
    [37, 14],
    [53, 30],
  ])(
    '%i registered: a joiner at qualification round 2 leaves the rounds alone; %i are eliminated at the exit',
    (registered, eliminated) => {
      const start = scoreThenPress(buildQualWaterfall(registered));
      const joined = join(start);
      expectRoundInPlayUnchanged(start, joined);
      expect(joined.rounds.slice(firstWaterfall(start))).toEqual(start.rounds.slice(firstWaterfall(start)));

      const exit = scoreToQualExit(joined);
      expect(seated(exit, exit.curRound, 'Late')).toBe(1);
      const result = advanceTournamentRound(exit);
      expect(result.status).toBe('advanced');
      if (result.status !== 'advanced') return;
      const next = result.state;
      const placed = new Set([
        ...next.assignments[next.curRound].map((entry) => entry.name),
        ...Object.values(next.pendingBracketSeeds).flatMap((seeds) => seeds.map((seed) => seed.name)),
      ]);
      expect(placed.size).toBe(24);
      expect(next.players.length - placed.size).toBe(eliminated);
    },
  );

  it('keeps a graph edited after generation: the joiner does not re-plan the waterfall rounds', () => {
    const start = scoreThenPress(buildQualWaterfall(37));
    const edited = {
      ...start,
      rounds: start.rounds.map((round) =>
        round.isWaterfall ? { ...round, customLabel: `${round.customLabel}-edited` } : round,
      ),
    };
    const joined = join(edited);
    expect(joined.rounds.slice(firstWaterfall(start))).toEqual(edited.rounds.slice(firstWaterfall(start)));
    expect(joined.rounds[firstWaterfall(start)].customLabel).toMatch(/-edited$/);
  });

  it('a Custom bracket stored without a pooling phase still refuses a joiner', () => {
    const graph = `
ROUNDS:
R1 = 2x8
R2 = 8
Final = 6 FINAL

ROUTES:
R1.A: 1-4->R2, 5-8->eliminated
R1.B: 1-4->R2, 5-8->eliminated
R2: 1-6->Final, 7-8->eliminated
`;
    const start = withoutEntryRound(buildQualWaterfall(16, graph, { poolingPhase: 'none' }));
    expect(addWalkUpIndividual(start, 'Late')).toMatchObject({
      status: 'benched',
      reason: 'waterfall-bracket',
    });
  });
});

describe('a late joiner in double elimination, 1v1', () => {
  it('qualification table at 43: added in the last qualifying round after the confirm, bracket rounds unchanged', () => {
    const setup = {
      gameFormat: 'individual-1v1',
      scheduleLogic: 'double-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '16',
      oddCountStrategy: 'bye',
    } as const;
    const atRound3 = playRounds(build(43, setup), 2);
    expect(addWalkUpIndividual(atRound3, 'Late')).toEqual({ status: 'confirm-late-join', missedRounds: 3 });
    const joined = join(atRound3);
    expect(joined.rounds.slice(3)).toEqual(atRound3.rounds.slice(3));
    const next = scoreThenPress(joined);
    expect(seated(next, 3, 'Late')).toBe(0);
  });

  describe('without a pooling phase, 31 players and 2 warm-ups', () => {
    const setup = {
      gameFormat: 'individual-1v1',
      scheduleLogic: 'double-elimination',
      poolingPhase: 'none',
      nonCountingRounds: '2',
      oddCountStrategy: 'bye',
    } as const;

    it('a joiner in warm-up 2 is not seated there; the bracket is rebuilt for 32 and draws them in', () => {
      const atWarmUp2 = scoreThenPress(build(31, setup));
      const joined = added(addWalkUpIndividual(atWarmUp2, 'Late'));
      expectRoundInPlayUnchanged(atWarmUp2, joined);
      expect(joined.rounds.slice(2)).toEqual(build(32, setup).rounds.slice(2));

      const next = scoreThenPress(joined);
      expect(seated(next, 2, 'Late')).toBe(1);
      expect(next.byes[2] ?? []).toEqual([]);
      expect(seatedCount(next, 2)).toBe(32);
    });

    it('a joiner in the first bracket round is seated in it, asking first when every room is full', () => {
      const inBracket = playRounds(build(31, setup), 2);
      expect(addWalkUpIndividual(inBracket, 'Late').status).toBe('confirm-over-cap');
      const joined = added(addWalkUpIndividual(inBracket, 'Late', { allowOverCap: true }));
      expect(seated(joined, inBracket.curRound, 'Late')).toBe(1);
    });
  });
});

describe('a late joiner in a tournament without a pooling phase', () => {
  it('single elimination FFA at 37: seated in the first bracket round, least-full room; closed from the second', () => {
    const setup = { poolingPhase: 'none', nonCountingRounds: '2' } as const;
    const inBracket = playRounds(build(37, setup), 2);
    const joined = added(addWalkUpIndividual(inBracket, 'Late'));
    const entry = joined.assignments[inBracket.curRound].find((seat) => seat.name === 'Late');
    expect(entry?.room).toBe(3);

    const second = scoreThenPress(joined);
    expect(second.reserveOpen).toBe(false);
    expect(addWalkUpIndividual(second, 'Other')).toEqual({ status: 'blocked', reason: 'closed' });
  });

  it('Kings Valley FFA at 53: a joiner in warm-up 2 makes the first Kings Valley round 54 strong', () => {
    const setup = { scheduleLogic: 'kings-valley', poolingPhase: 'none', nonCountingRounds: '2' } as const;
    const joined = added(addWalkUpIndividual(scoreThenPress(build(53, setup)), 'Late'));
    const next = scoreThenPress(joined);
    expect(seated(next, 2, 'Late')).toBe(1);
    expect(seatedCount(next, 2)).toBe(54);
    expect(next.rounds[2].rooms.reduce((sum, size) => sum + size, 0)).toBe(54);
  });
});

describe('a late joiner team in 2v2v2v2, qualification table at 31 teams', () => {
  it('a reserve team added at round 1 joins round 2', () => {
    const start = build(31, { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '8' }, true);
    const reserve: TournamentTeam = {
      teamId: 'late',
      teamName: 'Late Team',
      members: [{ name: 'x1' }, { name: 'x2' }],
    };
    const joined = added(addReserveUnit({ ...start, reserves: [reserve] }, 'late'));
    expect(joined.players).toHaveLength(32);
    expect(joined.reserves).toEqual([]);
    expectRoundInPlayUnchanged(start, joined);

    const next = scoreThenPress(joined, 2);
    expect(seated(next, 1, 'late')).toBe(1);
    expect(seatedCount(next, 1)).toBe(32);
  });
});

describe('swapping a late joiner, who is in no room yet', () => {
  const withdrawnAsSwapped = (state: TournamentState, name: string, replacedBy: string) =>
    state.withdrawnUnits.filter(
      (unit) => unit.name === name && unit.reason === 'swapped' && unit.replacedBy === replacedBy,
    );

  it('individual: the substitute is the late joiner of round 1 and is drawn into round 2', () => {
    const joined = added(addWalkUpIndividual(build(37, FFA_QUAL), 'Late'));
    const swapped = swapIndividual(joined, 'Late', 'Typed');
    expect(swapped).not.toBe(joined);
    expect(lateJoinersOf(swapped, 0)).toEqual(['Typed']);
    expect(withdrawnAsSwapped(swapped, 'Late', 'Typed')).toHaveLength(1);
    expectRoundInPlayUnchanged(joined, swapped);

    const next = scoreThenPress(swapped);
    expect(seated(next, 1, 'Typed')).toBe(1);
    expect(seated(next, 1, 'Late')).toBe(0);
    expect(seatedCount(next, 1)).toBe(38);
  });

  it('team: a reserve team swapped in for the joiner is drawn into round 2', () => {
    const start = build(21, { gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '8' }, true);
    const team = (teamId: string, teamName: string): TournamentTeam => ({
      teamId,
      teamName,
      members: [{ name: `${teamId}a` }, { name: `${teamId}b` }],
    });
    const joined = added(
      addReserveUnit(
        { ...start, reserves: [team('late', 'Late Team'), team('spare', 'Spare Team')] },
        'late',
      ),
    );
    const swapped = swapTeam(joined, 'late', team('spare', 'Spare Team'));
    expect(swapped).not.toBe(joined);
    expect(lateJoinersOf(swapped, 0)).toEqual(['spare']);
    expect(swapped.reserves).toEqual([]);
    expect(withdrawnAsSwapped(swapped, 'late', 'spare')).toHaveLength(1);

    const next = scoreThenPress(swapped, 2);
    expect(seated(next, 1, 'spare')).toBe(1);
    expect(seated(next, 1, 'late')).toBe(0);
    expect(seatedCount(next, 1)).toBe(22);
  });

  it('a unit that is neither seated, pending nor a late joiner (cut at the standings) still can not be swapped', () => {
    const inBracket = playRounds(build(37, FFA_QUAL), 3);
    const seatedNames = new Set(inBracket.assignments[inBracket.curRound].map((entry) => entry.name));
    const cut = (inBracket.players as string[]).find((name) => !seatedNames.has(name)) as string;
    expect(lateJoinersOf(inBracket, inBracket.curRound)).toEqual([]);
    expect(swapIndividual(inBracket, cut, 'Typed')).toBe(inBracket);
  });

  it('a name that is not on the roster at all is not a late joiner either, even in a pooling round', () => {
    const start = build(37, FFA_QUAL);
    expect(swapIndividual(start, 'Nobody', 'Typed')).toBe(start);
  });
});

describe('what stays blocked (a walk-up the draw refuses waits on the bench while a swap can still use it)', () => {
  it('group stage 1v1 at 36, every group of 4 plays every round', () => {
    const start = build(36, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      oddCountStrategy: 'bye',
    });
    expect(addWalkUpIndividual(start, 'Late')).toMatchObject({ status: 'benched', reason: 'group-stage' });
  });

  it('a fixed draw', () => {
    const start = build(37, { ...FFA_QUAL, drawPublication: 'fixed' });
    expect(addWalkUpIndividual(start, 'Late')).toMatchObject({ status: 'benched', reason: 'fixed-draw' });
  });

  it('the strict odd-count strategy "None": 32 players, one more would leave a unit out of every pairing', () => {
    const start = build(32, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'qual-table',
      qualAdv: '16',
      oddCountStrategy: 'none',
    });
    expect(addWalkUpIndividual(start, 'Late')).toEqual({ status: 'blocked', reason: 'strict-room' });
  });
});

describe('a late joiner is seeded as an average unit, and never given a bye, in their first round', () => {
  const tierOf = (state: TournamentState, roundIndex: number, name: string) => {
    const names = (state.players as string[]).slice();
    for (const tier of buildAdvancementTiers(state, roundIndex, names)) {
      const member = tier.members.find((entry) => entry.name === name);
      if (member) return { rank: tier.rank, pct: member.pct, sourceRoom: member.sourceRoom };
    }
    throw new Error(`${name} is in no tier`);
  };
  const joinAndScore = (state: TournamentState, names: string[]) => {
    const joined = names.reduce((current, name) => join(current, name), state);
    return scoreCurrentRound(joined, 0);
  };

  it('lateJoinersOf lists the roster units neither seated nor on a bye, in add order; nobody for a later round', () => {
    const start = build(37, FFA_QUAL);
    const joined = join(join(start, 'Late1'), 'Late2');
    expect(lateJoinersOf(joined, 0)).toEqual(['Late1', 'Late2']);
    expect(lateJoinersOf(scoreThenPress(joined), 0)).toEqual(['Late1', 'Late2']);
    expect(lateJoinersOf(scoreThenPress(joined), 1)).toEqual([]);
  });

  it('FFA qual table at 37 (rooms [8,8,7,7,7]): the joiner is in tier 4 with relative score 1 (an average unit), not tier 0', () => {
    const state = joinAndScore(build(37, FFA_QUAL), ['Late']);
    expect(state.rounds[0].rooms).toEqual([8, 8, 7, 7, 7]);
    expect(tierOf(state, 0, 'Late')).toEqual({ rank: 4, pct: 1, sourceRoom: 0 });
  });

  it.each([
    [43, 1],
    [53, 2],
  ])(
    'at %i registered the %i joiner(s) sit in tier floor(largest room / 2), in add order',
    (registered, joiners) => {
      const names = ['Late1', 'Late2'].slice(0, joiners);
      const state = joinAndScore(build(registered, FFA_QUAL), names);
      const largest = Math.max(...state.rounds[0].rooms);
      const tiers = buildAdvancementTiers(state, 0, state.players as string[]);
      const tier = tiers.find((entry) => entry.rank === Math.floor(largest / 2));
      const inTier = (tier?.members ?? [])
        .filter((member) => member.sourceRoom === 0)
        .map((member) => member.name);
      expect(inTier).toEqual(names);
      for (const name of names) expect(tierOf(state, 0, name).rank).toBe(Math.floor(largest / 2));
    },
  );

  it('FFA qual table at 19 (rooms [7,6,6]): the joiner is in tier 3, the 4th place of the largest room, with relative score 1', () => {
    const state = joinAndScore(build(19, FFA_QUAL), ['Late']);
    expect(state.rounds[0].rooms).toEqual([7, 6, 6]);
    expect(tierOf(state, 0, 'Late')).toEqual({ rank: 3, pct: 1, sourceRoom: 0 });
  });

  describe('head-to-head qualification table at 37, byes', () => {
    const setup = {
      gameFormat: 'individual-1v1',
      poolingPhase: 'qual-table',
      qualAdv: '16',
      oddCountStrategy: 'bye',
    } as const;

    it('a bye unit keeps tier 0 with the largest room size (2) as score; the joiner goes to the losers tier with relative score 1', () => {
      const start = build(37, setup);
      const bye = start.byes[0][0];
      const state = joinAndScore(start, ['Late']);
      expect(tierOf(state, 0, bye)).toEqual({ rank: 0, pct: 2, sourceRoom: 0 });
      expect(tierOf(state, 0, 'Late')).toEqual({ rank: 1, pct: 1, sourceRoom: 0 });
    });

    it('36 registered plus a joiner is 37: the bye goes to a regular unit, never the joiner, even when only the joiner has had none', () => {
      const start = build(36, setup);
      const joined = join(start);
      const everyoneElseHadOne = Object.fromEntries((start.players as string[]).map((name) => [name, 1]));
      const withCounts = { ...joined, poolingByeCounts: everyoneElseHadOne };
      const next = scoreThenPress(withCounts);
      expect(next.byes[1]).toHaveLength(1);
      expect(next.byes[1]).not.toContain('Late');
      expect(seated(next, 1, 'Late')).toBe(1);
    });
  });

  describe('Swiss 1v1', () => {
    const setup = {
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      qualAdv: '16',
      oddCountStrategy: 'bye',
    } as const;

    /** The units that are not joiners in standings order, split into score groups (units on equal points), best first. */
    const groupsWithout = (state: TournamentState, joiners: string[]) => {
      const groups: Array<{ points: number | null; names: string[] }> = [];
      for (const entry of computeQualificationStandings(state)) {
        if (joiners.includes(entry.name)) continue;
        const last = groups.at(-1);
        if (last && samePoints(last.points, rankingPoints(entry))) last.names.push(entry.name);
        else groups.push({ points: rankingPoints(entry), names: [entry.name] });
      }
      return groups.map((group) => group.names);
    };
    const opponentOf = (state: TournamentState, roundIndex: number, name: string) => {
      const room = state.assignments[roundIndex].find((entry) => entry.name === name)?.room;
      return state.assignments[roundIndex].find((entry) => entry.room === room && entry.name !== name)?.name;
    };

    it('31 registered: the joiner is placed in the score group holding the middle rank, and there is no bye', () => {
      const joined = join(scoreThenPress(build(31, setup)));
      const [, middle, lowest] = groupsWithout(scoreCurrentRound(joined, 0), ['Late']);
      const next = scoreThenPress(joined);
      expect(next.byes[2] ?? []).toEqual([]);
      // Groups of 8, 16 and 7: the middle rank is in the second. The joiner ends it (17, odd), so as its lowest unit it
      // floats down to open the third group: [Late, 7 units], top half against bottom half, so they meet the 4th.
      expect([middle.length, lowest.length]).toEqual([16, 7]);
      expect(opponentOf(next, 2, 'Late')).toBe(lowest[3]);
    });

    it('30 registered and two joiners: they end the score group holding the middle rank, in add order', () => {
      const joined = join(join(scoreThenPress(build(30, setup)), 'Late1'), 'Late2');
      const [, middle] = groupsWithout(scoreCurrentRound(joined, 0), ['Late1', 'Late2']);
      const next = scoreThenPress(joined);
      expect(next.byes[2] ?? []).toEqual([]);
      // Groups of 8, 14 and 8: the middle rank is in the second, which the joiners end (16). Both meet units of that
      // group, in the bottom half of it paired against the top half (a pair that met in round 1 is traded away).
      expect(middle).toHaveLength(14);
      const opponents = [opponentOf(next, 2, 'Late1'), opponentOf(next, 2, 'Late2')];
      expect(opponents.every((name) => middle.slice(0, 8).includes(name as string))).toBe(true);
      expect(new Set(opponents).size).toBe(2);
    });

    it('30 registered plus a joiner is 31: the bye goes to a regular unit', () => {
      const next = scoreThenPress(join(scoreThenPress(build(30, setup))));
      expect(next.byes[2]).toHaveLength(1);
      expect(next.byes[2]).not.toContain('Late');
      expect(seated(next, 2, 'Late')).toBe(1);
    });

    it('30 registered, everyone else already had a bye: the old rule (fewest byes) would pick the joiner, the bye still goes to a regular unit', () => {
      const atRound2 = scoreThenPress(build(30, setup));
      const joined = join(atRound2);
      const everyoneElseHadOne = Object.fromEntries((atRound2.players as string[]).map((name) => [name, 1]));
      const next = scoreThenPress({ ...joined, poolingByeCounts: everyoneElseHadOne });
      expect(next.byes[2]).toHaveLength(1);
      expect(next.byes[2]).not.toContain('Late');
      expect(next.poolingByeCounts.Late ?? 0).toBe(0);
    });
  });

  it('warm-ups into the first bracket round (single elimination FFA, 31): a joiner in warm-up 2 is in the middle tier', () => {
    const setup = { poolingPhase: 'none', nonCountingRounds: '2' } as const;
    const atWarmUp2 = scoreThenPress(build(31, setup));
    const state = joinAndScore(atWarmUp2, ['Late']);
    const largest = Math.max(...state.rounds[1].rooms);
    expect(tierOf(state, 1, 'Late').rank).toBe(Math.floor(largest / 2));
    expect(tierOf(state, 1, 'Late').sourceRoom).toBe(0);
    const next = scoreThenPress(join(atWarmUp2));
    expect(seated(next, 2, 'Late')).toBe(1);
  });

  it("from the joiner's second round on, their own result seeds them: their real room place", () => {
    const joined = scoreThenPress(join(build(37, FFA_QUAL)));
    const scored = scoreCurrentRound(joined, 0);
    const entries = scored.assignments[1];
    const room = entries.find((entry) => entry.name === 'Late')?.room as number;
    const place = entries.filter((entry) => entry.room === room).findIndex((entry) => entry.name === 'Late');
    expect(tierOf(scored, 1, 'Late')).toMatchObject({ rank: place, sourceRoom: room });
  });
});

describe('a waterfall refits its pooling rounds to the roster at once, a join or a removal', () => {
  const sizes = (state: TournamentState, index: number) => state.rounds[index].rooms;
  const firstWaterfall = (state: TournamentState) => state.rounds.findIndex((round) => round.isWaterfall);
  const lastQual = (state: TournamentState) => state.rounds.filter((round) => round.isQual).at(-1);
  const roomSize = (state: TournamentState) =>
    state.gamemodeConfig.roomSize as { min: number; max: number; ideal: number };

  it.each([
    [37, 38, 36],
    [53, 54, 52],
  ])(
    'Qual source at %i: a join at round 1 fits rounds 2 and 3 for %i, a removal for %i',
    (registered, joinedCount, removedCount) => {
      const start = buildQualWaterfall(registered);
      const bracket = start.rounds.slice(firstWaterfall(start));
      const routes = lastQual(start)?.standingsRoutes;

      const joined = join(start);
      expect(sizes(joined, 1)).toEqual(distributeRooms(joinedCount, roomSize(start)));
      expect(sizes(joined, 2)).toEqual(distributeRooms(joinedCount, roomSize(start)));
      expect(joined.rounds[1].players).toBe(joinedCount);
      expect(joined.rounds.slice(firstWaterfall(start))).toEqual(bracket);
      expect(lastQual(joined)?.standingsRoutes).toEqual(routes);
      expect(sizes(joined, 0)).toEqual(sizes(start, 0));

      const removed = removeRosterUnit(start, 'P1');
      expect(sizes(removed, 1)).toEqual(distributeRooms(removedCount, roomSize(start)));
      expect(sizes(removed, 2)).toEqual(distributeRooms(removedCount, roomSize(start)));
      expect(removed.rounds.slice(firstWaterfall(start))).toEqual(bracket);
      expect(lastQual(removed)?.standingsRoutes).toEqual(routes);
    },
  );

  it('the refit rounds are the shape the next draw uses: Next Round seats the joiner in a room of the refit round', () => {
    const next = scoreThenPress(join(buildQualWaterfall(37)));
    expect(next.rounds[1].rooms).toEqual(distributeRooms(38, roomSize(next)));
    expect(seated(next, 1, 'Late')).toBe(1);
  });

  it('a non-waterfall tournament (FFA qual table at 43) is rebuilt for 44, as before', () => {
    const joined = join(build(43, FFA_QUAL));
    expect(sizes(joined, 1)).toEqual(distributeRooms(44, roomSize(joined)));
    expect(sizes(joined, 2)).toEqual(distributeRooms(44, roomSize(joined)));
  });
});

describe('the reserve bench: a walk-up the draw refuses stays in the reserves for a swap', () => {
  const GROUPS_4V4 = {
    gameFormat: 'team-4v4',
    poolingPhase: 'group-stage',
    groupSize: '4',
    qualifiersPerGroup: '2',
    oddCountStrategy: 'bye',
    scheduleLogic: 'single-elimination',
  } as const;
  const groups1v1 = () =>
    build(12, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage', oddCountStrategy: 'bye' });
  const walkUpTeam: TournamentTeam = {
    teamId: 'walkup',
    teamName: 'Late Team',
    members: [{ name: 'Kim' }, { name: 'Lee' }, { name: 'Max' }, { name: 'Ola' }],
  };

  function groups4v4(): TournamentState {
    const state = buildState({ label: 'bench', count: 12, teams: true, setup: GROUPS_4V4 });
    if (!state) throw new Error('generation failed');
    return state;
  }

  const benched = (result: ReserveAddResult): TournamentState => {
    if (result.status !== 'benched') throw new Error(`expected the bench, got ${JSON.stringify(result)}`);
    return result.state;
  };

  it('12 teams 4v4 in a group stage, round 2 in play: the walk-up team is benched, then ⇄ Swap brings it in', () => {
    const round2 = scoreThenPress(groups4v4(), 4);
    expect(round2.curRound).toBe(1);
    const state = benched(addWalkUpTeam(round2, walkUpTeam));
    expect(state.reserves).toEqual([walkUpTeam]);
    expect(state.players).toEqual(round2.players);
    expect(state.assignments).toEqual(round2.assignments);
    const absent = (state.players as TournamentTeam[])[0].teamId;
    const swapped = swapTeam(state, absent, walkUpTeam);
    expect(swapped).not.toBe(state);
    expect((swapped.players as TournamentTeam[]).map((team) => team.teamId)).toContain('walkup');
    expect(swapped.reserves).toEqual([]);
  });

  it('12 players 1v1 in a group stage, round 2 in play: the walk-up is benched, then swapped in', () => {
    const round2 = scoreThenPress(groups1v1());
    const state = benched(addWalkUpIndividual(round2, 'Late'));
    expect(state.reserves).toEqual(['Late']);
    expect(state.players).toEqual(round2.players);
    const swapped = swapIndividual(state, 'P1', 'Late');
    expect(swapped.players).toContain('Late');
    expect(swapped.reserves).toEqual([]);
  });

  it('a fixed draw benches the walk-up too', () => {
    const result = addWalkUpIndividual(build(37, { ...FFA_QUAL, drawPublication: 'fixed' }), 'Late');
    expect(benched(result).reserves).toEqual(['Late']);
  });

  it('after the first elimination the window is closed: still refused as closed', () => {
    let state = groups4v4();
    for (let guard = 0; state.reserveOpen && guard < 40; guard += 1) state = scoreThenPress(state, 4);
    expect(state.reserveOpen).toBe(false);
    expect(addWalkUpTeam(state, walkUpTeam)).toEqual({ status: 'blocked', reason: 'closed' });
  });

  it('a duplicate name is still refused, not benched', () => {
    const round2 = scoreThenPress(groups1v1());
    expect(addWalkUpIndividual(round2, 'P1')).toEqual({ status: 'blocked', reason: 'duplicate-name' });
  });

  it("a bench entry's own add button keeps the refusal", () => {
    const state = benched(addWalkUpIndividual(scoreThenPress(groups1v1()), 'Late'));
    expect(addReserveUnit(state, 'Late')).toEqual({ status: 'blocked', reason: 'group-stage' });
  });
});
