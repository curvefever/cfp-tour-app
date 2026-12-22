import { describe, expect, it } from 'vitest';
import { advanceTournamentRound } from '../transitions';
import { raceDoubleEliminationBracketPhase } from '../double-elimination';
import { sharedFinalDoubleEliminationBracketPhase } from '../double-elimination-shared-final';
import { generateTournament } from '../generation';
import { swapIndividual } from '../unit-swaps';
import { removeRosterUnit } from '../unit-removal';
import { snakeSeed } from '../seeding';
import { tieredBracketSeed, tieredSeed } from '../wave-draw';
import { roomPairKey } from '../room-history';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { waterfallBracketPhase } from '../waterfall-bracket';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { buildAssignments, buildRound, generatedState, sequenceRandom } from './test-fixtures';
import type {
  MaterializedGamemodeConfig,
  RoundAssignment,
  RoomSize,
  TournamentRound,
  TournamentState,
} from '../types';

describe('advanceTournamentRound — missing roomSize backstop', () => {
  it('returns blocked/"missing-room-size" (not a throw) for a bracket round with no gamemodeConfig.roomSize', () => {
    const state = createDefaultTournamentState({
      rounds: [
        buildRound({ roundNum: 1, bracket: 'winners', rooms: [2], players: 2, advPerRoom: 1 }),
        buildRound({ roundNum: 2, rooms: [2], players: 2 }),
      ],
      assignments: [[{ name: 'P1', room: 1, isLucky: false }]],
      gamemodeConfig: {},
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.reason).toBe('missing-room-size');
  });

  it('returns blocked/"missing-room-size" (not a throw) when advancing into a Swiss round with no gamemodeConfig.roomSize', () => {
    const state = createDefaultTournamentState({
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [2], players: 2, advTotal: 2 }),
        buildRound({ roundNum: 2, isSwiss: true, rooms: [2], players: 2 }),
      ],
      assignments: [[{ name: 'P1', room: 1, isLucky: false }]],
      gamemodeConfig: {},
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.reason).toBe('missing-room-size');
  });

  it('returns blocked/"missing-room-size" (not a throw) for an ordinary round with no gamemodeConfig.roomSize', () => {
    const state = createDefaultTournamentState({
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [2], players: 2, advTotal: 2 }),
        buildRound({ roundNum: 2, rooms: [2], players: 2 }),
      ],
      assignments: [[{ name: 'P1', room: 1, isLucky: false }]],
      gamemodeConfig: {},
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.reason).toBe('missing-room-size');
  });
});

describe('advanceTournamentRound — noop/blocked guards', () => {
  it('returns noop/"last-round" when there is no next round', () => {
    const state = createDefaultTournamentState({
      rounds: [buildRound({ roundNum: 1, rooms: [2], players: 2, isFinal: true })],
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('noop');
    expect(result.status === 'noop' && result.reason).toBe('last-round');
  });

  it('returns blocked/"pending-ties" when an unresolved tie exists, without advancing', () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({ roundNum: 1, rooms: [4], advPerRoom: 2, luckyCount: 0, players: 4 }),
        buildRound({ roundNum: 2, rooms: [2], players: 2 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 100, 'r0-rm1-p1': 100, 'r0-rm1-p2': 50, 'r0-rm1-p3': 10 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.reason).toBe('pending-ties');
    expect(state.curRound).toBe(0); // input untouched
  });

  it('advances once the tie is resolved', () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({ roundNum: 1, rooms: [4], advPerRoom: 2, luckyCount: 0, players: 4 }),
        buildRound({ roundNum: 2, rooms: [2], players: 2 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 100, 'r0-rm1-p1': 100, 'r0-rm1-p2': 50, 'r0-rm1-p3': 10 },
      tieResolutions: { 'r0-rm1-s100': ['P1'] },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    expect(result.status === 'advanced' && result.state.curRound).toBe(1);
  });
});

describe('advanceTournamentRound — a shared tie in a pooling round', () => {
  const warmUp = (tieResolutions: Record<string, string[]>) =>
    createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({ roundNum: 1, rooms: [4], isNoElim: true, players: 4 }),
        buildRound({ roundNum: 2, rooms: [2], players: 2 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 100, 'r0-rm1-p1': 100, 'r0-rm1-p2': 50, 'r0-rm1-p3': 10 },
      tieResolutions,
      curRound: 0,
    });

  it('blocks on the tie until it is shared, then advances', () => {
    const open = advanceTournamentRound(warmUp({}));
    expect(open.status === 'blocked' && open.reason).toBe('pending-ties');
    const shared = advanceTournamentRound(warmUp({ 'r0-rm1-s100': ['#shared', 'P1', 'P2'] }));
    expect(shared.status).toBe('advanced');
  });
});

describe('advanceTournamentRound — double-elimination routing', () => {
  it('delegates to advanceDoubleElimination for a real generated bracket:"winners" round', () => {
    const rounds = raceDoubleEliminationBracketPhase(4, 1, {
      roomSize: { min: 2, max: 2, ideal: 2 },
      oddCountStrategy: 'bye',
    });
    const wb0 = rounds[0];
    expect(wb0.bracket).toBe('winners');
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds,
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 2, isLucky: false },
          { name: 'P4', room: 2, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 100, 'r0-rm1-p1': 50, 'r0-rm2-p0': 100, 'r0-rm2-p1': 50 },
      byes: rounds.map(() => []),
      luckyLosers: rounds.map(() => []),
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    // P1 and P3 win their rooms; the losers-bracket round is round0.losersTo.
    const losersTargetIndex = wb0.losersTo as number;
    expect(result.state.curRound).toBe(losersTargetIndex);
    expect(result.state.assignments[losersTargetIndex]?.map((a) => a.name).sort()).toEqual(['P2', 'P4']);
    // The winners are staged for the winners-target round, not yet seeded.
    const winnersTargetIndex = wb0.winnersTo as number;
    expect(result.state.pendingBracketSeeds[winnersTargetIndex]?.map((a) => a.name).sort()).toEqual([
      'P1',
      'P3',
    ]);
  });

  it('returns noop/"grand-final" for a bracket:"grand-final" round without touching state', () => {
    const state = createDefaultTournamentState({
      rounds: [
        buildRound({
          roundNum: 1,
          isFinal: true,
          bracket: 'grand-final',
          rooms: [2],
          players: 2,
        }),
        buildRound({ roundNum: 2, rooms: [1], players: 1 }), // dummy, just to pass the "has next round" guard
      ],
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result).toEqual({ status: 'noop', reason: 'grand-final', state });
  });
});

describe('advanceTournamentRound — bye-prepend dedup at a cumulative-standings cutoff', () => {
  it('a bye recipient who already qualifies via standings appears exactly once, not duplicated', () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      cfg: { poolingPhase: 'qual-table', qualAdv: 2 },
      players: ['P1', 'P2', 'P3', 'P4'],
      rounds: [
        buildRound({ roundNum: 1, isQual: true, isNoElim: true, rooms: [4], players: 4 }),
        buildRound({ roundNum: 2, isQual: true, isNoElim: true, rooms: [3], players: 3 }),
        buildRound({ roundNum: 3, isQual: false, rooms: [2], players: 2 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: null, isLucky: false }, // P4's bye in round 1
        ],
      ],
      // Round 0: P4 wins big (rank1), everyone else ranked below.
      // Round 1: P4 sits out; P1 wins the round among the 3 who play.
      // P4's single strong round-0 result alone outranks everyone else's
      // two-round cumulative total, so P4 legitimately qualifies via
      // standings for the round-1 cutoff -- while ALSO being round 1's bye.
      scores: {
        'r0-rm1-p0': 80,
        'r0-rm1-p1': 60,
        'r0-rm1-p2': 40,
        'r0-rm1-p3': 100,
        'r1-rm1-p0': 90,
        'r1-rm1-p1': 70,
        'r1-rm1-p2': 50,
      },
      byes: [[], ['P4'], []],
      curRound: 1,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    const advancedNames = result.state.assignments[2].map((a) => a.name);
    expect(advancedNames.filter((name) => name === 'P4')).toHaveLength(1);
    expect(advancedNames).toHaveLength(2); // qualAdv=2, not 3
  });
});

