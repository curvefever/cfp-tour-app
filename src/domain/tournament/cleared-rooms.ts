import { roomKeyPrefix } from './scoring';
import type { TournamentState } from './types';

/** A room of a round that a swap would clear, with the units seated in it. */
export interface ClearedRoom {
  room: number;
  units: string[];
}

/** The rooms of round `roundIndex` that hold something a swap would clear: scores, absence answers or room tie decisions. */
export function roomsWithResults(
  state: TournamentState,
  roundIndex: number,
  rooms: ClearedRoom[],
): ClearedRoom[] {
  return rooms.filter((room) => {
    const prefix = roomKeyPrefix(roundIndex, room.room);
    const keyed = (record: Record<string, unknown>, isSet: (value: unknown) => boolean) =>
      Object.entries(record).some(([key, value]) => key.startsWith(prefix) && isSet(value));
    return (
      keyed(state.scores, (value) => value !== null) ||
      keyed(state.absences, () => true) ||
      keyed(state.tieResolutions, () => true)
    );
  });
}

/** The scores, absence answers and room tie decisions of `rooms` of round `roundIndex` dropped; nothing else changes. */
export function withoutRoomResults(
  state: TournamentState,
  roundIndex: number,
  rooms: ClearedRoom[],
): Partial<TournamentState> {
  if (!rooms.length) return {};
  const prefixes = rooms.map((room) => roomKeyPrefix(roundIndex, room.room));
  const inRoom = (key: string) => prefixes.some((prefix) => key.startsWith(prefix));
  const without = <T>(record: Record<string, T>) =>
    Object.fromEntries(Object.entries(record).filter(([key]) => !inRoom(key)));
  return {
    scores: without(state.scores),
    absences: without(state.absences),
    tieResolutions: without(state.tieResolutions),
  };
}
