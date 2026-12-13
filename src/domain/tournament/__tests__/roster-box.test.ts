import { describe, expect, it } from 'vitest';
import { compareTypedRoster, mirroredRosterBox, parseTypedRoster, rosterBoxTexts } from '../roster-box';
import { createDefaultTournamentState } from '../state-defaults';
import type { TournamentState } from '../types';
import { fixedIdSource, teamOf } from './test-fixtures';

const ids = fixedIdSource();

/** Round trip: the box texts of a roster, parsed again for a format, are the same units (user ids included). */
function roundTrip(state: TournamentState, teamSize: number | undefined) {
  const texts = rosterBoxTexts(state);
  return parseTypedRoster({ ...texts }, teamSize, ids);
}

describe('rosterBoxTexts', () => {
  it('writes a player a line, in roster order', () => {
    const state = createDefaultTournamentState({
      players: Array.from({ length: 37 }, (_, index) => `P${index + 1}`),
      reserves: ['R1', 'R2'],
    });
    const texts = rosterBoxTexts(state);
    expect(texts.roster.split('\n')).toHaveLength(37);
    expect(texts.roster.startsWith('P1\nP2\n')).toBe(true);
    expect(texts.reserves).toBe('R1\nR2');
    expect(texts.reserveIndividuals).toBe('');
    expect(roundTrip(state, undefined)).toEqual({
      players: state.players,
      reserves: state.reserves,
      reserveIndividuals: [],
    });
  });

  it.each([2, 3])(
    'writes a team of %i as "Team, Member (userId), Member" and reads the same units back',
    (size) => {
      const members = (prefix: string) =>
        Array.from({ length: size }, (_, slot) => ({
          name: `${prefix}${slot}`,
          ...(slot === 0 ? { userId: `u-${prefix}` } : {}),
        }));
      const state = createDefaultTournamentState({
        players: Array.from({ length: 23 }, (_, index) => ({
          teamId: `team_${index}`,
          teamName: `Team ${index + 1}`,
          members: members(`m${index}_`),
        })),
        reserves: [{ teamId: 'reserveteam_0', teamName: 'Spare', members: members('s') }],
        reserveIndividuals: [{ name: 'Zoe', userId: 'u-zoe' }, { name: 'Yan' }],
      });
      const texts = rosterBoxTexts(state);
      expect(texts.roster.split('\n')[0]).toBe(
        `Team 1, m0_0 (u-m0_), ${Array.from({ length: size - 1 }, (_, slot) => `m0_${slot + 1}`).join(', ')}`,
      );
      expect(texts.reserveIndividuals).toBe('Zoe (u-zoe)\nYan');
      expect(roundTrip(state, size)).toEqual({
        players: state.players,
        reserves: state.reserves,
        reserveIndividuals: state.reserveIndividuals,
      });
    },
  );

  it('leaves a vacant slot out of the line', () => {
    const team = { ...teamOf('Red', ['a', 'b', 'c']), members: [{ name: 'a' }, null, { name: 'c' }] };
    expect(rosterBoxTexts(createDefaultTournamentState({ players: [team] })).roster).toBe('Red, a, c');
  });
});

describe('mirroredRosterBox', () => {
  const before = createDefaultTournamentState({
    players: [teamOf('Red', ['a', 'b']), teamOf('Blue', ['c', 'd'])],
    withdrawnUnits: [
      { name: 'old', label: 'Gone', members: ['x'], playedAnyMatch: false, reason: 'removed' },
    ],
  });
  const after: TournamentState = {
    ...before,
    players: [teamOf('Red', ['a', 'z']), teamOf('Blue', ['c', 'd'])],
  };

  it('rewrites the roster lines from the new roster', () => {
    const texts = mirroredRosterBox(before, after, {
      roster: 'Red, a, b\nBlue, c, d',
      reserves: '',
      reserveIndividuals: '',
    });
    expect(texts.roster).toBe('Red, a, z\nBlue, c, d');
  });

  it('keeps a typed line not loaded yet after the roster lines, and drops a line of a unit that left', () => {
    const texts = mirroredRosterBox(before, after, {
      roster: 'Red, a, b\nBlue, c, d\nGold, e, f\nGone, x',
      reserves: 'Spare, s1, s2',
      reserveIndividuals: 'Zoe',
    });
    expect(texts.roster).toBe('Red, a, z\nBlue, c, d\nGold, e, f');
    expect(texts.reserves).toBe('Spare, s1, s2');
    expect(texts.reserveIndividuals).toBe('Zoe');
  });
});

describe('compareTypedRoster', () => {
  it('keeps a team as it is when its typed members are its members, vacant slots and all', () => {
    const team = { ...teamOf('Red', ['a', 'b', 'c']), members: [{ name: 'a' }, null, { name: 'c' }] };
    const state = createDefaultTournamentState({ players: [team] });
    const typed = parseTypedRoster({ roster: 'Red, a, c', reserves: '', reserveIndividuals: '' }, 3, ids);
    const compared = compareTypedRoster(state, typed, ids);
    expect(compared.players[0]).toBe(team);
  });
});
