import { matchFormatToken, type MatchFormat } from './match-format';
import type { RoomSize, TournamentRound } from './types';
import {
  ELIMINATED,
  LABEL_PATTERN,
  MAX_ROOMS_PER_ROUND,
  GROUPS_LABEL,
  QUAL_LABEL,
  err,
  expandRankTokens,
  normalizeRoundLabel,
  ok,
  parseWaterfallGraph,
  roomIndexToLetter,
  type RawWaterfallGraph,
  undeclaredDestinationMessage,
  undeclaredRoundMessage,
  type StandingsSourceKind,
} from './waterfall-graph-text';
import { declaredWaterfallRooms } from './waterfall-bracket';
import type { QualTableKind } from './qual-table-kind';
import { assignWaterfallColumns } from './waterfall-graph-order';
import {
  SOURCE_RANK,
  finalRoutedMessage,
  rankOutOfRangeMessage,
  rankRoutedTwiceMessage,
  roomLetterMissingMessage,
  roomOutOfRangeMessage,
  standingsRankOutOfRangeMessage,
  wrongSourceLineMessage,
} from './waterfall-graph-messages';
import type { WaterfallParseResult } from './waterfall-parse-result';
import {
  bestLine,
  bestsWithoutOwnLine,
  bestsWithoutRound,
  fittedBests,
  mapBests,
  renamedBests,
  withBests,
  type WaterfallDraftBest,
  type WaterfallDraftBests,
} from './waterfall-draft-best';

import {
  renamedWins,
  settleWins,
  typedWins,
  winsSourceKey,
  withWins,
  type WaterfallDraftWins,
} from './waterfall-draft-wins';

export type { WaterfallDraftBest } from './waterfall-draft-best';
export type { WaterfallDraftWins } from './waterfall-draft-wins';

/**
 * The waterfall editor's working copy of a graph. `PersistedSetup.waterfallGraph`
 * stays the source of truth (plain ROUNDS:/ROUTES: text); the editor parses it
 * into this shape on every render, changes it with the pure functions below,
 * and writes the text back. A slot is a round label or `null`, and `null` means
 * the rank is out, the same for a room and for the Qual source. The draft may
 * still be unfinished in other ways (a round nothing routes into, say).
 *
 * Whether a draft is a complete, consistent graph is decided by
 * `validateAndOrderWaterfallGraph` on the serialized text, the same call
 * generation makes. The reader here (`parseWaterfallDraft`) repeats eight of
 * that validator's checks, with the validator's messages (`waterfall-graph-messages.ts`
 * and `waterfall-graph-text.ts`): a route from a round that is not declared, a
 * route out of the Final, a missing room letter, a room out of range, a
 * destination that is not declared, a rank out of range, a rank routed twice,
 * and a wrong Qual or Groups line.
 *
 * A graph fed by a qualification table also has a Qual source (`qualRoutes`),
 * edited like a room whose slots are the standings ranks.
 */

/** A round's own match format; null = the default (one game, or the Finals format for the Final). 'wins' is uneven wins: the targets are on the bands (`WaterfallDraft.wins`). */
export type WaterfallMatch =
  { kind: 'games'; games: number } | { kind: 'best-of'; bestOf: number } | { kind: 'wins' };

export interface WaterfallDraftRound {
  label: string;
  /** The seats of each room, in order: `[8, 8, 7]`. Equal rooms are written `3x8`, unequal rooms `8+8+7`. */
  roomSizes: number[];
  isFinal: boolean;
  /** RANKING: a placement match, every rank goes out. */
  isRanking?: true;
  /** The organiser's own column number; null = automatic (the column after the rounds that route into it). */
  column: number | null;
  match: WaterfallMatch | null;
}

/** A slot's destination: a round label, or null when the rank is out. */
export type WaterfallSlotDestination = string | null;

export interface WaterfallDraft {
  rounds: WaterfallDraftRound[];
  /** `routes[label][room][rank - 1]`. Empty for the Final, which routes nowhere. */
  routes: Record<string, WaterfallSlotDestination[][]>;
  /**
   * The qualification table's standings routing, `qualRoutes[rank - 1]` (null = eliminated); null when
   * the graph has no qualification table. Its length is how many ranks the editor shows.
   */
  qualRoutes: WaterfallSlotDestination[] | null;
  /** Each round's "Best of a place" line, by the round's label; absent when no round has one. */
  best?: WaterfallDraftBests;
  /** The wins typed on the bands into a WINS round (a band with none takes the default by column); absent when none is typed. */
  wins?: WaterfallDraftWins;
  /** Which line `qualRoutes` is: the Qual line (the default) or, after a group stage, the Groups line. */
  standingsKind?: StandingsSourceKind;
  /** The Qual line follows a Swiss or an entry round, not a qualification table: only its wording differs ("Swiss standings", "Entry round"). */
  qualTable?: QualTableKind;
}

export interface WaterfallDraftParseOptions {
  /** The graph is fed by a qualification table or a group stage. Without its line it is read as the entry round taking every rank. */
  standingsSource?: boolean;
  /** Which line feeds the graph when `standingsSource` is set: 'qual' (the default) or 'groups'. */
  standingsKind?: StandingsSourceKind;
  /** The Qual line follows a Swiss or an entry round (`standingsSource` set, kind 'qual'): the draft says so, for the wording. */
  qualTable?: QualTableKind;
  /** How many standings ranks to show (the registered head count), when known. */
  rankCount?: number;
  /** Ranks to show beyond the highest routed one while `rankCount` isn't known. */
  padRanks?: number;
}

export interface WaterfallSlot {
  /** 0-based room index within its round. */
  room: number;
  /** 1-based finishing rank within the room. */
  rank: number;
}

export const MAX_WATERFALL_ROOM_SIZE = 64;

type WithRoomSizes = Pick<WaterfallDraftRound, 'roomSizes'>;

/** How many rooms a round has. */
export const roomCountOf = (round: WithRoomSizes): number => round.roomSizes.length;

/** The size of a round's largest room: the highest place any of its rooms has. */
export const largestRoomOf = (round: WithRoomSizes): number => Math.max(...round.roomSizes);

/** The seats of all of a round's rooms together. */
export const seatsOf = (round: WithRoomSizes): number => round.roomSizes.reduce((sum, size) => sum + size, 0);

/** How many of a round's rooms have the place (the rooms the best of a place chooses between). */
export const roomsWithPlace = (round: WithRoomSizes, place: number): number =>
  round.roomSizes.filter((size) => size >= place).length;

/** `count` rooms of one size. */
export const equalRooms = (count: number, size: number): number[] =>
  Array.from({ length: count }, () => size);

/** The size token of a ROUNDS line: `8` for one room, `3x8` for equal rooms, `8+8+7` for unequal ones. */
export function roomSizesText(roomSizes: number[]): string {
  if (roomSizes.length === 1) return String(roomSizes[0]);
  return roomSizes.every((size) => size === roomSizes[0])
    ? `${roomSizes.length}x${roomSizes[0]}`
    : roomSizes.join('+');
}

