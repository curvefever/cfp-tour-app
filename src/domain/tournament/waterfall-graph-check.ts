import type { OrderedWaterfallGraph, RoomSize } from './types';
import {
  addBestEdges,
  applyBestSeats,
  resolveBestLines,
  type BestRefusal,
  type ResolvedBest,
} from './waterfall-best';
import { minimumPool, removeSeatsFromLastRooms, waterfallRoundDraws } from './waterfall-bracket';
import {
  assignWaterfallColumns,
  buildOrderedGraph,
  topoFeeders,
  winsBandsOf,
  winsRoundsOf,
} from './waterfall-graph-order';
import {
  ELIMINATED,
  QUAL_LABEL,
  SOURCE_LINE,
  err,
  expandRankTokens,
  ok,
  roomIndexToLetter,
  undeclaredDestinationMessage,
  undeclaredRoundMessage,
  type RawRoundLine,
  type RawRouteBand,
  type RawRouteLine,
  type RawWaterfallGraph,
  type StandingsSourceKind,
} from './waterfall-graph-text';
import {
  SOURCE_RANK,
  declaredPlacesMismatchMessage,
  entryPlacesMismatchMessage,
  finalRoutedMessage,
  rankOutOfRangeMessage,
  rankRoutedTwiceMessage,
  roomLetterMissingMessage,
  roomOutOfRangeMessage,
  standingsRankOutOfRangeMessage,
  unreachedRoundMessage,
  wrongSourceLineMessage,
} from './waterfall-graph-messages';
import type { GraphProblem, WaterfallGraphResult, WaterfallParseResult } from './waterfall-parse-result';
import { isDeclarableRoomSize, refusedRoomSizeMessage } from './waterfall-room-sizes';
import { checkWinsRounds, resolveWinTargets, type WinsBand, type WinsRound } from './waterfall-wins';

/**
 * The checks of a Custom bracket graph. `validateAndOrderWaterfallGraph` refuses a parsed graph that breaks a rule,
 * with every mistake it can still tell (`problems`, and `error`, the first of them), and otherwise returns the ordered
 * graph (`waterfall-graph-order.ts`). It is a chain of steps, each handing the next what it read and the problems it
 * found; a step stops the chain when what follows would be a guess. The checks run in the order of those steps, which
 * is not the order of the rule numbers in their comments; `waterfall-validator-order.test.ts` pins it.
 */

/** Builds one room's per-rank destination-label array from its route line's bands; a rank no band covers is eliminated. Bands must not overlap. */
function buildRoomDestinations(
  roomDisplayName: string,
  roomSize: number,
  bands: RawRouteBand[],
): WaterfallParseResult<string[]> {
  const destinations: Array<string | undefined> = Array.from({ length: roomSize }, () => undefined);
  for (const band of bands) {
    const expanded = expandRankTokens(band.rankTokens);
    if (!expanded.ok) return err(`${roomDisplayName}: ${expanded.error}`);
    for (const rank of expanded.value) {
      if (rank < 1 || rank > roomSize) {
        return err(rankOutOfRangeMessage(roomDisplayName, rank, roomSize));
      }
      if (destinations[rank - 1] !== undefined) {
        return err(rankRoutedTwiceMessage(roomDisplayName, rank));
      }
      destinations[rank - 1] = band.destinationLabel;
    }
  }
  return ok(destinations.map((destination) => destination ?? ELIMINATED));
}

/**
 * The per-rank destination labels of the Qual or Groups line: ranks the line
 * doesn't route are eliminated (gaps allowed), and trailing eliminated ranks
 * are trimmed so the array's length is the highest routed rank.
 */
function buildQualDestinations(
  bands: RawRouteBand[],
  roundByLabel: Map<string, RawRoundLine>,
  kind: StandingsSourceKind,
): WaterfallParseResult<string[]> {
  const name = SOURCE_LINE[kind];
  const destinations: Array<string | undefined> = [];
  for (const band of bands) {
    const expanded = expandRankTokens(band.rankTokens);
    if (!expanded.ok) return err(`${name}: ${expanded.error}`);
    const destKey = band.destinationLabel.toLowerCase();
    if (destKey !== ELIMINATED && !roundByLabel.has(destKey)) {
      return err(undeclaredDestinationMessage(name, band.destinationLabel));
    }
    for (const rank of expanded.value) {
      if (rank < 1) return err(standingsRankOutOfRangeMessage(name, rank, SOURCE_RANK[kind]));
      if (destinations[rank - 1] !== undefined) {
        return err(rankRoutedTwiceMessage(name, rank));
      }
      destinations[rank - 1] = band.destinationLabel;
    }
  }
  let length = destinations.length;
  while (length > 0 && (destinations[length - 1] ?? ELIMINATED).toLowerCase() === ELIMINATED) length -= 1;
  if (length === 0) {
    return err(`The ${name} line sends no ${SOURCE_RANK[kind]} on -- route at least one rank to a round.`);
  }
  return ok(Array.from({ length }, (_, index) => destinations[index] ?? ELIMINATED));
}

