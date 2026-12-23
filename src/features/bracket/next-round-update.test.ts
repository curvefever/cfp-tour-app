import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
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