function unsetRoom(roomSize: number): WaterfallSlotDestination[] {
  return Array.from({ length: roomSize }, () => null);
}

function emptyRoutes(round: WaterfallDraftRound): WaterfallSlotDestination[][] {
  return round.isFinal ? [] : round.roomSizes.map(unsetRoom);
}

/** The stored form of a destination: 'eliminated' and null are the same thing, kept as null. */
function storedDestination(destination: WaterfallSlotDestination): WaterfallSlotDestination {
  return destination === ELIMINATED ? null : destination;
}

/** Rebuilds every round's routes to match its declared shape, keeping whatever slots still exist. */
function reshapeRoutes(
  rounds: WaterfallDraftRound[],
  routes: Record<string, WaterfallSlotDestination[][]>,
): Record<string, WaterfallSlotDestination[][]> {
  const next: Record<string, WaterfallSlotDestination[][]> = {};
  for (const round of rounds) {
    const previous = routes[round.label] ?? [];
    next[round.label] = emptyRoutes(round).map((room, roomIndex) =>
      room.map((_, rankIndex) => previous[roomIndex]?.[rankIndex] ?? null),
    );
  }
  return next;
}

function findWaterfallRound(draft: WaterfallDraft, label: string): WaterfallDraftRound | undefined {
  return draft.rounds.find((round) => round.label === label);
}

function labelIsTaken(draft: WaterfallDraft, label: string): boolean {
  const lower = label.toLowerCase();
  return draft.rounds.some((round) => round.label.toLowerCase() === lower);
}

/** Highest rank sent anywhere (not eliminated), 0 when none. */
function highestRoutedQualRank(qualRoutes: WaterfallSlotDestination[]): number {
  return qualRoutes.reduce(
    (highest, destination, index) =>
      destination !== null && destination !== ELIMINATED ? index + 1 : highest,
    0,
  );
}

/** The "Advance to bracket" a Qual routing implies: the highest rank it sends on. */
export function waterfallQualAdvance(draft: WaterfallDraft): number {
  return draft.qualRoutes ? highestRoutedQualRank(draft.qualRoutes) : 0;
}

/** "Advance to bracket" read off graph text fed by a qualification table or group stage: the highest rank its Qual (or Groups) line sends on, 0 while unreadable or unset. */
export function waterfallGraphQualAdvance(text: string, standingsKind: StandingsSourceKind = 'qual'): number {
  const parsed = parseWaterfallDraft(text, { standingsSource: true, standingsKind });
  return parsed.ok ? waterfallQualAdvance(parsed.value) : 0;
}

/** How many ranks are sent on / eliminated out of `registered` (null while the head count isn't known). */
export function waterfallQualCounts(
  qualRoutes: WaterfallSlotDestination[],
  registered: number | null,
): { sentOn: number; eliminated: number | null } {
  const sentOn = qualRoutes.filter(
    (destination) => destination !== null && destination !== ELIMINATED,
  ).length;
  return { sentOn, eliminated: registered === null ? null : Math.max(0, registered - sentOn) };
}

function qualRoutesFromBands(
  bands: Array<{ rankTokens: string[]; destinationLabel: string }>,
  byLower: Map<string, WaterfallDraftRound>,
  kind: StandingsSourceKind,
): WaterfallParseResult<WaterfallSlotDestination[]> {
  const name = standingsLineName(kind);
  const destinations: WaterfallSlotDestination[] = [];
  const seen = new Set<number>();
  for (const band of bands) {
    const destination = resolveDestination(band.destinationLabel, byLower);
    if (destination === null) {
      return err(undeclaredDestinationMessage(name, band.destinationLabel));
    }
    const ranks = expandRankTokens(band.rankTokens);
    if (!ranks.ok) return ranks;
    for (const rank of ranks.value) {
      if (rank < 1) return err(standingsRankOutOfRangeMessage(name, rank, SOURCE_RANK[kind]));
      if (seen.has(rank)) return err(rankRoutedTwiceMessage(name, rank));
      seen.add(rank);
      destinations[rank - 1] = storedDestination(destination);
    }
  }
  return ok(Array.from({ length: destinations.length }, (_, index) => destinations[index] ?? null));
}

/** The Qual routing of a draft: as written, or (no Qual line) the one round nothing routes into taking every rank, padded to the ranks shown. */
function buildQualRoutes(
  bands: Array<{ rankTokens: string[]; destinationLabel: string }> | null,
  draft: Pick<WaterfallDraft, 'rounds' | 'routes'>,
  byLower: Map<string, WaterfallDraftRound>,
  options: WaterfallDraftParseOptions,
): WaterfallParseResult<WaterfallSlotDestination[]> {
  let routed: WaterfallSlotDestination[] = [];
  if (bands) {
    const built = qualRoutesFromBands(bands, byLower, options.standingsKind ?? 'qual');
    if (!built.ok) return built;
    routed = built.value;
  } else {
    const startingLabel = waterfallRoundIntake({ ...draft, qualRoutes: null }).startingRound;
    const entry = startingLabel ? byLower.get(startingLabel.toLowerCase()) : undefined;
    if (entry) routed = Array.from({ length: seatsOf(entry) }, () => entry.label);
  }
  const highest = highestRoutedQualRank(routed);
  const shown = Math.max(highest, options.rankCount ?? highest + (options.padRanks ?? 0), 1);
  return ok(Array.from({ length: shown }, (_, index) => routed[index] ?? null));
}

