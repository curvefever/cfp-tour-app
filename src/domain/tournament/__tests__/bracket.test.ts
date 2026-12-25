import { describe, expect, it } from 'vitest';
import {
  bracketBoxes,
  bracketFollowStatus,
  bracketRoundDefaultCollapsed,
  bracketRoundLabels,
  shownRoundNumbers,
  storedRoundLabels,
  projectedSlotLabelText,
  projectFutureRoundSlots,
  roundGameCount,
} from '../bracket';
import { generateTournament } from '../generation';
import { removeRosterUnit } from '../unit-removal';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentRound, TournamentState } from '../types';
import { SPREADSHEET_GRAPH, buildQualWaterfall, liveTournament, withoutColumns } from './qual-waterfall';
import { currentColumn } from '../round-columns';
import { scoreByHash } from './spread-play';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';
import { buildState, pressNextRound, scoreCurrentRound as scoreTeamRound } from './play-through';
import { buildRound, fixedIdSource, generated } from './test-fixtures';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { retiredUpperLower } from './retired-brackets/retired-upper-lower';

function project(rounds: TournamentRound[], curRound: number) {
  return projectFutureRoundSlots({ rounds, curRound });
}

describe('bracketRoundDefaultCollapsed', () => {
  const single = Array.from({ length: 6 }, (_, index) => buildRound({ roundNum: index + 1 }));

  it('folds the rounds more than one behind the current one', () => {
    const folded = single.map((_, index) =>
      bracketRoundDefaultCollapsed({ rounds: single, curRound: 4 }, index),
    );
    expect(folded).toEqual([true, true, true, false, false, false]);
    expect(bracketRoundDefaultCollapsed({ rounds: single, curRound: 0 }, 0)).toBe(false);
  });

  it('folds the rounds before the previous column when the current one holds several', () => {
    const columned = [1, 2, 3, 3, 4, 4].map((waterfallColumn, index) =>
      buildRound({ roundNum: index + 1, waterfallColumn }),
    );
    const folded = columned.map((_, index) =>
      bracketRoundDefaultCollapsed({ rounds: columned, curRound: 4 }, index),
    );
    expect(folded).toEqual([true, true, false, false, false, false]);
  });
});

describe('bracketRoundLabels', () => {
  it('numbers a double-elimination round by its column: a winners round and the losers round beside it share it', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4 }), // pre-bracket, no bracket tag
      buildRound({ roundNum: 2, rooms: [4], players: 4 }), // pre-bracket, no bracket tag
      buildRound({ roundNum: 3, rooms: [3], players: 3, bracket: 'winners' }), // column 3
      buildRound({ roundNum: 4, rooms: [2], players: 2, bracket: 'losers' }), // column 3, stored as round 4
    ];
    const labels = bracketRoundLabels({ rounds });
    expect(labels[2]).toEqual({ label: 'WB Round 3', roundNumber: 3 });
    expect(labels[3]).toEqual({ label: 'LB Round 3', roundNumber: 4 });
    expect(storedRoundLabels({ rounds })[3]).toEqual({ label: 'LB Round 4', roundNumber: 4 });
  });

  it('numbers two losers rounds of one column as its parts, and the columns after it on from there', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 8 }),
      buildRound({ roundNum: 2, rooms: [2], players: 4, bracket: 'winners' }),
      buildRound({ roundNum: 3, rooms: [2], players: 4, bracket: 'losers' }),
      buildRound({ roundNum: 4, rooms: [2], players: 4, bracket: 'losers' }),
      buildRound({ roundNum: 5, rooms: [2], players: 2, bracket: 'winners' }),
      buildRound({ roundNum: 6, rooms: [2], players: 2, bracket: 'losers' }),
    ];
    expect(shownRoundNumbers({ rounds })).toEqual(['1', '2', '2.1', '2.2', '3', '3']);
  });

  it('keeps the stored numbers outside a double elimination', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 8 }),
      buildRound({ roundNum: 2, rooms: [2], players: 4 }),
    ];
    expect(shownRoundNumbers({ rounds })).toEqual(['1', '2']);
  });

  it('reads a waterfall round\'s own customLabel instead of a synthetic "Round N" label, as typed, also for the Final', () => {
    const rounds = [
      buildRound({ roundNum: 3, rooms: [8], players: 8, isWaterfall: true, customLabel: 'SemiA' }),
      buildRound({
        roundNum: 4,
        rooms: [8],
        players: 8,
        isWaterfall: true,
        customLabel: 'Final',
        isFinal: true,
      }),
    ];
    const labels = bracketRoundLabels({ rounds });
    expect(labels[0]).toEqual({ label: 'SemiA', roundNumber: 3 });
    expect(labels[1]).toEqual({ label: 'Final', roundNumber: 4 });
  });

  it('names every round kind plainly: no emoji and no format suffix', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4, isQual: true }),
      buildRound({ roundNum: 2, rooms: [4], players: 4, isSwiss: true }),
      buildRound({ roundNum: 3, rooms: [4], players: 4, isGroupStage: true }),
      buildRound({ roundNum: 4, rooms: [4], players: 4, isKingsValley: true }),
      buildRound({ roundNum: 5, rooms: [4], players: 4, isNoElim: true }),
      buildRound({ roundNum: 6, rooms: [4], players: 4 }),
      buildRound({ roundNum: 7, rooms: [4], players: 4, isSemis: true }),
      buildRound({ roundNum: 8, rooms: [4], players: 4, isFinal: true }),
      buildRound({ roundNum: 9, rooms: [2], players: 2, bracket: 'winners' }),
      buildRound({ roundNum: 10, rooms: [2], players: 2, bracket: 'losers' }),
      buildRound({ roundNum: 11, rooms: [2], players: 2, bracket: 'grand-final', isFinal: true }),
    ];
    expect(bracketRoundLabels({ rounds }).map((entry) => entry.label)).toEqual([
      'Round 1',
      'Round 2',
      'Round 3',
      'Round 4',
      'Round 5',
      'Round 6',
      'Semis',
      'Final',
      'WB Round 9',
      'LB Round 9',
      'Grand Final',
    ]);
  });
});

