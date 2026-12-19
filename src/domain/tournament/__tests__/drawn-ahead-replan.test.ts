import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { goBack } from '../go-back';
import { addWalkUpIndividual } from '../reserves';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { canUndoRemoval, undoRemoval } from '../removal-undo';
import { removeRosterUnit } from '../unit-removal';
import type { TournamentState } from '../types';
import { scoreCurrentRound, scoreThenPress } from './play-through';
import { buildQualWaterfall } from './qual-waterfall';
import { fixedIdSource, startedState, testRuntime } from './test-fixtures';

/**
 * A round drawn ahead that has scores (Next Round, a score typed in it, then ← Previous) stays as it is when a unit
 * joins or leaves: its line-up, its shape and its scores, and every round before it. The replan starts after it.
 */

function adaptiveTable(count: number): TournamentState {
  const players = Array.from({ length: count }, (_, index) => `P${index + 1}`);
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players }),
      createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '16', qualRoundsOverride: '4' }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    ),
  );
}

/** Round 2 drawn, one score typed in it, back to Round 1: the drawn-ahead round is 'locked'. */
const lockedDrawnAhead = (start: TournamentState): TournamentState =>
  goBack(scoreCurrentRound(scoreThenPress(start), 0));

function joined(state: TournamentState): TournamentState {
  const result = addWalkUpIndividual(state, 'Late', { allowLateJoin: true }, testRuntime());
  if (result.status !== 'added') throw new Error(JSON.stringify(result));
  return result.state;
}

const tables: Array<[string, () => TournamentState]> = [
  ['an adaptive FFA qualification table at 37', () => adaptiveTable(37)],
  ['a Custom bracket fed by a table at 37 (the waterfall refit)', () => buildQualWaterfall(37)],
];

describe.each(tables)('%s', (_name, make) => {
  const back = () => {
    const state = lockedDrawnAhead(make());
    expect(state.curRound).toBe(0);
    expect(state.assignments[1]).toHaveLength(37);
    return state;
  };

  it('a walk-up leaves the drawn-ahead round with its 37 line-up, shape and scores, and enters the round after it', () => {
    const before = back();
    const after = joined(before);
    expect(after.assignments).toEqual(before.assignments);
    expect(after.scores).toEqual(before.scores);
    expect(after.rounds[0]).toEqual(before.rounds[0]);
    expect(after.rounds[1]).toEqual(before.rounds[1]);
    expect(after.rounds[2].players).toBe(38);
    expect(after.byes.slice(0, 2)).toEqual(before.byes.slice(0, 2));
  });

  it('stepping forward and pressing again seats the joiner in the round after the drawn-ahead one', () => {
    const stepped = scoreThenPress(joined(back()));
    expect(stepped.curRound).toBe(1);
    expect(stepped.assignments[1]).toHaveLength(37);
    const next = scoreThenPress(stepped);
    expect(next.curRound).toBe(2);
    expect(next.assignments[2].filter((entry) => entry.name === 'Late')).toHaveLength(1);
    expect(next.assignments[2].filter((entry) => entry.room !== null)).toHaveLength(38);
  });

  it('a removal takes the unit out of the drawn-ahead round too, the later seats of its room moving up with their scores', () => {
    const before = back();
    const after = removeRosterUnit(before, 'P5');
    expect(after.assignments[1]).toHaveLength(36);
    expect(after.assignments[1].map((entry) => entry.name)).not.toContain('P5');
    expect(after.rounds[2].players).toBe(36);
    const scoreOf = (state: TournamentState, name: string) => {
      const entries = state.assignments[1];
      const room = entries.find((entry) => entry.name === name)?.room;
      const position = entries
        .filter((entry) => entry.room === room)
        .findIndex((entry) => entry.name === name);
      return state.scores[`r1-rm${room}-p${position}`];
    };
    for (const { name } of after.assignments[1]) {
      expect(scoreOf(after, name)).toBeDefined();
      expect(scoreOf(after, name)).toBe(scoreOf(before, name));
    }
  });

  it('play goes on after a removal: the next round seats 36 and never the removed unit', () => {
    const next = scoreThenPress(scoreThenPress(removeRosterUnit(back(), 'P5')));
    expect(next.curRound).toBe(2);
    expect(next.assignments[2].map((entry) => entry.name)).not.toContain('P5');
    expect(next.assignments[2].filter((entry) => entry.room !== null)).toHaveLength(36);
  });

  it('that removal cannot be undone: the undo would not put the shifted scores back', () => {
    const after = removeRosterUnit(back(), 'P5');
    expect(canUndoRemoval(after, 'P5')).toBe(false);
    expect(undoRemoval(after, 'P5')).toBe(after);
  });

  it('a removal with no round drawn ahead is as it was, undo included', () => {
    const removed = removeRosterUnit(make(), 'P5');
    expect(canUndoRemoval(removed, 'P5')).toBe(true);
  });
});