function allEliminated(roomSize: number): string[] {
  return Array.from({ length: roomSize }, () => ELIMINATED);
}

function nonEliminatedLabels(destinations: string[]): string[] {
  return destinations.map((label) => label.toLowerCase()).filter((label) => label !== ELIMINATED);
}

function countByLabel(labels: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return counts;
}

/**
 * True when a round fed only by the standings line may declare more seats than the line routes: fewer
 * seats than it has rooms, so every room stays seated, and no room left under the format's minimum.
 * `removeSeatsFromLastRooms` is the shape such a round is drawn in.
 */
function arrivesShort(declared: number[], arriving: number, minimumRoom: number): boolean {
  const missing = declared.reduce((total, size) => total + size, 0) - arriving;
  if (missing <= 0 || missing >= declared.length) return false;
  return removeSeatsFromLastRooms(declared, missing).every((size) => size >= minimumRoom);
}

interface CheckOptions {
  roomSize: RoomSize;
  /**
   * Left out while it isn't known yet (no roster loaded); rule 9 is then skipped. Without a Qual
   * source it is the number entering the bracket phase; with `standingsSource` it is the registered
   * head count the qualification table is ranked from.
   */
  entrantCount?: number;
  /**
   * True when the graph is fed by a qualification table or a group stage: the Qual (or, with
   * `standingsKind: 'groups'`, the Groups) line is allowed (a graph without one is read as
   * `Qual: 1-<entry round total> -> <entry round>`), and every declared round must be fed by it or
   * another round. False: a Qual or Groups line is an error.
   */
  standingsSource?: boolean;
  /** Which line feeds the graph when `standingsSource` is set: 'qual' (the default) or 'groups'. */
  standingsKind?: StandingsSourceKind;
  /**
   * Round labels, in play order, that the returned order must start with
   * exactly (a live edit's already-reached rounds, which can't be
   * reordered). Without it, the play order is derived purely from the
   * routing, as normal.
   */
  fixedPrefix?: string[];
  /** Index-aligned with `fixedPrefix`: the column each of those rounds already has. Without it they are placed like any other round. */
  fixedColumns?: number[];
  /** The first column an unreached round may use (a live edit: the columns before it have started). Default 1. */
  firstOpenColumn?: number;
}

/**
 * What the checks start from. Each step below returns a `Step`: the context with what it read added, and the problems it
 * found. A step that only checks returns the context it was given. Keys of the maps are round names in lower case.
 */
interface CheckInput {
  graph: RawWaterfallGraph;
  options: CheckOptions;
}

interface CheckedAfterRoomSizes extends CheckInput {
  /** Which line may feed the graph, null when it has no standings source. */
  kind: StandingsSourceKind | null;
  roundByLabel: Map<string, RawRoundLine>;
}

interface CheckedAfterRouteLines extends CheckedAfterRoomSizes {
  routesByLabel: Map<string, RawRouteLine[]>;
}

interface CheckedAfterRoomBands extends CheckedAfterRouteLines {
  /** Per round and room, the destination label of every rank; the Final has none. */
  roomBandsByLabel: Map<string, string[][]>;
}

interface CheckedAfterEdges extends CheckedAfterRoomBands {
  /** The rounds each round routes into, the BEST lines' among them. */
  destinationsByLabel: Map<string, Set<string>>;
  best: Map<string, ResolvedBest>;
  labels: string[];
  totalByLabel: Map<string, number>;
  /** How many rounds route into each round; the next step adds the standings line to it. */
  inDegree: Map<string, number>;
}

interface CheckedAfterStandingsSource extends CheckedAfterEdges {
  /** Per rank of the standings line, its destination label; null without a standings source. */
  qualLabels: string[] | null;
  /** The one round nothing routes into, set only without a standings source. */
  entryLabel: string | null;
  /** The rounds the standings line sends to. */
  qualDestinations: Set<string>;
  /** The rounds with nothing feeding them: their declared places are not counted too. */
  unfed: Set<string>;
}

interface CheckedAfterWins extends CheckedAfterStandingsSource {
  winsRounds: WinsRound[];
  winsBands: WinsBand[];
}

interface CheckedAfterFixedPrefix extends CheckedAfterWins {
  /** The played rounds a live edit keeps first, in play order; empty otherwise. */
  fixedPrefixLower: string[];
}

interface CheckedAfterRouteWalk extends CheckedAfterFixedPrefix {
  /** Every round, each after the rounds that route into it, the played ones first; null with a cycle. */
  topoOrder: string[] | null;
}

interface Ordering {
  topoOrder: string[];
  columnOf: Map<string, number>;
}

interface CheckedAfterColumns extends CheckedAfterRouteWalk {
  /** Null when the rounds have no order (a cycle) or their columns were refused. */
  ordering: Ordering | null;
}