describe('projectFutureRoundSlots', () => {
  it('projects a plain single-elimination hop as "Winner of Room N", room-major, chunked sequentially into the target room', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [3, 3], players: 6, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual(['Winner of Room 1A', 'Winner of Room 1B']);
  });

  it('orders tier-major/room-minor for advPerRoom > 1, appending lucky-loser tokens last', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [3, 3, 3], players: 9, advPerRoom: 2, luckyCount: 1 }),
      buildRound({ roundNum: 2, rooms: [7], players: 7, advPerRoom: 7, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Room 1A, Rank 1',
      'Room 1B, Rank 1',
      'Room 1C, Rank 1',
      'Room 1A, Rank 2',
      'Room 1B, Rank 2',
      'Room 1C, Rank 2',
      '★ Lucky loser (any room)',
    ]);
  });

  it("labels a WB round's losers-edge into an LB round by source-round identity, not room", () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [2, 2],
        players: 4,
        advPerRoom: 1,
        luckyCount: 0,
        bracket: 'winners',
        winnersTo: null,
        losersTo: 1,
      }),
      buildRound({ roundNum: 1, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0, bracket: 'losers' }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Dropped from WB Round 1',
      'Dropped from WB Round 1',
    ]);
  });

  it("uses the source round's own roundNum for a WB losers-edge label, not a WB-specific counter, when a pre-bracket round shifts roundNum out of sync with it", () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4, advPerRoom: 4, luckyCount: 0 }), // pre-bracket, no bracket tag
      buildRound({
        roundNum: 2,
        rooms: [2, 2],
        players: 4,
        advPerRoom: 1,
        luckyCount: 0,
        bracket: 'winners',
        winnersTo: null,
        losersTo: 2,
      }),
      buildRound({ roundNum: 3, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0, bracket: 'losers' }),
    ];
    const result = project(rounds, 0);
    expect(result[2]?.[0].map(projectedSlotLabelText)).toEqual([
      'Dropped from WB Round 2',
      'Dropped from WB Round 2',
    ]);
  });

  it('labels an LB round\'s winners-edge by source-round identity ("Advanced from LB Round N")', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [2, 2],
        players: 4,
        advPerRoom: 1,
        luckyCount: 0,
        bracket: 'losers',
        winnersTo: 1,
        losersTo: null,
      }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Advanced from LB Round 1',
      'Advanced from LB Round 1',
    ]);
  });

  it('gives every slot a uniform "seed TBD" label leaving the last qual round, ignoring the source round\'s own advPerRoom/luckyCount', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [2, 2],
        players: 4,
        isQual: true,
        isNoElim: true,
        advPerRoom: 5,
        luckyCount: 3,
      }),
      buildRound({ roundNum: 2, rooms: [3], players: 3, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Qualifier from standings (seed TBD)',
      'Qualifier from standings (seed TBD)',
      'Qualifier from standings (seed TBD)',
    ]);
  });

  it('gives every slot a uniform "seed TBD" label leaving the last group-stage round', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [2, 2], players: 4, isGroupStage: true, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Qualifier from standings (seed TBD)',
      'Qualifier from standings (seed TBD)',
    ]);
  });

  it('returns null for a Swiss round target (pairingTBD) and a group-stage round target', () => {
    const swissRounds = [
      buildRound({ roundNum: 1, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, isSwiss: true, isNoElim: true, pairingTBD: true }),
    ];
    expect(project(swissRounds, 0)[1]).toBeNull();

    const groupRounds = [
      buildRound({ roundNum: 1, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [2, 2], players: 4, isGroupStage: true, isNoElim: true }),
    ];
    expect(project(groupRounds, 0)[1]).toBeNull();
  });

  it("projects a mid-pooling-phase hop (qual round 1 -> qual round 2, neither is the last) via the same per-room-rank shape as any other no-elim round -- everyone advances, ranked within their own room, then chunked tier-major into the target round's own declared room sizes (not tieredSeed-ed -- see bracket.ts's comment on why the projection deliberately diverges from the real transition's tieredSeed here, while still spreading same-source-room candidates across target rooms instead of collapsing to same-room carryover)", () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [2, 2], players: 4, isQual: true, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [2, 2], players: 4, isQual: true, isNoElim: true }),
      buildRound({ roundNum: 3, rooms: [2, 2], players: 4, isQual: true, isNoElim: true }),
    ];
    const result = project(rounds, 0);
    // Pool = [R1r1, R2r1, R1r2, R2r2] (tier-major: every room's rank-1, then
    // every room's rank-2); distributed round-robin (rotating one room per
    // tier) into 2 target rooms of size 2 each: room1 <- [R1r1, R2r2],
    // room2 <- [R2r1, R1r2] -- each target room draws from both source
    // rooms AND both rank tiers, instead of one tier's worth per room. The target
    // has two rooms, so its slots show the places only.
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual(['Round 1 · 1st', 'Round 1 · 2nd']);
    expect(result[1]?.[1].map(projectedSlotLabelText)).toEqual(['Round 1 · 1st', 'Round 1 · 2nd']);
    expect(result[1]?.flat().map((slot) => (slot.kind === 'room-rank' ? slot.room : null))).toEqual([
      1, 2, 2, 1,
    ]);
  });

  it('projects a no-elim (e.g. "None" pooling warmup) round using each room\'s own size -- nobody is cut, but within-room rank still carries forward, and room sizes can differ; every target room\'s slot count always matches its own declared size exactly', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [3, 2], players: 5, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [3, 2], players: 5, isNoElim: true }),
    ];
    const result = project(rounds, 0);
    // Pool = [R1r1, R2r1, R1r2, R2r2, R1r3] (tier-major: rank 1 from both
    // rooms, rank 2 from both rooms, rank 3 only from room 1 since room 2 is
    // smaller); distributed round-robin (rotating one room per tier) into
    // rooms sized [3, 2]: room1 (size 3) <- [R1r1, R2r2, R1r3], room2
    // (size 2) <- [R2r1, R1r2] -- room1 spans all three rank tiers instead
    // of only ranks 1-2.
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      'Round 1 · 1st',
      'Round 1 · 2nd',
      'Round 1 · 3rd',
    ]);
    expect(result[1]?.[1].map(projectedSlotLabelText)).toEqual(['Round 1 · 1st', 'Round 1 · 2nd']);
  });

  it('resolves every round in a chain of no-elim rounds feeding a real elimination round -- poisoning no longer cascades past a no-elim predecessor', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [4], players: 4, isNoElim: true }),
      buildRound({ roundNum: 3, rooms: [4], players: 4, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 4, rooms: [1], players: 1, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]).not.toBeNull();
    expect(result[2]).not.toBeNull();
    expect(result[3]?.[0].map(projectedSlotLabelText)).toEqual(['Winner of Room 3A']);
  });

  it('falls back to null on a structural token-count mismatch (e.g. an unmodeled bye), and poisons downstream rounds', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [2, 2], players: 4, advPerRoom: 1, luckyCount: 0 }),
      // Only 2 tokens will be produced, but this round expects 3 -- an unmodeled bye.
      buildRound({ roundNum: 2, rooms: [3], players: 3, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 3, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]).toBeNull();
    expect(result[2]).toBeNull();
  });

  it('concatenates multiple predecessors feeding the same target in ascending source-round-index order', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [2],
        players: 2,
        advPerRoom: 1,
        luckyCount: 0,
        bracket: 'winners',
        winnersTo: 2,
        losersTo: null,
      }),
      buildRound({
        roundNum: 1,
        rooms: [2],
        players: 2,
        advPerRoom: 1,
        luckyCount: 0,
        bracket: 'losers',
        winnersTo: 2,
        losersTo: null,
      }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[2]?.[0].map((slot) => slot.kind)).toEqual(['room-rank', 'round-edge']);
    expect(result[2]?.[0].map(projectedSlotLabelText)).toEqual([
      'Winner of Room 1A',
      'Advanced from LB Round 1',
    ]);
  });

  it('regression: a target room spanning multiple rank tiers gets a full spread of ranks and source rooms, not just the leading tier(s)', () => {
    // Reproduces a live-reported bug: 4 source rooms feeding a same-shaped
    // 8/7/7/7 target round used to chunk the first two whole rank-tiers
    // (ranks 1 and 2 from every source room) straight into target Room A,
    // so it looked like Room A would only ever hold the very best players.
    const rounds = [
      buildRound({ roundNum: 1, rooms: [8, 7, 7, 7], players: 29, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [8, 7, 7, 7], players: 29, isNoElim: true }),
    ];
    const result = project(rounds, 0);
    const roomA = result[1]?.[0] ?? [];
    expect(roomA).toHaveLength(8);

    const ranksInRoomA = new Set(roomA.map((slot) => (slot.kind === 'room-rank' ? slot.rank : null)));
    expect(ranksInRoomA.size).toBeGreaterThan(2);
    expect(
      Math.max(...[...ranksInRoomA].filter((rank): rank is number => rank !== null)),
    ).toBeGreaterThanOrEqual(5);

    const sourceRoomsInRoomA = new Set(roomA.map((slot) => (slot.kind === 'room-rank' ? slot.room : null)));
    expect(sourceRoomsInRoomA.size).toBeGreaterThan(1);
  });

  it('spreads ranks across uneven target room sizes on the ordinary cutting-round branch too', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [6, 6, 6], players: 18, advPerRoom: 3, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [4, 3, 2], players: 9, advPerRoom: 1, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.map((room) => room.length)).toEqual([4, 3, 2]);

    const roomA = result[1]?.[0] ?? [];
    const ranksInRoomA = new Set(roomA.map((slot) => (slot.kind === 'room-rank' ? slot.rank : null)));
    expect(ranksInRoomA.size).toBeGreaterThan(1);
  });

  it('projects a waterfall band as rank-precise "<round>, Rank N", never collapsing to "Winner of Room X" even for a single-person band', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [4],
        players: 4,
        isWaterfall: true,
        customLabel: '5',
        waterfallRoutes: [[1, 'eliminated', 'eliminated', 'eliminated']], // only rank 1 routes onward
      }),
      buildRound({
        roundNum: 2,
        rooms: [1],
        players: 1,
        isWaterfall: true,
        customLabel: 'SemiA',
        isFinal: true,
      }),
    ];
    const result = project(rounds, 0);
    expect(result[1]?.[0].map((slot) => slot.kind)).toEqual(['waterfall-rank']);
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual(['5, Rank 1']);
  });

  it('projects an N-way waterfall convergence with non-contiguous rank bands, tier-major across every contributing room', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [4, 4, 4],
        players: 12,
        isWaterfall: true,
        customLabel: '5',
        waterfallRoutes: [
          [1, 'eliminated', 'eliminated', 1], // room A: ranks 1 and 4 -> target
          [1, 1, 'eliminated', 'eliminated'], // room B: ranks 1 and 2 -> target
          ['eliminated', 'eliminated', 1, 'eliminated'], // room C: rank 3 -> target
        ],
      }),
      buildRound({ roundNum: 2, rooms: [5], players: 5, isWaterfall: true, customLabel: '6B' }),
    ];
    const result = project(rounds, 0);
    // Tier-major: rank 1 across A and B, then rank 2 (B only), rank 3 (C
    // only), rank 4 (A only) -- not room-major, and not a contiguous range.
    expect(result[1]?.[0].map(projectedSlotLabelText)).toEqual([
      '5 · Room A, Rank 1',
      '5 · Room B, Rank 1',
      '5 · Room B, Rank 2',
      '5 · Room C, Rank 3',
      '5 · Room A, Rank 4',
    ]);
  });

  it('resolves a waterfall predecessor even when the source is not the immediately preceding round (a genuine skip-ahead target), and ignores an unrelated intervening waterfall round entirely', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [4],
        players: 4,
        isWaterfall: true,
        customLabel: '5',
        waterfallRoutes: [[2, 2, 'eliminated', 'eliminated']], // ranks 1-2 skip straight to index 2
      }),
      buildRound({
        roundNum: 2,
        rooms: [4],
        players: 4,
        isWaterfall: true,
        customLabel: '6B',
        waterfallRoutes: [[3, 3, 3, 3]], // routes elsewhere entirely -- not a predecessor of index 2
      }),
      buildRound({
        roundNum: 3,
        rooms: [2],
        players: 2,
        isWaterfall: true,
        customLabel: 'SemiA',
        isFinal: true,
      }),
    ];
    const result = project(rounds, 0);
    expect(result[2]?.[0].map(projectedSlotLabelText)).toEqual(['5, Rank 1', '5, Rank 2']);
  });
});

