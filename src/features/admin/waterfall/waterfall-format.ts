import { ordinal } from '../../../lib/ordinal';
import type { QualTableKind } from '../../../domain/tournament/qual-table-kind';
import type { shortRoundsOf } from '../../../domain/tournament/waterfall-bracket';
import {
  ELIMINATED,
  QUAL_LABEL,
  type StandingsSourceKind,
} from '../../../domain/tournament/waterfall-graph-text';
import {
  compressWaterfallRanks,
  seatsOf,
  type WaterfallDraft,
  type WaterfallDraftRound,
  type WaterfallFlowEdge,
  type WaterfallIntake,
  type WaterfallSlot,
} from '../../../domain/tournament/waterfall-draft';

const ROUND_COLORS = [
  'var(--color-cfp-purple)',
  'var(--color-cfp-yellow)',
  'var(--color-cfp-green)',
  'var(--color-cfp-sky)',
  'var(--color-cfp-orange)',
  'var(--color-cfp-teal)',
];
const ELIMINATED_COLOR = 'var(--color-cfp-red)';

/** A slot's colour (a CSS colour value from the palette) follows where it goes: one per round, red for out (eliminated, or no destination). */
export function destinationColor(draft: WaterfallDraft, destination: string | null): string {
  if (destination === null || destination === ELIMINATED) return ELIMINATED_COLOR;
  const index = draft.rounds.findIndex((round) => round.label === destination);
  return ROUND_COLORS[Math.max(index, 0) % ROUND_COLORS.length];
}

const allEqual = (sizes: number[]): boolean => sizes.every((size) => size === sizes[0]);

/** The size of a round's rooms as the round list and summary read it: "3 × 8" for equal rooms, "8 + 8 + 7" for unequal ones. */
export function roomSizesLabel(roomSizes: number[]): string {
  return allEqual(roomSizes) ? `${roomSizes.length} × ${roomSizes[0]}` : roomSizes.join(' + ');
}

/** The size of a round's rooms in a sentence of its summary: "3 rooms × 8", "8 players" (one room), "8 + 8 + 7 players". */
export function roomSizesSummary(roomSizes: number[]): string {
  if (roomSizes.length === 1) return `${roomSizes[0]} players`;
  return allEqual(roomSizes)
    ? `${roomSizes.length} rooms × ${roomSizes[0]}`
    : `${roomSizes.join(' + ')} players`;
}

/** A round generation draws smaller than the graph declares it. */
export type ShortRound = ReturnType<typeof shortRoundsOf>[number];

/** "Some rooms will have empty seats: R1 8 + 8 + 7 instead of 3 × 8, X 1 instead of 4." A one-room round is its number. */
export function emptySeatsNote(shortRounds: readonly ShortRound[]): string {
  const sizesText = (sizes: number[]) => (sizes.length === 1 ? String(sizes[0]) : roomSizesLabel(sizes));
  const rounds = shortRounds.map(
    ({ label, declared, rooms }) => `${label} ${sizesText(rooms)} instead of ${sizesText(declared)}`,
  );
  return `Some rooms will have empty seats: ${rounds.join(', ')}.`;
}

/** The "Players per room" field of a round: the one size when every room has it, else one size per room ("8, 8, 7"). */
export function roomSizesField(roomSizes: number[]): string {
  return allEqual(roomSizes) ? String(roomSizes[0]) : roomSizes.join(', ');
}

export type RoomSizesRead = { ok: true; roomSizes: number[] } | { ok: false; error: string };

export interface RoomSizesFields {
  /** The text of the "Players per room" field. */
  sizesText: string;
  /** The text of the "Rooms" field. */
  roomsText: string;
  /** The rooms the round has now: what the fields showed before they were edited. */
  current: number[];
  maxSize: number;
  maxRooms: number;
}

/** A list cut from the end to `count` rooms, or extended by repeating its last room. */
function listOfLength(sizes: number[], count: number): number[] {
  return Array.from({ length: count }, (_, index) => sizes[Math.min(index, sizes.length - 1)]);
}

/**
 * The rooms the "Rooms" and "Players per room" fields ask for. One whole number in "Players per room" is the size of
 * every room, and Rooms is how many. A list (commas, spaces or plus signs) gives one size per room: when only the list
 * was edited its length sets the number of rooms; when only Rooms was edited the list is cut from the end or extended
 * by repeating its last room; when both were edited they must agree.
 */
export function readRoomSizes({
  sizesText,
  roomsText,
  current,
  maxSize,
  maxRooms,
}: RoomSizesFields): RoomSizesRead {
  const rooms = Number(roomsText);
  if (!Number.isInteger(rooms) || rooms < 1 || rooms > maxRooms) {
    return { ok: false, error: `Rooms is a whole number from 1 to ${maxRooms}.` };
  }
  const sizes = sizesText
    .split(/[\s,+]+/)
    .filter(Boolean)
    .map(Number);
  if (sizes.length === 0 || sizes.some((size) => !Number.isInteger(size) || size < 1 || size > maxSize)) {
    return {
      ok: false,
      error: 'Players per room is one whole number, or one number per room, like 8, 8, 7.',
    };
  }
  if (sizes.length === 1) return { ok: true, roomSizes: listOfLength(sizes, rooms) };
  if (sizes.length > maxRooms) return { ok: false, error: `A round has at most ${maxRooms} rooms.` };
  const sizesEdited = sizesText.trim() !== roomSizesField(current);
  const roomsEdited = rooms !== current.length;
  if (sizesEdited && roomsEdited && sizes.length !== rooms) {
    return {
      ok: false,
      error: `Give one size for each of the ${rooms} rooms, or a single size for all of them.`,
    };
  }
  return { ok: true, roomSizes: roomsEdited && !sizesEdited ? listOfLength(sizes, rooms) : sizes };
}