/** What a step hands to the next: what it read (null stops the checks) and the problems it found. */
interface Step<T> {
  checked: T | null;
  problems: GraphProblem[];
}

function goOn<T>(checked: T, problems: GraphProblem[] = []): Step<T> {
  return { checked, problems };
}

function stop<T>(...problems: GraphProblem[]): Step<T> {
  return { checked: null, problems };
}

/** Runs `next` on what `step` read and lists its problems after the step's; nothing runs after a step that stopped. */
function andThen<T, U>(step: Step<T>, next: (checked: T) => Step<U>): Step<U> {
  if (step.checked === null) return stop(...step.problems);
  const following = next(step.checked);
  return { checked: following.checked, problems: [...step.problems, ...following.problems] };
}

/** The line the graph has against the one the tournament wants, then rule 1, for every round. */
function checkSourceLineAndRoomSizes(input: CheckInput): Step<CheckedAfterRoomSizes> {
  const { graph, options } = input;
  const { roundLines } = graph;
  const { roomSize, standingsSource } = options;
  const kind: StandingsSourceKind | null = standingsSource ? (options.standingsKind ?? 'qual') : null;

  if (graph.standingsKind !== null && graph.standingsKind !== kind) {
    return stop({ message: wrongSourceLineMessage(graph.standingsKind, kind), round: QUAL_LABEL });
  }

  // Rule 1: every declared room size must be one of the format's own: normal, or a last resort.
  const problems = roundLines.flatMap((round) => {
    const refused = round.roomSizes.find((size) => !isDeclarableRoomSize(size, roomSize));
    return refused === undefined
      ? []
      : [{ message: refusedRoomSizeMessage(round.label, refused, roomSize), round: round.label }];
  });

  const roundByLabel = new Map(roundLines.map((round) => [round.label.toLowerCase(), round]));
  return goOn({ ...input, kind, roundByLabel }, problems);
}

function checkOneFinal(checked: CheckedAfterRoomSizes): Step<CheckedAfterRoomSizes> {
  const { roundLines } = checked.graph;

  // Rule 2: exactly one FINAL round, with no outgoing line.
  const finalRounds = roundLines.filter((round) => round.isFinal);
  if (finalRounds.length === 0) {
    return goOn(checked, [
      { message: 'No round is marked FINAL -- exactly one round must end with "FINAL".' },
    ]);
  }
  if (finalRounds.length > 1) {
    const message = `More than one round is marked FINAL (${finalRounds.map((round) => round.label).join(', ')}) -- exactly one is allowed.`;
    return goOn(checked, [{ message }]);
  }
  return goOn(checked);
}

function groupRouteLines(checked: CheckedAfterRoomSizes): Step<CheckedAfterRouteLines> {
  const { routeLines } = checked.graph;
  const { roundByLabel } = checked;

  const routesByLabel = new Map<string, RawRouteLine[]>();
  for (const route of routeLines) {
    const key = route.label.toLowerCase();
    if (!roundByLabel.has(key)) {
      return stop({ message: undeclaredRoundMessage(route.label) });
    }
    routesByLabel.set(key, [...(routesByLabel.get(key) ?? []), route]);
  }
  return goOn({ ...checked, routesByLabel });
}

/** Rule 3 for a round of one room, with its bands (rule 4): the destination label of every rank. */
function singleRoomBands(round: RawRoundLine, routes: RawRouteLine[]): WaterfallParseResult<string[][]> {
  const roomDestinations: string[][] = new Array(1);
  if (routes.length > 1) {
    return err(
      `Round "${round.label}" has more than one ROUTES line -- it has only 1 room, combine them into one.`,
    );
  }
  if (routes.length === 0) {
    roomDestinations[0] = allEliminated(round.roomSizes[0]);
  } else {
    if (routes[0].room !== null) {
      return err(
        `Round "${round.label}" has only 1 room -- address it as "${round.label}", not "${round.label}.${roomIndexToLetter(routes[0].room)}".`,
      );
    }
    const built = buildRoomDestinations(round.label, round.roomSizes[0], routes[0].bands);
    if (!built.ok) return built;
    roomDestinations[0] = built.value;
  }
  return ok(roomDestinations);
}

