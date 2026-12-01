import { computeQualificationStandings } from '../../src/domain/tournament/advancement';
import { likelyAbsentees } from '../../src/domain/tournament/likely-absentees';
import { rewindRoomHistory } from '../../src/domain/tournament/room-history';
import type { RoundAssignment, TournamentState } from '../../src/domain/tournament/types';
import { placeLikelyAbsentees } from '../../src/domain/tournament/wave-fill';
import { withLineUp } from './policies';
import type { PoolingDraw } from './pooling-systems';

/** The prototype draws that replace the engine's draw of a pooling round. */

/**
 * Rooms by standings: the likely absentees first, one to a room (the engine's own placement), then the others in the
 * order of the standings into the seats left, best room first. No rematch avoidance and no smaller-room spread.
 */
function standingsLineUp(state: TournamentState, next: number): RoundAssignment[] {
  const seated = new Set(
    state.assignments[next].filter((entry) => entry.room !== null).map((entry) => entry.name),
  );
  const members = computeQualificationStandings(state)
    .filter((entry) => seated.has(entry.name))
    .map((entry, index) => ({ name: entry.name, tierRank: index }));
  const { placed, seatsLeft, rest } = placeLikelyAbsentees(
    members,
    state.rounds[next].rooms,
    likelyAbsentees(state, next),
    {
      roomHistory: rewindRoomHistory(state.roomHistory, state.assignments, next),
      targetRoundIndex: next,
      diversityWeight: 1,
      balanceWeight: 0,
    },
  );
  const waiting = [...rest];
  return seatsLeft.flatMap((seats, index) => {
    const room = index + 1;
    const names = [
      ...placed.filter((entry) => entry.room === room),
      ...waiting.splice(0, Math.max(0, seats)),
    ].map((entry) => entry.name);
    return names.map((name) => ({ name, room, isLucky: false }));
  });
}

/** The rounds the prototype draws: every one after the first counted, or the last pooling round alone. */
function drawnByStandings(
  draw: PoolingDraw,
  next: number,
  rounds: { firstCounted: number; last: number },
): boolean {
  if (draw === 'standings-every-round') return next > rounds.firstCounted;
  return draw === 'last-by-standings' && next === rounds.last;
}

/** The state with round `next` drawn as the system draws it; the engine's draw stands unless the prototype has the round. */
export function applyDraw(
  state: TournamentState,
  next: number,
  draw: PoolingDraw,
  rounds: { firstCounted: number; last: number },
): TournamentState {
  return drawnByStandings(draw, next, rounds) ? withLineUp(state, next, standingsLineUp(state, next)) : state;
}
