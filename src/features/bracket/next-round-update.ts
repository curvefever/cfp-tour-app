import { redrawAfterCorrection } from '../../domain/tournament/past-room-corrections';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';

/**
 * Next Round and the re-draw after a correction as changes that can be worked out again on a newer tournament. A press
 * only moves the tournament on from where it was pressed: one press never advances two rounds.
 */

const hasMovedOn = (pressedOn: TournamentState, current: TournamentState) =>
  current.curRound !== pressedOn.curRound ||
  (current.waterfallSteps?.length ?? 0) !== (pressedOn.waterfallSteps?.length ?? 0);

/** `change` run on the current tournament; nothing once it has moved on, or when the engine cannot. */
function fromWherePressed(pressedOn: TournamentState, change: (current: TournamentState) => TournamentState) {
  return (current: TournamentState): TournamentState => {
    if (hasMovedOn(pressedOn, current)) return current;
    try {
      return change(current);
    } catch (error) {
      console.warn('Could not move the tournament on', error);
      return current;
    }
  };
}

export const nextRoundUpdate = (pressedOn: TournamentState) =>
  fromWherePressed(pressedOn, (current) => {
    const result = advanceTournamentRound(current);
    return result.status === 'advanced' ? result.state : current;
  });

export const redrawUpdate = (pressedOn: TournamentState) =>
  fromWherePressed(pressedOn, (current) => redrawAfterCorrection(current).state);