/** Rule 3 for a round of several rooms, with their bands (rule 4): per room, the destination label of every rank. */
function severalRoomBands(round: RawRoundLine, routes: RawRouteLine[]): WaterfallParseResult<string[][]> {
  const roomCount = round.roomSizes.length;
  const roomDestinations: string[][] = new Array(roomCount);
  const seenRooms = new Set<number>();
  for (const route of routes) {
    if (route.room === null) {
      return err(roomLetterMissingMessage(round.label, roomCount));
    }
    if (route.room < 1 || route.room > roomCount) {
      return err(roomOutOfRangeMessage(round.label, roomCount, roomIndexToLetter(route.room)));
    }
    if (seenRooms.has(route.room)) {
      return err(
        `Round "${round.label}.${roomIndexToLetter(route.room)}" has more than one ROUTES line -- combine them into one.`,
      );
    }
    seenRooms.add(route.room);
    const built = buildRoomDestinations(
      `${round.label}.${roomIndexToLetter(route.room)}`,
      round.roomSizes[route.room - 1],
      route.bands,
    );
    if (!built.ok) return built;
    roomDestinations[route.room - 1] = built.value;
  }
  for (let room = 1; room <= roomCount; room += 1) {
    if (!seenRooms.has(room)) roomDestinations[room - 1] = allEliminated(round.roomSizes[room - 1]);
  }
  return ok(roomDestinations);
}

/** Rule 5: every destination is a declared round, and not the round itself. */
function checkBandDestinations(
  round: RawRoundLine,
  roomDestinations: string[][],
  roundByLabel: Map<string, RawRoundLine>,
): WaterfallParseResult<null> {
  const key = round.label.toLowerCase();
  for (const destinations of roomDestinations) {
    for (const destinationLabel of destinations) {
      const destKey = destinationLabel.toLowerCase();
      if (destKey === ELIMINATED) continue;
      if (!roundByLabel.has(destKey)) {
        return err(undeclaredDestinationMessage(`Round "${round.label}"`, destinationLabel));
      }
      if (destKey === key) {
        return err(
          `Round "${round.label}" routes to itself -- a band's destination must be a different round.`,
        );
      }
    }
  }
  return ok(null);
}

/** Rules 3 to 5 for one round: per room, the destination label of every rank; none for a Final, which routes nothing. */
function roundBands(
  round: RawRoundLine,
  routes: RawRouteLine[],
  roundByLabel: Map<string, RawRoundLine>,
): WaterfallParseResult<string[][] | null> {
  if (round.isFinal) {
    return routes.length > 0 ? err(finalRoutedMessage(round.label)) : ok(null);
  }
  const rooms =
    round.roomSizes.length === 1 ? singleRoomBands(round, routes) : severalRoomBands(round, routes);
  if (!rooms.ok) return rooms;
  const destinationsChecked = checkBandDestinations(round, rooms.value, roundByLabel);
  return destinationsChecked.ok ? rooms : destinationsChecked;
}

function readRoomBands(checked: CheckedAfterRouteLines): Step<CheckedAfterRoomBands> {
  const { roundLines } = checked.graph;
  const { roundByLabel, routesByLabel } = checked;

  // Rule 3 + overlap check (rule 4; uncovered ranks are eliminated) + destination existence/self-loop (rule 5):
  // resolve every round's per-room destination-label arrays.
  const roomBandsByLabel = new Map<string, string[][]>();
  for (const round of roundLines) {
    const key = round.label.toLowerCase();
    const bands = roundBands(round, routesByLabel.get(key) ?? [], roundByLabel);
    if (!bands.ok) return stop({ message: bands.error, round: round.label });
    if (bands.value) roomBandsByLabel.set(key, bands.value);
  }
  return goOn({ ...checked, roomBandsByLabel });
}

/** A BEST refusal under the round its line is written for, as declared (`Qual` for a line on the Qual or Groups line). */
function bestProblem({ message, label }: BestRefusal, roundByLabel: Map<string, RawRoundLine>): GraphProblem {
  const key = label.toLowerCase();
  const onSourceLine = Object.values(SOURCE_LINE).some((name) => name.toLowerCase() === key);
  return { message, round: onSourceLine ? QUAL_LABEL : roundByLabel.get(key)?.label };
}

/** The edges between the rounds, the BEST lines' among them, with each round's seats and in-degree. */
function readEdges(checked: CheckedAfterRoomBands): Step<CheckedAfterEdges> {
  const { graph, roundByLabel, roomBandsByLabel } = checked;
  const { roundLines } = graph;

  const destinationsByLabel = new Map<string, Set<string>>();
  for (const round of roundLines) {
    const key = round.label.toLowerCase();
    const set = new Set<string>();
    for (const destinations of roomBandsByLabel.get(key) ?? []) {
      for (const destinationLabel of destinations) {
        if (destinationLabel.toLowerCase() !== ELIMINATED) set.add(destinationLabel.toLowerCase());
      }
    }
    destinationsByLabel.set(key, set);
  }
  // The BEST lines are checked here, against the rooms' lines read above, and their destinations become edges of
  // the graph, so the order, the columns and "something feeds this round" see them.
  const { best, refusals } = resolveBestLines(graph.bestLines, {
    rounds: roundByLabel,
    roomDestinations: roomBandsByLabel,
    routedInto: destinationsByLabel,
    hasPoolingExit: checked.kind !== null,
  });
  if (refusals.length > 0) return stop(...refusals.map((refusal) => bestProblem(refusal, roundByLabel)));
  addBestEdges(destinationsByLabel, best);
  const labels = roundLines.map((round) => round.label.toLowerCase());
  const totalByLabel = new Map(
    roundLines.map((round) => [
      round.label.toLowerCase(),
      round.roomSizes.reduce((sum, size) => sum + size, 0),
    ]),
  );
  const inDegree = new Map<string, number>(labels.map((label) => [label, 0]));
  for (const destinations of destinationsByLabel.values()) {
    for (const destination of destinations) {
      inDegree.set(destination, (inDegree.get(destination) ?? 0) + 1);
    }
  }
  return goOn({ ...checked, destinationsByLabel, best, labels, totalByLabel, inDegree });
}

