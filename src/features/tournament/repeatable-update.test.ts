import { describe, expect, it } from 'vitest';
import { createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TournamentState } from '../../domain/tournament/types';
import { ifAccepted } from './repeatable-update';

const shown: TournamentState = { ...createDefaultTournamentState(), scores: { 'r0-rm1-p0': 40 } };

/** A change that drops every score, as a swap drops those of its rooms. */
const clearing = (current: TournamentState) => ({ ok: true as const, state: { ...current, scores: {} } });

describe('a change handed over to be run again', () => {
  it('gives back the very tournament it was handed when it is refused there', () => {
    expect(ifAccepted(shown, () => ({ ok: false }))(shown)).toBe(shown);
  });

  it('clears what the admin saw', () => {
    expect(ifAccepted(shown, clearing)(shown).scores).toEqual({});
  });

  it('is not made when it would clear something stored since the press', () => {
    const another = { ...shown, scores: { ...shown.scores, 'r0-rm1-p1': 30 } };
    const retyped = { ...shown, scores: { 'r0-rm1-p0': 41 } };

    expect(ifAccepted(shown, clearing)(another)).toBe(another);
    expect(ifAccepted(shown, clearing)(retyped)).toBe(retyped);
  });

  it('does not count an emptied box as something to keep', () => {
    const emptied = { ...shown, scores: { ...shown.scores, 'r0-rm1-p1': null } };
    expect(ifAccepted(shown, clearing)(emptied).scores).toEqual({});
  });
});