describe('bracketBoxes', () => {
  it('groups a double-elimination (race) schedule into waves, each anchored on a winners round -- middle wave gets 2 trailing losers rounds, first/last get 1', () => {
    // Mirrors raceDoubleEliminationBracketPhase's real sequence shape for
    // winnersRoundCount=3: wb0, lb0, wb1, lb1, lb2, wb2, lb3, gf.
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4, 4], players: 8, bracket: 'winners', winnersTo: 2, losersTo: 1 }),
      buildRound({ roundNum: 2, rooms: [4], players: 4, bracket: 'losers', winnersTo: 4, losersTo: null }),
      buildRound({ roundNum: 3, rooms: [2, 2], players: 4, bracket: 'winners', winnersTo: 5, losersTo: 3 }),
      buildRound({ roundNum: 4, rooms: [4], players: 4, bracket: 'losers', winnersTo: 4, losersTo: null }),
      buildRound({ roundNum: 5, rooms: [2], players: 2, bracket: 'losers', winnersTo: 5, losersTo: null }),
      buildRound({ roundNum: 6, rooms: [2], players: 2, bracket: 'winners', winnersTo: 6, losersTo: null }),
      buildRound({ roundNum: 7, rooms: [2], players: 2, bracket: 'losers', winnersTo: 6, losersTo: null }),
      buildRound({ roundNum: 8, rooms: [2], players: 2, bracket: 'grand-final', isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'wave', winnersRoundIndex: 0, losersRoundIndices: [1] },
      { kind: 'wave', winnersRoundIndex: 2, losersRoundIndices: [3, 4] },
      { kind: 'wave', winnersRoundIndex: 5, losersRoundIndices: [6] },
      { kind: 'single', roundIndex: 7 },
    ]);
  });

  it('handles the minimum 2-winners-round race bracket -- both rounds hit the "first or last" branch, so no middle (2-loser) wave exists', () => {
    // raceDoubleEliminationBracketPhase's minimum shape: wb0, lb0, wb1, lb1, gf.
    const rounds = [
      buildRound({ roundNum: 1, rooms: [2, 2], players: 4, bracket: 'winners', winnersTo: 2, losersTo: 1 }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, bracket: 'losers', winnersTo: 2, losersTo: null }),
      buildRound({ roundNum: 3, rooms: [2], players: 2, bracket: 'winners', winnersTo: 4, losersTo: null }),
      buildRound({ roundNum: 4, rooms: [2], players: 2, bracket: 'losers', winnersTo: 4, losersTo: null }),
      buildRound({ roundNum: 5, rooms: [2], players: 2, bracket: 'grand-final', isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'wave', winnersRoundIndex: 0, losersRoundIndices: [1] },
      { kind: 'wave', winnersRoundIndex: 2, losersRoundIndices: [3] },
      { kind: 'single', roundIndex: 4 },
    ]);
  });

  it('produces a wave with an empty losersRoundIndices when a shared-final schedule has two winners rounds back to back (a real, guaranteed-occurring shape, not hypothetical)', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4, bracket: 'winners', winnersTo: 1, losersTo: null }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, bracket: 'winners', winnersTo: 2, losersTo: 2 }),
      buildRound({ roundNum: 3, rooms: [2], players: 2, bracket: 'losers', winnersTo: 3, losersTo: null }),
      buildRound({ roundNum: 4, rooms: [4], players: 4, isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'wave', winnersRoundIndex: 0, losersRoundIndices: [] },
      { kind: 'wave', winnersRoundIndex: 1, losersRoundIndices: [2] },
      { kind: 'single', roundIndex: 3 },
    ]);
  });

  it("groups a double-elimination-shared-final schedule's ordinary case, identifying the untagged terminal Final round by isFinal + position", () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4], players: 4, bracket: 'winners', winnersTo: 2, losersTo: 1 }),
      buildRound({ roundNum: 1, rooms: [2], players: 2, bracket: 'losers', winnersTo: 2, losersTo: null }),
      buildRound({ roundNum: 2, rooms: [4], players: 4, isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'wave', winnersRoundIndex: 0, losersRoundIndices: [1] },
      { kind: 'single', roundIndex: 2 },
    ]);
  });

  it('degenerates to single boxes, in original order, for single-elimination (no bracket field at all)', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4, 4], players: 8, advPerRoom: 1, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [2], players: 2, advPerRoom: 1, luckyCount: 0, isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'single', roundIndex: 0 },
      { kind: 'single', roundIndex: 1 },
    ]);
  });

  it('degenerates to single boxes for Kings Valley', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4, 4], players: 8, isKingsValley: true }),
      buildRound({ roundNum: 2, rooms: [4, 4], players: 8, isKingsValley: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'single', roundIndex: 0 },
      { kind: 'single', roundIndex: 1 },
    ]);
  });

  it('degenerates to single boxes for a pooling-only schedule with no bracket phase', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4, 4], players: 8, isQual: true, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [4, 4], players: 8, isQual: true, isNoElim: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'single', roundIndex: 0 },
      { kind: 'single', roundIndex: 1 },
    ]);
  });

  it('leaves the leading pooling rounds as single boxes when a pooling phase feeds into a double-elimination bracket', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [4, 4], players: 8, isQual: true, isNoElim: true }),
      buildRound({ roundNum: 2, rooms: [4, 4], players: 8, isQual: true, isNoElim: true }),
      buildRound({ roundNum: 3, rooms: [4, 4], players: 8, bracket: 'winners', winnersTo: 4, losersTo: 3 }),
      buildRound({ roundNum: 3, rooms: [4], players: 4, bracket: 'losers', winnersTo: 4, losersTo: null }),
      buildRound({ roundNum: 4, rooms: [2], players: 2, bracket: 'grand-final', isFinal: true }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([
      { kind: 'single', roundIndex: 0 },
      { kind: 'single', roundIndex: 1 },
      { kind: 'wave', winnersRoundIndex: 2, losersRoundIndices: [3] },
      { kind: 'single', roundIndex: 4 },
    ]);
  });
});