/** What feeds the first rounds: the standings line's ranks, or else the entry round. Adds the line's edges to `inDegree`. */
function withStandingsSource(
  checked: CheckedAfterEdges,
  qualLabels: string[] | null,
  entryLabel: string | null,
): CheckedAfterStandingsSource {
  const { labels, inDegree } = checked;
  const qualDestinations = new Set(nonEliminatedLabels(qualLabels ?? []));
  for (const destination of qualDestinations) {
    inDegree.set(destination, (inDegree.get(destination) ?? 0) + 1);
  }
  const unfed = new Set(labels.filter((label) => (inDegree.get(label) ?? 0) === 0));
  return { ...checked, qualLabels, entryLabel, qualDestinations, unfed };
}

/** Every round nothing feeds, in a graph with a Qual source. */
function unfedRoundProblems(checked: CheckedAfterStandingsSource): GraphProblem[] {
  if (!checked.qualLabels) return [];
  const sourceRank = SOURCE_RANK[checked.kind ?? 'qual'];
  return [...checked.unfed].map((key) => {
    const { label } = checked.roundByLabel.get(key) as RawRoundLine;
    const message = `Round "${label}" has nothing routing into it -- send it a ${sourceRank} or route another round into it.`;
    return { message, round: label };
  });
}

/**
 * A graph without a Qual line: the one round nothing routes into is where everyone starts. With several, none is taken
 * as the entry round and all of them stay unfed.
 */
function readEntryRound(checked: CheckedAfterEdges): Step<CheckedAfterStandingsSource> {
  const { labels, inDegree, roundByLabel, totalByLabel } = checked;
  const candidates = labels.filter((label) => (inDegree.get(label) ?? 0) === 0);
  if (candidates.length === 0) {
    return stop({
      message: 'The routing table has a cycle -- no round has zero incoming routes to start from.',
    });
  }
  if (candidates.length > 1) {
    const names = candidates.map((label) => roundByLabel.get(label)!.label).join(', ');
    const message = `More than one round has no incoming routes (${names}) -- there must be exactly one starting round.`;
    return goOn(withStandingsSource(checked, null, null), [{ message }]);
  }
  const [entry] = candidates;
  if (!checked.options.standingsSource) return goOn(withStandingsSource(checked, null, entry));
  const everyone = Array.from({ length: totalByLabel.get(entry) as number }, () => entry);
  return goOn(withStandingsSource(checked, everyone, null));
}

/** The Qual or Groups line, or the entry round: what feeds the first rounds. */
function readStandingsSource(checked: CheckedAfterEdges): Step<CheckedAfterStandingsSource> {
  const { graph, kind, roundByLabel } = checked;

  // The Qual source: the Qual line as written, or, for a qualification-table
  // graph without one, the older "everyone entering the bracket goes to the
  // entry round" reading. Only a graph with no Qual source at all has an
  // entry round (entryLabel) to special-case below.
  if (kind === null || !graph.qualBands) {
    return andThen(readEntryRound(checked), (read) => goOn(read, unfedRoundProblems(read)));
  }
  const built = buildQualDestinations(graph.qualBands, roundByLabel, kind);
  if (!built.ok) return stop({ message: built.error, round: QUAL_LABEL });
  const read = withStandingsSource(checked, built.value, null);
  return goOn(read, unfedRoundProblems(read));
}

/** The checks of the WINS rounds (`waterfall-wins.ts`). */
function checkWinsBands(checked: CheckedAfterStandingsSource): Step<CheckedAfterWins> {
  const { graph, best } = checked;
  const { roundLines } = graph;

  const winsRounds = winsRoundsOf(roundLines);
  const winsBands = winsBandsOf(graph);
  // With an entry round nothing was reported as unfed, though `unfed` holds that round.
  const reportedUnfed = checked.entryLabel === null ? checked.unfed : new Set<string>();
  const winsChecked = checkWinsRounds(
    winsRounds,
    winsBands,
    [...best.values()].map((line) => line.destinationKey),
    reportedUnfed,
  );
  const problems = winsChecked.ok ? [] : [{ message: winsChecked.error, round: winsChecked.round }];
  return goOn({ ...checked, winsRounds, winsBands }, problems);
}