/** Reads ROUNDS:/ROUTES: text into a draft. Empty text is a valid, empty draft. */
export function parseWaterfallDraft(
  text: string,
  options: WaterfallDraftParseOptions = {},
): WaterfallParseResult<WaterfallDraft> {
  const raw = parseWaterfallGraph(text, { allowIncomplete: true });
  if (!raw.ok) return raw;

  const rounds: WaterfallDraftRound[] = raw.value.roundLines.map((line) => ({
    label: line.label,
    roomSizes: line.roomSizes,
    isFinal: line.isFinal,
    ...(line.isRanking ? { isRanking: true as const } : {}),
    column: line.column,
    match: matchOfLine(line),
  }));
  const byLower = new Map(rounds.map((round) => [round.label.toLowerCase(), round]));
  const routes = reshapeRoutes(rounds, {});
  const claimed = new Map<string, Set<number>>();

  for (const line of raw.value.routeLines) {
    const round = byLower.get(line.label.toLowerCase());
    if (!round) return err(undeclaredRoundMessage(line.label));
    if (round.isFinal) {
      return err(finalRoutedMessage(round.label));
    }
    if (line.room === null && roomCountOf(round) > 1) {
      return err(roomLetterMissingMessage(round.label, roomCountOf(round)));
    }
    const roomIndex = (line.room ?? 1) - 1;
    if (roomIndex >= roomCountOf(round)) {
      return err(roomOutOfRangeMessage(round.label, roomCountOf(round), roomIndexToLetter(roomIndex + 1)));
    }
    const roomName =
      roomCountOf(round) > 1 ? `${round.label}.${roomIndexToLetter(roomIndex + 1)}` : round.label;
    const claimedKey = `${round.label}.${roomIndex}`;
    const claimedRanks = claimed.get(claimedKey) ?? new Set<number>();
    claimed.set(claimedKey, claimedRanks);
    for (const band of line.bands) {
      const destination = resolveDestination(band.destinationLabel, byLower);
      if (destination === null) {
        return err(undeclaredDestinationMessage(`Round "${round.label}"`, band.destinationLabel));
      }
      const ranks = expandRankTokens(band.rankTokens);
      if (!ranks.ok) return ranks;
      for (const rank of ranks.value) {
        const room = routes[round.label][roomIndex];
        const roomSize = round.roomSizes[roomIndex];
        if (rank < 1 || rank > roomSize) {
          return err(rankOutOfRangeMessage(roomName, rank, roomSize));
        }
        if (claimedRanks.has(rank)) {
          return err(rankRoutedTwiceMessage(roomName, rank));
        }
        claimedRanks.add(rank);
        room[rank - 1] = storedDestination(destination);
      }
    }
  }
  const best = bestOfLines(raw.value.bestLines, byLower);
  if (!best.ok) return best;
  const typed = typedWinsOfLines(raw.value, byLower);
  const withBest = (draft: WaterfallDraft) => withWins(withBests(draft, best.value), typed);
  if (!options.standingsSource || rounds.length === 0) {
    return ok(withBest({ rounds, routes, qualRoutes: null }));
  }
  const kind = options.standingsKind ?? 'qual';
  if (raw.value.standingsKind !== null && raw.value.standingsKind !== kind) {
    return err(wrongSourceLineMessage(raw.value.standingsKind, kind));
  }
  const qualRoutes = buildQualRoutes(raw.value.qualBands, { rounds, routes }, byLower, options);
  if (!qualRoutes.ok) return qualRoutes;
  return ok(
    withBest({
      rounds,
      routes,
      qualRoutes: qualRoutes.value,
      ...(kind === 'groups' ? { standingsKind: kind } : {}),
      ...(kind === 'qual' && options.qualTable ? { qualTable: options.qualTable } : {}),
    }),
  );
}

/** The wins typed on the bands of a parsed graph, by destination and source. A band into a round the draft doesn't declare is left to the routing checks. */
function typedWinsOfLines(
  graph: Pick<RawWaterfallGraph, 'routeLines' | 'qualBands'>,
  byLower: Map<string, WaterfallDraftRound>,
): WaterfallDraftWins | undefined {
  const typed: WaterfallDraftWins = {};
  const note = (
    bands: Array<{ destinationLabel: string; wins?: number }>,
    key: (room: number) => string,
    room: number,
  ) => {
    for (const band of bands) {
      const destination = byLower.get(band.destinationLabel.toLowerCase())?.label;
      if (band.wins === undefined || destination === undefined) continue;
      typed[destination] = { ...typed[destination], [key(room)]: band.wins };
    }
  };
  for (const line of graph.routeLines) {
    const round = byLower.get(line.label.toLowerCase());
    if (round) note(line.bands, (room) => winsSourceKey(round.label, room), (line.room ?? 1) - 1);
  }
  note(graph.qualBands ?? [], () => winsSourceKey(QUAL_LABEL, 0), 0);
  return Object.keys(typed).length > 0 ? typed : undefined;
}

/** The BEST lines of a parsed graph by round; a round or destination the graph doesn't declare is refused as a route to it is. The engine's own checks judge the rest. */
function bestOfLines(
  lines: ReadonlyArray<{
    label: string;
    place: number;
    count: number;
    destinationLabel: string;
    byPoolingPlace?: true;
  }>,
  byLower: Map<string, WaterfallDraftRound>,
): WaterfallParseResult<WaterfallDraftBests | undefined> {
  const best: WaterfallDraftBests = {};
  for (const line of lines) {
    const round = byLower.get(line.label.toLowerCase());
    if (!round) return err(undeclaredRoundMessage(line.label));
    const destination = resolveDestination(line.destinationLabel, byLower);
    if (destination === null) {
      return err(undeclaredDestinationMessage(`Round "${round.label}"`, line.destinationLabel));
    }
    best[round.label] ??= {
      place: line.place,
      count: line.count,
      destination,
      ...(line.byPoolingPlace ? { byPoolingPlace: true as const } : {}),
    };
  }
  return ok(Object.keys(best).length > 0 ? best : undefined);
}

function resolveDestination(label: string, byLower: Map<string, WaterfallDraftRound>): string | null {
  if (label.toLowerCase() === ELIMINATED) return ELIMINATED;
  return byLower.get(label.toLowerCase())?.label ?? null;
}

/** Sorted ranks to compact tokens: [1,2,3,5] becomes ["1-3", "5"]. */
export function compressWaterfallRanks(ranks: number[]): string[] {
  const sorted = [...ranks].sort((first, second) => first - second);
  const tokens: string[] = [];
  let start = 0;
  while (start < sorted.length) {
    let end = start;
    while (end + 1 < sorted.length && sorted[end + 1] === sorted[end] + 1) end += 1;
    tokens.push(end > start ? `${sorted[start]}-${sorted[end]}` : String(sorted[start]));
    start = end + 1;
  }
  return tokens;
}

/** Ranks of one room grouped by destination, in order of each destination's first rank. */
export function groupRoomByDestination(
  room: WaterfallSlotDestination[],
): Array<{ destination: string; ranks: number[] }> {
  const groups = new Map<string, number[]>();
  room.forEach((destination, index) => {
    if (destination === null) return;
    groups.set(destination, [...(groups.get(destination) ?? []), index + 1]);
  });
  return [...groups].map(([destination, ranks]) => ({ destination, ranks }));
}

/** Like `groupRoomByDestination`, with the ranks that are out grouped as 'eliminated' (last). */
export function groupRoomWithOut(
  room: WaterfallSlotDestination[],
): Array<{ destination: string; ranks: number[] }> {
  const groups = groupRoomByDestination(room);
  const out = room.flatMap((destination, index) => (destination === null ? [index + 1] : []));
  return out.length > 0 ? [...groups, { destination: ELIMINATED, ranks: out }] : groups;
}

/** A match format as the editor holds it: one of the two kinds. */
function waterfallMatchOf(format: MatchFormat): WaterfallMatch {
  if (format.wins) return { kind: 'wins' };
  return format.bestOf === undefined
    ? { kind: 'games', games: format.games }
    : { kind: 'best-of', bestOf: format.bestOf };
}

