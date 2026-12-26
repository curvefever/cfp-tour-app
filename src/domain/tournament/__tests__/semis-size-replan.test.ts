import { describe, expect, it } from 'vitest';
import { applyAdvancementEdit } from '../live-advancement-edit';
import { addWalkUpIndividual, addWalkUpTeam, type ReserveAddResult } from '../reserves';
import type { TournamentState } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { buildState, firstSeatedUnit, scoreThenPress, type SweepConfig } from './play-through';

/**
 * Single elimination with no pooling phase: the bracket is planned again while the warm-ups run, and its Semis follows
 * the units who enter it, as the size typed in Setup or the app's own allows.
 */

function warmUps(count: number, setup: SweepConfig['setup'] = {}, teams = false): TournamentState {
  const state = buildState({
    label: '',
    count,
    teams,
    setup: {
      gameFormat: 'ffa-individual',
      poolingPhase: 'none',
      nonCountingRounds: '2',
      scheduleLogic: 'single-elimination',
      qualAdv: '',
      ...setup,
    },
  });
  if (!state) throw new Error(`could not generate ${count}`);
  return state;
}

function leave(state: TournamentState, gone: number): TournamentState {
  let next = state;
  for (let index = 0; index < gone; index += 1) next = removeRosterUnit(next, firstSeatedUnit(next)!);
  return next;
}

function added(result: ReserveAddResult): TournamentState {
  if (result.status !== 'added') throw new Error(`not added: ${result.status}`);
  return result.state;
}

function join(state: TournamentState, joiners: number): TournamentState {
  let next = state;
  for (let index = 0; index < joiners; index += 1) next = added(addWalkUpIndividual(next, `J${index}`));
  return next;
}

/** The units in each bracket round. */
const bracketPlan = (state: TournamentState) =>
  state.rounds.filter((round) => !round.isNoElim).map((round) => round.players);

/** Plays to the Final: the units really seated in each bracket round. */
function played(state: TournamentState): number[] {
  const seated: number[] = [];
  let current = state;
  for (;;) {
    const round = current.rounds[current.curRound];
    if (!round.isNoElim) seated.push(current.assignments[current.curRound].length);
    if (round.isFinal) return seated;
    current = scoreThenPress(current);
  }
}

describe('Semis size after withdrawals', () => {
  it.each(['16', ''])('17 less 3, Semis "%s" typed: all 14 play the Semis', (semisOverride) => {
    const state = leave(warmUps(17, { semisOverride }), 3);
    expect(bracketPlan(state)).toEqual([14, 8]);
    expect(played(state)).toEqual([14, 8]);
    expect(state.settings?.semisOverride).toBe(semisOverride);
  });

  it('17 less 9: too few to cut before the Final, so 8 play it and then a Final of 7', () => {
    expect(played(leave(warmUps(17), 9))).toEqual([8, 7]);
  });

  it('gives the typed Semis back to joiners after a save that changed nothing', () => {
    const gone = leave(warmUps(17, { semisOverride: '16' }), 3);
    const saved = applyAdvancementEdit(gone, { kind: 'pooling', qualAdv: '', targetsText: '' });
    if (!saved.ok) throw new Error(saved.error);
    expect(bracketPlan(saved.state)).toEqual([14, 8]);
    expect(saved.state.settings?.semisOverride).toBe('16');
    expect(bracketPlan(join(saved.state, 3))).toEqual([17, 16, 8]);
  });
});

describe('Semis size typed as 12, not two full rooms', () => {
  it('17 less 1: the Semis stays at 12', () => {
    const state = leave(warmUps(17, { semisOverride: '12' }), 1);
    expect(bracketPlan(state)).toEqual([16, 14, 12, 8]);
    expect(played(state)).toEqual([16, 14, 12, 8]);
  });

  it('14 joined by 1: the Semis stays at 12', () => {
    const state = join(warmUps(14, { semisOverride: '12' }), 1);
    expect(state.rounds.find((round) => round.isSemis)?.players).toBe(12);
    expect(played(state).at(-2)).toBe(12);
  });
});

describe('Semis size after joiners, none typed', () => {
  it.each([
    [14, 2, [16, 8]],
    [13, 5, [18, 16, 8]],
  ])('%i joined by %i: the bracket is %j', (count, joiners, plan) => {
    const state = join(warmUps(count), joiners);
    expect(bracketPlan(state)).toEqual(plan);
    expect(played(state)).toEqual(plan);
  });

  it('2v2v2v2, 7 teams joined by 1: a Semis of 8 in two rooms', () => {
    const team = { teamId: 't8', teamName: 'Joiners', members: [{ name: 'ja' }, { name: 'jb' }] };
    const state = added(addWalkUpTeam(warmUps(7, { gameFormat: 'team-2v2v2v2' }, true), team));
    expect(state.rounds.find((round) => round.isSemis)).toMatchObject({ players: 8, rooms: [4, 4] });
  });

  it('keeps the stored size with a survivors list', () => {
    const state = join(warmUps(14, { eliminationRoundTargets: '12' }), 2);
    expect(bracketPlan(state)).toEqual([16, 12, 8]);
  });

  it('keeps the stored size without a settings snapshot', () => {
    const { settings: _settings, ...stored } = warmUps(14);
    expect(bracketPlan(join(stored, 2))).toEqual([16, 14, 8]);
  });
});
