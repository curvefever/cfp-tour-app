import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import {
  createBracketSearch,
  HEAD_TO_HEAD_KEY,
  headToHeadRooms,
  type Bracket,
  type EntryLevel,
  type SearchSettings,
} from '../layered-search';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered search in head to head (rooms of two), searching an entry shape directly. Every bracket is the scratch
 * model's `bestBracket` (`plans/b3-model/h2h-layered-model.mjs`): its rounds, best losers per round and waits.
 */

/** What the head-to-head form passes (`plans/2026-12-07-b3-h2h-layered.md`, stage 4). */
const ROOMS_OF_TWO: RoomSize = { min: 2, max: 2, ideal: 2, fullRooms: true };
const FFA: RoomSize = deriveRoomSize(requireGameFormat('ffa-individual'));
const TEAMS: RoomSize = deriveRoomSize(requireGameFormat('team-2v2v2v2'));

const NAMES: Record<number, EntryLevel['name'][]> = {
  2: ['Upper', 'Lower'],
  3: ['Upper', 'Middle', 'Lower'],
};
const entryOf = (players: number[]): EntryLevel[] =>
  players.map((count, index) => ({ name: NAMES[players.length][index], players: count }));

function search(players: number[], settings: Partial<SearchSettings> = {}): Bracket | null {
  return createBracketSearch({ roomSize: ROOMS_OF_TWO, wantRounds: 5, ...settings })(entryOf(players));
}

function found(players: number[], settings: Partial<SearchSettings> = {}): Bracket {
  const bracket = search(players, settings);
  if (!bracket) throw new Error(`no bracket for ${players.join('/')}`);
  return bracket;
}

/**
 * Each round as the model writes it: "Semi-Final A" when it is played, a resting level with the losers it holds, each
 * level's players (`~`: its losers are held) and its best losers, then who waits.
 */
const roundsText = (bracket: Bracket): string[] =>
  bracket.rounds.map((round) => {
    const levels = round.levels.map(
      (level) =>
        `${level.level} ${level.players}${level.downLater ? '~' : ''}${level.best ? ` +${level.best}` : ''}`,
    );
    const semi = round.firstSemiFinal ? ['Semi-Final A'] : [];
    const { resting } = round;
    const rest = resting ? [`${resting.level} ${resting.players} rests, ${resting.held} held`] : [];
    return [...semi, ...rest, ...levels].join(' / ') + (round.waiting ? ` (${round.waiting} waiting)` : '');
  });

/** The bracket's head-to-head key: lateness, best losers, rests, bracket rounds, rounds in which somebody waits. */
const headToHeadKey = (bracket: Bracket) => [
  bracket.key[HEAD_TO_HEAD_KEY.lateness],
  bracket.key[HEAD_TO_HEAD_KEY.bestLosers],
  bracket.key[HEAD_TO_HEAD_KEY.rests],
  bracket.key[HEAD_TO_HEAD_KEY.rounds],
  bracket.key[HEAD_TO_HEAD_KEY.waits],
];

describe('headToHeadRooms', () => {
  it('is rooms of two only', () => {
    expect(headToHeadRooms(ROOMS_OF_TWO)).toBe(true);
    expect(headToHeadRooms(FFA)).toBe(false);
    expect(headToHeadRooms(TEAMS)).toBe(false);
  });
});