// bracketFollowStatus and lastAssignedRound (rankings.ts) are pure functions
// of state.assignments/state.byes, with no round-type awareness at all -- the
// plan for this feature called for confirming that directly, against a
// waterfall-shaped fixture, rather than assuming it from reading the code.
describe('bracketFollowStatus — against a waterfall skip-ahead fixture', () => {
  it('follows a name across a round it never appeared in at all (a genuine skip-ahead gap), needing no round-type awareness', () => {
    const state = {
      assignments: [
        [{ name: 'P1', room: 2, isLucky: false }], // round 0 ("5")
        [{ name: 'P2', room: 1, isLucky: false }], // round 1 ("6B") -- P1 skipped this entirely
        [{ name: 'P1', room: 1, isLucky: false }], // round 2 ("SemiA") -- the skip-ahead destination
      ],
      byes: [[], [], []],
      rounds: [],
      curRound: 0,
      pendingBracketSeeds: {},
    };
    const status = bracketFollowStatus(state, 'P1');
    expect(status?.rounds).toEqual({ 0: { room: 2, isBye: false }, 2: { room: 1, isBye: false } });
    expect(status?.lastRi).toBe(2);
    expect(status?.room).toBe(1);
    expect(status?.eliminated).toBe(false);
  });

  it("marks eliminated once a unit's own lastRi falls behind the tournament's overall lastAssignedRound", () => {
    const state = {
      assignments: [
        [
          { name: 'P1', room: 1, isLucky: false },
          { name: 'P2', room: 1, isLucky: false },
        ],
        [{ name: 'P2', room: 1, isLucky: false }], // P1 didn't survive this round
      ],
      byes: [[], []],
      rounds: [],
      curRound: 0,
      pendingBracketSeeds: {},
    };
    const status = bracketFollowStatus(state, 'P1');
    expect(status?.lastRi).toBe(0);
    expect(status?.eliminated).toBe(true);
  });
});

