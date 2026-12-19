import { plural } from './plural';

/** What loading the roster did: "37 registered, 1 reserve", with the individual reserves of a team format. */
export function rosterLoadStatus(registered: number, reserves: number, individualReserves?: number): string {
  const parts = [`${registered} registered`, plural(reserves, 'reserve')];
  if (individualReserves !== undefined) parts.push(plural(individualReserves, 'individual reserve'));
  return parts.join(', ');
}

/** What loading the roster did to a schedule that was already generated: nothing to say when none was. */
export function scheduleReloadStatus(hadSchedule: boolean, redrawRefusal?: string): string {
  if (redrawRefusal) return ` · schedule cleared: ${redrawRefusal} Click Generate again.`;
  return hadSchedule ? ' · schedule redrawn' : '';
}

/** What the box asks before a roster load that clears the drawn schedule. */
export const clearConfirmation = (refusal: string): string =>
  `Loading this roster means the schedule can't be redone: ${refusal} The drawn schedule will be cleared, and you change Setup and Generate again. Load the roster and clear the schedule?`;

/** What the status line says after Cancel on that question: nothing was loaded. */
export const CANCELLED_LOAD_STATUS = 'Roster not loaded — the drawn schedule is kept';

/** The typed units a load left out because they were removed or swapped out earlier; nothing to say when none. */
export function skippedStatus(skipped: readonly string[]): string {
  return skipped.length ? ` · skipped, removed or swapped out earlier: ${skipped.join(', ')}` : '';
}
