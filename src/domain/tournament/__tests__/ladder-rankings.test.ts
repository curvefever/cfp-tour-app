import { describe, expect, it } from 'vitest';
import { computeRankings } from '../rankings';
import type { TournamentState } from '../types';
import { playDependency, playToBracketEntry, STRATEGIES } from './dependency-play-fixtures';
import { builtLadder } from './ladder-test-support';
import { pressNextRound, scoreColumn } from './play-through';

/**
 * Rankings inside one ladder round (`plans/2026-12-08-b3-h2h-ladder.md`, stage 3): a head-to-head ladder round sends
 * out the losers of its two lowest matches, two rounds of one column; with the ladder mark the loser of the higher room
 * ranks higher, and never level. Without the mark nothing changes.
 */

const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;

/** The same tournament without the ladder mark: Rankings as a hand-made Custom bracket would give them. */
const withoutTheMark = (state: TournamentState): TournamentState => {
  const { ladderVersion: _version, ...gamemodeConfig } = state.gamemodeConfig;
  return { ...state, gamemodeConfig };
};

/** Every list of Rankings as names and ranks, in order. */
const rankingOrder = (state: TournamentState) => {
  const rankings = computeRankings(state);
  const of = (list: Array<{ name: string; rank: number | null }> = []) =>
    list.map(({ name, rank }) => [name, rank]);
  return {
    finalists: of(rankings?.finalists),
    eliminated: of(rankings?.eliminatedList),
    stillActive: rankings?.stillActive.map(({ name }) => name),
  };
};

const rankOf = (state: TournamentState, label: string): number | null | undefined =>
  computeRankings(state)?.eliminatedList.find((entry) => entry.round.customLabel === label)?.rank;

describe('a 1v1 ladder of 22 (31 registered), after its first ladder round', () => {
  const afterFirst = pressNextRound(scoreColumn(playToBracketEntry(builtLadder(31, ONE_V_ONE))));

  it('ranks the loser of Room 10 above the loser of Room 11, with distinct ranks', () => {
    const higher = rankOf(afterFirst, 'Round 5 - Room 10');
    const lower = rankOf(afterFirst, 'Round 5 - Room 11');
    // 20 are still in the ladder: the two out rank 21st and 22nd.
    expect([higher, lower]).toEqual([21, 22]);
  });

  it('without the ladder mark keeps the order of the rounds, the later round first', () => {
    const plain = withoutTheMark(afterFirst);
    expect([rankOf(plain, 'Round 5 - Room 11'), rankOf(plain, 'Round 5 - Room 10')]).toEqual([21, 22]);
  });
});

describe('an FFA ladder', () => {
  it('ranks everyone as it did without the mark, played to the Final', () => {
    const played = playDependency(playToBracketEntry(builtLadder(43)), STRATEGIES['all at once']);
    expect(rankingOrder(played)).toEqual(rankingOrder(withoutTheMark(played)));
  });
});
