import { describe, expect, it } from 'vitest';
import { bracketFollowStatus } from '../../domain/tournament/bracket';
import { fairCutResultOf } from '../../domain/tournament/fair-cut';
import { describeStandings } from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import {
  layered31Lower,
  roomNames,
  STRONG_FIFTH,
  STRONG_FOURTH,
  upperWithAbsentee,
  WEAK_FIFTH,
  WEAK_FOURTH,
} from '../../domain/tournament/__tests__/custom-fair-cut-fixtures';
import { indexOf, pressed } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { scoreRooms } from '../../domain/tournament/__tests__/fair-cut-fixtures';
import { followBannerText } from '../tournament/components/follow-text';
import { luckyLoserNames } from './room-row-inputs';

const detailFor = (state: TournamentState, key: string) =>
  followBannerText(state, bracketFollowStatus(state, key), describeStandings(state), key).detail;

describe('the ★ rows of a Custom bracket round the fair cut shares', () => {
  const { entered, lower, roomA, roomB } = layered31Lower();

  it.each([
    ['the 8’s 5th', STRONG_FIFTH, WEAK_FOURTH, () => roomA[4]],
    ['the 7’s 4th', WEAK_FIFTH, STRONG_FOURTH, () => roomB[3]],
  ])('luckyLoserNames: the cut’s lucky loser, %s (layered 31, Round 4 - Lower)', (_label, a, b, lucky) => {
    expect(luckyLoserNames(scoreRooms(entered, lower, [a, b]), lower)).toEqual([lucky()]);
  });
});

describe('the follow box on a ★ place of a Custom bracket round', () => {
  const { state, upper } = upperWithAbsentee();
  const chance = [roomNames(state, upper, 1)[4], roomNames(state, upper, 2)[3]];
  const lucky = fairCutResultOf(state, upper)?.luckyNames ?? [];
  const notTaken = chance.find((name) => !lucky.includes(name)) ?? '';

  it('reads as a lucky-loser chance while the round is played and its race is open', () => {
    expect(lucky).toHaveLength(1);
    // Room A is still playing: nothing is certain yet for room B's 4th.
    const scores = Object.fromEntries(
      Object.entries(state.scores).filter(([key]) => !key.startsWith(`r${upper}-rm1-`)),
    );
    expect(detailFor({ ...state, scores }, chance[1])).toMatch(/· lucky loser\?$/);
  });

  it('says where each goes as soon as both rooms are in, before the round is sent on', () => {
    expect(detailFor(state, notTaken)).toMatch(/→ Round 5 - Lower$/);
    expect(detailFor(state, lucky[0])).toMatch(/→ Semi/);
  });

  it('once the round is sent on, the unit not taken reads the round its room sends the rest to', () => {
    const sent = pressed(state);
    expect(detailFor(sent, notTaken)).toMatch(/→ Round 5 - Lower$/);
    expect(sent.assignments[indexOf(sent, 'Round 5 - Lower')] ?? []).toHaveLength(0);
  });
});