export function slotKey(room: number, rank: number): string {
  return `${room}:${rank}`;
}

export function parseSlotKey(key: string): WaterfallSlot {
  const [room, rank] = key.split(':').map(Number);
  return { room, rank };
}

/** The name shown for the Qual source of a graph. */
const QUAL_DISPLAY_NAME = 'Qualification table';
/** The name shown for the Groups source of a graph. */
const GROUPS_DISPLAY_NAME = 'Groups';

/** How the Qual line's help text names the end of the table behind it. */
export const QUAL_TABLE_END: Record<QualTableKind | 'qualification', string> = {
  qualification: 'qualification',
  swiss: 'the Swiss',
  'entry-round': 'the entry round',
};

/** The names shown for the Qual source of a graph that follows a Swiss or an entry round. */
const QUAL_TABLE_DISPLAY_NAMES: Record<QualTableKind, string> = {
  swiss: 'Swiss standings',
  'entry-round': 'Entry round',
};

/** The name of the pooling exit a graph is fed by: the qualification table, the Swiss standings, the entry round, or the groups. */
export function standingsSourceName(
  kind: StandingsSourceKind | undefined,
  qualTable?: QualTableKind,
): string {
  if (kind === 'groups') return GROUPS_DISPLAY_NAME;
  return qualTable ? QUAL_TABLE_DISPLAY_NAMES[qualTable] : QUAL_DISPLAY_NAME;
}

/** A flow edge's source: a round label, or the pooling exit (the qualification table or the groups). */
export function sourceName(source: string, kind?: StandingsSourceKind, qualTable?: QualTableKind): string {
  return source === QUAL_LABEL ? standingsSourceName(kind, qualTable) : source;
}

/** Consecutive ranks with the same label, as "1–3 Group winners · 4–6 Runners-up" (blank labels left out). */
export function describeRankLabels(labels: readonly string[]): string {
  const runs: Array<{ label: string; first: number; last: number }> = [];
  labels.forEach((label, index) => {
    const run = runs[runs.length - 1];
    if (run && run.label === label) run.last = index + 1;
    else runs.push({ label, first: index + 1, last: index + 1 });
  });
  return runs
    .filter(({ label }) => label !== '')
    .map(({ label, first, last }) => `${first === last ? first : `${first}–${last}`} ${label}`)
    .join(' · ');
}

/** The caption above a field of the round editor. */
export const fieldLabelClass = 'block text-[0.72rem] font-semibold tracking-[0.08em] text-muted uppercase';

/** A destination as shown to the organiser: a round label, or "out" for a null or eliminated one. */
export function destinationName(destination: string | null): string {
  return destination === null || destination === ELIMINATED ? 'out' : destination;
}

/** [1,2,3,5] becomes "1–3, 5". */
export function formatRanks(ranks: number[]): string {
  return compressWaterfallRanks(ranks).join(', ').replace(/-/g, '–');
}

/** "ranks 1–3 of each room" when every room sends the same ranks along an edge, otherwise a generic note. */
export function describeFlowEdge(edge: WaterfallFlowEdge, roomCount: number): string {
  const perRoom = Array.from({ length: roomCount }, (_, room) => formatRanks(edge.ranksByRoom[room] ?? []));
  const best = edge.best ? `best ${edge.best.count} of the ${ordinal(edge.best.place)}s` : '';
  if (perRoom.every((ranks) => ranks === '')) return best;
  const ranks = perRoom.every((rank) => rank === perRoom[0])
    ? `ranks ${perRoom[0]}${roomCount > 1 ? ' of each room' : ''}`
    : 'ranks differ by room';
  return best ? `${ranks} + ${best}` : ranks;
}

export interface RoundIntakeBadge {
  text: string;
  state: 'ok' | 'bad' | 'neutral';
}

/**
 * "receives / needs" for one round. `shortRounds` is null while the graph has mistakes: the badge then counts the
 * places routed to the round, and a mismatch is one of them. A graph that adds up may have rooms with empty seats,
 * and such a round counts the players who arrive, as the note under the graph does. The starting round is compared
 * with the players entering the bracket, which may not be known yet.
 */
export function roundIntakeBadge(
  round: WaterfallDraftRound,
  intake: WaterfallIntake,
  entrantCount: number | null,
  shortRounds: readonly ShortRound[] | null,
): RoundIntakeBadge {
  const needs = seatsOf(round);
  const short = shortRounds?.find(({ label }) => label === round.label);
  if (short) {
    return { text: `${seatsOf({ roomSizes: short.rooms })} / ${needs}`, state: 'neutral' };
  }
  const mismatch = shortRounds ? 'neutral' : 'bad';
  if (intake.startingRound === round.label) {
    if (entrantCount === null) return { text: String(needs), state: 'neutral' };
    return { text: `${entrantCount} / ${needs}`, state: entrantCount === needs ? 'ok' : mismatch };
  }
  const receives = intake.incoming[round.label] ?? 0;
  return { text: `${receives} / ${needs}`, state: receives === needs ? 'ok' : mismatch };
}
