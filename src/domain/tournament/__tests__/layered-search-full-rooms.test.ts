import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { createBracketSearch, type Bracket, type SearchSettings } from '../layered-search';
import { seatInFullRooms } from '../layered-seating';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered search with full rooms (2v2v2v2: rooms of four teams), searching an entry shape directly. The numbers
 * are the scratch model's (`plans/b2-model/layered-teams-b2.mjs`, `plans/b2-model/expected.txt`).
 */

const TEAMS: RoomSize = deriveRoomSize(requireGameFormat('team-2v2v2v2'));
const FFA: RoomSize = deriveRoomSize(requireGameFormat('ffa-individual'));

function search(upper: number, lower: number, settings: Partial<SearchSettings> = {}): Bracket | null {
  return createBracketSearch({ roomSize: TEAMS, wantRounds: 5, ...settings })([
    { name: 'Upper', players: upper },
    { name: 'Lower', players: lower },
  ]);
}

function found(upper: number, lower: number, settings: Partial<SearchSettings> = {}): Bracket {
  const bracket = search(upper, lower, settings);
  if (!bracket) throw new Error(`no bracket for ${upper}/${lower}`);
  return bracket;
}

/** Each round's levels as "level rooms top+best". */
const roundsText = (bracket: Bracket): string[][] =>
  bracket.rounds.map((round) =>
    round.levels.map((level) => `${level.level} ${level.rooms.join(',')} ${level.top}+${level.best}`),
  );

const allRooms = (bracket: Bracket): number[] =>
  bracket.rounds.flatMap((round) => round.levels.flatMap((level) => level.rooms));

describe('seatInFullRooms', () => {
  it('seats a level in full rooms only', () => {
    expect(seatInFullRooms(12, TEAMS, false)).toEqual({ rooms: [4, 4, 4], lastResortRooms: 0 });
    expect(seatInFullRooms(10, TEAMS, false)).toBeNull();
  });

  it('seats the fewest rooms with the rooms one short last when allowed, each counted as a last resort', () => {
    expect(seatInFullRooms(10, TEAMS, true)).toEqual({ rooms: [4, 3, 3], lastResortRooms: 2 });
    expect(seatInFullRooms(9, TEAMS, true)).toEqual({ rooms: [3, 3, 3], lastResortRooms: 3 });
    expect(seatInFullRooms(5, TEAMS, true)).toBeNull();
  });
});

describe('the layered search with full rooms', () => {
  it('[8, 16] after a table: full rooms in every round, no best of a place', () => {
    const bracket = found(8, 16);
    expect(roundsText(bracket)).toEqual([
      ['Upper 4,4 2+0', 'Lower 4,4,4,4 2+0'],
      ['Lower 4,4,4 2+0'],
      ['Lower 4,4 2+0'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([8, 6, 4]);
    expect(bracket.key).toEqual([0, 0, 0, 0, 0, 116, 0, 0]);
  });

  it('[8, 12]: one best 3rd place where the Lower rooms cannot share the seats evenly (model "one 20")', () => {
    const bracket = found(8, 12);
    expect(roundsText(bracket)).toEqual([
      ['Upper 4,4 2+0', 'Lower 4,4,4 2+2'],
      ['Lower 4,4,4 2+0'],
      ['Lower 4,4 2+0'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([4, 6, 4]);
    expect(bracket.key[3]).toBe(1);
  });

  it('[4, 9] with everyone in: Lower 3,3,3 in the first round only, counted in key entry 0', () => {
    const bracket = found(4, 9, { everyoneIn: true });
    expect(bracket.rounds[0].firstSemiFinal).not.toBeNull();
    expect(roundsText(bracket)).toEqual([['Lower 3,3,3 2+0'], ['Lower 4,4 2+0']]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([3, 4]);
    expect(bracket.key[0]).toBe(3);
    expect(allRooms(bracket).slice(3)).toEqual([4, 4]);
  });

  it('[4, 9] without everyone in does not seat', () => {
    expect(search(4, 9)).toBeNull();
  });

  it('[4, 9] with everyone in over 6 rounds does not seat: rooms one short only in the first round', () => {
    expect(search(4, 9, { everyoneIn: true, wantRounds: 6 })).toBeNull();
  });

  it('[8, 9] with everyone in: the 2 best 3rd places of rooms of three go on (model "none 17")', () => {
    const bracket = found(8, 9, { everyoneIn: true });
    expect(roundsText(bracket)).toEqual([
      ['Upper 4,4 2+0', 'Lower 3,3,3 2+2'],
      ['Lower 4,4,4 2+0'],
      ['Lower 4,4 2+0'],
    ]);
    expect(bracket.rounds.map((round) => round.out)).toEqual([1, 6, 4]);
    expect(bracket.key[0]).toBe(3);
    expect(bracket.key[3]).toBe(1);
  });

  it('a top level of four rooms [16, 16]: no best of a place in the Upper', () => {
    const bracket = found(16, 16, { wantRounds: 6 });
    expect(roundsText(bracket)).toEqual([
      ['Upper 4,4,4,4 2+0', 'Lower 4,4,4,4 2+0'],
      ['Upper 4,4 2+0', 'Lower 4,4,4,4 2+0'],
      ['Lower 4,4,4 2+0'],
      ['Lower 4,4 2+0'],
    ]);
    expect(bracket.key[3]).toBe(0);
  });

  it('seats only full rooms after a table, at every bracket round', () => {
    const brackets = [6, 8, 10, 12, 14, 16, 20, 24, 28, 32]
      .map((lower) => search(8, lower, { wantRounds: 6 }))
      .filter((bracket) => bracket !== null);
    expect(brackets.length).toBeGreaterThan(4);
    for (const bracket of brackets) expect(allRooms(bracket).every((size) => size === 4)).toBe(true);
  });
});

describe('an FFA shape through the same search', () => {
  it('keeps its key values, with key entry 3 at 0', () => {
    const bracket = createBracketSearch({ roomSize: FFA, wantRounds: 5 })([
      { name: 'Upper', players: 16 },
      { name: 'Lower', players: 23 },
    ]);
    expect(bracket?.key).toEqual([0, 0, 2, 0, 0, 249, 0, 0]);
    expect(bracket?.rounds.flatMap((round) => round.levels.map((level) => level.best))).toEqual([0, 0, 0, 0]);
  });
});