describe('projectFutureRoundSlots -- fixed-draw rounds', () => {
  it('still projects the rounds after the pooling phase once a removal has patched the published rounds (an odd field gains byes there)', () => {
    const players = Array.from({ length: 11 }, (_, index) => `P${index + 1}`);
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 11, players }),
      createDefaultSetup({
        gameFormat: 'individual-1v1',
        poolingPhase: 'swiss',
        qualAdv: '4',
        oddCountStrategy: 'bye',
        drawPublication: 'fixed',
      }),
      createTournamentRuntime(),
    );
    if (result.status !== 'generated') throw new Error('generation failed');
    const removed = removeRosterUnit(result.state, 'P3');

    const projected = project(removed.rounds, removed.curRound);
    const firstBracketRound = removed.rounds.findIndex((round) => !round.isSwiss);
    expect(projected[firstBracketRound]?.flat().map((slot) => slot.kind)).toEqual(
      Array(4).fill('qualifier-cutoff'),
    );
    expect(projected[removed.rounds.length - 1]).not.toBeNull();
  });
});

describe('roundGameCount', () => {
  const countOf = (round: TournamentRound, gamemodeConfig: TournamentState['gamemodeConfig'] = {}) =>
    roundGameCount({ rounds: [round], gamemodeConfig }, 0);
  const plain = (numGames?: number) => buildRound({ roundNum: 1, numGames });
  const final = (numGames: number) => buildRound({ roundNum: 1, isFinal: true, numGames });
  const grandFinal = (numGames: number) =>
    buildRound({ roundNum: 1, bracket: 'grand-final', isFinal: true, numGames });

  it.each([
    [undefined, null],
    [1, null],
    [2, { games: 2, upTo: false }],
    [4, { games: 4, upTo: false }],
  ])('numGames %s', (numGames, expected) => {
    expect(countOf(plain(numGames))).toEqual(expected);
  });

  it.each([1, 3])('always reports the plain Final, one game included (%i)', (games) => {
    expect(countOf(final(games))).toEqual({ games, upTo: false });
  });

  it('returns null for a round that does not exist', () => {
    expect(roundGameCount({ rounds: [], gamemodeConfig: {} }, 3)).toBeNull();
  });

  it('reports a WINS round with its two targets, the earlier source round first', () => {
    const wins = buildRound({
      roundNum: 1,
      isFinal: true,
      numGames: 3,
      winTargets: [
        { from: 5, wins: 2 },
        { from: 2, wins: 1 },
      ],
    });
    expect(countOf(wins)).toEqual({ games: 3, upTo: false, wins: [1, 2] });
  });

  it.each([1, 3])(
    'reports the race Grand Final maximum with default targets, whatever numGames is (%i)',
    (n) => {
      expect(countOf(grandFinal(n))).toEqual({ games: 4, upTo: true });
    },
  );

  it('follows custom race targets, and reports a plain 1 game (never "up to 1") when both are 1', () => {
    expect(countOf(grandFinal(1), { grandFinalWbTarget: 3, grandFinalLbTarget: 4 })).toEqual({
      games: 6,
      upTo: true,
    });
    expect(countOf(grandFinal(1), { grandFinalWbTarget: 1, grandFinalLbTarget: 1 })).toEqual({
      games: 1,
      upTo: false,
    });
  });

  const counts = (state: TournamentState) => state.rounds.map((_, index) => roundGameCount(state, index));

  it('tags exactly the Semis and the Final in a 37-player single-elimination tournament', () => {
    const result = generateTournament(
      createDefaultTournamentState({
        confirmedCount: 37,
        players: Array.from({ length: 37 }, (_, index) => `P${index + 1}`),
      }),
      createDefaultSetup({ scheduleLogic: 'single-elimination', semisGames: '2', finalsGames: '3' }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
    if (result.status !== 'generated') throw new Error('fixture failed');
    const { rounds } = result.state;
    const expected = rounds.map((round) =>
      round.isFinal ? { games: 3, upTo: false } : round.isSemis ? { games: 2, upTo: false } : null,
    );
    expect(counts(result.state)).toEqual(expected);
    expect(expected.filter(Boolean)).toHaveLength(2);
  });

  it('tags only the Grand Final in a 31-unit head-to-head double-elimination tournament', () => {
    const result = generateTournament(
      createDefaultTournamentState({
        confirmedCount: 31,
        gameFormat: 'individual-1v1',
        players: Array.from({ length: 31 }, (_, index) => `P${index + 1}`),
      }),
      createDefaultSetup({
        gameFormat: 'individual-1v1',
        scheduleLogic: 'double-elimination',
        poolingPhase: 'none',
        oddCountStrategy: 'bye',
      }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
    if (result.status !== 'generated') throw new Error('fixture failed');
    const expected = result.state.rounds.map((round) =>
      round.bracket === 'grand-final' ? { games: 4, upTo: true } : null,
    );
    expect(counts(result.state)).toEqual(expected);
    expect(expected.filter(Boolean)).toHaveLength(1);
  });
});

describe('projectFutureRoundSlots -- a round fed by the qualification table (Qual source)', () => {
  const texts = (slots: ReturnType<typeof project>[number]) =>
    (slots ?? []).map((room) => room.map(projectedSlotLabelText));

  it('projects R1 as qualification ranks 1-16 over its 2 rooms and R1C as ranks 17-24, before anything is played', () => {
    const state = buildQualWaterfall(37);
    const projected = project(state.rounds, state.curRound);
    const r1 = state.rounds.findIndex((round) => round.customLabel === 'R1');
    const r1c = state.rounds.findIndex((round) => round.customLabel === 'R1C');

    const r1Rooms = texts(projected[r1]);
    expect(r1Rooms).toHaveLength(2);
    expect(r1Rooms.flat().sort()).toEqual(
      Array.from({ length: 16 }, (_, index) => `Qualification #${index + 1}`).sort(),
    );
    // Ranks 1 and 2 land in different rooms.
    expect(r1Rooms[0]).toContain('Qualification #1');
    expect(r1Rooms[1]).toContain('Qualification #2');

    expect(texts(projected[r1c])).toEqual([
      Array.from({ length: 8 }, (_, index) => `Qualification #${17 + index}`),
    ]);
  });

  it('no longer projects the generic qualifier-from-standings for a round the Qual source feeds', () => {
    const state = buildQualWaterfall(43);
    const projected = project(state.rounds, state.curRound);
    const all = Object.values(projected).flatMap((rooms) => (rooms ?? []).flat().map(projectedSlotLabelText));
    expect(all).not.toContain('Qualifier from standings (seed TBD)');
    expect(all).toContain('Qualification #24');
  });
});

/** The live tournament played to the start of its bracket. */
function advanceWhile(start: TournamentState): TournamentState {
  let state = start;
  for (let guard = 0; guard < 20 && !state.rounds[state.curRound].isWaterfall; guard += 1) {
    state = pressNextRound(scoreTeamRound(state, 2));
  }
  return state;
}

describe('bracketBoxes -- a waterfall column of several rounds', () => {
  it('makes the three qualification rounds singles, then a column per multi-round column and a single for each lone round', () => {
    const bracket = advanceWhile(liveTournament(19));
    expect(bracketBoxes(bracket).map((box) => box.kind)).toEqual([
      'single',
      'single',
      'single',
      'column',
      'column',
      'single',
      'single',
      'single',
    ]);
    const columns = bracketBoxes(bracket).filter((box) => box.kind === 'column');
    const label = (index: number) => bracket.rounds[index].customLabel;
    expect(columns.map((box) => box.roundIndices.map(label))).toEqual([
      ['Round 5 Upper', 'Round 5 Lower'],
      ['Semi A', 'Round 6'],
    ]);
  });

  it('is one single box per round when no round has a stored column', () => {
    const legacy = withoutColumns(advanceWhile(liveTournament(19)));
    expect(bracketBoxes(legacy).every((box) => box.kind === 'single')).toBe(true);
  });
});

describe('projectFutureRoundSlots -- a waterfall source is named by its own label', () => {
  it('names a several-room source by its label and place, and a one-room source plainly: the live graph in column 1', () => {
    const bracket = advanceWhile(liveTournament(19));
    const slots = projectFutureRoundSlots(bracket);
    const text = (label: string) =>
      (slots[bracket.rounds.findIndex((round) => round.customLabel === label)] ?? []).map((room) =>
        room.map(projectedSlotLabelText),
      );
    const round6 = text('Round 6').flat();
    expect(round6).toContain('Round 5 Upper · 3rd');
    expect(round6).toContain('Round 5 Lower · 1st');
    expect(round6.every((line) => /^Round 5 (Upper|Lower) · \d(st|nd|rd|th)$/.test(line))).toBe(true);
    expect(text('Semi-B').flat()).toContain('Semi A, Rank 3');
    expect(text('Semi-B').flat()).toContain('Round 7, Rank 1');
  });

  it('names R6B and R6C plainly in R7A of the 32-player example', () => {
    const start = buildQualWaterfall(37, SPREADSHEET_GRAPH, { qualAdv: '32' }, { columns: true });
    const slots = projectFutureRoundSlots(start);
    const r7a = start.rounds.findIndex((round) => round.customLabel === '7A');
    const lines = (slots[r7a] ?? []).flatMap((room) => room.map(projectedSlotLabelText));
    expect(lines).toContain('6B, Rank 1');
    expect(lines).toContain('6C, Rank 1');
    expect(lines.some((line) => /^Room /.test(line))).toBe(false);
  });
});

describe('projectFutureRoundSlots -- places only where the real draw spreads units over several rooms', () => {
  const texts = (slots: ReturnType<typeof project>[number]) =>
    (slots ?? []).map((room) => room.map(projectedSlotLabelText));

  function projectedQualification(setup: Parameters<typeof createDefaultSetup>[0], count: number) {
    const state = buildState({
      label: 'places',
      count,
      teams: setup?.gameFormat !== 'ffa-individual',
      setup,
    });
    if (!state) throw new Error('generation refused');
    return { rounds: state.rounds, slots: project(state.rounds, state.curRound) };
  }

  const countBy = (lines: string[]) =>
    Object.fromEntries(
      [...new Set(lines)].map((line) => [line, lines.filter((other) => other === line).length]),
    );

  it('a qualification round of 37 FFA players (rooms of 8, 8, 7, 7, 7) shows no room letter, and the right ordinals', () => {
    const { rounds, slots } = projectedQualification(
      {
        gameFormat: 'ffa-individual',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'qual-table',
        qualAdv: '16',
      },
      37,
    );
    const rooms = texts(slots[1]);
    expect(rooms.map((room) => room.length)).toEqual(rounds[1].rooms);
    const lines = rooms.flat();
    expect(lines.some((line) => /Room|Rank/.test(line))).toBe(false);
    expect(countBy(lines)).toEqual({
      'Round 1 · 1st': 5,
      'Round 1 · 2nd': 5,
      'Round 1 · 3rd': 5,
      'Round 1 · 4th': 5,
      'Round 1 · 5th': 5,
      'Round 1 · 6th': 5,
      'Round 1 · 7th': 5,
      'Round 1 · 8th': 2,
    });
  });

  it('a qualification round of 25 2v2v2v2 teams shows places 1st to 4th only', () => {
    const { slots } = projectedQualification(
      {
        gameFormat: 'team-2v2v2v2',
        teamScoringRule: ONE_SCORE_PER_TEAM,
        scheduleLogic: 'single-elimination',
        poolingPhase: 'qual-table',
        qualAdv: '16',
      },
      25,
    );
    const lines = texts(slots[1]).flat();
    expect(lines.some((line) => /Room|Rank/.test(line))).toBe(false);
    expect(countBy(lines)).toEqual({
      'Round 1 · 1st': 7,
      'Round 1 · 2nd': 7,
      'Round 1 · 3rd': 7,
      'Round 1 · 4th': 4,
    });
  });

  it('a Semis of two rooms fed by a cut shows places, and the one-room Final after it keeps its exact labels', () => {
    const rounds = [
      buildRound({ roundNum: 1, rooms: [3, 3, 3, 3], players: 12, advPerRoom: 2, luckyCount: 0 }),
      buildRound({ roundNum: 2, rooms: [4, 4], players: 8, isSemis: true, advPerRoom: 2, luckyCount: 0 }),
      buildRound({ roundNum: 3, rooms: [4], players: 4, isFinal: true, advPerRoom: 4, luckyCount: 0 }),
    ];
    const result = project(rounds, 0);
    expect(countBy(texts(result[1]).flat())).toEqual({ 'Round 1 · 1st': 4, 'Round 1 · 2nd': 4 });
    expect(texts(result[2])[0]).toEqual([
      'Room 2A, Rank 1',
      'Room 2B, Rank 1',
      'Room 2A, Rank 2',
      'Room 2B, Rank 2',
    ]);
  });

  it('a waterfall round of two rooms fed by two source rooms names the source round and the place', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [4, 4],
        players: 8,
        isWaterfall: true,
        customLabel: 'Round 5-1',
        waterfallRoutes: [
          [1, 1, 'eliminated', 'eliminated'],
          [1, 1, 'eliminated', 'eliminated'],
        ],
      }),
      buildRound({ roundNum: 2, rooms: [2, 2], players: 4, isWaterfall: true, customLabel: 'Round 6' }),
    ];
    const result = project(rounds, 0);
    expect(texts(result[1])).toEqual([
      ['Round 5-1 · 1st', 'Round 5-1 · 2nd'],
      ['Round 5-1 · 1st', 'Round 5-1 · 2nd'],
    ]);
  });
});

