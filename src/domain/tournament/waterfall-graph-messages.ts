import type { StandingsSourceKind } from './waterfall-graph-text';

/**
 * What the Custom bracket graph's mistakes say. The checks of the validator (`waterfall-graph-check.ts`) and the
 * editor's reader of the same text (`parseWaterfallDraft`, `waterfall-draft.ts`) both build their messages here, so
 * the editor never words a mistake differently from the validator that generation runs. A room's size is counted in
 * places, not in players or teams: the message then needs no word for the format.
 */

/** What a rank of the Qual or Groups line is called in messages. */
export const SOURCE_RANK: Record<StandingsSourceKind, string> = {
  qual: 'qualification rank',
  groups: 'group exit rank',
};

const roomsText = (count: number) => (count === 1 ? '1 room' : `${count} rooms`);

/** A ROUTES line of the Final: nothing routes out of it. */
export function finalRoutedMessage(label: string): string {
  return `Round "${label}" is marked FINAL but has an outgoing ROUTES line — nothing routes out of the Final.`;
}

/** A ROUTES line of a round of several rooms that names no room. */
export function roomLetterMissingMessage(label: string, roomCount: number): string {
  return `Round "${label}" has ${roomCount} rooms — address each one as "${label}.A", "${label}.B", etc.`;
}

/** A ROUTES line of a room the round does not have; `letter` is the room as written. */
export function roomOutOfRangeMessage(label: string, roomCount: number, letter: string): string {
  return `Round "${label}" only has ${roomsText(roomCount)} — "${label}.${letter}" is out of range.`;
}

/** A rank past the last place of a room; `roomName` is the round's label, with the room letter for a round of several rooms. */
export function rankOutOfRangeMessage(roomName: string, rank: number, roomSize: number): string {
  return `${roomName}: rank ${rank} is out of range — this room has only ${roomSize} places.`;
}

/** A rank below 1 on the Qual or Groups line; `sourceRank` is `SOURCE_RANK` of the line. */
export function standingsRankOutOfRangeMessage(name: string, rank: number, sourceRank: string): string {
  return `${name}: rank ${rank} is out of range — ${sourceRank}s start at 1.`;
}

/** A rank that two bands of one room (or of the Qual or Groups line) both route. */
export function rankRoutedTwiceMessage(name: string, rank: number): string {
  return `${name}: rank ${rank} is routed more than once — bands must not overlap.`;
}

/** What is wrong with the line a graph has, when the tournament's pooling phase (`kind`, null for neither) wants another. */
export function wrongSourceLineMessage(line: StandingsSourceKind, kind: StandingsSourceKind | null): string {
  if (line === 'qual') {
    return kind === 'groups'
      ? 'The Qual line routes a qualification table, but this tournament has a group stage — use a Groups line instead.'
      : 'The Qual line routes the qualification table, but this tournament has no qualification table — remove the Qual line.';
  }
  return kind === 'qual'
    ? 'The Groups line routes a group stage, but this tournament has a qualification table — use a Qual line instead.'
    : "The Groups line routes the group stage's exit, but this tournament has no group stage — remove the Groups line.";
}

/** A round whose declared places differ from what the routing sends into it. */
export function declaredPlacesMismatchMessage(label: string, declared: number, incoming: number): string {
  return `Round "${label}" declares ${declared} places but its routing bands send it ${incoming < declared ? 'only ' : ''}${incoming} — a round's declared size must exactly match what routes into it.`;
}

/** The starting round's declared places against the head count entering the bracket phase. */
export function entryPlacesMismatchMessage(label: string, declared: number, entering: number): string {
  return `The starting round "${label}" declares ${declared} places, but ${entering} come into this bracket phase — these must match exactly.`;
}

/**
 * A round that too few reach because short rooms before it lack the places it takes: nobody (`arrivals` 0), or only
 * one into the Final.
 */
export function unreachedRoundMessage(label: string, arrivals: number): string {
  const reaching =
    arrivals === 0
      ? `Nobody would reach round "${label}"`
      : `Only ${arrivals} would reach the Final "${label}", which needs at least 2`;
  return `${reaching} — the rooms that feed it are drawn too small to have the places it takes. Route other places into it, or declare smaller rooms.`;
}