describe('advanceTournamentRound — next-round seeding dispatch', () => {
  it("dispatches to group-stage seeding (from the next round's own matches/byes) when nextRound.isGroupStage", () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [4], advTotal: 4, players: 4 }),
        buildRound({
          roundNum: 2,
          isGroupStage: true,
          rooms: [2],
          players: 2,
          matches: [{ group: 'A', pair: ['P1', 'P2'] }],
          groupByes: ['P3'],
        }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 300, 'r0-rm1-p1': 200, 'r0-rm1-p2': 100 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    expect(result.state.assignments[1]).toEqual([
      { name: 'P1', room: 1, isLucky: false },
      { name: 'P2', room: 1, isLucky: false },
      { name: 'P3', room: null, isLucky: false },
    ]);
    expect(result.state.byes[1]).toEqual(['P3']);
  });

  it('dispatches to the Swiss pairing when nextRound.isSwiss', () => {
    const players = ['P1', 'P2', 'P3', 'P4'];
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      players,
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [4], advTotal: 4, players: 4 }),
        buildRound({ roundNum: 2, isSwiss: true, pairingTBD: true, rooms: [2, 2], players: 4 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 400, 'r0-rm1-p1': 300, 'r0-rm1-p2': 200, 'r0-rm1-p3': 100 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    // No qual/swiss rounds played yet -> one score group in roster order, top half against bottom half
    // (swiss-pairing.test.ts's group-of-6 case).
    expect(result.state.assignments[1]).toEqual([
      { name: 'P1', room: 1, isLucky: false },
      { name: 'P3', room: 1, isLucky: false },
      { name: 'P2', room: 2, isLucky: false },
      { name: 'P4', room: 2, isLucky: false },
    ]);
  });

  it('dispatches straight to a pre-published fixed schedule when nextRound.fixedRoomAssignments is set, bypassing tieredSeed entirely', () => {
    // A deliberately non-tiered pairing (rank1 x rank4, rank2 x rank3) --
    // tieredSeed's own room-rank tiering would never independently produce
    // this exact split, so an exact match proves the fixed schedule (not
    // tieredSeed) is what actually ran.
    const fixedRound2: RoundAssignment[] = [
      { name: 'P1', room: 1, isLucky: false },
      { name: 'P4', room: 1, isLucky: false },
      { name: 'P2', room: 2, isLucky: false },
      { name: 'P3', room: 2, isLucky: false },
    ];
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 }, drawPublication: 'fixed' },
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [4], advTotal: 4, players: 4 }),
        buildRound({
          roundNum: 2,
          isQual: true,
          rooms: [2, 2],
          players: 4,
          fixedRoomAssignments: fixedRound2,
        }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 1, isLucky: false },
          { name: 'P4', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 400, 'r0-rm1-p1': 300, 'r0-rm1-p2': 200, 'r0-rm1-p3': 100 },
      curRound: 0,
    });
    const roomHistoryBefore = state.roomHistory;
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    expect(result.state.assignments[1]).toEqual(fixedRound2);
    expect(result.state.byes[1]).toEqual([]);
    // roomHistory/poolingByeCounts for this round were already folded in at
    // generation time -- the transition itself must not record them again.
    expect(result.state.roomHistory).toEqual(roomHistoryBefore);
  });

  it('applies avoidSameGroupInFirstBracketRound only when the CURRENT round isGroupStage', () => {
    const buildState = (isGroupStage: boolean) =>
      createDefaultTournamentState({
        gameFormat: 'ffa-individual',
        gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
        cfg: { qualifiersPerGroup: 2 },
        groups: [
          { label: 'A', members: ['P1', 'P2'] },
          { label: 'B', members: ['P3', 'P4'] },
        ],
        rounds: [
          buildRound({
            roundNum: 1,
            isGroupStage,
            // isNoElim so every player advances regardless of which branch
            // (computeGroupStageAdvancement vs. the plain per-room path)
            // computes the advancing list -- keeps both cases comparable.
            isNoElim: true,
            rooms: [2, 2],
            roomGroups: isGroupStage ? ['A', 'B'] : undefined,
            players: 4,
          }),
          buildRound({ roundNum: 2, rooms: [2, 2], players: 4 }),
        ],
        assignments: [
          [
            { name: 'P1', room: 1, isLucky: false },
            { name: 'P2', room: 1, isLucky: false },
            { name: 'P3', room: 2, isLucky: false },
            { name: 'P4', room: 2, isLucky: false },
          ],
        ],
        scores: { 'r0-rm1-p0': 50, 'r0-rm1-p1': 10, 'r0-rm2-p0': 5, 'r0-rm2-p1': 100 },
        curRound: 0,
      });

    const withAvoidance = advanceTournamentRound(buildState(true));
    expect(withAvoidance.status).toBe('advanced');
    if (withAvoidance.status === 'advanced') {
      const byRoom = new Map<number, string[]>();
      for (const a of withAvoidance.state.assignments[1]) {
        byRoom.set(a.room as number, [...(byRoom.get(a.room as number) ?? []), a.name]);
      }
      // The invariant avoidSameGroupInFirstBracketRound guarantees: no room
      // holds two players from the same group -- verified directly against
      // real output rather than a hand-derived exact seed, since the
      // interaction between computeGroupStageAdvancement's tier-interleaving
      // and tieredSeed's own tier-rank/pct ordering is exactly what's under
      // test here. tieredSeed's raw output already places P4 (room2 winner,
      // pct .952) and P1 (room1 winner, pct .833) into different rooms (tier
      // 0 alone, one per room), then P2/P3 (tier 1) likewise -- confirmed
      // directly by running it, this particular case needs no swap at all:
      // room1={P4,P2} (one from each group), room2={P1,P3} (ditto).
      expect(byRoom.get(1)?.sort()).toEqual(['P2', 'P4']);
      expect(byRoom.get(2)?.sort()).toEqual(['P1', 'P3']);
    }

    // Without groupStage on the CURRENT round, avoidSameGroupInFirstBracketRound
    // must never run, even though `state.groups` still has data.
    // buildAdvancementTiers re-derives tiers from state.assignments/scores
    // directly, independent of round.isGroupStage, so tieredSeed's raw
    // output is identical either way: room1={P4,P2}, room2={P1,P3} (same as
    // above), confirmed directly by running it. Redefining the groups
    // (independent of round-0's real room membership -- irrelevant here,
    // since this branch never reaches computeGroupStageAdvancement) as
    // A:{P2,P4}, B:{P1,P3} makes rm1/rm2 each a genuine same-group collision
    // -- if the isGroupStage guard were missing and avoidance ran anyway, a
    // valid swap exists and would change the output. Asserting the raw,
    // unswapped result is therefore a real test of the guard, not just of
    // tieredSeed's own tier ordering.
    const plain = buildState(false);
    plain.groups = [
      { label: 'A', members: ['P2', 'P4'] },
      { label: 'B', members: ['P1', 'P3'] },
    ];
    const withoutAvoidance = advanceTournamentRound(plain);
    expect(withoutAvoidance.status).toBe('advanced');
    if (withoutAvoidance.status === 'advanced') {
      const byRoom = new Map<number, string[]>();
      for (const a of withoutAvoidance.state.assignments[1]) {
        byRoom.set(a.room as number, [...(byRoom.get(a.room as number) ?? []), a.name]);
      }
      expect(byRoom.get(1)?.sort()).toEqual(['P2', 'P4']);
      expect(byRoom.get(2)?.sort()).toEqual(['P1', 'P3']);
    }
  });
});