describe('roundGameCount on a Best-of round', () => {
  const countOf = (round: TournamentRound) => roundGameCount({ rounds: [round], gamemodeConfig: {} }, 0);

  it('reports N of a Best of N, flagged, whatever game count the round holds', () => {
    expect(countOf(buildRound({ roundNum: 1, bestOf: 3, numGames: 5 }))).toEqual({
      games: 3,
      upTo: false,
      bestOf: true,
    });
    expect(countOf(buildRound({ roundNum: 1, bestOf: 5, numGames: 5, isFinal: true }))).toEqual({
      games: 5,
      upTo: false,
      bestOf: true,
    });
  });

  it('leaves a summed round as it was', () => {
    expect(countOf(buildRound({ roundNum: 1, numGames: 3 }))).toEqual({ games: 3, upTo: false });
  });
});

describe("projectFutureRoundSlots -- a round fed only by the Qual or Groups line is placed by the real draw's snake", () => {
  const places = (rooms: ReturnType<typeof project>[number]) =>
    (rooms ?? []).map((room) =>
      room.map((slot) => projectedSlotLabelText(slot).replace('Qualification #', '')),
    );

  /** A pooling round routing its final standings (rank 1 first) to the rounds after it, each of the given rooms. */
  function standingsLine(routes: Array<number | 'eliminated'>, ...targets: number[][]) {
    return [
      buildRound({ roundNum: 1, isGroupStage: true, rooms: [4], players: 4, standingsRoutes: routes }),
      ...targets.map((rooms, index) =>
        buildRound({
          roundNum: index + 2,
          isWaterfall: true,
          rooms,
          players: rooms.reduce((total, size) => total + size, 0),
        }),
      ),
    ];
  }

  it('pairs best against weakest: Groups 1-4 to Upper and 5-8 to Lower, both 2x2', () => {
    const projected = project(standingsLine([1, 1, 1, 1, 2, 2, 2, 2], [2, 2], [2, 2]), 0);
    expect(places(projected[1])).toEqual([
      ['1', '4'],
      ['2', '3'],
    ]);
    expect(places(projected[2])).toEqual([
      ['5', '8'],
      ['6', '7'],
    ]);
  });

  it('skips the full room on the last pass: 7 ranks into rooms of 4 and 3', () => {
    const projected = project(standingsLine([1, 1, 1, 1, 1, 1, 1], [4, 3]), 0);
    expect(places(projected[1])).toEqual([
      ['1', '4', '5', '7'],
      ['2', '3', '6'],
    ]);
  });

  it('places 37 ranks into rooms of 8, 8, 7, 7, 7 the way the real draw does', () => {
    const projected = project(standingsLine(Array(37).fill(1), [8, 8, 7, 7, 7]), 0);
    expect(places(projected[1])).toEqual([
      ['1', '10', '11', '20', '21', '30', '31', '37'],
      ['2', '9', '12', '19', '22', '29', '32', '36'],
      ['3', '8', '13', '18', '23', '28', '33'],
      ['4', '7', '14', '17', '24', '27', '34'],
      ['5', '6', '15', '16', '25', '26', '35'],
    ]);
  });

  it('sorts non-contiguous bands by rank: 1-2 and 7-8 into one 2x2 round', () => {
    const routes: Array<number | 'eliminated'> = [1, 1, ...Array<'eliminated'>(4).fill('eliminated'), 1, 1];
    const projected = project(standingsLine(routes, [2, 2]), 0);
    expect(places(projected[1])).toEqual([
      ['1', '8'],
      ['2', '7'],
    ]);
  });

  it('seats a round fed by the standings line and by a waterfall room through the real draw: one of each in a room', () => {
    // Round 2 takes ranks 3-4 of the standings and both places of round 1's room (ranks 1-2 go to round 1).
    const rounds = [
      buildRound({ roundNum: 1, isGroupStage: true, rooms: [4], players: 4, standingsRoutes: [1, 1, 2, 2] }),
      buildRound({ roundNum: 2, isWaterfall: true, rooms: [2], players: 2, waterfallRoutes: [[2, 2]] }),
      buildRound({ roundNum: 3, isWaterfall: true, rooms: [2, 2], players: 4 }),
    ];
    const projected = project(rounds, 0);
    expect((projected[2] ?? []).map((room) => room.map((slot) => slot.kind))).toEqual([
      ['standings-rank', 'waterfall-rank'],
      ['standings-rank', 'waterfall-rank'],
    ]);
    // Rooms of two with a seed on every unit are drawn by seed lines: round 1's room holds Qual 1-2 (seed 1), so its two
    // places are the best seeds, then Qual 3 and 4: 1 v 4 and 2 v 3, the first of each room in pool order being Qual 4, Qual 3.
    expect(places(projected[2]).map((room) => room[0])).toEqual(['4', '3']);
  });
});