/** A live edit's played rounds are still declared and depend only on rounds played before them. */
function checkFixedPrefix(checked: CheckedAfterWins): Step<CheckedAfterFixedPrefix> {
  const { roundByLabel, destinationsByLabel, entryLabel } = checked;
  const { fixedPrefix } = checked.options;

  const fixedPrefixLower = (fixedPrefix ?? []).map((label) => label.toLowerCase());
  if (fixedPrefixLower.length > 0) {
    for (const [index, label] of fixedPrefixLower.entries()) {
      if (!roundByLabel.has(label)) {
        return stop({
          message: `Round "${(fixedPrefix as string[])[index]}" has already been played, but this graph no longer declares it -- a played round's label can't change.`,
        });
      }
    }
    if (entryLabel !== null && fixedPrefixLower[0] !== entryLabel) {
      return stop({
        message: `Round "${(fixedPrefix as string[])[0]}" is supposed to be the entry round (it's played first), but "${roundByLabel.get(entryLabel)!.label}" is the round nothing routes into now -- the entry round can't change.`,
      });
    }
    // A prefix round must depend only on earlier prefix rounds -- never on a
    // round outside the prefix (not yet played) or a prefix round that comes
    // later (also not yet played, from the prefix's own point of view).
    const prefixPosition = new Map(fixedPrefixLower.map((label, index) => [label, index]));
    for (const [source, destinations] of destinationsByLabel) {
      for (const destination of destinations) {
        const destPos = prefixPosition.get(destination);
        if (destPos === undefined) continue;
        const sourceLabel = roundByLabel.get(source)!.label;
        const destLabel = roundByLabel.get(destination)!.label;
        const sourcePos = prefixPosition.get(source);
        if (sourcePos === undefined) {
          return stop({
            message: `Round "${destLabel}" has already been played, but round "${sourceLabel}", which hasn't been played yet, routes into it -- a played round's line-up can't depend on a round that hasn't happened.`,
          });
        }
        if (sourcePos >= destPos) {
          return stop({
            message: `Round "${destLabel}" has already been played, but round "${sourceLabel}" is played after it -- a played round's line-up can't depend on a round played later.`,
          });
        }
      }
    }
  }
  return goOn({ ...checked, fixedPrefixLower });
}

function walkRoutes(checked: CheckedAfterFixedPrefix): Step<CheckedAfterRouteWalk> {
  const { roundByLabel, destinationsByLabel, labels, inDegree } = checked;
  const { entryLabel, qualDestinations, fixedPrefixLower } = checked;

  // Rule 6 (DAG) + rule 8 (reachability), via Kahn's algorithm. Without a
  // Qual source it also proves, as a byproduct, that there is exactly one
  // round with no incoming routes (the entry round) and that every other
  // round is reachable from it: a second in-degree-0 round would make the
  // initial queue hold more than one label, and a cycle would leave some
  // rounds never reaching in-degree 0. With a Qual source, Qual is the
  // source instead, so every declared round just needs something feeding it.

  // Standard Kahn, seeded with the fixedPrefix (in that exact order) or just
  // the entry round, then every other round that only the Qual source feeds
  // -- a seed label is dequeued, hence its own out-edges decremented, before
  // anything discovered ready afterward (newly-ready labels are only ever
  // appended to the back of the queue), so every fixedPrefix label is
  // guaranteed genuinely ready by the time it's its turn, given the
  // inbound-source checks above.
  const seed = fixedPrefixLower.length > 0 ? fixedPrefixLower : entryLabel !== null ? [entryLabel] : [];
  const seedSet = new Set(seed);
  const topoOrder: string[] = [];
  const remainingInDegree = new Map(inDegree);
  for (const destination of qualDestinations) {
    remainingInDegree.set(destination, (remainingInDegree.get(destination) ?? 0) - 1);
  }
  const queue = [
    ...seed,
    ...labels.filter((label) => !seedSet.has(label) && remainingInDegree.get(label) === 0),
  ];
  while (queue.length > 0) {
    const current = queue.shift() as string;
    topoOrder.push(current);
    for (const destination of destinationsByLabel.get(current) ?? []) {
      const next = (remainingInDegree.get(destination) ?? 0) - 1;
      remainingInDegree.set(destination, next);
      if (next === 0 && !seedSet.has(destination)) queue.push(destination);
    }
  }
  if (topoOrder.length !== labels.length) {
    const stuck = labels.filter((label) => !topoOrder.includes(label));
    const message = `The routing table has a cycle involving: ${stuck.map((label) => roundByLabel.get(label)!.label).join(', ')}.`;
    return goOn({ ...checked, topoOrder: null }, [{ message }]);
  }
  return goOn({ ...checked, topoOrder });
}

