import { isNormalSize } from './room-size-policy';
import type { RoomSize } from './types';
import type { RawWaterfallGraph } from './waterfall-graph-text';

/**
 * The room sizes a Custom bracket graph may declare (`docs/rules.md`, "Custom bracket"): the format's normal sizes and
 * its last resorts, the refusal of any other size, and the note on the rounds that use a last resort.
 */

const isLastResortSize = (size: number, roomSize: RoomSize): boolean =>
  roomSize.lastResort?.includes(size) === true;

export const isDeclarableRoomSize = (size: number, roomSize: RoomSize): boolean =>
  isNormalSize(size, roomSize) || isLastResortSize(size, roomSize);

/** "4, 5, 9 or 10" */
function orList(sizes: number[]): string {
  const last = sizes[sizes.length - 1];
  return sizes.length > 1 ? `${sizes.slice(0, -1).join(', ')} or ${last}` : String(last);
}

export function refusedRoomSizeMessage(label: string, size: number, roomSize: RoomSize): string {
  const declares = `Round "${label}" declares a room of size ${size}`;
  if (!roomSize.lastResort) {
    return `${declares}, outside this format's allowed room size (${roomSize.min}-${roomSize.max}).`;
  }
  const lastResorts = orList([...roomSize.lastResort].sort((a, b) => a - b));
  return `${declares}; this format's rooms hold ${roomSize.min} to ${roomSize.max} players, or ${lastResorts} as a last resort.`;
}

export interface LastResortRound {
  label: string;
  /** The last-resort sizes among its rooms, each once, in the order the round declares them. */
  sizes: number[];
}

/** The rounds with a room of a last-resort size, in the order the graph declares them. */
export function lastResortRoomsOf(
  graph: Pick<RawWaterfallGraph, 'roundLines'>,
  roomSize: RoomSize,
): LastResortRound[] {
  return graph.roundLines
    .map((round) => ({
      label: round.label,
      sizes: [...new Set(round.roomSizes.filter((size) => isLastResortSize(size, roomSize)))],
    }))
    .filter((round) => round.sizes.length > 0);
}

/** "Rooms of 9 in Semi B, 5 in Lower: rooms outside 6 to 8 are a last resort.", or null with no such room. */
export function lastResortNote(
  graph: Pick<RawWaterfallGraph, 'roundLines'>,
  roomSize: RoomSize,
): string | null {
  const rounds = lastResortRoomsOf(graph, roomSize);
  if (rounds.length === 0) return null;
  const listed = rounds.map((round) => `${round.sizes.join(' and ')} in ${round.label}`).join(', ');
  return `Rooms of ${listed}: rooms outside ${roomSize.min} to ${roomSize.max} are a last resort.`;
}