/** The match format an editor choice stands for. */
function matchFormatOf(match: WaterfallMatch): MatchFormat {
  if (match.kind === 'wins') return { games: 1, wins: true };
  return match.kind === 'best-of' ? { games: 1, bestOf: match.bestOf } : { games: match.games };
}

/** The match format a parsed ROUNDS line asked for. */
function matchOfLine(line: { bestOf?: number; games?: number; wins?: true }): WaterfallMatch | null {
  if (line.bestOf === undefined && line.games === undefined && !line.wins) return null;
  return waterfallMatchOf({ games: line.games ?? 1, bestOf: line.bestOf, wins: line.wins });
}

/** The ROUNDS-line token of a match format, after a space: " BO3" or " GAMES 2" (empty for the default). */
function matchToken(match: WaterfallMatch | null): string {
  return match === null ? '' : ` ${matchFormatToken(matchFormatOf(match))}`;
}

/** The " WINS n" a band into a WINS round carries when its value is typed, else nothing. */
function winsText(draft: Pick<WaterfallDraft, 'wins'>, destination: string, sourceKey: string): string {
  const wins = typedWins(draft, destination, sourceKey);
  return wins === undefined ? '' : ` WINS ${wins}`;
}

/** The ROUTES line of each room of a round that routes something. */
function roomRouteLines(draft: WaterfallDraft, round: WaterfallDraftRound): string[] {
  return (draft.routes[round.label] ?? []).flatMap((room, roomIndex) => {
    const bands = groupRoomByDestination(room).map(
      ({ destination, ranks }) =>
        `${compressWaterfallRanks(ranks).join(',')}->${destination}${winsText(draft, destination, winsSourceKey(round.label, roomIndex))}`,
    );
    if (bands.length === 0) return [];
    const address =
      roomCountOf(round) > 1 ? `${round.label}.${roomIndexToLetter(roomIndex + 1)}` : round.label;
    return [`${address}: ${bands.join(', ')}`];
  });
}

/** Writes a draft back out as ROUNDS:/ROUTES: text. Out slots, and rooms that route nothing, are left out. */
export function serializeWaterfallDraft(draft: WaterfallDraft): string {
  if (draft.rounds.length === 0) return '';
  const roundLines = draft.rounds.map((round) => {
    return `${round.label} = ${roomSizesText(round.roomSizes)}${round.isFinal ? ' FINAL' : ''}${round.isRanking ? ' RANKING' : ''}${matchToken(round.match)}${round.column === null ? '' : ` COLUMN ${round.column}`}`;
  });
  const routeLines = draft.rounds.flatMap((round) => [
    ...roomRouteLines(draft, round),
    ...(draft.best?.[round.label] ? [bestLine(round.label, draft.best[round.label])] : []),
  ]);
  const qualLines = draft.qualRoutes ? [qualRouteLine(draft, draft.qualRoutes)] : [];
  return `ROUNDS:\n${roundLines.join('\n')}\n\nROUTES:\n${[...qualLines, ...routeLines].join('\n')}`.trimEnd();
}

/** The name of the standings line: "Qual" after a qualification table, "Groups" after a group stage. */
function standingsLineName(kind: StandingsSourceKind): string {
  return kind === 'groups' ? GROUPS_LABEL : QUAL_LABEL;
}

/** The Qual (or Groups) line: only the ranks sent on are written. An all-eliminated routing still writes a line, so it is never read as "no Qual line". */
function qualRouteLine(draft: WaterfallDraft, qualRoutes: WaterfallSlotDestination[]): string {
  const name = standingsLineName(draft.standingsKind ?? 'qual');
  const bands = groupRoomByDestination(qualRoutes.map(storedDestination)).map(
    ({ destination, ranks }) =>
      `${compressWaterfallRanks(ranks).join(',')}->${destination}${winsText(draft, destination, winsSourceKey(QUAL_LABEL, 0))}`,
  );
  return bands.length > 0
    ? `${name}: ${bands.join(', ')}`
    : `${name}: 1-${Math.max(qualRoutes.length, 1)}->${ELIMINATED}`;
}

/** The Finals format as a match format, from the Setup settings; undefined when the games are not known. */
export function finalsMatchOf(
  finalsGames: number | undefined,
  finalsBestOf: number | undefined,
): WaterfallMatch | undefined {
  if (finalsBestOf === undefined && finalsGames === undefined) return undefined;
  return waterfallMatchOf({ games: finalsGames ?? 1, bestOf: finalsBestOf });
}

/**
 * The match format a drawn round was generated with, or null when it plays the default: one game, or for the
 * Final the Finals format (when known; a Final is then the default if it plays the same N or number of games).
 */
function matchOfRound(
  round: TournamentRound,
  finalsMatch: WaterfallMatch | undefined,
): WaterfallMatch | null {
  if (round.winTargets) return { kind: 'wins' };
  const own = waterfallMatchOf({ games: round.numGames ?? 1, bestOf: round.bestOf });
  if (!round.isFinal) return own.kind === 'games' && own.games === 1 ? null : own;
  if (finalsMatch === undefined) return own.kind === 'best-of' ? own : null;
  return matchToken(own) === matchToken(finalsMatch) ? null : own;
}

/**
 * Rebuilds a draft from a running tournament's own `state.rounds`, the live
 * source of truth for a materialized waterfall graph -- not the
 * `settings.waterfallGraph` snapshot, which may be stale or absent
 * (tournaments generated before it existed). `waterfallRoutes`' absolute
 * `state.rounds` indices are resolved back to round labels via each
 * destination round's own `customLabel`.
 */
