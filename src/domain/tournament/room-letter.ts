/**
 * The letters of rooms and groups, as on the scoreboard and in a spreadsheet: A to Z, then AA to ZZ. This file imports
 * nothing, so that no import loop can form.
 */

/** A round has at most this many rooms, in a Custom bracket's graph text and in its editor: A to ZZ. */
export const MAX_ROOMS_PER_ROUND = 702;

/** Formats a 1-indexed room or group number as a letter (1 -> A, 26 -> Z, 27 -> AA, ...). */
export function roomLetter(room: number): string {
  let n = room;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label || '?';
}

/** The number one or two letters stand for, in any case ("b" -> 2, "AA" -> 27), null for anything else. */
export function roomOfLetter(letter: string): number | null {
  if (!/^[A-Za-z]{1,2}$/.test(letter)) return null;
  return [...letter.toUpperCase()].reduce((room, char) => room * 26 + char.charCodeAt(0) - 64, 0);
}