describe('bracketFollowStatus — units in a column of several rounds and units waiting in a pool', () => {
  const EVERY_NAME = (state: TournamentState): string[] => [
    ...new Set(state.assignments.flatMap((round) => round.map((entry) => entry.name))),
  ];

  /** The upper and lower graph in column play, advanced until `label`'s column is drawn (nothing in it scored). */
  function atColumnOf(count: number, label: string): TournamentState {
    let state = buildQualWaterfall(count, UPPER_LOWER_GRAPH, {}, { columns: true });
    const target = state.rounds.findIndex((round) => round.customLabel === label);
    for (let guard = 0; guard < 30; guard += 1) {
      const { start, end } = currentColumn(state);
      if (target >= start && target <= end) return state;
      let scores = state.scores;
      for (let index = start; index <= end; index += 1) {
        scores = scoreByHash({ ...state, curRound: index, scores }).state.scores;
      }
      state = pressNextRound({ ...state, scores });
    }
    throw new Error(`never reached ${label}`);
  }

  const labelOf = (state: TournamentState, index: number) => state.rounds[index].customLabel;

  it.each([37, 43, 53])(
    'reads nobody in a column being played as out, whichever round of it they sit in (%i players)',
    (count) => {
      const state = atColumnOf(count, 'R5L');
      const { start, end } = currentColumn(state);
      expect(end).toBeGreaterThan(start);
      const inColumn = EVERY_NAME(state).filter((name) =>
        Object.keys(bracketFollowStatus(state, name)?.rounds ?? {}).some(
          (index) => Number(index) >= start && Number(index) <= end,
        ),
      );
      expect(inColumn.length).toBeGreaterThan(0);
      for (const name of inColumn) {
        const status = bracketFollowStatus(state, name);
        if (status && status.lastRi >= start) {
          expect(status.eliminated, `${name} in ${labelOf(state, status.lastRi)}`).toBe(false);
        }
      }
    },
  );

  it.each([37, 43, 53])(
    'reads a unit waiting in a pool as not out, and a unit whose round fed nothing as out (%i players)',
    (count) => {
      const before = atColumnOf(count, 'R5L');
      let scores = before.scores;
      const { start, end } = currentColumn(before);
      for (let index = start; index <= end; index += 1) {
        scores = scoreByHash({ ...before, curRound: index, scores }).state.scores;
      }
      const state = pressNextRound({ ...before, scores });
      const waiting = new Set(
        Object.values(state.pendingBracketSeeds).flatMap((seeds) => seeds.map(({ name }) => name)),
      );
      expect(waiting.size).toBeGreaterThan(0);
      for (const name of waiting) {
        expect(bracketFollowStatus(state, name)?.eliminated, name).toBe(false);
      }
      const r5r = state.rounds.findIndex((round) => round.customLabel === 'R5R');
      const sentHome = state.assignments[r5r].map(({ name }) => name);
      expect(sentHome.length).toBeGreaterThan(0);
      for (const name of sentHome) {
        expect(bracketFollowStatus(state, name)?.eliminated, name).toBe(true);
      }
    },
  );
});