export function waterfallDraftFromRounds(
  rounds: TournamentRound[],
  options: Pick<WaterfallDraftParseOptions, 'rankCount' | 'qualTable'> & {
    finalsMatch?: WaterfallMatch;
  } = {},
): WaterfallDraft {
  const labelByIndex = new Map(rounds.map((round, index) => [index, round.customLabel]));
  const waterfallRounds = rounds.filter((round) => round.isWaterfall);
  // A round drawn short (a withdrawal) is shown with the room sizes the graph declared for it.
  const draftRounds: WaterfallDraftRound[] = waterfallRounds.map((round) => {
    const declared = declaredWaterfallRooms(round);
    return {
      label: round.customLabel as string,
      roomSizes: declared,
      isFinal: round.isFinal,
      ...(round.waterfallRanking ? { isRanking: true as const } : {}),
      column: round.waterfallColumnSet ? (round.waterfallColumn ?? null) : null,
      match: matchOfRound(round, options.finalsMatch),
    };
  });
  const routes: Record<string, WaterfallSlotDestination[][]> = {};
  for (const round of waterfallRounds) {
    routes[round.customLabel as string] = round.isFinal
      ? []
      : (round.waterfallRoutes ?? []).map((room) =>
          room.map((destination) =>
            destination === ELIMINATED ? null : (labelByIndex.get(destination) ?? null),
          ),
        );
  }
  const draft: WaterfallDraft = withWins(
    withBests<WaterfallDraft>(
      { rounds: draftRounds, routes, qualRoutes: null },
      bestsOfRounds(waterfallRounds, labelByIndex),
    ),
    typedWinsOfRounds(rounds),
  );
  const standingsRound = rounds.find((round) => round.standingsRoutes);
  const afterGroups = Boolean(standingsRound?.isGroupStage);
  // A Swiss shows in its own rounds; an entry round only the tournament knows.
  const qualTable: QualTableKind | undefined = standingsRound?.isSwiss ? 'swiss' : options.qualTable;
  if (!afterGroups && !standingsRound?.isSwiss && !rounds.some((round) => round.isQual)) return draft;
  const standingsRoutes = standingsRound?.standingsRoutes;
  const routed: WaterfallSlotDestination[] = standingsRoutes
    ? standingsRoutes.map((destination) =>
        destination === ELIMINATED ? null : (labelByIndex.get(destination) ?? null),
      )
    : legacyQualRoutes(draft);
  const highest = highestRoutedQualRank(routed);
  const shown = Math.max(highest, options.rankCount ?? highest, 1);
  return {
    ...draft,
    qualRoutes: Array.from({ length: shown }, (_, index) => routed[index] ?? null),
    ...(afterGroups ? { standingsKind: 'groups' as const } : {}),
    ...(qualTable ? { qualTable } : {}),
  };
}

/** The column a drawn round was played in: the pooling round before the bracket is column 0. */
function columnOfRound(round: TournamentRound | undefined): number {
  return round?.isWaterfall ? (round.waterfallColumn ?? 0) : 0;
}

/**
 * The wins of the drawn WINS rounds that differ from the default by column, by destination and source: the defaults
 * stay untyped, as they are in the graph text. A round holds both targets, so a target is typed when it isn't the
 * default its source's column gives.
 */
function typedWinsOfRounds(rounds: TournamentRound[]): WaterfallDraftWins | undefined {
  const typed: WaterfallDraftWins = {};
  for (const round of rounds) {
    const targets = round.winTargets;
    if (!targets || !round.customLabel) continue;
    const index = rounds.indexOf(round);
    targets.forEach((target, position) => {
      const column = columnOfRound(rounds[target.from]);
      const other = columnOfRound(rounds[targets[1 - position].from]);
      if (column !== other && target.wins === (column < other ? 1 : 2)) return;
      const source = rounds[target.from];
      const room = source?.waterfallRoutes?.findIndex((routes) => routes.includes(index)) ?? -1;
      const key =
        source?.isWaterfall && room >= 0
          ? winsSourceKey(source.customLabel as string, room)
          : winsSourceKey(QUAL_LABEL, 0);
      typed[round.customLabel as string] = { ...typed[round.customLabel as string], [key]: target.wins };
    });
  }
  return Object.keys(typed).length > 0 ? typed : undefined;
}

/** The BEST lines of the drawn rounds, the destination named by its label. */
function bestsOfRounds(
  rounds: TournamentRound[],
  labelByIndex: ReadonlyMap<number, string | undefined>,
): WaterfallDraftBests | undefined {
  const best: WaterfallDraftBests = {};
  for (const round of rounds) {
    const destination = labelByIndex.get(round.waterfallBest?.destination ?? -1);
    if (round.waterfallBest && destination) {
      best[round.customLabel as string] = {
        place: round.waterfallBest.place,
        count: round.waterfallBest.count,
        destination,
      };
    }
  }
  return Object.keys(best).length > 0 ? best : undefined;
}

/** A qualification-table tournament generated before the Qual source existed: every rank it advanced went to the entry round. */
function legacyQualRoutes(draft: WaterfallDraft): WaterfallSlotDestination[] {
  const entry = findWaterfallRound(
    draft,
    waterfallRoundIntake({ ...draft, qualRoutes: null }).startingRound ?? '',
  );
  return entry ? Array.from({ length: seatsOf(entry) }, () => entry.label) : [];
}

export interface WaterfallFlowEdge {
  from: string;
  /** A round label, or 'eliminated'. */
  to: string;
  players: number;
  /** Ranks going along this edge, per 0-based room index. */
  ranksByRoom: Record<number, number[]>;
  /** The round's "Best of a place" when it sends units along this edge: they are on top of the ranks. */
  best?: WaterfallDraftBest;
}

/** Every from-to hop in the draft with how many players take it, in round order. */
export function waterfallFlowEdges(draft: WaterfallDraft): WaterfallFlowEdge[] {
  const edges: WaterfallFlowEdge[] = [];
  const qualGroups = draft.qualRoutes ? groupRoomByDestination(draft.qualRoutes.map(storedDestination)) : [];
  for (const { destination, ranks } of qualGroups) {
    edges.push({ from: QUAL_LABEL, to: destination, players: ranks.length, ranksByRoom: { 0: ranks } });
  }
  for (const round of draft.rounds) {
    (draft.routes[round.label] ?? []).forEach((room, roomIndex) => {
      for (const { destination, ranks } of groupRoomWithOut(room)) {
        let edge = edges.find((candidate) => candidate.from === round.label && candidate.to === destination);
        if (!edge) {
          edge = { from: round.label, to: destination, players: 0, ranksByRoom: {} };
          edges.push(edge);
        }
        edge.players += ranks.length;
        edge.ranksByRoom[roomIndex] = ranks;
      }
    });
  }
  for (const round of draft.rounds) moveBestUnits(edges, draft, round);
  return edges;
}

/** A round's BEST units go to its BEST destination instead of where their rooms' lines send that place. */
function moveBestUnits(edges: WaterfallFlowEdge[], draft: WaterfallDraft, round: WaterfallDraftRound): void {
  const best = draft.best?.[round.label];
  if (!best) return;
  const edgeTo = (to: string) => edges.find((edge) => edge.from === round.label && edge.to === to);
  const rest = draft.routes[round.label]?.[0]?.[best.place - 1] ?? ELIMINATED;
  const target = edgeTo(best.destination);
  if (target) {
    target.players += best.count;
    target.best = best;
  } else edges.push({ from: round.label, to: best.destination, players: best.count, ranksByRoom: {}, best });
  const left = edgeTo(rest);
  if (!left) return;
  left.players -= best.count;
  if (left.players <= 0) edges.splice(edges.indexOf(left), 1);
}

export interface WaterfallIntake {
  /** Players routed into each round so far, by label. */
  incoming: Record<string, number>;
  /** The one round nothing routes into, or null when there are none or several (always null with a Qual source: Qual is the source). */
  startingRound: string | null;
  /** Play order when the routing has no loops, otherwise the order rounds were added. */
  order: string[];
}

