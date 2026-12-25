import { practiceBracketEntry } from '../../../domain/tournament/bracket-entry-default';
import { deriveRoomSize, getGameFormat } from '../../../domain/tournament/formats';
import type { PersistedSetup, RoomSize } from '../../../domain/tournament/types';
import { plural } from './plural';

/** What Setup says about an empty "Advance to bracket": the number the app works out, and where it comes from. */

export const WAITING_FOR_ROSTER_TEXT = 'Worked out from the head count once a roster is loaded.';

/** The rooms the app's own number is picked by, as generation reads them. Null for an unknown format. */
export function entryRoomSizeOf(setup: Pick<PersistedSetup, 'gameFormat'>): RoomSize | null {
  const format = getGameFormat(setup.gameFormat);
  return format ? deriveRoomSize(format) : null;
}

/** The placeholder of the empty field and the line under it. */
export function automaticAdvanceText(
  setup: Pick<PersistedSetup, 'gameFormat' | 'scheduleLogic'>,
  registered: number | null,
): { placeholder: string; hint: string } {
  const roomSize = entryRoomSizeOf(setup);
  if (!roomSize || !registered) return { placeholder: 'automatic', hint: WAITING_FOR_ROSTER_TEXT };
  const input = { registered, scheduleLogic: setup.scheduleLogic, roomSize };
  const { count, play, inRange, rooms } = practiceBracketEntry(input);
  const split = rooms ? `, in ${plural(rooms.count, 'room')} of ${rooms.size}` : '';
  return {
    placeholder: `automatic: ${count}`,
    hint: `Empty: ${count}, ${shareText(inRange, rooms !== null)} the ${play} expected to play (9 in 10 of ${registered} registered)${split}.`,
  };
}

/** How the number sits against those expected to play. Outside the range, only a pick of full rooms names rooms. */
function shareText(inRange: boolean, hasRooms: boolean): string {
  if (inRange) return '75-85% of';
  return hasRooms ? 'the nearest full rooms to 80% of' : 'the nearest the bracket can seat to 80% of';
}