describe('advanceTournamentRound — Kings Valley dispatch', () => {
  it('advances via the merge + sequential-chunk path, matching kingsValleyComputeAdvancement + sequentialSeed by hand', () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      rounds: [
        buildRound({
          roundNum: 1,
          rooms: [4, 4, 4],
          players: 12,
          isKingsValley: true,
          kvPromoteCounts: [1, 1, 1],
          kvDemoteCounts: [1, 1, 0],
          kvEliminateCount: 2,
        }),
        buildRound({ roundNum: 2, rooms: [5, 5], players: 10, isKingsValley: true }),
      ],
      assignments: [
        [
          { name: 'A', room: 1, isLucky: false },
          { name: 'B', room: 1, isLucky: false },
          { name: 'C', room: 1, isLucky: false },
          { name: 'D', room: 1, isLucky: false },
          { name: 'E', room: 2, isLucky: false },
          { name: 'F', room: 2, isLucky: false },
          { name: 'G', room: 2, isLucky: false },
          { name: 'H', room: 2, isLucky: false },
          { name: 'I', room: 3, isLucky: false },
          { name: 'J', room: 3, isLucky: false },
          { name: 'K', room: 3, isLucky: false },
          { name: 'L', room: 3, isLucky: false },
        ],
      ],
      scores: {
        'r0-rm1-p0': 100,
        'r0-rm1-p1': 90,
        'r0-rm1-p2': 80,
        'r0-rm1-p3': 70,
        'r0-rm2-p0': 100,
        'r0-rm2-p1': 90,
        'r0-rm2-p2': 80,
        'r0-rm2-p3': 70,
        'r0-rm3-p0': 100,
        'r0-rm3-p1': 90,
        'r0-rm3-p2': 80,
        'r0-rm3-p3': 70,
      },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    expect(result.state.curRound).toBe(1);
    // nextRoomOrder = [A,B,C,E,D,F,G,I,H,J] chunked into [5,5].
    expect(result.state.assignments[1]).toEqual([
      { name: 'A', room: 1, isLucky: false },
      { name: 'B', room: 1, isLucky: false },
      { name: 'C', room: 1, isLucky: false },
      { name: 'E', room: 1, isLucky: false },
      { name: 'D', room: 1, isLucky: false },
      { name: 'F', room: 2, isLucky: false },
      { name: 'G', room: 2, isLucky: false },
      { name: 'I', room: 2, isLucky: false },
      { name: 'H', room: 2, isLucky: false },
      { name: 'J', room: 2, isLucky: false },
    ]);
    // K and L (room 3's eliminate band) are absent -- the sole elimination signal.
    const nextNames = result.state.assignments[1].map((entry) => entry.name);
    expect(nextNames).not.toContain('K');
    expect(nextNames).not.toContain('L');
  });

  it('advances a Kings Valley round directly into the Final round via the same dispatch', () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      rounds: [
        buildRound({
          roundNum: 1,
          rooms: [4, 4],
          players: 8,
          isKingsValley: true,
          kvPromoteCounts: [1, 1],
          kvDemoteCounts: [1, 0],
          kvEliminateCount: 2,
        }),
        buildRound({ roundNum: 2, isFinal: true, rooms: [6], players: 6, advPerRoom: 1, advTotal: 1 }),
      ],
      assignments: [
        [
          { name: 'A', room: 1, isLucky: false },
          { name: 'B', room: 1, isLucky: false },
          { name: 'C', room: 1, isLucky: false },
          { name: 'D', room: 1, isLucky: false },
          { name: 'E', room: 2, isLucky: false },
          { name: 'F', room: 2, isLucky: false },
          { name: 'G', room: 2, isLucky: false },
          { name: 'H', room: 2, isLucky: false },
        ],
      ],
      scores: {
        'r0-rm1-p0': 100,
        'r0-rm1-p1': 90,
        'r0-rm1-p2': 80,
        'r0-rm1-p3': 70,
        'r0-rm2-p0': 100,
        'r0-rm2-p1': 90,
        'r0-rm2-p2': 80,
        'r0-rm2-p3': 70,
      },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    expect(result.state.assignments[1].map((entry) => entry.name)).toEqual(['A', 'B', 'C', 'E', 'D', 'F']);
    expect(result.state.assignments[1].every((entry) => entry.room === 1)).toBe(true);
  });

  it('blocks with "malformed-final" instead of silently seeding a real survivor count below 2 into a degenerate Final', () => {
    // A single-room KV round whose own eliminate band leaves only 1 real
    // survivor (A promotes, B is cut) -- fitKingsValleyTail must catch this
    // before re-planning a tail whose Final would have fewer than 2 players,
    // the same way the ordinary/double-elimination paths already do.
    const state = createDefaultTournamentState({
      gameFormat: 'individual-1v1',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 }, finalsGames: 1 },
      rounds: [
        buildRound({ roundNum: 1, rooms: [2], players: 2, isKingsValley: true }),
        buildRound({ roundNum: 2, rooms: [2], players: 2, isKingsValley: true }), // stale plan; the real cut differs
      ],
      assignments: [
        [
          { name: 'A', room: 1, isLucky: false },
          { name: 'B', room: 1, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 100, 'r0-rm1-p1': 50 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('blocked');
    expect(result.status === 'blocked' && result.reason).toBe('malformed-final');
    if (result.status === 'blocked') {
      expect(result.message).toContain('at least 2');
    }
  });
});

describe('advanceTournamentRound — tieredSeed reduces round-to-round staleness vs. plain snakeSeed', () => {
  // Note on the metric: "overlap" here means shared ROOMMATE PAIRS across
  // rounds (did these two specific people share a room again), not "did this
  // player keep the same room NUMBER" -- room numbers carry no identity
  // across rounds (confirmed directly: a player keeping the same room
  // NUMBER while gaining entirely new roommates is a success, not staleness)
  // -- pair co-occurrence is the metric the whole feature (and roomHistory
  // itself) is actually built around.
  const staticScore = (name: string) => 100 - Number(name.slice(1));

  function scoresForRooms(roundIndex: number, rooms: string[][]): Record<string, number> {
    const scores: Record<string, number> = {};
    rooms.forEach((names, roomZeroBased) => {
      names.forEach((name, position) => {
        scores[`r${roundIndex}-rm${roomZeroBased + 1}-p${position}`] = staticScore(name);
      });
    });
    return scores;
  }

  function assignmentsFromRooms(rooms: string[][]): RoundAssignment[] {
    return rooms.flatMap((names, roomZeroBased) =>
      names.map((name) => ({ name, room: roomZeroBased + 1, isLucky: false })),
    );
  }

  function roomsFromAssignments(assignments: RoundAssignment[]): string[][] {
    const byRoom = new Map<number, string[]>();
    for (const entry of assignments) {
      if (entry.room === null) continue;
      byRoom.set(entry.room, [...(byRoom.get(entry.room) ?? []), entry.name]);
    }
    return [...byRoom.entries()].sort(([a], [b]) => a - b).map(([, names]) => names);
  }

  /** Plain baseline: room-major/rank-minor (each room's members sorted by
   * static score desc, concatenated room by room) through unmodified
   * snakeSeed -- exactly what the generic path did before this feature. */
  function baselineNextRooms(currentRooms: string[][], roomCount: number): string[][] {
    const advancing = currentRooms.flatMap((names) =>
      [...names].sort((a, b) => staticScore(b) - staticScore(a)),
    );
    return roomsFromAssignments(snakeSeed(advancing, roomCount));
  }

  function pairsIn(rooms: string[][]): Set<string> {
    const pairs = new Set<string>();
    for (const names of rooms) {
      for (let i = 0; i < names.length; i += 1) {
        for (let j = i + 1; j < names.length; j += 1) {
          pairs.add(names[i] < names[j] ? `${names[i]}|${names[j]}` : `${names[j]}|${names[i]}`);
        }
      }
    }
    return pairs;
  }

  /** Total repeat pairs across a full trajectory of rounds (each round's
   * pairs checked against everything accumulated from every earlier round),
   * mirroring roomHistory's own full-history (not just-last-round) scope. */
  function cumulativeRepeats(trajectory: string[][][]): number {
    const seen = new Set<string>();
    let repeats = 0;
    for (const rooms of trajectory) {
      for (const pair of pairsIn(rooms)) {
        if (seen.has(pair)) repeats += 1;
        seen.add(pair);
      }
    }
    return repeats;
  }

  // Three distinct starting layouts for 16 players / 4 rooms of 4 -- "several
  // initial random seedings", hand-constructed (not sorted, not
  // deliberately balanced) so the comparison isn't tuned to one lucky case.
  const seedLayouts: string[][][] = [
    [
      ['P1', 'P6', 'P11', 'P16'],
      ['P2', 'P5', 'P12', 'P15'],
      ['P3', 'P8', 'P9', 'P14'],
      ['P4', 'P7', 'P10', 'P13'],
    ],
    [
      ['P16', 'P2', 'P9', 'P7'],
      ['P1', 'P13', 'P4', 'P10'],
      ['P15', 'P6', 'P3', 'P12'],
      ['P8', 'P14', 'P5', 'P11'],
    ],
    [
      ['P5', 'P12', 'P1', 'P8'],
      ['P16', 'P4', 'P9', 'P13'],
      ['P2', 'P11', 'P6', 'P15'],
      ['P14', 'P3', 'P10', 'P7'],
    ],
  ];

  it('across several distinct starting layouts, chaining real advances accumulates strictly fewer total repeat-pairs than a plain-snakeSeed baseline chained the same way', () => {
    const roundCount = 5; // 5 isNoElim rounds -> 4 real reseed transitions each
    let totalReal = 0;
    let totalBaseline = 0;

    for (const layout of seedLayouts) {
      // --- Real trajectory: driven entirely through advanceTournamentRound. ---
      let state = createDefaultTournamentState({
        gameFormat: 'ffa-individual',
        gamemodeConfig: { roomSize: { min: 4, max: 4, ideal: 4 } },
        players: layout.flat(),
        rounds: Array.from({ length: roundCount }, (_, index) =>
          buildRound({ roundNum: index + 1, isNoElim: true, rooms: [4, 4, 4, 4], players: 16 }),
        ),
        assignments: [assignmentsFromRooms(layout)],
        scores: scoresForRooms(0, layout),
        curRound: 0,
      });
      const realTrajectory: string[][][] = [layout];
      for (let roundIndex = 0; roundIndex < roundCount - 1; roundIndex += 1) {
        const advance = advanceTournamentRound(state);
        expect(advance.status).toBe('advanced');
        if (advance.status !== 'advanced') break;
        state = advance.state;
        const rooms = roomsFromAssignments(state.assignments[roundIndex + 1]);
        realTrajectory.push(rooms);
        state = { ...state, scores: { ...state.scores, ...scoresForRooms(roundIndex + 1, rooms) } };
      }

      // --- Baseline trajectory: plain snakeSeed, chained independently. ---
      const baselineTrajectory: string[][][] = [layout];
      let currentBaselineRooms = layout;
      for (let roundIndex = 0; roundIndex < roundCount - 1; roundIndex += 1) {
        currentBaselineRooms = baselineNextRooms(currentBaselineRooms, 4);
        baselineTrajectory.push(currentBaselineRooms);
      }

      totalReal += cumulativeRepeats(realTrajectory);
      totalBaseline += cumulativeRepeats(baselineTrajectory);
    }

    expect(totalReal).toBeLessThan(totalBaseline);
  });

  it('persists roomHistory across real advances, recording every pair that has actually shared a room', () => {
    const layout = seedLayouts[0];
    let state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 4, max: 4, ideal: 4 } },
      players: layout.flat(),
      rounds: [
        buildRound({ roundNum: 1, isNoElim: true, rooms: [4, 4, 4, 4], players: 16 }),
        buildRound({ roundNum: 2, isNoElim: true, rooms: [4, 4, 4, 4], players: 16 }),
        buildRound({ roundNum: 3, isNoElim: true, rooms: [4, 4, 4, 4], players: 16 }),
      ],
      assignments: [assignmentsFromRooms(layout)],
      scores: scoresForRooms(0, layout),
      curRound: 0,
    });
    expect(state.roomHistory).toEqual({});

    const firstAdvance = advanceTournamentRound(state);
    expect(firstAdvance.status).toBe('advanced');
    if (firstAdvance.status !== 'advanced') return;
    state = firstAdvance.state;
    // recordRoomHistory tags the round being SEEDED INTO (index 1) -- the
    // starting layout (index 0) was never itself seeded by any code here,
    // so it leaves no history of its own.
    const roundIndex1Rooms = roomsFromAssignments(state.assignments[1]);
    const roundIndex1Pairs = pairsIn(roundIndex1Rooms);
    expect(new Set(Object.keys(state.roomHistory))).toEqual(roundIndex1Pairs);
    expect(Object.values(state.roomHistory).every((recordedRoundIndex) => recordedRoundIndex === 1)).toBe(
      true,
    );

    state = { ...state, scores: { ...state.scores, ...scoresForRooms(1, roundIndex1Rooms) } };
    const secondAdvance = advanceTournamentRound(state);
    expect(secondAdvance.status).toBe('advanced');
    if (secondAdvance.status !== 'advanced') return;
    const roundIndex2Pairs = pairsIn(roomsFromAssignments(secondAdvance.state.assignments[2]));
    // Every pair recorded after the first advance is still present (history
    // is cumulative, not just-last-round), plus the second advance's own
    // newly-seeded pairs are now recorded too, tagged with round index 2.
    for (const pair of roundIndex1Pairs) expect(secondAdvance.state.roomHistory[pair]).toBeDefined();
    for (const pair of roundIndex2Pairs) expect(secondAdvance.state.roomHistory[pair]).toBe(2);
  });
});