/** The model's bracket for each shape: the rounds before Semi-Final B, and its key. */
const MODEL: Array<[number[], string[], number[]]> = [
  [
    [4, 4],
    ['Upper 4 / Lower 4', 'Semi-Final A / Lower 4', 'Lower 2 (1 waiting)'],
    [0, 0, 0, 5, 1],
  ],
  [
    [8, 8],
    ['Upper 8 / Lower 8', 'Upper 4 / Lower 8', 'Semi-Final A / Lower 6', 'Lower 4'],
    [0, 0, 0, 6, 0],
  ],
  [
    [8, 16],
    [
      'Upper 8 / Lower 16',
      'Upper 4 / Lower 12',
      'Semi-Final A / Lower 8',
      'Lower 4 (1 waiting)',
      'Lower 2 (1 waiting)',
    ],
    [0, 0, 0, 7, 2],
  ],
  [
    [16, 16],
    [
      'Upper 16 / Lower 16',
      'Upper 8 / Lower 16',
      'Upper 4 / Lower 12',
      'Semi-Final A / Lower 8',
      'Lower 4 (1 waiting)',
      'Lower 2 (1 waiting)',
    ],
    [0, 0, 0, 8, 2],
  ],
  [
    [8, 32],
    ['Upper 8 / Lower 32 +4', 'Upper 4 / Lower 24', 'Semi-Final A / Lower 14', 'Lower 8', 'Lower 4'],
    [0, 4, 0, 7, 0],
  ],
  [
    [16, 12],
    [
      'Upper 16 / Lower 12 +2',
      'Upper 8 / Lower 16',
      'Upper 4 / Lower 12',
      'Semi-Final A / Lower 8',
      'Lower 4 (1 waiting)',
      'Lower 2 (1 waiting)',
    ],
    [0, 2, 0, 8, 2],
  ],
  [
    [8, 8, 16],
    [
      'Upper 8 / Middle 8 / Lower 16',
      'Upper 4 / Middle 8 / Lower 12',
      'Semi-Final A / Middle 6 / Lower 10',
      'Middle 4 / Lower 8',
      'Middle 2 / Lower 6',
      'Lower 4 (1 waiting)',
      'Lower 2 (1 waiting)',
    ],
    [0, 0, 0, 9, 2],
  ],
  [
    [8, 8, 6],
    [
      'Upper 8 / Middle 8 / Lower 6 +1',
      'Upper 4 / Middle 8 / Lower 8',
      'Semi-Final A / Middle 6 / Lower 8 +1',
      'Middle 4 / Lower 8',
      'Middle 2 / Lower 6',
      'Lower 4 (1 waiting)',
      'Lower 2 (1 waiting)',
    ],
    [2, 2, 0, 9, 2],
  ],
];

describe.each(MODEL)('the head-to-head search of %j', (players, rounds, key) => {
  it('gives the model’s rounds and key', () => {
    const bracket = found(players);
    expect(roundsText(bracket)).toEqual(rounds);
    expect(headToHeadKey(bracket)).toEqual(key);
  });

  it('keeps the entries no room of two has at 0', () => {
    const bracket = found(players);
    expect([bracket.key[0], bracket.key[1], bracket.key[2]]).toEqual([0, 0, 0]);
  });
});

describe('the head-to-head search, round by round', () => {
  it('keeps every match’s winner in its level and drops its loser one level', () => {
    const [first] = found([8, 16]).rounds;
    expect(
      first.levels.map(({ level, rooms, top, down, out }) => ({ level, rooms, top, down, out })),
    ).toEqual([
      { level: 'Upper', rooms: [2, 2, 2, 2], top: 1, down: 4, out: 0 },
      { level: 'Lower', rooms: [2, 2, 2, 2, 2, 2, 2, 2], top: 1, down: 0, out: 8 },
    ]);
  });

  it('[8, 32] keeps the 4 best losers of the first Lower round', () => {
    const [first] = found([8, 32]).rounds;
    expect(first.levels[1]).toMatchObject({ level: 'Lower', best: 4, out: 12 });
  });

  it('[8, 8, 16]: the Middle’s last winner goes through and waits two rounds for Semi-Final B', () => {
    const bracket = found([8, 8, 16]);
    expect(bracket.rounds[4].levels[0]).toMatchObject({ level: 'Middle', rooms: [2], topGoes: 'through' });
    expect(bracket.rounds.slice(5).map((round) => round.waiting)).toEqual([1, 1]);
  });

  it('[8, 10] stays even only by keeping 3 best losers in the first Lower round, as the model', () => {
    const bracket = found([8, 10]);
    expect(bracket.rounds[0].levels[1]).toMatchObject({ level: 'Lower', players: 10, best: 3 });
    expect(headToHeadKey(bracket)).toEqual([0, 3, 0, 7, 2]);
    expect(search([8, 10], { exactRounds: 6 })).toBeNull();
  });

  it('has no bracket for an odd level', () => {
    expect(search([8, 9])).toBeNull();
    expect(search([7, 10])).toBeNull();
  });

  it('takes only brackets of a typed length', () => {
    expect(found([8, 16], { exactRounds: 7 }).rounds).toHaveLength(5);
    expect(search([8, 16], { exactRounds: 5 })).toBeNull();
  });

  it('seats no room one short with everyone in', () => {
    expect(search([8, 15], { everyoneIn: true })).toBeNull();
  });
});

