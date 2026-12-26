import { describe, expect, it } from 'vitest';
import {
  computeCleanTargets,
  computeEliminationRoundCount,
  computeTargets,
  defaultSemisSize,
  semisSizeOf,
  semisSizeRefusal,
  singleEliminationBracketPhase,
  smallestSemisSize,
  type SingleEliminationConfig,
} from '../single-elimination';
import { newRound } from '../new-round';
import { deriveRoomSize, getGameFormat } from '../formats';
import { distributeRooms } from '../room-distribution';
import type { GameFormatKey, RoomSize } from '../types';

const FFA_ROOM_SIZE: RoomSize = { min: 6, max: 8, ideal: 8 };
const HEAD_TO_HEAD_ROOM_SIZE: RoomSize = { min: 2, max: 2, ideal: 2 };

describe('computeEliminationRoundCount', () => {
  it('matches the N=37 FFA sweep-table anchor (4 elimination rounds, targets [30,24,20,16])', () => {
    expect(computeEliminationRoundCount(37, 16, FFA_ROOM_SIZE)).toBe(4);
  });

  it('caps at pure-halving rounds for a head-to-head room, not the naive survival-ratio count', () => {
    // Legacy regression: 16-player 1v1 used to request 7 rounds off the bare
    // ratio formula; capped at ceil(log2(16/4))=2 once roomSize.ideal===2.
    expect(computeEliminationRoundCount(16, 4, HEAD_TO_HEAD_ROOM_SIZE)).toBe(2);
  });

  it('caps at MAX_ELIM_ROUNDS=8 for a very large N', () => {
    expect(computeEliminationRoundCount(100, 16, FFA_ROOM_SIZE)).toBe(8);
  });

  it('returns 0 when the field is already at or below the floor', () => {
    expect(computeEliminationRoundCount(16, 16, FFA_ROOM_SIZE)).toBe(0);
    expect(computeEliminationRoundCount(10, 16, FFA_ROOM_SIZE)).toBe(0);
  });
});

describe('computeCleanTargets', () => {
  it('matches the exact N=37 FFA targets [30,24,20,16]', () => {
    expect(computeCleanTargets(37, 16, 4, FFA_ROOM_SIZE)).toEqual([30, 24, 20, 16]);
  });

  it('reduces an over-requested round count until the targets are strictly decreasing', () => {
    const targets = computeCleanTargets(19, 16, 6, FFA_ROOM_SIZE);
    let previous = 19;
    for (const target of targets) {
      expect(target).toBeLessThan(previous);
      previous = target;
    }
    expect(targets.length).toBeLessThanOrEqual(6);
    expect(targets[targets.length - 1]).toBe(16);
  });
});

describe('targets in full rooms', () => {
  const FOURS: RoomSize = { min: 3, max: 4, ideal: 4, fullRooms: true };
  const THREES: RoomSize = { min: 2, max: 3, ideal: 3, fullRooms: true };

  it('snaps each step to the nearest full-room count, the larger on a tie', () => {
    // The curve from 20 to 8 in five rounds is 17, 14, 12, 10, 8: 14 and 10 are halfway.
    expect(computeTargets(20, 8, 5, FOURS)).toEqual([16, 16, 12, 12, 8]);
  });

  it('keeps the curve of the rounds asked for and leaves out the counts that cut nothing', () => {
    expect(computeCleanTargets(20, 8, 5, FOURS)).toEqual([16, 12, 8]);
    // Drawing the curve again with fewer rounds would give 12, 9, 6.
    expect(computeCleanTargets(18, 6, 5, THREES)).toEqual([15, 12, 9, 6]);
  });

  it('leaves out a first step that stays at a typed entry between full rooms', () => {
    // From 23 to 8 in sixteen rounds the first step snaps up to 24, and so stays at 23.
    expect(computeTargets(23, 8, 16, FOURS)[0]).toBe(23);
    expect(computeCleanTargets(23, 8, 16, FOURS)).toEqual([20, 16, 12, 8]);
  });
});