describe('generateTournament + advanceTournamentRound — qual-table roomHistory continuity', () => {
  function roomsFromAssignments(assignments: RoundAssignment[]): string[][] {
    const byRoom = new Map<number, string[]>();
    for (const entry of assignments) {
      if (entry.room === null) continue;
      byRoom.set(entry.room, [...(byRoom.get(entry.room) ?? []), entry.name]);
    }
    return [...byRoom.entries()].sort(([a], [b]) => a - b).map(([, names]) => names);
  }

  /** Deterministic per-room ranking by seat position, independent of names --
   * seat 0 in each room "wins" that room, seat 1 is the runner-up, etc. --
   * so tier membership (which drives tieredSeed's waves) is fully controlled
   * by the test rather than depending on the random seed's exact output. */
  function scoresForRooms(roundIndex: number, rooms: string[][]): Record<string, number> {
    const scores: Record<string, number> = {};
    rooms.forEach((names, roomZeroBased) => {
      names.forEach((_, position) => {
        scores[`r${roundIndex}-rm${roomZeroBased + 1}-p${position}`] = 100 - position * 10;
      });
    });
    return scores;
  }

  it('does not re-pair a round-0 roommate in round 1, now that round 0 is recorded into roomHistory', () => {
    const state0 = createDefaultTournamentState({
      confirmedCount: 16,
      players: Array.from({ length: 16 }, (_, index) => `P${index + 1}`),
    });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      oddCountStrategy: 'none',
    });
    const runtime = createTournamentRuntime({ random: sequenceRandom([0.12, 0.34, 0.56, 0.78, 0.23]) });
    const generated = generateTournament(state0, form, runtime);
    expect(generated.status).toBe('generated');
    if (generated.status !== 'generated') return;

    // The fix under test: round 0's random assignment must already be
    // recorded into roomHistory at generation time -- before this, it was
    // always empty here, and the very first live qual-table transition ran
    // tieredSeed with no real signal to diversify against.
    expect(Object.keys(generated.state.roomHistory).length).toBeGreaterThan(0);

    const round0Rooms = roomsFromAssignments(generated.state.assignments[0]);
    expect(round0Rooms.length).toBeGreaterThanOrEqual(2);
    const [roomWinner, roomRunnerUp] = round0Rooms[0];

    const stateWithScores = {
      ...generated.state,
      scores: { ...generated.state.scores, ...scoresForRooms(0, round0Rooms) },
    };
    const advanced = advanceTournamentRound(stateWithScores);
    expect(advanced.status).toBe('advanced');
    if (advanced.status !== 'advanced') return;

    const round1RoomOf = new Map<string, number>();
    roomsFromAssignments(advanced.state.assignments[1]).forEach((names, roomZeroBased) => {
      for (const name of names) round1RoomOf.set(name, roomZeroBased);
    });
    // Before the fix, empty roomHistory on this first transition meant every
    // candidate permutation tied on cost, so the deterministic tie-break fell
    // back to the identity permutation -- reproducing round 0's exact room
    // structure (the user-reported symptom). With round 0 now recorded, the
    // room's own winner and runner-up -- who have real, recorded history
    // together -- must land in different round-1 rooms.
    expect(round1RoomOf.get(roomWinner)).not.toBe(round1RoomOf.get(roomRunnerUp));
  });
});

