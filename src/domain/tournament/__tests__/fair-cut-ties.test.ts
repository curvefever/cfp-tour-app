import { describe, expect, it } from 'vitest';
import { getAllTies, hasPendingTies } from '../advancement';
import {
  type FairCutTie,
  fairCutAdvancement,
  fairCutSpareTieKey,
  fairCutTieKey,
  usesFairCut,
} from '../fair-cut';
import { resolveTournamentTie, setRoundScore } from '../score-edits';
import { scoreKeysForPosition } from '../scoring';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import {
  SE_2V2V2V2,
  SE_FFA,
  type Setup,
  firstEliminationIndex,
  generate,
  mulberry32,
  scoreRooms,
  seatedAndScored,
  withRoundShape,
} from './fair-cut-fixtures';
import { answerZerosPlayed, pressNextRound, scoreCurrentRound } from './play-through';

/**
 * The fair cut's tie cards (C3b): two units exactly level where the cut decides who goes on, within a room size at the
 * keep boundary or between sizes in a spare cut, are the organiser's to pick, once every contested room is scored.
 */

function fairCutTiesOf(state: TournamentState, roundIndex: number): FairCutTie[] {
  return Object.values(getAllTies(state, roundIndex)).filter(
    (tie): tie is FairCutTie => 'kind' in tie && tie.kind === 'fair-cut',
  );
}

function advancingNames(state: TournamentState, roundIndex: number): Set<string> {
  return new Set(fairCutAdvancement(state, roundIndex).advancing.map((entry) => entry.name));
}

/** The name seated at `position` of `room` in the round. */
function seatOf(state: TournamentState, roundIndex: number, room: number, position: number): string {
  return state.assignments[roundIndex].filter((entry) => entry.room === room)[position].name;
}

/** FFA 23 played to its first elimination round: rooms of 8, 8 and 7, 19 go on. */
function ffa23AtElimination(): { state: TournamentState; index: number } {
  let state = generate('FFA 23', 23, SE_FFA);
  const index = firstEliminationIndex(state);
  while (state.curRound < index) state = pressNextRound(scoreCurrentRound(state, 0));
  return { state, index };
}

// Rooms A and B score alike, so their 7ths are level; their weak 7ths make the rooms of 8 take the spare cut, which
// leaves one spot for the two of them.
const MIRRORED_EIGHT = [100, 90, 80, 70, 60, 50, 2, 1];
const SEVEN = [100, 90, 80, 70, 60, 50, 40];

describe('a tie within a room size', () => {
  const { state: atElimination, index } = ffa23AtElimination();
  const scored = scoreRooms(atElimination, index, [MIRRORED_EIGHT, MIRRORED_EIGHT, SEVEN]);
  const roomA7th = seatOf(scored, index, 1, 6);
  const roomB7th = seatOf(scored, index, 2, 6);

  it('rooms of 8, 8 and 7: one card with 1 spot for the two level 7ths, and Next Round is held', () => {
    expect(scored.rounds[index].rooms).toEqual([8, 8, 7]);
    const ties = fairCutTiesOf(scored, index);
    expect(ties).toHaveLength(1);
    expect(ties[0]).toMatchObject({ key: fairCutTieKey(index, 8), roundIndex: index, spots: 1 });
    expect(ties[0].players).toEqual([
      { name: roomA7th, room: 1 },
      { name: roomB7th, room: 2 },
    ]);
    const blocked = advanceTournamentRound(scored);
    expect(blocked.status === 'blocked' && blocked.reason).toBe('pending-ties');
  });

  it("the organiser's pick goes on, the other goes out", () => {
    const picked = resolveTournamentTie(scored, fairCutTieKey(index, 8), roomB7th);
    expect(hasPendingTies(picked, index)).toBe(false);
    expect(advancingNames(picked, index).has(roomB7th)).toBe(true);
    expect(advancingNames(picked, index).has(roomA7th)).toBe(false);
    const advanced = advanceTournamentRound(picked);
    expect(advanced.status).toBe('advanced');
    if (advanced.status !== 'advanced') return;
    const next = new Set(advanced.state.assignments[index + 1].map((entry) => entry.name));
    expect(next.has(roomB7th)).toBe(true);
    expect(next.has(roomA7th)).toBe(false);
  });

  it('a score edit that breaks the level drops the decision', () => {
    const picked = resolveTournamentTie(scored, fairCutTieKey(index, 8), roomB7th);
    const edited = setRoundScore(picked, `r${index}-rm1-p6`, 3, index, 1);
    expect(edited.tieResolutions[fairCutTieKey(index, 8)]).toBeUndefined();
    expect(fairCutTiesOf(edited, index)).toEqual([]);
    // Room A's 7th now beats room B's: it takes the spot on the scores alone.
    expect(advancingNames(edited, index).has(roomA7th)).toBe(true);
  });

  it('no card while a room is still being scored: the lower room number stands in', () => {
    const roomC7th = `r${index}-rm3-p6`;
    const { [roomC7th]: _unscored, ...scores } = scored.scores;
    const inPlay = { ...scored, scores };
    expect(fairCutAdvancement(inPlay, index).ties).toHaveLength(1);
    expect(fairCutTiesOf(inPlay, index)).toEqual([]);
    expect(advancingNames(inPlay, index).has(roomA7th)).toBe(true);
    expect(advancingNames(inPlay, index).has(roomB7th)).toBe(false);
  });
});