/** Rule 10 for one round: a RANKING round that routes ranks on, or another round (not the Final) that sends nobody on. */
function sendingProblem(
  round: RawRoundLine,
  checked: CheckedAfterRouteWalk,
  hasFinal: boolean,
): GraphProblem | null {
  const key = round.label.toLowerCase();
  const rooms = checked.roomBandsByLabel.get(key) ?? [];
  const sendsNobody =
    !checked.best.has(key) && rooms.every((destinations) => nonEliminatedLabels(destinations).length === 0);
  if (round.isRanking && !sendsNobody) {
    const message = `Round "${round.label}" is marked RANKING but routes ranks on -- a ranking match sends nobody on.`;
    return { message, round: round.label };
  }
  // With no round marked FINAL, the one that sends nobody on may well be it.
  if (hasFinal && !round.isFinal && !round.isRanking && sendsNobody) {
    const message = `Round "${round.label}" sends nobody on -- route at least one rank to a later round, or make it the Final.`;
    return { message, round: round.label };
  }
  return null;
}

function checkRoundsSendOn(checked: CheckedAfterRouteWalk): Step<CheckedAfterRouteWalk> {
  const { roundLines } = checked.graph;

  // Rule 10: a non-Final round must send at least one rank on, so a round
  // whose route was forgotten (every rank eliminated) fails loudly, and a
  // RANKING round (a placement match) sends nobody on. Checked after the
  // feeding, entry and cycle checks, which name the earlier mistake.
  const hasFinal = roundLines.some((round) => round.isFinal);
  const problems = roundLines.flatMap((round) => sendingProblem(round, checked, hasFinal) ?? []);
  return goOn(checked, problems);
}

function checkDeclaredTotals(checked: CheckedAfterRouteWalk): Step<CheckedAfterRouteWalk> {
  const { roundLines } = checked.graph;
  const { roomSize } = checked.options;
  const { labels, roomBandsByLabel, totalByLabel, qualLabels, entryLabel, best, unfed } = checked;

  // Rule 7: every round's declared total (except the entry round of a graph
  // with no Qual source) must exactly equal what routes into it, checked
  // graph-wide (not just against one predecessor); Qual ranks count as incoming.
  // (destinationsByLabel is deduplicated per round-pair -- the DAG check
  // above only needed "does an edge exist", not how many ranks use it. The
  // incoming tally below needs the real per-rank count, so it walks
  // roomBandsByLabel directly instead of reusing that deduplicated set.)
  const incomingCountByLabel = new Map<string, number>(labels.map((label) => [label, 0]));
  const incomingLabels = [
    ...[...roomBandsByLabel.values()].flatMap((rooms) => rooms.flatMap(nonEliminatedLabels)),
    ...nonEliminatedLabels(qualLabels ?? []),
  ];
  for (const destKey of incomingLabels) {
    incomingCountByLabel.set(destKey, (incomingCountByLabel.get(destKey) ?? 0) + 1);
  }
  applyBestSeats(incomingCountByLabel, best);
  const lineIncomingByLabel = countByLabel(nonEliminatedLabels(qualLabels ?? []));
  const problems = roundLines.flatMap((round) => {
    const key = round.label.toLowerCase();
    if (key === entryLabel || unfed.has(key)) return [];
    const total = totalByLabel.get(key) as number;
    const incoming = incomingCountByLabel.get(key) ?? 0;
    const fedOnlyByLine = incoming > 0 && incoming === (lineIncomingByLabel.get(key) ?? 0);
    if (incoming === total || (fedOnlyByLine && arrivesShort(round.roomSizes, incoming, roomSize.min))) {
      return [];
    }
    return [{ message: declaredPlacesMismatchMessage(round.label, total, incoming), round: round.label }];
  });
  return goOn(checked, problems);
}

function checkHeadCount(checked: CheckedAfterRouteWalk): Step<CheckedAfterRouteWalk> {
  const { entrantCount } = checked.options;
  const { kind, roundByLabel, totalByLabel, qualLabels, entryLabel } = checked;

  // Rule 9: the real head count must cover what the graph takes in. Without
  // a Qual source the entry round's declared total must match it exactly;
  // with one, the highest routed qualification rank must be reachable.
  if (qualLabels) {
    if (entrantCount !== undefined && qualLabels.length > entrantCount) {
      const message = `The graph sends ${SOURCE_RANK[kind ?? 'qual']} ${qualLabels.length} on, but only ${entrantCount} players are registered -- route fewer ranks or wait for more registrations.`;
      return goOn(checked, [{ message, round: QUAL_LABEL }]);
    }
  } else if (entryLabel !== null) {
    const entryRound = roundByLabel.get(entryLabel) as RawRoundLine;
    const entryTotal = totalByLabel.get(entryLabel) as number;
    if (entrantCount !== undefined && entryTotal !== entrantCount) {
      const message = entryPlacesMismatchMessage(entryRound.label, entryTotal, entrantCount);
      return goOn(checked, [{ message, round: entryRound.label }]);
    }
  }
  return goOn(checked);
}