describe('advanceTournamentRound — double-elimination WB/LB routing via tieredBracketSeed', () => {
  function scoresForAssignments(
    roundIndex: number,
    assignments: RoundAssignment[],
    scoreByName: Record<string, number>,
  ): Record<string, number> {
    const scores: Record<string, number> = {};
    const positionByRoom = new Map<number, number>();
    for (const entry of assignments) {
      if (entry.room === null) continue;
      const position = positionByRoom.get(entry.room) ?? 0;
      scores[`r${roundIndex}-rm${entry.room}-p${position}`] = scoreByName[entry.name];
      positionByRoom.set(entry.room, position + 1);
    }
    return scores;
  }

  function groupByRoom(assignments: RoundAssignment[]): string[][] {
    const byRoom = new Map<number, string[]>();
    for (const entry of assignments) {
      if (entry.room === null) continue;
      byRoom.set(entry.room, [...(byRoom.get(entry.room) ?? []), entry.name]);
    }
    return [...byRoom.entries()].sort(([a], [b]) => a - b).map(([, names]) => [...names].sort());
  }

  // Shared WB0 setup for an 8-player race (1v1) double-elimination bracket:
  // 4 head-to-head rooms; P1/P3/P5/P7 win (rank 0), P2/P4/P6/P8 lose (rank 1,
  // with pct 0.333/0.375/0.412/0.444 respectively -- distinct on purpose, so
  // the losers pool has an unambiguous sort order for tiebreaking).
  function buildRound0Assignments(): RoundAssignment[] {
    return [
      { name: 'P1', room: 1, isLucky: false },
      { name: 'P2', room: 1, isLucky: false },
      { name: 'P3', room: 2, isLucky: false },
      { name: 'P4', room: 2, isLucky: false },
      { name: 'P5', room: 3, isLucky: false },
      { name: 'P6', room: 3, isLucky: false },
      { name: 'P7', room: 4, isLucky: false },
      { name: 'P8', room: 4, isLucky: false },
    ];
  }
  const round0Scores: Record<string, number> = {
    'r0-rm1-p0': 100,
    'r0-rm1-p1': 50,
    'r0-rm2-p0': 100,
    'r0-rm2-p1': 60,
    'r0-rm3-p0': 100,
    'r0-rm3-p1': 70,
    'r0-rm4-p0': 100,
    'r0-rm4-p1': 80,
  };

  it('avoids a repeat pairing (engineered via a pre-existing roomHistory entry) in the very first WB0-to-LB0 reseed', () => {
    const rounds = raceDoubleEliminationBracketPhase(8, 1, {
      roomSize: { min: 2, max: 2, ideal: 2 },
      oddCountStrategy: 'bye',
    });
    const state = createDefaultTournamentState({
      gameFormat: 'individual-1v1',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds,
      assignments: [buildRound0Assignments()],
      scores: round0Scores,
      byes: rounds.map(() => []),
      luckyLosers: rounds.map(() => []),
      curRound: 0,
      // P4 and P8 already shared a room -- without this, the natural tiered
      // assignment pairs them together in LB0 (hand-verified: the losers
      // pool sorted by pct desc is P8/P6/P4/P2, and the wave-based search
      // places the first wave [P8,P6] into rooms 1/2 with no history to
      // avoid, then places [P4,P2] with P4 defaulting to room 1 alongside
      // P8 absent any repeat pressure). With this entry present, the search
      // must place P4 away from P8 instead.
      roomHistory: { [roomPairKey('P4', 'P8')]: 0 },
    });

    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;

    const lb0Index = rounds[0].losersTo as number;
    expect(result.state.curRound).toBe(lb0Index);
    const rooms = groupByRoom(result.state.assignments[lb0Index]);
    expect(rooms).toContainEqual(['P2', 'P8']);
    expect(rooms).toContainEqual(['P4', 'P6']);
  });

  it("assembles a multi-source pool (LB0's survivors + WB1's own drops) into one correctly-sized, history-aware reseed", () => {
    const rounds = raceDoubleEliminationBracketPhase(8, 1, {
      roomSize: { min: 2, max: 2, ideal: 2 },
      oddCountStrategy: 'bye',
    });
    let state = createDefaultTournamentState({
      gameFormat: 'individual-1v1',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds,
      assignments: [buildRound0Assignments()],
      scores: round0Scores,
      byes: rounds.map(() => []),
      luckyLosers: rounds.map(() => []),
      curRound: 0,
    });

    const lb0Index = rounds[0].losersTo as number;
    const wb1Index = rounds[0].winnersTo as number;

    // Advance 1: WB0 -> LB0 finalized (P2/P4/P6/P8); WB1's own pool
    // (P1/P3/P5/P7) is staged but not yet finalized.
    const first = advanceTournamentRound(state);
    expect(first.status).toBe('advanced');
    if (first.status !== 'advanced') return;
    state = first.state;
    expect(state.curRound).toBe(lb0Index);

    // Advance 2: LB0 -> WB1 finalized (from the pool WB0 staged); LB0's own
    // winners (P8, P6) are staged toward the absorb round.
    state = {
      ...state,
      scores: {
        ...state.scores,
        ...scoresForAssignments(lb0Index, state.assignments[lb0Index], { P8: 90, P4: 40, P6: 90, P2: 40 }),
      },
    };
    const second = advanceTournamentRound(state);
    expect(second.status).toBe('advanced');
    if (second.status !== 'advanced') return;
    state = second.state;
    expect(state.curRound).toBe(wb1Index);

    // Advance 3: WB1 -> the absorb round finalized, pooling BOTH LB0's
    // already-staged survivors (P8, P6) AND WB1's own just-computed drops
    // (P5, P7) -- the multi-source pool this whole mechanism exists for.
    const absorbIndex = rounds[wb1Index].losersTo as number;
    state = {
      ...state,
      scores: {
        ...state.scores,
        ...scoresForAssignments(wb1Index, state.assignments[wb1Index], { P1: 100, P5: 30, P3: 100, P7: 45 }),
      },
    };
    const third = advanceTournamentRound(state);
    expect(third.status).toBe('advanced');
    if (third.status !== 'advanced') return;
    state = third.state;
    expect(state.curRound).toBe(absorbIndex);

    const absorbAssignments = state.assignments[absorbIndex];
    // The pool is exactly the union of LB0's 2 survivors and WB1's 2
    // losers -- nobody dropped, nobody duplicated.
    expect(new Set(absorbAssignments.map((entry) => entry.name))).toEqual(new Set(['P5', 'P6', 'P7', 'P8']));
    // Room sizes match the round's own declared structure exactly.
    const roomSizes = groupByRoom(absorbAssignments).map((names) => names.length);
    expect(roomSizes.slice().sort()).toEqual(rounds[absorbIndex].rooms.slice().sort());
    // Hand-verified exact assignment: room 1 = {P6, P7}, room 2 = {P8, P5}
    // (the "wave 0" tier-0 pair P6/P8 has no mutual history and no
    // engineered collision to avoid, so it lands via the deterministic
    // first-permutation tiebreak; "wave 1"'s P5/P7 likewise has no repeat
    // pressure against either of them).
    expect(groupByRoom(absorbAssignments)).toEqual([
      ['P6', 'P7'],
      ['P5', 'P8'],
    ]);

    // roomHistory now correctly persists across double-elimination rounds
    // too (previously never recorded at all for this call site) -- every
    // pair seeded at each of the 3 advances above is present, tagged with
    // the round it was actually seeded into.
    expect(state.roomHistory[roomPairKey('P8', 'P4')]).toBe(lb0Index);
    expect(state.roomHistory[roomPairKey('P6', 'P2')]).toBe(lb0Index);
    expect(state.roomHistory[roomPairKey('P1', 'P5')]).toBe(wb1Index);
    expect(state.roomHistory[roomPairKey('P3', 'P7')]).toBe(wb1Index);
  });

  it('respects declared per-room sizes exactly for the shared-final (multi-unit) double-elimination variant too', () => {
    const rounds = sharedFinalDoubleEliminationBracketPhase(9, 1, {
      roomSize: { min: 3, max: 3, ideal: 3 },
      finalSize: 4,
      lbQualifiers: 1,
    });
    const wb0 = rounds[0];
    expect(wb0.bracket).toBe('winners');

    let index = 0;
    const assignments0: RoundAssignment[] = wb0.rooms.flatMap((size, roomZeroBased) =>
      Array.from({ length: size }, () => {
        index += 1;
        return { name: `P${index}`, room: roomZeroBased + 1, isLucky: false };
      }),
    );
    const scores0 = scoresForRoomSizesDescending(0, assignments0);

    const state = createDefaultTournamentState({
      // Individual format on purpose (not team-3v3v3) -- this test only
      // needs a room SIZE bigger than head-to-head to exercise multi-unit
      // tiering; team scoring's own -m{mi} member-key wrapping is an
      // unrelated concern this test doesn't need to engage with.
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 3, max: 3, ideal: 3 } },
      rounds,
      assignments: [assignments0],
      scores: scores0,
      byes: rounds.map(() => []),
      luckyLosers: rounds.map(() => []),
      curRound: 0,
    });

    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;

    const nextIndex = result.state.curRound;
    const nextRound = rounds[nextIndex];
    const actualSizes = groupByRoom(result.state.assignments[nextIndex]).map((names) => names.length);
    expect(actualSizes.slice().sort()).toEqual(nextRound.rooms.slice().sort());
    // roomHistory now records this reseed too (previously never written for
    // double-elimination at all).
    expect(Object.keys(result.state.roomHistory).length).toBeGreaterThan(0);
  });

  /** Descending score within each room by array position -- position 0 always ranks highest. */
  function scoresForRoomSizesDescending(
    roundIndex: number,
    assignments: RoundAssignment[],
  ): Record<string, number> {
    const scores: Record<string, number> = {};
    const positionByRoom = new Map<number, number>();
    for (const entry of assignments) {
      if (entry.room === null) continue;
      const position = positionByRoom.get(entry.room) ?? 0;
      scores[`r${roundIndex}-rm${entry.room}-p${position}`] = 100 - position * 10;
      positionByRoom.set(entry.room, position + 1);
    }
    return scores;
  }
});

