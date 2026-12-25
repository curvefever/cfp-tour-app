import { roomLetter } from '../../../domain/tournament/room-letter';
import type { TournamentRound } from '../../../domain/tournament/types';

type RoomTitleRound = Pick<
  TournamentRound,
  'isFinal' | 'bracket' | 'isSemis' | 'isGroupStage' | 'roomGroups'
>;

/**
 * Whether the rooms of a round go by a name on screen. The one room of a Custom bracket round does not: the round's own
 * name ("Round 5 - Room 2", "Semi-Final A") says which room it is, so no "Room A" is written under it or after it.
 */
export const namesItsRooms = (round: Pick<TournamentRound, 'isWaterfall' | 'rooms'>): boolean =>
  !(round.isWaterfall && round.rooms.length === 1);

/** "Round 3 · Room B", `room` being the room's words; the round alone where its one room goes without a name. */
export const withRoomName = (
  roundName: string,
  round: Pick<TournamentRound, 'isWaterfall' | 'rooms'>,
  room: string,
): string => (namesItsRooms(round) ? `${roundName} · ${room}` : roundName);

/**
 * The title of a room's card, from the round's own flags (never its label, which can be anything an organiser
 * typed): the Final reads "Final", a Semis room "Semi A", a group-stage room "Group A · Room B" and every other
 * room "Room A", waterfall rounds included. `roomIndex` is 0-based.
 */
export function roomTitle(round: RoomTitleRound, roomIndex: number): string {
  const letter = roomLetter(roomIndex + 1);
  if (round.isFinal || round.bracket === 'grand-final') return 'Final';
  if (round.isSemis) return `Semi ${letter}`;
  if (round.isGroupStage) return `Group ${round.roomGroups?.[roomIndex]} · Room ${letter}`;
  return `Room ${letter}`;
}
