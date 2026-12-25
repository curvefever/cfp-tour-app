import { roomLetter } from '../../domain/tournament/room-letter';
import { plainRoundName } from '../../domain/tournament/round-name';
import { unitDisplay } from '../../domain/tournament/roster';
import { seatSwapClears } from '../../domain/tournament/seat-swap';
import type { TournamentState } from '../../domain/tournament/types';

const labelOf = (state: TournamentState, name: string) => unitDisplay(state, name).label;

/** The line at the top of a round while its swap mode is on. */
export const SEAT_SWAP_HINT = 'Pick a unit, then one in another room or on a bye.';

/**
 * What to ask before a swap, or null when it clears nothing: the rooms of the round that lose their results ("Swapping
 * P07 and P12 clears the Round 3 scores of Room A and Room B. Swap?").
 */
export function seatSwapConfirmText(
  state: TournamentState,
  roundIndex: number,
  first: string,
  second: string,
): string | null {
  const cleared = seatSwapClears(state, roundIndex, first, second);
  if (!cleared.length) return null;
  const rooms = cleared.map((room) => `Room ${roomLetter(room.room)}`).join(' and ');
  const round = plainRoundName(state.rounds[roundIndex]);
  return `Swapping ${labelOf(state, first)} and ${labelOf(state, second)} clears the ${round} scores of ${rooms}. Swap?`;
}