describe('advanceTournamentRound — seedingOverride wiring', () => {
  it("reads the source round's own seedingOverride and passes it through to tieredSeed (generic room-based path)", () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({
          roundNum: 1,
          isNoElim: true,
          rooms: [2, 2, 2, 2],
          players: 8,
          advTotal: 8,
          seedingOverride: 'random',
        }),
        buildRound({ roundNum: 2, isNoElim: true, rooms: [2, 2, 2, 2], players: 8, advTotal: 8 }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 2, isLucky: false },
          { name: 'P4', room: 2, isLucky: false },
          { name: 'P5', room: 3, isLucky: false },
          { name: 'P6', room: 3, isLucky: false },
          { name: 'P7', room: 4, isLucky: false },
          { name: 'P8', room: 4, isLucky: false },
        ],
      ],
      scores: {
        'r0-rm1-p0': 100,
        'r0-rm1-p1': 90,
        'r0-rm2-p0': 100,
        'r0-rm2-p1': 90,
        'r0-rm3-p0': 100,
        'r0-rm3-p1': 90,
        'r0-rm4-p0': 100,
        'r0-rm4-p1': 90,
      },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;

    // 'random' mode ignores tier/history data entirely -- it's a pure
    // function of the candidate names + target round index -- so the exact
    // same call reproduces what advanceTournamentRound should have produced,
    // independent of buildAdvancementTiers's own tier/pct tagging.
    const expected = tieredSeed({
      state,
      roundIndex: 0,
      advancing: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'].map((name) => ({ name })),
      seedingOverride: 'random',
    }).seeded;
    const byName = (list: RoundAssignment[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
    expect(byName(result.state.assignments[1])).toEqual(byName(expected));
  });

  it("reads a WB round's own seedingOverride and passes it through to tieredBracketSeed for its WB-to-WB reseed (double-elimination-shared-final)", () => {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 } },
      rounds: [
        buildRound({
          roundNum: 1,
          bracket: 'winners',
          rooms: [2, 2, 2, 2],
          players: 8,
          advPerRoom: 1,
          advTotal: 4,
          winnersTo: 1,
          losersTo: null,
          seedingOverride: 'random',
        }),
        buildRound({
          roundNum: 2,
          bracket: 'winners',
          rooms: [2, 2],
          players: 4,
          advPerRoom: 1,
          advTotal: 2,
          winnersTo: null,
          losersTo: null,
        }),
      ],
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
          { name: 'P3', room: 2, isLucky: false },
          { name: 'P4', room: 2, isLucky: false },
          { name: 'P5', room: 3, isLucky: false },
          { name: 'P6', room: 3, isLucky: false },
          { name: 'P7', room: 4, isLucky: false },
          { name: 'P8', room: 4, isLucky: false },
        ],
      ],
      scores: {
        'r0-rm1-p0': 100,
        'r0-rm1-p1': 90,
        'r0-rm2-p0': 100,
        'r0-rm2-p1': 90,
        'r0-rm3-p0': 100,
        'r0-rm3-p1': 90,
        'r0-rm4-p0': 100,
        'r0-rm4-p1': 90,
      },
      byes: [[], []],
      luckyLosers: [[], []],
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;

    // Same reasoning as the generic-path test above -- 'random' ignores
    // tier/pct/history, so a direct call with just the winners' names
    // reproduces the expected assignment regardless of buildAdvancementTiers.
    const expected = tieredBracketSeed({
      pool: ['P1', 'P3', 'P5', 'P7'].map((name) => ({ name, tierRank: 0, pct: 1, isLucky: false })),
      roomSizes: [2, 2],
      roomHistory: {},
      rounds: state.rounds,
      targetRoundIndex: 1,
      seedingOverride: 'random',
    }).seeded;
    const byName = (list: RoundAssignment[]) => [...list].sort((a, b) => a.name.localeCompare(b.name));
    expect(byName(result.state.assignments[1])).toEqual(byName(expected));
  });

  it("does NOT apply a WB round's seedingOverride to its LB-bound drop -- only its own WB-to-WB continuation", () => {
    // WB0 drops P2/P4/P6/P8 to LB0 and advances P1/P3/P5/P7 to WB1. Only the
    // WB0->WB1 edge should read WB0's seedingOverride; the WB0->LB0 edge
    // must stay on the automatic taper regardless (the organiser-approved
    // scope decision -- see the plan's "DE seeding scope" resolution).
    const rounds = sharedFinalDoubleEliminationBracketPhase(19, 1, {
      roomSize: { min: 6, max: 8, ideal: 8 },
      finalSize: 8,
      lbQualifiers: 2,
    }).map((round, index) => (index === 0 ? { ...round, seedingOverride: 'random' as const } : round));
    const wb0 = rounds[0];
    expect(wb0.losersTo).not.toBeNull(); // sanity: WB0 really does drop into an LB round
    const lb0Index = wb0.losersTo as number;
    expect(rounds[lb0Index].bracket).toBe('losers');

    // The finalize helper only reads seedingOverride from the WB round whose
    // winnersTo === the WB round being finalized -- an LB target round never
    // matches that lookup, so its own reseed is provably untouched by WB0's
    // override. Confirmed structurally rather than by re-running the whole
    // cost calculation: no WB round in `rounds` has winnersTo === lb0Index.
    expect(rounds.some((round) => round.bracket === 'winners' && round.winnersTo === lb0Index)).toBe(false);
  });
});