describe('a longer level run at the keep boundary', () => {
  it('four mirrored rooms of 4 sending on 10: one card for the four level 3rds, 2 spots, two picks decide it', () => {
    const base = generate('2v2v2v2 17', 17, SE_2V2V2V2);
    const index = firstEliminationIndex(base);
    const shaped = withRoundShape(base, index, { rooms: [4, 4, 4, 4], advTotal: 10 });
    const state = {
      ...seatedAndScored(shaped, index, [
        [40, 30, 20, 10],
        [40, 30, 20, 10],
        [40, 30, 20, 10],
        [40, 30, 20, 10],
      ]),
      curRound: index,
    };
    const ties = fairCutTiesOf(state, index);
    expect(ties).toHaveLength(1);
    expect(ties[0]).toMatchObject({ key: fairCutTieKey(index, 4), spots: 2 });
    expect(ties[0].players.map((player) => player.name)).toEqual(['R1P3', 'R2P3', 'R3P3', 'R4P3']);

    const onePick = resolveTournamentTie(state, ties[0].key, 'R4P3');
    expect(hasPendingTies(onePick, index)).toBe(true);
    const twoPicks = resolveTournamentTie(onePick, ties[0].key, 'R3P3');
    expect(hasPendingTies(twoPicks, index)).toBe(false);
    expect(fairCutAdvancement(twoPicks, index).luckyNames.sort()).toEqual(['R3P3', 'R4P3']);
    expect(advancingNames(twoPicks, index).has('R1P3')).toBe(false);
    expect(advancingNames(twoPicks, index).has('R2P3')).toBe(false);
  });
});

describe('level all-zero candidates', () => {
  it('two rooms of 4 that both scored all zeros, with the keep boundary on their 3rds: one card', () => {
    const base = generate('2v2v2v2 17', 17, SE_2V2V2V2);
    const index = firstEliminationIndex(base);
    const twoSpots = withRoundShape(base, index, { rooms: [4, 4, 4], advTotal: 8 });
    const scored = seatedAndScored(twoSpots, index, [
      [0, 0, 0, 0],
      [0, 0, 0, 0],
      [50, 30, 15, 5],
    ]);
    const state = answerZerosPlayed({ ...scored, curRound: index });
    const ties = fairCutTiesOf(state, index);
    expect(ties).toHaveLength(1);
    expect(ties[0]).toMatchObject({ key: fairCutTieKey(index, 4), spots: 1 });
    expect(ties[0].players.map((player) => player.room)).toEqual([1, 2]);
    const pickRoomB = ties[0].players[1].name;
    expect(fairCutAdvancement(resolveTournamentTie(state, ties[0].key, pickRoomB), index).luckyNames).toEqual(
      ['R3P3', pickRoomB],
    );
  });
});

describe('a tie in a spare cut', () => {
  // Rooms of 4 and 3 that both scored all zeros, 4 to go on: each size loses one, and the third elimination is a spare
  // cut between two contenders level on percentile and share.
  const base = generate('2v2v2v2 17', 17, SE_2V2V2V2);
  const index = firstEliminationIndex(base);
  const shaped = withRoundShape(base, index, { rooms: [4, 3], advTotal: 4 });
  const state = answerZerosPlayed({
    ...seatedAndScored(shaped, index, [
      [0, 0, 0, 0],
      [0, 0, 0],
    ]),
    curRound: index,
  });

  it('one card with n − 1 spots, the later room going out until it is settled', () => {
    const ties = fairCutTiesOf(state, index);
    expect(ties).toHaveLength(1);
    expect(ties[0]).toMatchObject({ key: fairCutSpareTieKey(index, 0), spots: 1 });
    expect(ties[0].players.map((player) => player.room).sort()).toEqual([1, 2]);
    const [cut] = fairCutAdvancement(state, index).spareCuts;
    expect(cut.out.unit.room).toBe(2);
  });

  it('the pick decides which size loses the spot', () => {
    const [tie] = fairCutTiesOf(state, index);
    const roomB = tie.players.find((player) => player.room === 2)?.name ?? '';
    const roomA = tie.players.find((player) => player.room === 1)?.name ?? '';
    const picked = resolveTournamentTie(state, tie.key, roomB);
    const result = fairCutAdvancement(picked, index);
    expect(result.spareCuts[0].out.unit.name).toBe(roomA);
    expect(advancingNames(picked, index).has(roomB)).toBe(true);
    expect(advancingNames(picked, index).has(roomA)).toBe(false);
    expect(result.advancing).toHaveLength(4);
  });
});