describe('singleEliminationBracketPhase', () => {
  const ffaConfig: SingleEliminationConfig = {
    roomSize: FFA_ROOM_SIZE,
    semisSize: 16,
    finalSize: 8,
  };

  it('goes straight to Semis when everyone entering already fits it: no empty elimination round', () => {
    const rounds = singleEliminationBracketPhase(16, 1, ffaConfig);
    expect(rounds.map((round) => [round.isSemis, round.isFinal])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(rounds[0].roundNum).toBe(1);
  });

  it('keeps one elimination round for 17 entering a Semis of 16', () => {
    const rounds = singleEliminationBracketPhase(17, 1, ffaConfig);
    expect(rounds).toHaveLength(3);
    expect(rounds[0].advTotal).toBe(16);
  });

  it('produces the full N=37 FFA round count: 4 elimination + 1 semis + 1 final = 6', () => {
    const rounds = singleEliminationBracketPhase(37, 1, ffaConfig);
    expect(rounds).toHaveLength(6);
    expect(rounds.map((round) => round.roundNum)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(rounds.slice(0, 4).map((round) => round.advTotal)).toEqual([30, 24, 20, 16]);
  });

  it('builds elimination rounds with at most one bye per round, including round 0 — never concentrated', () => {
    // Confirmed by direct source read: unlike double-elimination.ts's race
    // variant (which concentrates ALL byes into WB round 0 via a dedicated
    // helper), singleEliminationBracketPhase always uses the ordinary
    // self-correcting distributeRoomsWithBye, every round, round 0 included.
    // This test protects against "fixing" this file to match that other
    // file's behavior by mistake.
    const config: SingleEliminationConfig = {
      roomSize: HEAD_TO_HEAD_ROOM_SIZE,
      oddCountStrategy: 'bye',
      semisSize: 4,
      finalSize: 2,
    };
    const rounds = singleEliminationBracketPhase(19, 1, config);
    const eliminationRounds = rounds.slice(0, rounds.length - 2);
    expect(eliminationRounds.length).toBeGreaterThan(0);
    for (const round of eliminationRounds) {
      expect(round.byeCount).toBeLessThanOrEqual(1);
    }
  });

  it('computes Semis advPerRoom/luckyCount as the floor/remainder of finalSize over the Semis room count', () => {
    // Reproduces the team-3v3v3 fix: FINAL=3 across 2 Semis rooms must give
    // advPerRoom=1 (direct) + luckyCount=1 (lucky loser) = 3, not a bare
    // division that would let 4 through.
    const config: SingleEliminationConfig = {
      roomSize: { min: 2, max: 3, ideal: 3 },
      semisSize: 6,
      finalSize: 3,
    };
    const rounds = singleEliminationBracketPhase(9, 1, config);
    const semis = rounds[rounds.length - 2];
    expect(semis.isSemis).toBe(true);
    expect(semis.rooms).toEqual([3, 3]);
    expect(semis.advPerRoom).toBe(1);
    expect(semis.luckyCount).toBe(1);
    expect(semis.advTotal).toBe(3);
  });

  it('explicitTargets bypasses the automatic geometric-decay curve entirely, including round count', () => {
    const rounds = singleEliminationBracketPhase(37, 1, { ...ffaConfig, explicitTargets: [32, 24] });
    // 2 explicit elimination rounds + semis + final, not the automatic 4 + 2.
    expect(rounds).toHaveLength(4);
    expect(rounds.slice(0, 2).map((round) => round.advTotal)).toEqual([32, 24]);
    expect(rounds[2].isSemis).toBe(true);
    expect(rounds[3].isFinal).toBe(true);
  });

  it('appends exactly one Final round as a single room sized [finalSize]', () => {
    const rounds = singleEliminationBracketPhase(37, 1, ffaConfig);
    const final = rounds[rounds.length - 1];
    expect(final.isFinal).toBe(true);
    expect(final.rooms).toEqual([8]);
    expect(final.advPerRoom).toBe(1);
    expect(final.advTotal).toBe(1);
  });
});

const FOUR_TEAMS: RoomSize = { min: 3, max: 4, ideal: 4 };
const FIVE_TEAMS: RoomSize = { min: 4, max: 5, ideal: 5 };

describe('semisSizeOf', () => {
  const entry = { roomSize: FFA_ROOM_SIZE, bracketEntryCount: 24 };

  it('takes the last survivor count of the list, else the typed size, else the default', () => {
    expect(semisSizeOf({ ...entry, targets: [20, 12], typed: 16 })).toBe(12);
    expect(semisSizeOf({ ...entry, targets: undefined, typed: 10 })).toBe(10);
    expect(semisSizeOf({ ...entry, targets: undefined, typed: null })).toBe(16);
    expect(semisSizeOf({ ...entry, targets: undefined, typed: null, bracketEntryCount: 13 })).toBe(13);
  });
});

describe('smallestSemisSize', () => {
  it.each<[GameFormatKey, 'flex' | undefined, number, number, number[]]>([
    ['ffa-individual', undefined, 8, 9, [9]],
    ['team-2v2v2', undefined, 3, 4, [2, 2]],
    ['team-2v2v2v2', undefined, 4, 5, [3, 2]],
    ['team-2v2v2v2v2', undefined, 5, 6, [3, 3]],
    ['team-2v2', undefined, 2, 4, [2, 2]],
    ['team-2v2', 'flex', 2, 3, [3]],
  ])('%s (%s), Final of %i: %i, in rooms %j', (key, strategy, finalSize, smallest, rooms) => {
    const roomSize = deriveRoomSize(getGameFormat(key)!, strategy);
    expect(smallestSemisSize(finalSize, roomSize)).toBe(smallest);
    expect(distributeRooms(smallest, roomSize)).toEqual(rooms);
  });
});

describe('semisSizeRefusal', () => {
  it('accepts a Semis larger than the Final in which nobody sits alone', () => {
    expect(semisSizeRefusal(9, 8, FFA_ROOM_SIZE, 'ffa-individual')).toBeNull();
    expect(semisSizeRefusal(6, 2, HEAD_TO_HEAD_ROOM_SIZE, 'team-2v2')).toBeNull();
  });

  it.each([8, 6])('refuses a Semis of %i before a Final of 8, naming the smallest that works', (size) => {
    expect(semisSizeRefusal(size, 8, FFA_ROOM_SIZE, 'ffa-individual')).toBe(
      `The Semis (${size} players) must be larger than the Final (8 players): at least 9.`,
    );
  });

  it('refuses a Semis that leaves a team alone in a room', () => {
    expect(semisSizeRefusal(5, 2, HEAD_TO_HEAD_ROOM_SIZE, 'team-2v2')).toBe(
      'A Semis of 5 teams would leave a team alone in a room.',
    );
  });
});

describe('the Semis is an elimination round with its own name', () => {
  it.each([
    ['FFA', 16, 8, FFA_ROOM_SIZE],
    ['FFA', 14, 8, FFA_ROOM_SIZE],
    ['FFA', 13, 8, FFA_ROOM_SIZE],
    ['FFA', 12, 8, FFA_ROOM_SIZE],
    ['FFA', 20, 8, FFA_ROOM_SIZE],
    ['2v2v2v2', 7, 4, FOUR_TEAMS],
    ['2v2v2v2v2', 9, 5, FIVE_TEAMS],
    ['1v1', 4, 2, HEAD_TO_HEAD_ROOM_SIZE],
    ['1v1', 6, 2, HEAD_TO_HEAD_ROOM_SIZE],
  ])('%s: %i into a Final of %i, field by field', (_name, semisSize, finalSize, roomSize) => {
    const config: SingleEliminationConfig = {
      roomSize,
      oddCountStrategy: 'bye',
      semisSize,
      finalSize,
      explicitTargets: [],
    };
    const rooms = distributeRooms(semisSize, roomSize);
    expect(singleEliminationBracketPhase(semisSize, 1, config)[0]).toStrictEqual(
      newRound({
        roundNum: 1,
        players: semisSize,
        rooms,
        isSemis: true,
        advPerRoom: Math.floor(finalSize / rooms.length),
        advTotal: finalSize,
        luckyCount: finalSize % rooms.length,
      }),
    );
  });
});

describe('defaultSemisSize', () => {
  it('is two ideal rooms, or everyone entering when that is fewer', () => {
    expect(defaultSemisSize(FFA_ROOM_SIZE, 31)).toBe(16);
    expect(defaultSemisSize(FFA_ROOM_SIZE, 14)).toBe(14);
    expect(defaultSemisSize(HEAD_TO_HEAD_ROOM_SIZE, 3)).toBe(3);
  });
});