describe('advanceTournamentRound — waterfall bracket', () => {
  const LOOSE_ROOM_SIZE: RoomSize = { min: 1, max: 10, ideal: 4 };

  // A scaled-down version of the real organiser spreadsheet's own shape:
  // Room 5.A/5.B each skip a rank band straight to SemiA, bypassing 6B/7A
  // entirely; all 4 rooms of "5" converge into 6B; SemiB merges
  // contributions from two different, non-adjacent source rounds (SemiA and
  // 7A) arriving in two different advancement steps.
  const GRAPH_TEXT = `
ROUNDS:
5 = 4x4
6B = 8
7A = 4
SemiA = 2
SemiB = 5
Final = 3 FINAL

ROUTES:
5.A: 1->SemiA, 2-3->6B, 4->eliminated
5.B: 1->SemiA, 2-3->6B, 4->eliminated
5.C: 1-2->6B, 3-4->eliminated
5.D: 1-2->6B, 3-4->eliminated
6B: 1-4->7A, 5-8->eliminated
7A: 1-4->SemiB
SemiA: 1->Final, 2->SemiB
SemiB: 1-2->Final, 3-5->eliminated
`;

  function buildWaterfallRounds(text: string, entrantCount: number, seedTotal: number) {
    const parsed = parseWaterfallGraph(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const validated = validateAndOrderWaterfallGraph(parsed.value, {
      roomSize: LOOSE_ROOM_SIZE,
      entrantCount,
    });
    if (!validated.ok) throw new Error(validated.error);
    // The pre-columns shape: no stored column, so every round is played on its own (the column engine has its own tests).
    return waterfallBracketPhase(seedTotal, 1, { graph: validated.value, finalsGames: 1 }).map((round) => {
      const { waterfallColumn: _column, waterfallColumnSet: _set, ...single } = round;
      return single;
    });
  }

  /** Every subsequent round in this fixture has exactly 1 room -- assigns strictly descending scores by assignment position, so rank order == array order regardless of which names tieredBracketSeed actually placed there. */
  function assignDescendingScores(state: TournamentState, roundIndex: number, count: number): void {
    for (let position = 0; position < count; position += 1) {
      state.scores[`r${roundIndex}-rm1-p${position}`] = 1000 - position;
    }
  }

  it('threads a genuine skip-ahead contribution and a 4-way room convergence through the whole graph, finalizing only roundIndex + 1 at each step', () => {
    const rounds = buildWaterfallRounds(GRAPH_TEXT, 16, 16);
    const indexOf = (label: string) => rounds.findIndex((round) => round.customLabel === label);
    const semiAIndex = indexOf('SemiA');
    const sixBIndex = indexOf('6B');
    const sevenAIndex = indexOf('7A');
    const semiBIndex = indexOf('SemiB');
    const finalIndex = indexOf('Final');

    const names16 = Array.from({ length: 16 }, (_, index) => `P${index + 1}`);
    let state = createDefaultTournamentState({
      players: names16,
      rounds,
      assignments: [buildAssignments(names16, [4, 4, 4, 4])],
      scores: {
        'r0-rm1-p0': 400,
        'r0-rm1-p1': 300,
        'r0-rm1-p2': 200,
        'r0-rm1-p3': 100,
        'r0-rm2-p0': 400,
        'r0-rm2-p1': 300,
        'r0-rm2-p2': 200,
        'r0-rm2-p3': 100,
        'r0-rm3-p0': 400,
        'r0-rm3-p1': 300,
        'r0-rm3-p2': 200,
        'r0-rm3-p3': 100,
        'r0-rm4-p0': 400,
        'r0-rm4-p1': 300,
        'r0-rm4-p2': 200,
        'r0-rm4-p3': 100,
      },
      curRound: 0,
    });

    // The graph's own topological order turns out to be
    // [5, SemiA, 6B, 7A, SemiB, Final] -- SemiA is rank 1's destination in
    // every room of "5", so it has no other dependency and is scheduled as
    // early as the DAG allows (right after "5"), same as the real
    // spreadsheet's own order. That still exercises the property this
    // feature exists for: 6B's pool (an equally single-source, already-
    // complete convergence after step 1) is NOT finalized until curRound
    // actually reaches it one step later -- proving "finalize only
    // roundIndex + 1" rather than "finalize whatever's ready".
    expect(rounds.map((round) => round.customLabel)).toEqual(['5', 'SemiA', '6B', '7A', 'SemiB', 'Final']);

    // Step 1: advance out of "5" (rooms P1-4/P5-8/P9-12/P13-16, rank order ==
    // position order). SemiA is roundIndex + 1, so it's finalized into real
    // room assignments this same step; 6B's pool converges contributions
    // from all 4 rooms but, despite being equally complete, stays merely
    // pending -- not yet finalized.
    let result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    state = result.state;
    expect(state.curRound).toBe(semiAIndex);
    expect(state.assignments[semiAIndex]?.map((a) => a.name).sort()).toEqual(['P1', 'P5']);
    expect((state.pendingBracketSeeds[sixBIndex] ?? []).map((c) => c.name).sort()).toEqual([
      'P10',
      'P13',
      'P14',
      'P2',
      'P3',
      'P6',
      'P7',
      'P9',
    ]);
    expect(state.assignments[sixBIndex]).toBeUndefined();

    // Step 2: advance out of SemiA (rank 1 -> Final, rank 2 -> SemiB).
    // roundIndex + 1 is 6B -- THIS is where its pool, unchanged since step
    // 1, finally gets finalized into real room assignments (the delayed
    // finalize this whole feature exists to support).
    assignDescendingScores(state, semiAIndex, 2);
    result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    state = result.state;
    expect(state.curRound).toBe(sixBIndex);
    expect(state.assignments[sixBIndex]?.map((a) => a.name).sort()).toEqual([
      'P10',
      'P13',
      'P14',
      'P2',
      'P3',
      'P6',
      'P7',
      'P9',
    ]);
    expect(state.assignments[sixBIndex]?.every((a) => a.room === 1)).toBe(true);
    expect(state.pendingBracketSeeds[finalIndex]).toHaveLength(1);
    expect(state.pendingBracketSeeds[semiBIndex]).toHaveLength(1);

    // Step 3: advance out of 6B into 7A (top 4 by score).
    assignDescendingScores(state, sixBIndex, 8);
    result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    state = result.state;
    expect(state.curRound).toBe(sevenAIndex);
    expect(state.assignments[sevenAIndex]).toHaveLength(4);

    // Step 4: advance out of 7A -- everybody routes to SemiB, which already
    // holds 1 (SemiA's rank 2, pushed in step 2). roundIndex + 1 is SemiB
    // itself, now complete at its declared size of 5 -- two contributions
    // from two different, non-adjacent advancement steps correctly merged
    // into one pool.
    assignDescendingScores(state, sevenAIndex, 4);
    result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    state = result.state;
    expect(state.curRound).toBe(semiBIndex);
    expect(state.assignments[semiBIndex]).toHaveLength(5);
    expect(state.pendingBracketSeeds[finalIndex]).toHaveLength(1); // still just SemiA's rank-1 contribution

    // Step 5: advance out of SemiB into the Final -- its own top 2 join the
    // 1 already pending since step 1, completing the Final's declared size.
    assignDescendingScores(state, semiBIndex, 5);
    result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    state = result.state;
    expect(state.curRound).toBe(finalIndex);
    expect(state.assignments[finalIndex]).toHaveLength(3);
    expect(state.rounds[finalIndex].isFinal).toBe(true);
  });

  it('draws the next round short when a withdrawal leaves fewer entrants than the graph declares', () => {
    const rounds = buildWaterfallRounds('ROUNDS:\n5 = 4\nFinal = 4 FINAL\nROUTES:\n5: 1-4->Final', 4, 4);

    // Only 3 real occupants instead of the declared 4 -- simulates a
    // mid-tournament withdrawal: the empty seat is simply not there.
    const state = createDefaultTournamentState({
      players: ['P1', 'P2', 'P3'],
      rounds,
      assignments: [buildAssignments(['P1', 'P2', 'P3'], [4])],
      scores: { 'r0-rm1-p0': 300, 'r0-rm1-p1': 200, 'r0-rm1-p2': 100 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status === 'advanced') {
      expect(result.state.rounds[1]).toMatchObject({ rooms: [3], players: 3, declaredRooms: [4] });
      expect(result.state.assignments[1]).toHaveLength(3);
    }
  });

  it('blocks with "malformed-waterfall-round" when more entrants arrive than the graph declares', () => {
    const rounds = buildWaterfallRounds('ROUNDS:\n5 = 4\nFinal = 4 FINAL\nROUTES:\n5: 1-4->Final', 4, 4);
    const state = createDefaultTournamentState({
      players: ['P1', 'P2', 'P3', 'P4'],
      rounds: [rounds[0], { ...rounds[1], rooms: [3], players: 3 }],
      assignments: [buildAssignments(['P1', 'P2', 'P3', 'P4'], [4])],
      scores: { 'r0-rm1-p0': 400, 'r0-rm1-p1': 300, 'r0-rm1-p2': 200, 'r0-rm1-p3': 100 },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status === 'blocked' && result.reason).toBe('malformed-waterfall-round');
    if (result.status === 'blocked') {
      expect(result.message).toContain('Final');
      expect(result.message).toContain('4 players');
      expect(result.message).toContain('Edit graph');
    }
  });
});

describe('advanceTournamentRound — fixed-draw Swiss after a roster change', () => {
  function fixedSwissState(): TournamentState {
    const players = Array.from({ length: 11 }, (_, index) => `P${index + 1}`);
    return generatedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: 11, players }),
        createDefaultSetup({
          gameFormat: 'individual-1v1',
          poolingPhase: 'swiss',
          qualAdv: '4',
          drawPublication: 'fixed',
        }),
        createTournamentRuntime(),
      ),
    );
  }

  /** Every occupied room of the current round gets distinct scores, first listed unit highest. */
  function scoreCurrentRound(state: TournamentState): TournamentState {
    const scores = { ...state.scores };
    const perRoom = new Map<number, number>();
    for (const entry of state.assignments[state.curRound]) {
      if (entry.room === null) continue;
      const position = perRoom.get(entry.room) ?? 0;
      perRoom.set(entry.room, position + 1);
      scores[`r${state.curRound}-rm${entry.room}-p${position}`] = 100 - position * 10;
    }
    return { ...state, scores };
  }

  function advance(state: TournamentState): TournamentState {
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    return result.state;
  }

  it('a removed unit is not re-seeded into the next round, and its published opponent is on a bye', () => {
    const state = fixedSwissState();
    const round1 = state.rounds[1].fixedRoomAssignments ?? [];
    // The draw is shuffled, so the unit to remove is read from it: one that is paired in Round 2.
    const paired = round1.find((entry) => entry.room !== null)!;
    const removed = paired.name;
    const opponent = round1.find((entry) => entry.room === paired.room && entry.name !== removed)!.name;

    const advanced = advance(removeRosterUnit(scoreCurrentRound(state), removed));

    expect(advanced.curRound).toBe(1);
    const assigned = advanced.assignments[1];
    expect(assigned.some((entry) => entry.name === removed)).toBe(false);
    expect(advanced.byes[1]).toContain(opponent);
    expect(assigned.find((entry) => entry.name === opponent)?.room).toBeNull();
    const roomSizes = new Map<number, number>();
    for (const entry of assigned) {
      if (entry.room !== null) roomSizes.set(entry.room, (roomSizes.get(entry.room) ?? 0) + 1);
    }
    expect([...roomSizes.values()].every((size) => size === 2)).toBe(true);
    expect(assigned).toHaveLength(10);
  });

  it("a swapped-in unit takes the old unit's published seat in the next round", () => {
    let live = advance(scoreCurrentRound(fixedSwissState()));
    const [oldName] = live.assignments[1].filter((entry) => entry.room !== null).map((entry) => entry.name);
    expect(live.rounds[2].fixedRoomAssignments?.some((entry) => entry.name === oldName)).toBe(true);

    live = swapIndividual(live, oldName, 'Newcomer');
    live = advance(scoreCurrentRound(live));

    const names = live.assignments[2].map((entry) => entry.name);
    expect(names).toContain('Newcomer');
    expect(names).not.toContain(oldName);
    expect(live.assignments[2]).toHaveLength(11);
  });
});

