import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { roomLetter } from '../../domain/tournament/room-letter';
import { checkLadderPlan } from '../../domain/tournament/ladder-replan';
import { namesItsRooms, withRoomName } from '../tournament/components/room-title';
import { checkLayeredPlan } from '../../domain/tournament/layered-replan';
import { checkUpperLowerPlan, upperLowerShortfall } from '../../domain/tournament/upper-lower-replan';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import type { UnscoredRoom } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { roundNames } from './round-list';

/**
 * What the confirmation before Next Round says about rooms with no score: "No score yet in Room B. Go to the
 * next round anyway?". A column of several rounds names each room with its round ("Round 5 Lower · Room B"),
 * as the tie banners do.
 */
export function unscoredRoomsMessage(state: TournamentState, rooms: UnscoredRoom[]): string {
  const several = roundsInPlay(state).length > 1;
  const labels = bracketRoundLabels(state);
  const names = rooms.map(({ roundIndex, room }) => {
    const round = state.rounds[roundIndex];
    const roundName = labels[roundIndex]?.label ?? '';
    const roomName = `Room ${roomLetter(room)}`;
    if (!namesItsRooms(round)) return roundName;
    return several ? `${roundName} · ${roomName}` : roomName;
  });
  return `No score yet in ${names.join(', ')}. Go to the next round anyway?`;
}

/** The confirmation in dependency play: every room not fully scored, each named with its round. */
export function incompleteRoomsMessage(
  state: TournamentState,
  rooms: Array<{ roundIndex: number; room: number }>,
): string {
  const labels = bracketRoundLabels(state);
  const names = rooms.map(({ roundIndex, room }) =>
    withRoomName(labels[roundIndex]?.label ?? '', state.rounds[roundIndex], `Room ${roomLetter(room)}`),
  );
  return `Not all scores in: ${roundNames(names).join(', ')}. Go on anyway?`;
}

/**
 * Said on the last table round of a bracket the app wrote while a new plan is waiting in the running Admin ("A NEW PLAN
 * FOR THE BRACKET"): Next Round plays the plan in use unless the organiser uses the new one first. Where the plan in use
 * of an upper and lower bracket cannot start the bracket, it says so instead. Null when no plan waits, or the round in
 * play is not the last table round.
 */
export function newPlanWarning(state: TournamentState): string | null {
  const first = state.rounds.findIndex((round) => round.isWaterfall);
  if (first === -1 || state.curRound !== first - 1) return null;
  // Each check answers at once for a tournament that is not its kind.
  const checks = [checkLayeredPlan(state), checkLadderPlan(state), checkUpperLowerPlan(state)];
  const check = checks.find((found) => found.kind === 'new');
  if (check?.kind !== 'new') return null;
  if (upperLowerShortfall(state)) {
    return "The plan in use can't start the bracket: use the new plan waiting in Admin (A NEW PLAN FOR THE BRACKET) first.";
  }
  return `A new plan for the bracket is waiting in Admin: ${check.playNow} play now. Next Round plays the plan in use.`;
}