describe('a spare cut between the same share at different percentiles', () => {
  it('raises no card, and the lower percentile goes out', () => {
    // Room A (4): shares 1.6, 1.2, 0.8, 0.4; room B (3): 2.0, 0.8, 0.2. The spare cut is between A's 3rd and B's 2nd,
    // both at 0.8: A's sits at the 37.5th percentile of the rooms of 4, B's at the 50th of the rooms of 3.
    const base = generate('2v2v2v2 17', 17, SE_2V2V2V2);
    const index = firstEliminationIndex(base);
    const shaped = withRoundShape(base, index, { rooms: [4, 3], advTotal: 4 });
    const state = {
      ...seatedAndScored(shaped, index, [
        [40, 30, 20, 10],
        [50, 20, 5],
      ]),
      curRound: index,
    };
    const [cut] = fairCutAdvancement(state, index).spareCuts;
    expect(cut.contenders.map((entry) => [entry.unit.name, entry.unit.relative])).toEqual([
      ['R1P3', 0.8],
      ['R2P2', 0.8],
    ]);
    expect(cut.contenders.map((entry) => entry.percentile)).toEqual([0.375, 0.5]);
    expect(fairCutTiesOf(state, index)).toEqual([]);
    expect(cut.out.unit.name).toBe('R1P3');
  });
});

describe('no spurious cards', () => {
  /** Every seat of the round in play scored with a distinct random number, so no two shares are level. */
  function scoredAtRandom(state: TournamentState, seed: number): TournamentState {
    const random = mulberry32(seed);
    const used = new Set<number>();
    const distinct = () => {
      let value = 0;
      while (value === 0 || used.has(value)) value = 1000 + Math.floor(random() * 1_000_000);
      used.add(value);
      return value;
    };
    const round = state.rounds[state.curRound];
    const scores = { ...state.scores };
    const seen = new Map<number, number>();
    for (const entry of state.assignments[state.curRound] ?? []) {
      if (entry.room === null) continue;
      const position = seen.get(entry.room) ?? 0;
      seen.set(entry.room, position + 1);
      const keys = scoreKeysForPosition({
        roundIndex: state.curRound,
        room: entry.room,
        position,
        numGames: round.numGames ?? 1,
      });
      for (const key of keys) scores[key] = distinct();
    }
    return { ...state, scores };
  }

  const DOUBLE: Setup = { gameFormat: 'ffa-individual', scheduleLogic: 'double-elimination-shared-final' };
  const HEAD_TO_HEAD: Setup = { gameFormat: 'individual-1v1', scheduleLogic: 'single-elimination' };
  const RACE: Setup = { gameFormat: 'individual-1v1', scheduleLogic: 'double-elimination' };

  it.each([
    ['FFA single elimination', SE_FFA],
    ['FFA double elimination', { ...DOUBLE, poolingPhase: 'none' }],
    ['1v1 single elimination', { ...HEAD_TO_HEAD, poolingPhase: 'none' }],
    ['1v1 double elimination', { ...RACE, poolingPhase: 'none' }],
  ] as const)('%s at 31, 37, 43 and 53, played to the Final', (label, setup) => {
    let covered = 0;
    for (const count of [31, 37, 43, 53]) {
      let state = generate(`${label} ${count}`, count, setup);
      for (let guard = 0; guard < 40 && !state.rounds[state.curRound].isFinal; guard += 1) {
        const scored = scoredAtRandom(state, count * 100 + state.curRound);
        if (usesFairCut(scored, scored.curRound)) covered += 1;
        expect(fairCutTiesOf(scored, scored.curRound)).toEqual([]);
        const result = advanceTournamentRound(scored);
        if (result.status !== 'advanced') break;
        state = result.state;
      }
      expect(state.rounds[state.curRound].isFinal).toBe(true);
    }
    expect(covered).toBeGreaterThan(0);
  });
});