export function waterfallRoundIntake(draft: WaterfallDraft): WaterfallIntake {
  const labels = draft.rounds.map((round) => round.label);
  const incoming: Record<string, number> = Object.fromEntries(labels.map((label) => [label, 0]));
  const hops = waterfallFlowEdges(draft).filter((edge) => edge.to !== ELIMINATED && edge.to !== edge.from);
  for (const edge of hops) incoming[edge.to] += edge.players;

  const remaining = new Map(labels.map((label) => [label, hops.filter((edge) => edge.to === label).length]));
  // A Qual source feeds its destinations before any round is played.
  for (const edge of hops) {
    if (edge.from === QUAL_LABEL) remaining.set(edge.to, (remaining.get(edge.to) ?? 0) - 1);
  }
  const sources = labels.filter((label) => remaining.get(label) === 0);
  const order: string[] = [];
  const queue = [...sources];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    order.push(current);
    for (const edge of hops.filter((candidate) => candidate.from === current)) {
      const left = (remaining.get(edge.to) ?? 0) - 1;
      remaining.set(edge.to, left);
      if (left === 0) queue.push(edge.to);
    }
  }

  return {
    incoming,
    startingRound: !draft.qualRoutes && sources.length === 1 ? sources[0] : null,
    order: order.length === labels.length ? order : labels,
  };
}

/** The default name of the round played as number `number`: "Round 4". */
function defaultRoundName(number: number): string {
  return `Round ${number}`;
}

/** The number in a default round name ("Round 4", any letter case, spaces collapsed); null for any other name. */
function defaultRoundNumber(label: string): number | null {
  const match = /^round (\d+)$/i.exec(normalizeRoundLabel(label));
  return match ? Number.parseInt(match[1], 10) : null;
}

/** Whether any round of the draft has a default name ("Round 4"). */
export function hasDefaultRoundNames(draft: WaterfallDraft): boolean {
  return draft.rounds.some((round) => defaultRoundNumber(round.label) !== null);
}

/**
 * A new draft: an entry round and a Final, every rank out. Rooms are sized to fit the entrants when they divide
 * evenly. The entry round is named "Round <firstRoundNumber>": the number after the pooling rounds played before
 * the bracket (`roundsBeforeBracket` + 1).
 */
export function blankWaterfallDraft(
  entrantCount: number | null,
  roomSize: RoomSize,
  options: Pick<WaterfallDraftParseOptions, 'standingsSource' | 'standingsKind' | 'qualTable'> & {
    firstRoundNumber: number;
  },
): WaterfallDraft {
  const fits = entrantCount !== null && entrantCount > 0 && entrantCount % roomSize.ideal === 0;
  const rounds: WaterfallDraftRound[] = [
    {
      label: defaultRoundName(options.firstRoundNumber),
      roomSizes: equalRooms(
        fits ? Math.min(entrantCount / roomSize.ideal, MAX_ROOMS_PER_ROUND) : 1,
        roomSize.ideal,
      ),
      isFinal: false,
      column: null,
      match: null,
    },
    { label: 'Final', roomSizes: [roomSize.ideal], isFinal: true, column: null, match: null },
  ];
  const qualRoutes = options.standingsSource
    ? Array.from({ length: entrantCount ?? roomSize.max }, (): WaterfallSlotDestination => null)
    : null;
  return {
    rounds,
    routes: reshapeRoutes(rounds, {}),
    qualRoutes,
    ...(qualRoutes && options.standingsKind === 'groups' ? { standingsKind: options.standingsKind } : {}),
    ...(qualRoutes && options.standingsKind !== 'groups' && options.qualTable
      ? { qualTable: options.qualTable }
      : {}),
  };
}

/**
 * Adds a 1-room round, before the Final when the last round is one. It is named on from the rounds already
 * there: "Round <firstRoundNumber + the rounds that are not the Final>", bumped until the name is free.
 */
export function addWaterfallRound(
  draft: WaterfallDraft,
  roomSize: number,
  firstRoundNumber: number,
): WaterfallDraft {
  let number = firstRoundNumber + draft.rounds.filter((round) => !round.isFinal).length;
  while (labelIsTaken(draft, defaultRoundName(number))) number += 1;
  const added: WaterfallDraftRound = {
    label: defaultRoundName(number),
    roomSizes: [roomSize],
    isFinal: false,
    column: null,
    match: null,
  };
  const last = draft.rounds[draft.rounds.length - 1];
  const rounds = last?.isFinal ? [...draft.rounds.slice(0, -1), added, last] : [...draft.rounds, added];
  return { ...draft, rounds, routes: reshapeRoutes(rounds, draft.routes) };
}

/** Removes a round; any slot that pointed at it becomes out. */
export function removeWaterfallRound(draft: WaterfallDraft, label: string): WaterfallDraft {
  const rounds = draft.rounds.filter((round) => round.label !== label);
  const routes = reshapeRoutes(rounds, draft.routes);
  for (const room of Object.values(routes).flat()) {
    room.forEach((destination, index) => {
      if (destination === label) room[index] = null;
    });
  }
  return settleWins(
    withBests(
      { ...draft, rounds, routes, qualRoutes: unsetQualRoutesTo(draft.qualRoutes, label) },
      bestsWithoutRound(draft.best, label),
    ),
  );
}

function unsetQualRoutesTo(
  qualRoutes: WaterfallSlotDestination[] | null,
  label: string,
): WaterfallSlotDestination[] | null {
  return qualRoutes?.map((destination) => (destination === label ? null : destination)) ?? null;
}

/**
 * The renames that move every default round name ("Round 4") from the numbering that starts at `from` to the one
 * that starts at `to`: each number shifts by the difference, all at once. Names the organiser typed ("Round 4 -
 * Upper", "Final") are not defaults and stay. Empty when nothing shifts (`from === to`) and when the shift can't be
 * made whole: a number would fall below 1, or two names would land on the same one ("Round 5" and "Round 05",
 * both defaults, written differently). A name a typed one already has can't happen: a new name is always "Round n".
 */
export function defaultNameShift(draft: WaterfallDraft, from: number, to: number): Map<string, string> {
  const renames = new Map<string, string>();
  if (from === to) return renames;
  for (const round of draft.rounds) {
    const number = defaultRoundNumber(round.label);
    if (number !== null) renames.set(round.label, defaultRoundName(number + to - from));
  }
  const targets = [...renames.values()].map((name) => name.toLowerCase());
  const impossible =
    targets.some((name) => (defaultRoundNumber(name) ?? 0) < 1) || new Set(targets).size !== targets.length;
  return impossible ? new Map() : renames;
}

