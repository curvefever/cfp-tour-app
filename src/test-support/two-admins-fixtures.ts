import { buildState, scoreCurrentRound } from '../domain/tournament/__tests__/play-through';
import { setRoundScore } from '../domain/tournament/score-edits';
import { parseScoreKey } from '../domain/tournament/scoring';
import { newTournamentSetup } from '../domain/tournament/state-defaults';
import { advanceTournamentRound } from '../domain/tournament/transitions';
import type { TournamentState } from '../domain/tournament/types';
import type { Redo } from '../features/sync/pending-edits';
import { seatOfPath } from '../features/sync/score-seats';
import { createAdmin, storeTournament } from './two-admins';

/** The tournaments and changes the two-admin tests start from. */

export const ffa = (count: number, started = true) => {
  const state = buildState({
    label: `FFA ${count}`,
    count,
    setup: { ...newTournamentSetup(), qualAdv: '16' },
    teams: false,
  })!;
  return { ...state, started };
};

/** Next Round as pressed on `pressedOn`: it never moves a tournament that has moved on since. */
export function nextRound(pressedOn: TournamentState): Redo {
  return (current) => {
    if (current.curRound !== pressedOn.curRound) return current;
    const result = advanceTournamentRound(current);
    return result.status === 'advanced' ? result.state : current;
  };
}

/** A score typed into the box of `key`, or the box cleared. */
export function entered(key: string, value: number | null): Redo {
  const { roundIndex, room } = parseScoreKey(key)!;
  return (current) => setRoundScore(current, key, value, roundIndex, room);
}

export const retitled =
  (title: string): Redo =>
  (current) => ({ ...current, title });

/** `state` without the score of `key`. */
export function without(state: TournamentState, key: string): TournamentState {
  const { [key]: _score, ...scores } = state.scores;
  return { ...state, scores };
}

/** A qualification round of `count` players with its first two scores not stored yet, open for two admins. */
export function twoScoresMissing(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [first, second] = Object.entries(scored.scores) as [string, number][];
  const stored = without(without(scored, first[0]), second[0]);
  storeTournament({ ...stored, title: 'Cup' });
  return { stored, first, second, a: createAdmin(), b: createAdmin() };
}

/** How a score set back after a failed send is named. */
export const setBackScore = (stored: TournamentState, key: string, value: number | null) => ({
  key,
  value,
  reason: 'set-back',
  unit: seatOfPath(stored, `scores/${key}`)!.unit,
});