describe('advanceTournamentRound — Kings Valley tail re-fit (Stage 2)', () => {
  // individual-1v1/team-3v3 (head-to-head) are gated out of Kings Valley
  // generation as of 2026-09-28 (see "Kings Valley: gate out head-to-head
  // formats" in HANDOFF_LOG.md) -- these tests moved to team-3v3v3 (rooms
  // 2-3, so a removal can still leave a lone room) and FFA, still reachable
  // setups, keeping the same re-fit assertions.
  function teams(count: number) {
    return Array.from({ length: count }, (_, index) => ({
      teamId: `t${index + 1}`,
      teamName: `Team ${index + 1}`,
      members: [{ name: `a${index}` }, { name: `b${index}` }, { name: `c${index}` }],
    }));
  }

  function generateKingsValley(count: number, gameFormat: 'ffa-individual' | 'team-3v3v3'): TournamentState {
    const players =
      gameFormat === 'ffa-individual'
        ? Array.from({ length: count }, (_, index) => `P${index + 1}`)
        : teams(count);
    return generatedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: count, players }),
        createDefaultSetup({ gameFormat, scheduleLogic: 'kings-valley' }),
        createTournamentRuntime(),
      ),
    );
  }

  /**
   * Every occupied room of the current round gets distinct scores, first
   * listed unit highest. A team format reads per-member `-m{index}` keys
   * (getUnitScoreForGame, scoring.ts), not the plain individual key.
   */
  function scoreCurrentRound(state: TournamentState): TournamentState {
    const scores = { ...state.scores };
    const perRoom = new Map<number, number>();
    const teamFormat = state.gameFormat.startsWith('team');
    for (const entry of state.assignments[state.curRound]) {
      if (entry.room === null) continue;
      const position = perRoom.get(entry.room) ?? 0;
      perRoom.set(entry.room, position + 1);
      const value = 100 - position * 10;
      if (teamFormat) {
        for (let member = 0; member < 3; member += 1) {
          scores[`r${state.curRound}-rm${entry.room}-p${position}-m${member}`] = value;
        }
      } else {
        scores[`r${state.curRound}-rm${entry.room}-p${position}`] = value;
      }
    }
    return { ...state, scores };
  }

  function advance(state: TournamentState): TournamentState {
    const result = advanceTournamentRound(scoreCurrentRound(state));
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') throw new Error('not advanced');
    return result.state;
  }

  /** Every round's real (room-seated, excluding byes) count matches its declared rooms exactly, and nobody is seated twice. */
  function expectCurrentRoundIsWellFormed(state: TournamentState) {
    const names = state.assignments[state.curRound]
      .filter((entry) => entry.room !== null)
      .map((entry) => entry.name);
    expect(new Set(names).size).toBe(names.length);
    const seatsDeclared = state.rounds[state.curRound].rooms.reduce((total, size) => total + size, 0);
    expect(names.length).toBe(seatsDeclared);
  }

  it('FFA, 37 units: plays every Kings Valley round through to the Final, seats always matching real survivors', () => {
    let state = generateKingsValley(37, 'ffa-individual');
    let guard = 0;
    while (!state.rounds[state.curRound].isFinal) {
      state = advance(state);
      expectCurrentRoundIsWellFormed(state);
      guard += 1;
      expect(guard).toBeLessThan(20); // safety valve, in case a regression re-introduces the stuck-field bug
    }
    expect(state.rounds[state.curRound].rooms).toEqual([8]); // 37 converges to an 8-unit Final (was 7 before the seatable-cut rule)
  });

  it('team-3v3v3, 13 teams with a removal mid-Kings-Valley: the tail is re-planned from the real survivor count, no drops or duplicates', () => {
    let state = generateKingsValley(13, 'team-3v3v3');
    while (!state.rounds[state.curRound].isKingsValley) {
      state = advance(state);
    }
    // Shrinks this room's real occupancy below what the already-generated
    // tail downstream was planned for -- exercising fitKingsValleyTail's
    // KV-to-KV re-fit (advanceKingsValley), not just this round's own bands.
    // A 2-team room losing one team also leaves a real lone room, exercising
    // the hold-in-place behaviour that's now only reachable via a removal.
    const victim = state.assignments[state.curRound].find((entry) => entry.room !== null)?.name as string;
    state = removeRosterUnit(state, victim);

    let guard = 0;
    while (!state.rounds[state.curRound].isFinal) {
      state = advance(state);
      expectCurrentRoundIsWellFormed(state);
      guard += 1;
      expect(guard).toBeLessThan(20);
    }
    expect(state.rounds[state.curRound].rooms).toEqual([3]); // verified: 13 minus the mid-round removal converges to a 3-team Final
  });

  it('team-3v3v3, a removal during the last qualification round is folded into the first-hop seed into Kings Valley', () => {
    // Qual-table rounds ARE isNoElim, so replan-future-rounds.ts's own
    // rebuildFutureRounds does fire here (via removeRosterUnit) and does
    // re-plan this round's shape -- but it re-plans using the still-stale
    // state.cfg.qualAdv (17, never updated by the removal), not the real
    // number of survivors reaching the cutoff, since
    // qualificationTablePoolingPhase seeds the bracket off config.qualAdv,
    // not config.n (pooling.ts). So the re-planned Kings Valley round 1 still
    // comes out sized for 17, mismatched against the real 16 -- this
    // genuinely exercises the NEW first-hop fitKingsValleyTail call in
    // advanceTournamentRound, not just advanceKingsValley's later KV-to-KV
    // one. qualAdv is set to the full roster so the qualification cutoff
    // itself never trims anyone; only the removal changes the real headcount
    // reaching Kings Valley round 1.
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 17, players: teams(17) }),
      createDefaultSetup({
        gameFormat: 'team-3v3v3',
        poolingPhase: 'qual-table',
        qualAdv: '17',
        scheduleLogic: 'kings-valley',
      }),
      createTournamentRuntime(),
    );
    if (result.status !== 'generated') throw new Error(`generation failed: ${JSON.stringify(result)}`);
    let state = result.state;

    while (!state.rounds[state.curRound + 1]?.isKingsValley) {
      state = advance(state);
    }
    expect(state.rounds[state.curRound].isKingsValley).toBeFalsy();
    const plannedKvSeats = state.rounds[state.curRound + 1].rooms.reduce((total, size) => total + size, 0);
    expect(plannedKvSeats).toBe(17); // still the original plan -- nothing has diverged yet

    state = removeRosterUnit(state, 't1');
    state = advance(state);

    expect(state.rounds[state.curRound].isKingsValley).toBe(true);
    expectCurrentRoundIsWellFormed(state);
    const names = state.assignments[state.curRound].map((entry) => entry.name);
    expect(names).not.toContain('t1');
    expect(names).toHaveLength(16); // the tail was re-planned for the real 16 survivors, not the stale plan of 17
  });

  /** Advances an 8-unit round whose stale plan sent 5 to the Final (the real cut leaves 6) and returns the re-fitted Final. */
  function refittedFinal(
    finalFields: Partial<TournamentRound>,
    config: Partial<MaterializedGamemodeConfig> = {},
  ): TournamentRound {
    // FFA room size (6-8, ideal 8) so the real 6 survivors collapse straight
    // to a single-room Final -- isolates the numGames/anonymousGames carry
    // from the multi-round cap-anchor behaviour (covered separately below).
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      gamemodeConfig: { roomSize: { min: 6, max: 8, ideal: 8 }, finalsGames: 1, ...config },
      rounds: [
        buildRound({ roundNum: 1, rooms: [4, 4], players: 8, isKingsValley: true }),
        buildRound({
          roundNum: 2,
          isFinal: true,
          rooms: [5], // stale planned seats -- the real cut leaves 6, not 5
          players: 5,
          advPerRoom: 1,
          advTotal: 1,
          ...finalFields,
        }),
      ],
      assignments: [
        [
          { name: 'A', room: 1, isLucky: false },
          { name: 'B', room: 1, isLucky: false },
          { name: 'C', room: 1, isLucky: false },
          { name: 'D', room: 1, isLucky: false },
          { name: 'E', room: 2, isLucky: false },
          { name: 'F', room: 2, isLucky: false },
          { name: 'G', room: 2, isLucky: false },
          { name: 'H', room: 2, isLucky: false },
        ],
      ],
      scores: {
        'r0-rm1-p0': 100,
        'r0-rm1-p1': 90,
        'r0-rm1-p2': 80,
        'r0-rm1-p3': 70,
        'r0-rm2-p0': 100,
        'r0-rm2-p1': 90,
        'r0-rm2-p2': 80,
        'r0-rm2-p3': 70,
      },
      curRound: 0,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') throw new Error('did not advance');
    const finalRound = result.state.rounds[1];
    expect(finalRound.isFinal).toBe(true);
    expect(finalRound.players).toBe(6); // re-fitted to the real 6 survivors, not the stale plan of 5
    return finalRound;
  }

  it("gives the re-fitted Final the Finals format of the config and carries the old Final's anonymousGames", () => {
    const finalRound = refittedFinal({ numGames: 3, anonymousGames: [1] }, { finalsGames: 3 });
    expect(finalRound.numGames).toBe(3);
    expect(finalRound.anonymousGames).toEqual([1]); // carried, not dropped
  });

  it('keeps a Best of N Final and works its game count out again for the re-fitted size', () => {
    // 5 planned finalists need 5 x 1 + 1 = 6 games for a Best of 3; the real 6 need 7
    const finalRound = refittedFinal({ bestOf: 3, numGames: 6 }, { finalsBestOf: 3 });
    expect(finalRound).toMatchObject({ bestOf: 3, numGames: 7 });
  });

  it("anchors the round cap to the FIRST Kings Valley round, not the re-fit's own nextRound, when a stuck plan is re-fitted mid-ladder", () => {
    // Mimics an already-generated stuck head-to-head plan (pre-2026-09-27):
    // round 1 marks the true first Kings Valley round; round 11 is several
    // rounds further in, with round 12 still planned for the stale 0-cut
    // headcount (20). The real cut leaves 19 -- a mismatch that forces a
    // re-fit anchored several rounds after round 1.
    const names = Array.from({ length: 20 }, (_, index) => `P${index + 1}`);
    const scores: Record<string, number> = {};
    for (let room = 1; room <= 10; room += 1) {
      scores[`r1-rm${room}-p0`] = 100;
      scores[`r1-rm${room}-p1`] = 50;
    }
    const state = createDefaultTournamentState({
      gameFormat: 'individual-1v1',
      gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 }, finalsGames: 1 },
      rounds: [
        buildRound({ roundNum: 1, isKingsValley: true, rooms: [2], players: 2 }),
        buildRound({ roundNum: 11, isKingsValley: true, rooms: Array(10).fill(2), players: 20 }),
        buildRound({ roundNum: 12, isKingsValley: true, rooms: Array(10).fill(2), players: 20 }),
      ],
      assignments: [[], buildAssignments(names, Array(10).fill(2))],
      scores,
      curRound: 1,
    });
    const result = advanceTournamentRound(state);
    expect(result.status).toBe('advanced');
    if (result.status !== 'advanced') return;
    const lastRound = result.state.rounds[result.state.rounds.length - 1];
    // Correctly anchored to round 1 (the first Kings Valley round): the cap
    // fires once roundNum - 1 >= 14, i.e. at round 15, forcing a Final at 16
    // real survivors -- nowhere near naturally converged to 2. Anchored to
    // the re-fit's own nextRound.roundNum (12) instead, the cap wouldn't
    // fire until round 26, and the tail would keep cutting for many more
    // rounds first.
    expect(lastRound.isFinal).toBe(true);
    expect(lastRound.roundNum).toBe(15);
    expect(lastRound.players).toBe(16);
  });
});