/** Renames many rounds in one step (`renames` is old name to new name, a map as `defaultNameShift` makes), so a name may be taken by another round that is also renamed. Routes follow. */
export function renameWaterfallRounds(
  draft: WaterfallDraft,
  renames: ReadonlyMap<string, string>,
): WaterfallDraft {
  if (renames.size === 0) return draft;
  const renamed = (label: string) => renames.get(label) ?? label;
  const rounds = draft.rounds.map((round) => ({ ...round, label: renamed(round.label) }));
  const routes: Record<string, WaterfallSlotDestination[][]> = {};
  for (const round of draft.rounds) {
    routes[renamed(round.label)] = (draft.routes[round.label] ?? []).map((room) =>
      room.map((destination) => (destination === null ? null : renamed(destination))),
    );
  }
  const qualRoutes = draft.qualRoutes?.map((destination) =>
    destination === null ? null : renamed(destination),
  );
  return withWins(
    withBests(
      { ...draft, rounds, routes, qualRoutes: qualRoutes ?? null },
      renamedBests(draft.best, renamed),
    ),
    renamedWins(draft.wins, renamed),
  );
}

export function renameWaterfallRound(
  draft: WaterfallDraft,
  from: string,
  requestedName: string,
): WaterfallParseResult<WaterfallDraft> {
  const to = normalizeRoundLabel(requestedName);
  if (!LABEL_PATTERN.test(to)) {
    return err(
      'Round names can use letters, digits, spaces and dashes, and must start and end with a letter or digit.',
    );
  }
  if (to.toLowerCase() === ELIMINATED) return err(`"${ELIMINATED}" is reserved and can't be a round name.`);
  if (to.toLowerCase() === QUAL_LABEL.toLowerCase()) {
    return err(`"${QUAL_LABEL}" stands for the qualification table and can't be a round name.`);
  }
  if (to.toLowerCase() === GROUPS_LABEL.toLowerCase()) {
    return err(`"${GROUPS_LABEL}" stands for the group stage's exit and can't be a round name.`);
  }
  const clash = draft.rounds.some(
    (round) => round.label !== from && round.label.toLowerCase() === to.toLowerCase(),
  );
  if (clash) return err('Another round already uses that name.');
  const rounds = draft.rounds.map((round) => (round.label === from ? { ...round, label: to } : round));
  const routes: Record<string, WaterfallSlotDestination[][]> = {};
  for (const round of rounds) {
    const previousLabel = round.label === to ? from : round.label;
    routes[round.label] = (draft.routes[previousLabel] ?? []).map((room) =>
      room.map((destination) => (destination === from ? to : destination)),
    );
  }
  const qualRoutes =
    draft.qualRoutes?.map((destination) => (destination === from ? to : destination)) ?? null;
  const renamed = (label: string) => (label === from ? to : label);
  return ok(
    withWins(
      withBests({ ...draft, rounds, routes, qualRoutes }, renamedBests(draft.best, renamed)),
      renamedWins(draft.wins, renamed),
    ),
  );
}

/** Gives a round the rooms `roomSizes` names (at most `MAX_ROOMS_PER_ROUND`, each from 1 to `MAX_WATERFALL_ROOM_SIZE`), keeping every slot that still exists. */
export function setWaterfallRoomSizes(
  draft: WaterfallDraft,
  label: string,
  roomSizes: number[],
): WaterfallDraft {
  const clamped = roomSizes
    .slice(0, MAX_ROOMS_PER_ROUND)
    .map((size) => Math.min(Math.max(Math.trunc(size) || 1, 1), MAX_WATERFALL_ROOM_SIZE));
  const rounds = draft.rounds.map((round) =>
    round.label === label ? { ...round, roomSizes: clamped.length > 0 ? clamped : [1] } : round,
  );
  const resized = rounds.find((round) => round.label === label);
  const best = resized ? fittedBests(draft.best, label, resized.roomSizes) : draft.best;
  return settleWins(withBests({ ...draft, rounds, routes: reshapeRoutes(rounds, draft.routes) }, best));
}

/** Changes a round to `roomCount` rooms of `roomSize` each, keeping every slot that still exists. */
export function resizeWaterfallRound(
  draft: WaterfallDraft,
  label: string,
  roomCount: number,
  roomSize: number,
): WaterfallDraft {
  return setWaterfallRoomSizes(draft, label, equalRooms(Math.max(Math.trunc(roomCount) || 1, 1), roomSize));
}

/** Marks one round as the Final (clearing the flag elsewhere), or clears it. A round that becomes the Final loses its outgoing routes. */
export function setWaterfallFinal(draft: WaterfallDraft, label: string, isFinal: boolean): WaterfallDraft {
  const rounds = draft.rounds.map((round) => {
    const marked = { ...round, isFinal: round.label === label ? isFinal : isFinal ? false : round.isFinal };
    return round.label === label && isFinal ? withoutRanking(marked) : marked;
  });
  const best = isFinal ? bestsWithoutOwnLine(draft.best, label) : draft.best;
  return settleWins(withBests({ ...draft, rounds, routes: reshapeRoutes(rounds, draft.routes) }, best));
}

function withoutRanking(round: WaterfallDraftRound): WaterfallDraftRound {
  const { isRanking: _isRanking, ...rest } = round;
  return rest;
}

/** Marks one round as a ranking match (RANKING), or clears it. A ranking match sends nobody on: its ranks are all set out, and it is no longer the Final. */
export function setWaterfallRanking(
  draft: WaterfallDraft,
  label: string,
  isRanking: boolean,
): WaterfallDraft {
  const rounds = draft.rounds.map((round) => {
    if (round.label !== label) return round;
    return isRanking ? { ...round, isFinal: false, isRanking: true as const } : withoutRanking(round);
  });
  const routes = reshapeRoutes(rounds, draft.routes);
  const marked = rounds.find((round) => round.label === label);
  return settleWins(
    withBests(
      {
        ...draft,
        rounds,
        routes: isRanking && marked ? { ...routes, [label]: emptyRoutes(marked) } : routes,
      },
      isRanking ? bestsWithoutOwnLine(draft.best, label) : draft.best,
    ),
  );
}

/** Gives a round its own column number, or null to leave it automatic. */
export function setWaterfallColumn(
  draft: WaterfallDraft,
  label: string,
  column: number | null,
): WaterfallDraft {
  const rounds = draft.rounds.map((round) => (round.label === label ? { ...round, column } : round));
  return { ...draft, rounds };
}

/** Gives a round its own match format, or null for the default. */
export function setWaterfallMatch(
  draft: WaterfallDraft,
  label: string,
  match: WaterfallMatch | null,
): WaterfallDraft {
  const rounds = draft.rounds.map((round) => (round.label === label ? { ...round, match } : round));
  return settleWins({ ...draft, rounds });
}

/** Gives a round its "Best of a place", or null to take it away. */
export function setWaterfallBest(
  draft: WaterfallDraft,
  label: string,
  best: WaterfallDraftBest | null,
): WaterfallDraft {
  const others = mapBests(draft.best, (own, line) => (own === label ? null : line));
  return withBests(draft, best ? { ...others, [label]: best } : others);
}