describe('bracketBoxes: the ranking rooms of a column', () => {
  const built = (count: number, setup: Parameters<typeof generated>[1] = {}) =>
    retiredUpperLower(count, { qualAdv: '32', ...setup });
  const labelsOfColumns = (state: TournamentState) =>
    bracketBoxes(state).flatMap((box) =>
      box.kind === 'column' ? [box.roundIndices.map((index) => state.rounds[index].customLabel)] : [],
    );
  const bracketLabels = (state: TournamentState) =>
    state.rounds.flatMap((round) => (round.isWaterfall ? [round.customLabel] : []));

  it('FFA 31 lists the ranking room last in its column, the others as they were', () => {
    expect(labelsOfColumns(built(31))).toEqual([
      ['Round 4 - Upper', 'Round 4 - Lower'],
      ['Semi-Final A', 'Round 5 - Lower', 'Round 5 - Ranking'],
      ['Round 6 - Lower', 'Round 6 - Ranking'],
    ]);
  });

  it('two rooms list the Semi-Final before the ranking room', () => {
    // 7 teams: 6 are in the bracket.
    const state = built(7, { gameFormat: 'team-2v2v2', qualAdv: '6' });
    expect(labelsOfColumns(state).at(-1)).toEqual(['Semi-Final', 'Round 5 - Ranking']);
    expect(bracketLabels(state)).toEqual([
      'Round 4 - Upper',
      'Round 4 - Lower',
      'Round 5 - Ranking',
      'Semi-Final',
      'Final',
    ]);
  });

  it('only the display changes: state.rounds keeps the ranking room first in play order', () => {
    const state = built(31);
    expect(bracketLabels(state).slice(0, 5)).toEqual([
      'Round 4 - Upper',
      'Round 4 - Lower',
      'Round 5 - Ranking',
      'Semi-Final A',
      'Round 5 - Lower',
    ]);
    const column = bracketBoxes(state).find(
      (box) => box.kind === 'column' && box.roundIndices.some((i) => state.rounds[i].waterfallRanking),
    );
    if (column?.kind !== 'column') throw new Error('no column holds a ranking room');
    expect(column.roundIndices).not.toEqual([...column.roundIndices].sort((a, b) => a - b));
    expect(state.rounds.filter((round) => round.waterfallRanking).every((round) => round.isWaterfall)).toBe(
      true,
    );
  });

  it('a column of ranking rooms only keeps its order', () => {
    const rounds = [
      buildRound({
        roundNum: 1,
        rooms: [4],
        players: 4,
        isWaterfall: true,
        waterfallRanking: true,
        waterfallColumn: 1,
      }),
      buildRound({
        roundNum: 2,
        rooms: [4],
        players: 4,
        isWaterfall: true,
        waterfallRanking: true,
        waterfallColumn: 1,
      }),
    ];
    expect(bracketBoxes({ rounds })).toEqual([{ kind: 'column', roundIndices: [0, 1] }]);
  });
});
