import { afterEach, describe, expect, it, vi } from 'vitest';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { correctPastRoom, standingRedrawOffer } from '../../domain/tournament/past-room-corrections';
import { setRoundScore } from '../../domain/tournament/score-edits';
import { roomKeyPrefix, scoreKey } from '../../domain/tournament/scoring';
import { newTournamentSetup } from '../../domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { nextRoundUpdate, redrawUpdate } from './next-round-update';

afterEach(() => vi.restoreAllMocks());

describe.each([37, 53])('Next Round worked out again (%i players)', (count) => {
  const setup = { ...newTournamentSetup(), qualAdv: '16' };
  const built = buildState({ label: `FFA ${count}`, count, setup, teams: false })!;
  const scored = scoreCurrentRound({ ...built, started: true }, 0);
  const result = advanceTournamentRound(scored);
  if (result.status !== 'advanced') throw new Error('could not move on');
  const advanced = result.state;

  it('moves the tournament on from the state shown', () => {
    expect(nextRoundUpdate(scored)(scored)).toEqual(advanced);
  });

  it('draws from a score that arrived after the press', () => {
    const [key] = Object.keys(scored.scores).slice(-1);
    const pressedOn = { ...scored, scores: { ...scored.scores, [key]: null } };
    expect(nextRoundUpdate(pressedOn)(scored)).toEqual(advanced);
  });

  it('leaves a tournament that has already moved on as it is', () => {
    expect(nextRoundUpdate(scored)(advanced)).toBe(advanced);
    expect(redrawUpdate(scored)(advanced)).toBe(advanced);
  });

  it('leaves a tournament as it is once a round was sent on in dependency play', () => {
    const sentOn = { ...scored, waterfallSteps: [{}] } as unknown as TournamentState;
    expect(nextRoundUpdate(scored)(sentOn)).toBe(sentOn);
  });

  it('leaves a tournament the engine cannot move on as it is', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = { ...scored, assignments: undefined } as unknown as TournamentState;
    expect(nextRoundUpdate(scored)(broken)).toBe(broken);
    expect(warn).toHaveBeenCalled();
  });
});

/** The scores of the first two seats of a past room typed the other way round, and saved as a correction. */
function corrected(state: TournamentState, roundIndex: number, room: number, seats: [number, number]) {
  const [first, second] = seats.map((position) => scoreKey(roundIndex, room, position));
  const prefix = roomKeyPrefix(roundIndex, room);
  const scores = Object.fromEntries(Object.entries(state.scores).filter(([key]) => key.startsWith(prefix)));
  const swapped = { ...scores, [first]: state.scores[second]!, [second]: state.scores[first]! };
  const result = correctPastRoom(state, { roundIndex, room, scores: swapped, answers: {} }, 1);
  if (result.status === 'refused') throw new Error(result.message);
  return result.state;
}

/** `state` with another admin's first score of `roundIndex`, the round a re-draw would draw again. */
function withTheirScore(state: TournamentState, roundIndex: number) {
  const { room } = state.assignments[roundIndex].find((entry) => entry.room !== null)!;
  return setRoundScore(state, scoreKey(roundIndex, room!, 0), '55', roundIndex, room!);
}

function expectNothingRedrawn(shown: TournamentState, drawn: number) {
  expect(standingRedrawOffer(shown)).not.toBeNull();
  const theirs = withTheirScore(shown, drawn);
  expect(redrawUpdate(shown)(shown)).not.toBe(shown);
  expect(redrawUpdate(shown)(theirs)).toBe(theirs);
}

describe('a re-draw worked out again once the drawn round has a score', () => {
  it.each([31, 37, 43, 53])('changes nothing, so the offer stays (Swiss, %i players)', (count) => {
    const setup = { gameFormat: 'individual-1v1', poolingPhase: 'swiss', qualAdv: '16' } as const;
    const built = buildState({
      label: 's',
      count,
      teams: false,
      setup: { ...setup, oddCountStrategy: 'bye' },
    })!;
    const two = pressNextRound(scoreCurrentRound(pressNextRound(scoreCurrentRound(built, 0)), 0));
    expectNothingRedrawn(corrected(two, 1, 1, [0, 1]), 2);
  });

  it('changes nothing in dependency play (Custom bracket, 43 players)', () => {
    const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
    const [upper, lower] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
    const sent = pressNextRound(scoreRound(scoreRound(entry, upper), lower));
    // The seats at places 4 and 5 of Room A, so that the correction changes who goes where.
    const placed = sent.assignments[upper]
      .filter((seat) => seat.room === 1)
      .map((_, position) => [position, sent.scores[scoreKey(upper, 1, position)]!])
      .sort((left, right) => right[1] - left[1]);
    const shown = corrected(sent, upper, 1, [placed[3][0], placed[4][0]]);
    expectNothingRedrawn(shown, indexOf(sent, 'SemiA'));
  });
});