/**
 * The rounds a round's best of a place can go to: those after it in the play order. With `place`, not the round the
 * rooms already send that place to: the rest of the place can't go where the chosen ones go.
 */
export function bestDestinationChoices(draft: WaterfallDraft, label: string, place?: number): string[] {
  const { order } = waterfallRoundIntake(draft);
  const later = order.slice(order.indexOf(label) + 1);
  const roomsSend = new Set(
    place === undefined ? [] : (draft.routes[label] ?? []).map((room) => room[place - 1]),
  );
  return later.filter((candidate) => !roomsSend.has(candidate));
}

/**
 * The best of a place a round gets when the organiser picks `place`: the best 1, to the first later round that is not
 * where the rest of that place already go. Null when the round can't have one (fewer than two rooms, no later round).
 */
export function suggestedBest(
  draft: WaterfallDraft,
  label: string,
  place: number,
): WaterfallDraftBest | null {
  const round = findWaterfallRound(draft, label);
  if (!round || place < 1 || roomsWithPlace(round, place) < 2) return null;
  const destination = bestDestinationChoices(draft, label, place)[0];
  return destination ? { place, count: 1, destination } : null;
}

/** The draft's rounds in play order, with the positions of the rounds routing into each; null when the routing loops. */
function draftColumnInputs(draft: WaterfallDraft): { order: string[]; feeders: number[][] } | null {
  const { order } = waterfallRoundIntake(draft);
  const position = new Map(order.map((label, index) => [label, index]));
  const feeders: number[][] = order.map(() => []);
  for (const edge of waterfallFlowEdges(draft)) {
    if (edge.from === QUAL_LABEL || edge.to === ELIMINATED || edge.to === edge.from) continue;
    const from = position.get(edge.from);
    const to = position.get(edge.to);
    if (from === undefined || to === undefined) continue;
    if (from > to) return null;
    if (!feeders[to].includes(from)) feeders[to].push(from);
  }
  return { order, feeders };
}

/** The columns of the rounds that have started (a running tournament), by label: they stay where they are. */
export type WaterfallStartedColumns = Record<string, number>;

function firstOpenColumn(started: WaterfallStartedColumns | undefined): number {
  return Math.max(0, ...Object.values(started ?? {})) + 1;
}

/**
 * The column of every round of the draft (by label) as validation will number them, or null when the
 * routing loops or the numbers given can't work (the graph error says why). `started` is what a live
 * edit of a running tournament passes to validation: the columns that have started are fixed and no
 * other round can use them.
 */
export function waterfallDraftColumns(
  draft: WaterfallDraft,
  started?: WaterfallStartedColumns,
): Record<string, number> | null {
  const inputs = draftColumnInputs(draft);
  if (!inputs) return null;
  const result = assignWaterfallColumns(
    inputs.order.map((label, index) => ({
      label,
      column: findWaterfallRound(draft, label)?.column ?? null,
      feeders: inputs.feeders[index],
    })),
    { fixed: inputs.order.map((label) => started?.[label]), firstOpenColumn: firstOpenColumn(started) },
  );
  if (!result.ok) return null;
  return Object.fromEntries(inputs.order.map((label, index) => [label, result.value[index]]));
}

export interface WaterfallColumnGroup {
  column: number;
  /** Round labels in play order. */
  labels: string[];
}

/** The rounds grouped by column, earliest first; null when the columns can't be worked out. */
export function waterfallColumnGroups(
  draft: WaterfallDraft,
  started?: WaterfallStartedColumns,
): WaterfallColumnGroup[] | null {
  const columns = waterfallDraftColumns(draft, started);
  if (!columns) return null;
  const groups: WaterfallColumnGroup[] = [];
  for (const label of waterfallRoundIntake(draft).order) {
    const column = columns[label];
    const group = groups.find((candidate) => candidate.column === column);
    if (group) group.labels.push(label);
    else groups.push({ column, labels: [label] });
  }
  return groups.sort((first, second) => first.column - second.column);
}

export interface WaterfallColumnChoices {
  /** The column the round gets when it is left automatic: the one after its feeders'. */
  automatic: number;
  /** The numbers to offer: from the earliest its feeders allow up to one past the last column. */
  numbers: number[];
}

/** What the Column select offers for a round; null when the columns can't be worked out. */
export function waterfallColumnChoices(
  draft: WaterfallDraft,
  label: string,
  started?: WaterfallStartedColumns,
): WaterfallColumnChoices | null {
  const inputs = draftColumnInputs(draft);
  const columns = waterfallDraftColumns(draft, started);
  if (!inputs || !columns) return null;
  const index = inputs.order.indexOf(label);
  if (index === -1) return null;
  const afterFeeders =
    Math.max(0, ...inputs.feeders[index].map((feeder) => columns[inputs.order[feeder]])) + 1;
  const automatic = started?.[label] ?? Math.max(afterFeeders, firstOpenColumn(started));
  const last = Math.max(...Object.values(columns));
  return {
    automatic,
    numbers: Array.from({ length: last + 1 - automatic + 1 }, (_, offset) => automatic + offset),
  };
}

/**
 * Sends the given slots of one round to a destination (a declared round other
 * than itself, or 'eliminated' / null for out). An unusable destination
 * leaves the draft as it was. The label `Qual` addresses the qualification
 * table: its slots are `{ room: 0, rank }`.
 */
export function assignWaterfallSlots(
  draft: WaterfallDraft,
  label: string,
  slots: WaterfallSlot[],
  destination: WaterfallSlotDestination,
): WaterfallDraft {
  if (label === QUAL_LABEL) return assignQualSlots(draft, slots, destination);
  const round = findWaterfallRound(draft, label);
  const validDestination =
    destination === null ||
    destination === ELIMINATED ||
    (destination !== label && findWaterfallRound(draft, destination) !== undefined);
  if (!round || round.isFinal || !validDestination) return draft;
  const routes = { ...draft.routes, [label]: draft.routes[label].map((room) => [...room]) };
  for (const { room, rank } of slots) {
    if (room >= 0 && room < roomCountOf(round) && rank >= 1 && rank <= round.roomSizes[room]) {
      routes[label][room][rank - 1] = storedDestination(destination);
    }
  }
  return settleWins({ ...draft, routes });
}

function assignQualSlots(
  draft: WaterfallDraft,
  slots: WaterfallSlot[],
  destination: WaterfallSlotDestination,
): WaterfallDraft {
  const validDestination =
    destination === null ||
    destination === ELIMINATED ||
    findWaterfallRound(draft, destination) !== undefined;
  if (!draft.qualRoutes || !validDestination) return draft;
  const stored = storedDestination(destination);
  const qualRoutes = [...draft.qualRoutes];
  for (const { rank } of slots) {
    if (rank >= 1 && rank <= qualRoutes.length) qualRoutes[rank - 1] = stored;
  }
  return settleWins({ ...draft, qualRoutes });
}
