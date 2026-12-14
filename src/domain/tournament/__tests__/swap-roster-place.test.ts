import { describe, expect, it } from 'vitest';
import { rosterKeys } from '../roster';
import { createDefaultTournamentState } from '../state-defaults';
import type { GameFormatKey, TournamentState, TournamentTeam } from '../types';
import { swapIndividualResult, swapTeamResult, swapWindowOpen } from '../unit-swaps';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { generated, rosterFor } from './test-fixtures';

/** A roster loaded and not generated: no rounds, so no seats. */
const loaded = (
  count: number,
  reserves: TournamentState['reserves'],
  gameFormat: GameFormatKey = 'ffa-individual',
) =>
  createDefaultTournamentState({
    gameFormat,
    confirmedCount: count,
    players: rosterFor(gameFormat, count),
    reserves,
  });

const done = (result: ReturnType<typeof swapIndividualResult>): TournamentState => {
  if (result.status !== 'done') throw new Error(`swap refused: ${result.reason}`);
  return result.state;
};

const team = (id: string, name: string): TournamentTeam => ({
  teamId: id,
  teamName: name,
  members: [{ name: `${id}a` }, { name: `${id}b` }],
});

describe('a swap before Generate: a roster change alone, the replacement in the outgoing unit’s place', () => {
  it('replaces a player of 31 and records the swap, with no schedule to touch', () => {
    const state = loaded(31, ['R1', 'R2']);
    expect(swapWindowOpen(state)).toBe(true);

    const next = done(swapIndividualResult(state, 'P7', 'R1'));

    const keys = rosterKeys(next.players);
    expect(keys).not.toContain('P7');
    expect(keys.indexOf('R1')).toBe(6);
    expect(keys).toHaveLength(31);
    expect(next.reserves).toEqual(['R2']);
    expect(next.withdrawnUnits).toMatchObject([{ name: 'P7', reason: 'swapped', replacedBy: 'R1' }]);
    expect(next.confirmedCount).toBe(31);
    expect(next.rounds).toEqual([]);
  });

  it('replaces a team of 37 at the outgoing team’s index', () => {
    const state = loaded(37, [team('rt1', 'Reserve 1'), team('rt2', 'Reserve 2')], 'team-2v2');

    const next = done(swapTeamResult(state, 't5', team('rt1', 'Reserve 1')));

    const keys = rosterKeys(next.players);
    expect(keys).not.toContain('t5');
    expect(keys.indexOf('rt1')).toBe(4);
    expect(keys).toHaveLength(37);
    expect(rosterKeys(next.reserves)).toEqual(['rt2']);
    expect(next.withdrawnUnits).toMatchObject([{ name: 't5', reason: 'swapped', replacedBy: 'rt1' }]);
  });

  it('still refuses a duplicate, a withdrawn and an unstorable name', () => {
    const state = loaded(31, ['R1']);
    const swapped = done(swapIndividualResult(state, 'P7', 'R1'));
    const reasonOf = (from: TournamentState, name: string) => {
      const result = swapIndividualResult(from, 'P1', name);
      return result.status === 'refused' ? result.reason : 'done';
    };
    expect(reasonOf(state, 'P2')).toBe('duplicate-name');
    expect(reasonOf(swapped, 'P7')).toBe('withdrawn-name');
    expect(reasonOf(state, 'a.b')).toBe('unstorable-name');
  });
});

describe('a swap before Generate of a unit that is not on the roster', () => {
  it('is refused as not in play, and the reserve stays', () => {
    const state = loaded(31, ['R1', 'R2']);
    const result = swapIndividualResult(state, 'Ghost', 'R1');
    expect(result).toMatchObject({ status: 'refused', reason: 'not-in-play' });
    expect(state.reserves).toEqual(['R1', 'R2']);
  });

  it('is refused for a team too', () => {
    const state = loaded(37, [team('rt1', 'Reserve 1')], 'team-2v2');
    expect(swapTeamResult(state, 'ghost', team('rt1', 'Reserve 1'))).toMatchObject({
      status: 'refused',
      reason: 'not-in-play',
    });
  });
});

describe('a swap between Generate and Confirm & Start', () => {
  it('seats the replacement and places it at the outgoing player’s index', () => {
    const state = { ...generated(31), reserves: ['R1', 'R2'] };
    const seatOf = (from: TournamentState, name: string) =>
      from.assignments[0].find((entry) => entry.name === name);
    const oldSeat = seatOf(state, 'P7');
    expect(oldSeat).toBeDefined();

    const next = done(swapIndividualResult(state, 'P7', 'R1'));

    expect(seatOf(next, 'R1')?.room).toBe(oldSeat?.room);
    expect(seatOf(next, 'P7')).toBeUndefined();
    expect(rosterKeys(next.players).indexOf('R1')).toBe(6);
    expect(next.reserves).toEqual(['R2']);
  });
});

describe('a swap after the start', () => {
  it('places the replacement at the outgoing player’s index in a field of 37', () => {
    const state = { ...generated(37), started: true, reserves: ['R1'] };

    const next = done(swapIndividualResult(state, 'P4', 'R1'));

    const keys = rosterKeys(next.players);
    expect(keys.indexOf('R1')).toBe(3);
    expect(keys).toHaveLength(37);
    expect(next.assignments[0].some((entry) => entry.name === 'R1')).toBe(true);
  });

  it('keeps the window rule: closed once a round has eliminated someone', () => {
    let state: TournamentState = {
      ...generated(24, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
    };
    state = { ...state, started: true, reserves: ['R1'] };
    while (state.rounds[state.curRound].isNoElim) state = pressNextRound(scoreCurrentRound(state, 0));
    state = pressNextRound(scoreCurrentRound(state, 0));
    expect(swapIndividualResult(state, 'P1', 'R1')).toMatchObject({
      status: 'refused',
      reason: 'swap-closed',
    });
  });
});
