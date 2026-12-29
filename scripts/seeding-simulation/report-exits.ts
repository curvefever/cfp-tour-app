import { expectedToPlay } from '../../src/domain/tournament/bracket-entry-default';

/**
 * "Out at the pooling": those expected to play, as Setup counts them, minus those in the bracket. Both bracket reports
 * count and word it here.
 */

/** A ladder that takes under this share of those expected to play into the bracket is marked. In percent. */
export const FEW_IN_BRACKET = 70;

/** The share of those expected to play who are not in the bracket, from 0 to 1. */
export function shareOut(registered: number, inBracket: number): number {
  const play = expectedToPlay(registered);
  return (play - inBracket) / play;
}

export const shareText = (share: number) => `${(100 * share).toFixed(0)}%`;

/** "21 of 39 (54%)": how many go out, of those expected to play. */
export function outText(registered: number, inBracket: number): string {
  const play = expectedToPlay(registered);
  return `${play - inBracket} of ${play} (${shareText(shareOut(registered, inBracket))})`;
}

/** "18 of 39, 21 out (54%)": how many are in the bracket of those expected to play, and how many go out. */
export function inAndOutText(registered: number, inBracket: number): string {
  const play = expectedToPlay(registered);
  return `${inBracket} of ${play}, ${play - inBracket} out (${shareText(shareOut(registered, inBracket))})`;
}

/** Compared as a rounded percentage, so 30 of 43 (69.8%) is not under 70%. */
export const takesFew = (registered: number, inBracket: number) =>
  Math.round((100 * inBracket) / expectedToPlay(registered)) < FEW_IN_BRACKET;
