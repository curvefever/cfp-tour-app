import { describe, expect, it } from 'vitest';
import { MAX_ROOMS_PER_ROUND, roomLetter, roomOfLetter } from '../room-letter';

describe('the letters of rooms and groups', () => {
  it.each([
    [1, 'A'],
    [26, 'Z'],
    [27, 'AA'],
    [52, 'AZ'],
    [53, 'BA'],
    [702, 'ZZ'],
  ])('writes room %i as "%s"', (room, letter) => {
    expect(roomLetter(room)).toBe(letter);
  });

  it('reads every room a round can have back from its letters', () => {
    expect(MAX_ROOMS_PER_ROUND).toBe(702);
    const rooms = Array.from({ length: MAX_ROOMS_PER_ROUND }, (_, index) => index + 1);
    expect(rooms.map((room) => roomOfLetter(roomLetter(room)))).toEqual(rooms);
  });

  it('reads lower case', () => {
    expect([roomOfLetter('b'), roomOfLetter('aa'), roomOfLetter('aZ')]).toEqual([2, 27, 52]);
  });

  it.each(['', '1', '[', 'A1', 'AAA'])('reads "%s" as no room', (letter) => {
    expect(roomOfLetter(letter)).toBeNull();
  });
});