describe('the other formats keep their key', () => {
  it('FFA [16, 20] and 2v2v2v2 [8, 16]', () => {
    const ffa = createBracketSearch({ roomSize: FFA, wantRounds: 5 })(entryOf([16, 20]));
    const teams = createBracketSearch({ roomSize: TEAMS, wantRounds: 5 })(entryOf([8, 16]));
    // As the search gave them before head to head.
    expect(ffa?.key).toEqual([0, 0, 8, 0, 0, 192, 0, 0]);
    expect(teams?.key).toEqual([0, 0, 0, 0, 0, 116, 0, 0]);
  });
});

const TYPED_LENGTHS = [undefined, 5, 6, 7, 8, 9, 10, 11, 12];

/** The brackets of the shapes at every typed length, one search for each length so the shapes share it. */
const bracketsOf = (shapes: number[][]): Bracket[] =>
  TYPED_LENGTHS.flatMap((exactRounds) => {
    const searched = createBracketSearch({ roomSize: ROOMS_OF_TWO, wantRounds: 5, exactRounds });
    return shapes.flatMap((players) => searched(entryOf(players)) ?? []);
  });

const rests = (bracket: Bracket): number => bracket.rounds.filter((round) => round.resting).length;

describe('the head-to-head search, a top level that rests a round', () => {
  it('[8, 8] typed to 7 rounds: the Upper plays, rests, and its losers join the Lower a round late', () => {
    const bracket = found([8, 8], { exactRounds: 7 });
    expect(roundsText(bracket)).toEqual([
      'Upper 8 / Lower 8',
      'Upper 4~ / Lower 8',
      'Upper 2 rests, 2 held / Lower 4',
      'Semi-Final A / Lower 4',
      'Lower 2 (1 waiting)',
    ]);
    expect(headToHeadKey(bracket)).toEqual([0, 0, 1, 7, 2]);
  });

  it('[8, 48] rests twice instead of keeping best losers', () => {
    const bracket = found([8, 48]);
    expect(roundsText(bracket)).toEqual([
      'Upper 8~ / Lower 48',
      'Upper 4 rests, 4 held / Lower 24',
      'Upper 4~ / Lower 16',
      'Upper 2 rests, 2 held / Lower 8',
      'Semi-Final A / Lower 6',
      'Lower 4',
    ]);
    expect(headToHeadKey(bracket)).toEqual([0, 0, 2, 8, 2]);
  });

  it.each([
    [[8, 8], 0],
    [[8, 16], 0],
    [[8, 32], 4],
  ])('%j with nothing typed has no rest (%i best losers)', (players, best) => {
    const bracket = found(players);
    expect(rests(bracket)).toBe(0);
    expect(bracket.key[HEAD_TO_HEAD_KEY.bestLosers]).toBe(best);
  });

  it('never rests the Upper level two rounds running, nor from Semi-Final A on', () => {
    const lows = Array.from({ length: 23 }, (_, index) => 4 + 2 * index);
    const brackets = bracketsOf([4, 8, 16].flatMap((top) => lows.map((low) => [top, low])));
    expect(brackets.some((bracket) => rests(bracket) > 1)).toBe(true);
    for (const { rounds } of brackets) {
      const semi = rounds.findIndex((round) => round.firstSemiFinal);
      rounds.forEach((round, index) => {
        if (!round.resting) return;
        const before = rounds[index - 1];
        expect(before.resting).toBeUndefined();
        expect(before.levels[0]).toMatchObject({ level: 'Upper', downLater: true });
        expect(round.resting).toMatchObject({ level: 'Upper', held: before.levels[0].down });
        expect(index).toBeLessThan(semi);
      });
    }
  });

  it('never rests a level with three levels, typed lengths included', () => {
    const brackets = bracketsOf([
      [4, 4, 8],
      [8, 4, 8],
      [8, 8, 6],
      [8, 8, 8],
      [8, 8, 16],
      [8, 16, 16],
    ]);
    expect(brackets.length).toBeGreaterThan(6);
    expect(brackets.reduce((total, bracket) => total + rests(bracket), 0)).toBe(0);
  });

  it('gives every shape the answer a search of its own gives: held losers are part of a position', () => {
    const shared = createBracketSearch({ roomSize: ROOMS_OF_TWO, wantRounds: 5 });
    for (const players of [
      [8, 10],
      [8, 12],
      [8, 24],
      [8, 48],
    ]) {
      expect(shared(entryOf(players)), players.join('/')).toEqual(search(players));
    }
  });
});
