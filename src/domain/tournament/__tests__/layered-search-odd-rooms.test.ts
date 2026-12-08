import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import {
  createBracketSearch,
  HEAD_TO_HEAD_KEY,
  type Bracket,
  type EntryLevel,
  type SearchSettings,
} from '../layered-search';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered search with full rooms of three teams (2v2v2, 3v3v3) and of five (2v2v2v2v2), searching an entry shape
 * directly. Every bracket is the scratch model's (`plans/b2-35/layered-odd.mjs`, `FULL=1 ... one <size>`, with the
 * switches `KLOW=gen TOPBEST=1 TOPF=1`, and `WANT2=6` for rooms of three).
 */

const ROOMS_OF_THREE: RoomSize = deriveRoomSize(requireGameFormat('team-2v2v2'));
const ROOMS_OF_FIVE: RoomSize = deriveRoomSize(requireGameFormat('team-2v2v2v2v2'));
const ROOMS_OF_TWO: RoomSize = { min: 2, max: 2, ideal: 2, fullRooms: true };

const entryOf = (upper: number, lower: number): EntryLevel[] => [
  { name: 'Upper', players: upper },
  { name: 'Lower', players: lower },
];

function found(
  roomSize: RoomSize,
  wantRounds: number,
  players: [number, number],
  settings: Partial<SearchSettings> = {},
): Bracket {
  const bracket = createBracketSearch({ roomSize, wantRounds, ...settings })(entryOf(...players));
  if (!bracket) throw new Error(`no bracket for ${players.join('/')}`);
  return bracket;
}

/** Each round as "Semi-Final A others" when it is played, then each level as "level rooms top+best". */
const roundsText = (bracket: Bracket): string[][] =>
  bracket.rounds.map((round) => [
    ...(round.firstSemiFinal ? [`Semi-Final A ${round.firstSemiFinal.others}`] : []),
    ...round.levels.map((level) => `${level.level} ${level.rooms.join(',')} ${level.top}+${level.best}`),
  ]);

/** The bracket rounds, Semi-Final B and the Final included. */
const bracketRounds = (bracket: Bracket): number => bracket.rounds.length + 2;

describe('the room sizes of the odd team formats', () => {
  it('are full rooms of three and of five', () => {
    expect(ROOMS_OF_THREE).toEqual({ min: 2, max: 3, ideal: 3, fullRooms: true });
    expect(ROOMS_OF_FIVE).toEqual({ min: 4, max: 5, ideal: 5, fullRooms: true });
  });
});

describe('the layered search with rooms of three', () => {
  it('[9, 18] after a table: the Upper top 2, then top 1 and the best 2nd (model "one 27")', () => {
    const bracket = found(ROOMS_OF_THREE, 6, [9, 18]);
    expect(roundsText(bracket)).toEqual([
      ['Upper 3,3,3 2+0', 'Lower 3,3,3,3,3,3 2+0'],
      ['Upper 3,3 1+1', 'Lower 3,3,3,3,3 1+1'],
      ['Semi-Final A wait', 'Lower 3,3,3 2+0'],
      ['Lower 3,3 1+0'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([6, 9, 3, 4]);
    expect(bracket.rounds[3].waiting).toBe(1);
    expect(bracketRounds(bracket)).toBe(6);
  });

  it('[6, 27]: Semi-Final A sends 2 to the Final and its other 1 plays on (model "one 33")', () => {
    const bracket = found(ROOMS_OF_THREE, 6, [6, 27]);
    expect(roundsText(bracket)).toEqual([
      ['Upper 3,3 1+1', 'Lower 3,3,3,3,3,3,3,3,3 2+0'],
      ['Semi-Final A play-on', 'Lower 3,3,3,3,3,3,3 2+0'],
      ['Lower 3,3,3,3,3 1+1'],
      ['Lower 3,3 1+1'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([9, 7, 9, 3]);
    expect(bracketRounds(bracket)).toBe(6);
  });

  it('[6, 22] with everyone in: Lower rooms of 2 in the first round only (model "none 28")', () => {
    const bracket = found(ROOMS_OF_THREE, 6, [6, 22], { everyoneIn: true });
    expect(roundsText(bracket)).toEqual([
      ['Upper 3,3 1+1', 'Lower 3,3,3,3,3,3,2,2 1+1'],
      ['Semi-Final A play-on', 'Lower 3,3,3,3 2+0'],
      ['Lower 3,3,3 2+0'],
      ['Lower 3,3 1+1'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([13, 4, 3, 3]);
    expect(bracket.key[0]).toBe(2);
    const laterRooms = bracket.rounds
      .slice(1)
      .flatMap((round) => round.levels.flatMap((level) => level.rooms));
    expect(laterRooms.every((size) => size === 3)).toBe(true);
  });
});

describe('the layered search with rooms of five', () => {
  it('[10, 15]: the Upper top 2 and the best 3rd make Semi-Final A, which sends 3 on and 2 play on (model "one 25")', () => {
    const bracket = found(ROOMS_OF_FIVE, 5, [10, 15]);
    expect(roundsText(bracket)).toEqual([
      ['Upper 5,5 2+1', 'Lower 5,5,5 3+1'],
      ['Semi-Final A play-on', 'Lower 5,5,5 2+2'],
      ['Lower 5,5 2+1'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([5, 7, 5]);
    expect(bracketRounds(bracket)).toBe(5);
  });

  it('[5, 10]: Semi-Final A in the first round, 4 bracket rounds (model "one 15")', () => {
    const bracket = found(ROOMS_OF_FIVE, 5, [5, 10]);
    expect(roundsText(bracket)).toEqual([['Semi-Final A wait', 'Lower 5,5 2+1'], ['Lower 5 3+0']]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([5, 2]);
    expect(bracket.rounds[1].waiting).toBe(2);
    expect(bracketRounds(bracket)).toBe(4);
  });
});

describe('head to head with the best of a place lifted before Semi-Final A for full rooms', () => {
  it('[8, 16] keeps its key and no best loser in the top level before Semi-Final A', () => {
    const bracket = found(ROOMS_OF_TWO, 5, [8, 16]);
    const key = HEAD_TO_HEAD_KEY;
    expect([key.lateness, key.bestLosers, key.rounds, key.waits].map((index) => bracket.key[index])).toEqual([
      0, 0, 7, 2,
    ]);
    const semiRound = bracket.rounds.findIndex((round) => round.firstSemiFinal !== null);
    const upperBefore = bracket.rounds.slice(0, semiRound).map((round) => round.levels[0]);
    expect(upperBefore.every((level) => level.level === 'Upper' && level.best === 0)).toBe(true);
  });
});