/** The column of every round, when the rounds have an order. */
function placeColumns(checked: CheckedAfterRouteWalk): Step<CheckedAfterColumns> {
  const { options, roundByLabel, destinationsByLabel, topoOrder } = checked;
  if (topoOrder === null) return goOn({ ...checked, ordering: null });

  const feeders = topoFeeders(topoOrder, destinationsByLabel);
  const columns = assignWaterfallColumns(
    topoOrder.map((label, index) => ({
      label: (roundByLabel.get(label) as RawRoundLine).label,
      column: (roundByLabel.get(label) as RawRoundLine).column,
      feeders: feeders[index],
    })),
    { fixed: options.fixedColumns, firstOpenColumn: options.firstOpenColumn },
  );
  if (!columns.ok) {
    return goOn({ ...checked, ordering: null }, [{ message: columns.error, round: columns.round }]);
  }
  const columnOf = new Map(topoOrder.map((label, index) => [label, columns.value[index]]));
  return goOn({ ...checked, ordering: { topoOrder, columnOf } });
}

/** The play order and the win targets of a graph that passed every check, as the ordered graph. */
function orderCheckedGraph(
  checked: CheckedAfterColumns,
  { topoOrder, columnOf }: Ordering,
): WaterfallParseResult<OrderedWaterfallGraph> {
  const { roundByLabel, roomBandsByLabel, best } = checked;
  const { qualLabels, winsRounds, winsBands, fixedPrefixLower } = checked;

  const winTargets = resolveWinTargets(winsRounds, winsBands, columnOf);
  if (!winTargets.ok) return winTargets;
  // The play order: the fixed prefix as given, the other rounds column by column -- still a valid topological
  // order, since a round's column is always later than its feeders'.
  // Array.sort is stable: rounds of one column keep their order in the routing walk (today's order), except
  // that RANKING rounds come first, so the units they send out rank below the column's other eliminations.
  const isRankingRound = (label: string) => (roundByLabel.get(label) as RawRoundLine).isRanking === true;
  const rest = topoOrder
    .slice(fixedPrefixLower.length)
    .sort(
      (first, second) =>
        (columnOf.get(first) as number) - (columnOf.get(second) as number) ||
        Number(isRankingRound(second)) - Number(isRankingRound(first)),
    );
  const playOrder = [...topoOrder.slice(0, fixedPrefixLower.length), ...rest];

  return ok(
    buildOrderedGraph(
      playOrder,
      playOrder.map((label) => columnOf.get(label) as number),
      roundByLabel,
      roomBandsByLabel,
      qualLabels,
      best,
      winTargets.value,
    ),
  );
}

/**
 * The first round in play order too few reach to be played: nobody, or under 2 for the Final. The tournament would
 * block there. Only the first is named: the rounds it feeds are usually empty because of it.
 */
function findUnreachedRound(graph: OrderedWaterfallGraph): GraphProblem | null {
  const draws = waterfallRoundDraws(graph);
  const index = graph.rounds.findIndex(
    (round, position) => draws[position].arrivals < minimumPool(round.isFinal),
  );
  if (index === -1) return null;
  const { label } = graph.rounds[index];
  return { message: unreachedRoundMessage(label, draws[index].arrivals), round: label };
}

/** Every step up to the columns, in the order their problems are listed. */
function checkGraph(graph: RawWaterfallGraph, options: CheckOptions): Step<CheckedAfterColumns> {
  const sized = checkSourceLineAndRoomSizes({ graph, options });
  const withFinal = andThen(sized, checkOneFinal);
  const routed = andThen(withFinal, groupRouteLines);
  const banded = andThen(routed, readRoomBands);
  const edged = andThen(banded, readEdges);
  const fed = andThen(edged, readStandingsSource);
  const winsRead = andThen(fed, checkWinsBands);
  const prefixed = andThen(winsRead, checkFixedPrefix);
  const walked = andThen(prefixed, walkRoutes);
  const sending = andThen(walked, checkRoundsSendOn);
  const totalled = andThen(sending, checkDeclaredTotals);
  const counted = andThen(totalled, checkHeadCount);
  return andThen(counted, placeColumns);
}

function refused(problems: GraphProblem[]): WaterfallGraphResult<OrderedWaterfallGraph> {
  return { ok: false, error: problems[0].message, problems };
}

export function validateAndOrderWaterfallGraph(
  graph: RawWaterfallGraph,
  options: CheckOptions,
): WaterfallGraphResult<OrderedWaterfallGraph> {
  const { checked, problems } = checkGraph(graph, options);
  if (problems.length > 0 || !checked?.ordering) return refused(problems);
  const ordered = orderCheckedGraph(checked, checked.ordering);
  if (!ordered.ok) return refused([{ message: ordered.error, round: ordered.round }]);
  const unreached = findUnreachedRound(ordered.value);
  return unreached ? refused([unreached]) : ordered;
}
