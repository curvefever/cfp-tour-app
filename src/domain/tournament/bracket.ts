import { ordinal } from '../../lib/ordinal';
import { isLastGroupStageRound } from './cutoff-rounds';
import { fairCutShape, fairCutSurvivors, roundCoversFairCut } from './fair-cut';
import { grandFinalTargets } from './finals';
import { isWinsRound } from './match-format';
import { drawCustomBracketPool, ranksPicksLast, usesSeedLines } from './custom-bracket-draw';
import { projectedSeeds } from './projected-seeds';
import { snakeSeed } from './seeding';
import { roomPairKey } from './room-history';
import type { PendingBracketSeed, TournamentRound, TournamentState } from './types';
import {
  isRoundDone,
  isRoundReached,
  lastAssignedRound,
  rankingRoomsLast,
  roundColumn,
  undrawnRounds,
  usesDependencyPlay,
  type ColumnState,
} from './round-columns';
import { comparesBySize, searchesWholeDraw, seedsPicksLastInEveryDraw } from './rule-versions';
import { oneBoundaryOf } from './waterfall-fair-cut';

interface BracketRoundLabel {
  label: string;
  roundNumber: number;
}

export interface RoundGameCount {
  games: number;
  /** True for the race Grand Final: `games` is the most it can take, not a fixed count. */
  upTo: boolean;
  /** True for a Best-of round: `games` is N of a Best of N, not a number of games all played. */
  bestOf?: true;
  /** A WINS round: the wins each of its two units needs, the one from the earlier round first; `games` is the most games it can take. */
  wins?: [number, number];
}

/**
 * How many games a round is played over, when the Bracket says so: always for the Final (one game too), otherwise
 * only when that's more than one; null otherwise. Separate from bracketRoundLabels, whose label also feeds
 * destination tags that must not gain a game count.
 * The race Grand Final's `numGames` grows as games are opened, so it reports its maximum instead: one side one win
 * short of its target while the other reaches its own (drawn games ignored). A maximum of 1 is a plain "1 GAME".
 * A Best-of round reports N of its Best of N, flagged `bestOf`; a WINS round reports its two targets.
 */
export function roundGameCount(
  state: Pick<TournamentState, 'rounds' | 'gamemodeConfig'>,
  roundIndex: number,
): RoundGameCount | null {
  const round = state.rounds[roundIndex];
  if (!round) return null;
  if (round.bracket === 'grand-final') {
    const { wbTarget, lbTarget } = grandFinalTargets(state);
    const games = wbTarget + lbTarget - 1;
    return { games, upTo: games > 1 };
  }
  if (isWinsRound(round)) {
    const [earlier, later] = [...round.winTargets].sort((first, second) => first.from - second.from);
    return { games: round.numGames ?? 0, upTo: false, wins: [earlier.wins, later.wins] };
  }
  if (round.bestOf !== undefined) return { games: round.bestOf, upTo: false, bestOf: true };
  const games = round.numGames ?? 0;
  return games > 1 || (round.isFinal && games === 1) ? { games, upTo: false } : null;
}

export function bracketRoundLabels(state: Pick<TournamentState, 'rounds'>): BracketRoundLabel[] {
  return roundLabels(state, shownRoundNumbers(state));
}

/**
 * The labels by each round's stored `roundNum` ("LB Round 5"), which never change for a schedule: the keys its round
 * notes are stored under. The Bracket shows `bracketRoundLabels`, numbered by column in a double elimination.
 */
export function storedRoundLabels(state: Pick<TournamentState, 'rounds'>): BracketRoundLabel[] {
  return roundLabels(
    state,
    state.rounds.map((round) => String(round.roundNum)),
  );
}

function roundLabels(state: Pick<TournamentState, 'rounds'>, numbers: string[]): BracketRoundLabel[] {
  return state.rounds.map((round, index) => {
    const number = numbers[index] ?? String(round.roundNum);
    if (round.customLabel) {
      return { label: round.customLabel, roundNumber: round.roundNum };
    }
    if (round.bracket === 'winners') {
      return { label: `WB Round ${number}`, roundNumber: round.roundNum };
    }
    if (round.bracket === 'losers') {
      return { label: `LB Round ${number}`, roundNumber: round.roundNum };
    }
    if (round.bracket === 'grand-final') {
      return { label: 'Grand Final', roundNumber: round.roundNum };
    }
    const label = round.isFinal ? 'Final' : round.isSemis ? 'Semis' : `Round ${number}`;
    return { label, roundNumber: round.roundNum };
  });
}

/**
 * The round number each round shows. A double-elimination bracket counts columns: a winners round and the losers
 * rounds played beside it share their column's number ("4"), and two losers rounds in one column are its parts
 * ("6.1", "6.2"). The stored `roundNum` counts every round, so the losers half of column 4 would read 5. Other
 * formats show `roundNum`.
 */
export function shownRoundNumbers(state: Pick<TournamentState, 'rounds'>): string[] {
  const shown = state.rounds.map((round) => String(round.roundNum));
  if (!state.rounds.some((round) => round.bracket === 'winners')) return shown;
  bracketBoxes(state).forEach((box, boxIndex) => {
    const column = String(boxIndex + 1);
    if (box.kind === 'single') shown[box.roundIndex] = column;
    if (box.kind !== 'wave') return;
    shown[box.winnersRoundIndex] = column;
    const parts = box.losersRoundIndices;
    parts.forEach((roundIndex, part) => {
      shown[roundIndex] = parts.length > 1 ? `${column}.${part + 1}` : column;
    });
  });
  return shown;
}

export interface BracketFollowStatus {
  key: string;
  rounds: Record<number, { room: number | null; isBye: boolean }>;
  lastRi: number;
  room: number | null;
  isBye: boolean;
  eliminated: boolean;
}

/**
 * Where a unit stands in the Bracket. In column play it is out when its last round is in a column before the last
 * drawn round's, unless it waits in a pool for a round not drawn yet: rounds of one column are played together, so a
 * unit in an earlier round of the column being played is not out. In dependency play it is out when its last round
 * is done and it waits in no pool (a round it was sent to would be its last round).
 */
export function bracketFollowStatus(
  state: Pick<TournamentState, 'assignments' | 'byes' | 'rounds' | 'pendingBracketSeeds' | 'curRound'> &
    Partial<Pick<TournamentState, 'gamemodeConfig' | 'waterfallSteps'>>,
  key: string | null,
): BracketFollowStatus | null {
  if (!key) return null;
  const rounds: BracketFollowStatus['rounds'] = {};
  let lastRi = -1;
  let room: number | null = null;
  let isBye = false;
  state.assignments.forEach((assignments, roundIndex) => {
    const entry = assignments.find((assignment) => assignment.name === key);
    const listedBye = !entry && Boolean(state.byes[roundIndex]?.includes(key));
    if (!entry && !listedBye) return;
    room = entry?.room ?? null;
    isBye = listedBye || room === null;
    rounds[roundIndex] = { room, isBye };
    lastRi = roundIndex;
  });
  if (lastRi < 0) return null;
  return {
    key,
    rounds,
    lastRi,
    room,
    isBye,
    eliminated: hasLeftTheBracket(state, lastRi) && !isWaitingInPool(state, key),
  };
}

function hasLeftTheBracket(
  state: Pick<TournamentState, 'assignments' | 'rounds'> & ColumnState,
  roundIndex: number,
): boolean {
  if (usesDependencyPlay(state)) return isRoundDone(state, roundIndex);
  const lastDrawn = lastAssignedRound(state);
  return roundColumn(state.rounds, roundIndex).start < roundColumn(state.rounds, lastDrawn).start;
}

function isWaitingInPool(state: Pick<TournamentState, 'pendingBracketSeeds'>, key: string): boolean {
  return Object.values(state.pendingBracketSeeds).some((seeds) => seeds.some(({ name }) => name === key));
}

/**
 * Whether a round's box is folded until opened: a column folds once it and the column after it are all done (in
 * column play: the columns before the one just played).
 */
export function bracketRoundDefaultCollapsed(state: ColumnState, roundIndex: number): boolean {
  const column = roundColumn(state.rounds, roundIndex);
  const next = roundColumn(state.rounds, column.end + 1);
  if (next.start >= state.rounds.length) return false;
  for (let index = column.start; index <= next.end; index += 1) {
    if (!isRoundDone(state, index)) return false;
  }
  return true;
}

export type BracketBox =
  | { kind: 'single'; roundIndex: number }
  | { kind: 'wave'; winnersRoundIndex: number; losersRoundIndices: number[] }
  | { kind: 'column'; roundIndices: number[] };

/**
 * Splits a tournament's rounds into display boxes for Bracket view: a
 * winners-bracket (WB) round and every losers-bracket (LB) round
 * immediately following it in `state.rounds`' own array order (before the
 * next WB round) share one box -- LB is a section *inside* the same box as
 * its WB round, not a structurally separate row or column. See
 * `renderWave` (BracketRounds.tsx) for how a `wave` box actually renders.
 *
 * A WB round can have 1-2 trailing LB rounds for the head-to-head/race
 * double-elimination variant (1 for the first/last WB round, 2 for any
 * round in between -- `double-elimination.ts`'s `raceDoubleEliminationBracketPhase`),
 * or 0-1 for the FFA/team shared-final variant (`sharedFinalDoubleEliminationBracketPhase`,
 * where a WB round's drops can be deferred into a *later* WB round's LB
 * absorption, genuinely producing a wave with an empty `losersRoundIndices`).
 * This scan needs no format-specific branching to handle either shape.
 *
 * A waterfall column of two or more rounds (stored `waterfallColumn`) is one `column` box: its rounds
 * are played together and shown stacked in one box, the ranking rooms (`waterfallRanking`) last. That is display
 * only: `state.rounds` keeps the play order, which has the ranking rooms first so that Rankings places the units out
 * of them below the ones eliminated in the column's other rounds. A waterfall round alone in its column is a
 * `single` box.
 *
 * Everything not absorbed into a wave or a column -- pre-bracket pooling rounds, and
 * the terminal Final/Grand-Final (never tagged `winners`/`losers`, so it's
 * never absorbed) -- becomes its own `single` box, in original order.
 * Degenerates to "every round is its own `single` box, original order"
 * whenever there's no `winners`-bracket round at all (single-elimination,
 * Kings Valley, pooling-only) -- reconstructing `state.rounds`' exact
 * original order, so every non-double-elimination format is unaffected.
 */
export function bracketBoxes(state: Pick<TournamentState, 'rounds'>): BracketBox[] {
  const { rounds } = state;
  const boxes: BracketBox[] = [];
  let i = 0;
  while (i < rounds.length) {
    if (rounds[i].bracket === 'winners') {
      const losersRoundIndices: number[] = [];
      let j = i + 1;
      while (j < rounds.length && rounds[j].bracket === 'losers') {
        losersRoundIndices.push(j);
        j += 1;
      }
      boxes.push({ kind: 'wave', winnersRoundIndex: i, losersRoundIndices });
      i = j;
    } else {
      const { end } = roundColumn(rounds, i);
      if (end > i) {
        boxes.push({ kind: 'column', roundIndices: rankingRoomsLast(rounds, i, end) });
        i = end + 1;
      } else {
        boxes.push({ kind: 'single', roundIndex: i });
        i += 1;
      }
    }
  }
  return boxes;
}

/** Formats a 1-indexed room number as a letter (1 -> A, 26 -> Z, 27 -> AA, ...). */
export function roomLetter(room: number): string {
  let n = room;
  let label = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    label = String.fromCharCode(65 + rem) + label;
    n = Math.floor((n - 1) / 26);
  }
  return label || '?';
}

export type ProjectedSlotLabel =
  | {
      kind: 'room-rank';
      room: number;
      rank: number;
      advPerRoom: number;
      sourceRound: number;
      /** The source round's own label, as the Bracket shows it ("Round 2"). */
      sourceLabel: string;
      /** False where the real draw spreads the units over several rooms: only the place is shown. */
      roomKnown: boolean;
    }
  | {
      kind: 'waterfall-rank';
      room: number;
      rank: number;
      sourceRound: number;
      /** The source round's own label, as the Bracket shows it ("Round 5 Upper"). */
      sourceLabel: string;
      sourceRoomCount: number;
      /** False where the real draw spreads the units over several rooms: only the place is shown. */
      roomKnown: boolean;
      /** The wins this unit needs when the round it feeds plays uneven wins. */
      winsNeeded?: number;
    }
  | { kind: 'standings-rank'; rank: number; winsNeeded?: number }
  /** A unit the source round's "best of a place" will send on: which of the place's units is not known yet. `pick`: which of the round's picks the slot is, from 1. */
  | { kind: 'best-place'; place: number; pick: number; sourceRound: number; sourceLabel: string }
  | { kind: 'lucky' }
  /**
   * A unit at a chance place of a Custom bracket round the fair cut shares: which room's unit is not known until the
   * cut. `lucky`: on the side of the round its lucky losers go to (true), or of the round the rest go to (false).
   */
  | { kind: 'fair-cut-chance'; sourceLabel: string; lucky: boolean }
  | { kind: 'qualifier-cutoff' }
  | { kind: 'round-edge'; sourceRoundIndex: number; edge: 'advanced' | 'dropped'; label: string };

/** " · needs 2 wins" after a slot that feeds an uneven-wins round; nothing for any other slot. */
function needsWinsText(wins: number | undefined): string {
  return wins === undefined ? '' : ` · needs ${wins} win${wins === 1 ? '' : 's'}`;
}

/** The wins the unit coming from `sourceIndex` needs in `target`, as the label fields: empty unless the target plays uneven wins. */
function winsNeededFields(target: TournamentRound, sourceIndex: number): { winsNeeded?: number } {
  const wins = target.winTargets?.find((entry) => entry.from === sourceIndex)?.wins;
  return wins === undefined ? {} : { winsNeeded: wins };
}

export function projectedSlotLabelText(slot: ProjectedSlotLabel): string {
  switch (slot.kind) {
    case 'room-rank': {
      if (!slot.roomKnown) return `${slot.sourceLabel} · ${ordinal(slot.rank)}`;
      const tag = `${slot.sourceRound}${roomLetter(slot.room)}`;
      return slot.advPerRoom === 1 ? `Winner of Room ${tag}` : `Room ${tag}, Rank ${slot.rank}`;
    }
    case 'waterfall-rank': {
      if (!slot.roomKnown) return `${slot.sourceLabel} · ${ordinal(slot.rank)}`;
      // Always rank-precise, unlike 'room-rank' -- a waterfall band's own
      // rank is already known exactly from the organiser's graph (no
      // top-N-cutoff concept to collapse into a bare "Winner of Room X"),
      // and collapsing it would misrepresent a band that isn't rank 1.
      // The source is named by its own label, not its round number (meaningless in a waterfall, and with
      // columns misleading); the room letter only when the round has several rooms.
      const source =
        slot.sourceRoomCount > 1 ? `${slot.sourceLabel} · Room ${roomLetter(slot.room)}` : slot.sourceLabel;
      return `${source}, Rank ${slot.rank}${needsWinsText(slot.winsNeeded)}`;
    }
    case 'standings-rank':
      return `Qualification #${slot.rank}${needsWinsText(slot.winsNeeded)}`;
    case 'best-place':
      return `★ Best ${ordinal(slot.place)}, ${slot.sourceLabel}`;
    case 'lucky':
      return '★ Lucky loser (any room)';
    case 'fair-cut-chance':
      return `★ ${slot.sourceLabel} · ${slot.lucky ? 'lucky loser' : 'not a lucky loser'}`;
    case 'qualifier-cutoff':
      return 'Qualifier from standings (seed TBD)';
    case 'round-edge':
      return slot.label;
  }
}

/** The slots a source round's best of a place gives its destination: one per unit it sends. */
function bestPlaceSlots(
  source: TournamentRound,
  sourceLabel: string,
  sourceRound: number,
): ProjectedSlotLabel[] {
  const best = source.waterfallBest;
  if (!best) return [];
  return Array.from({ length: best.count }, (_, index): ProjectedSlotLabel => ({
    kind: 'best-place',
    place: best.place,
    pick: index + 1,
    sourceRound,
    sourceLabel,
  }));
}

/** How many units of `rank` the source's best of a place takes off the round its rooms' lines send that place to. */
function bestUnitsLeaving(source: TournamentRound, rank: number, targetIndex: number): number {
  const best = source.waterfallBest;
  return best && best.place === rank && best.destination !== targetIndex ? best.count : 0;
}

function winnersSideCount(round: Pick<TournamentRound, 'advPerRoom' | 'rooms' | 'luckyCount'>): number {
  return (round.advPerRoom ?? 0) * round.rooms.length + round.luckyCount;
}

function losersSideCount(round: Pick<TournamentRound, 'advPerRoom' | 'rooms' | 'luckyCount'>): number {
  const roomSum = round.rooms.reduce((total, size) => total + size, 0);
  return roomSum - (round.advPerRoom ?? 0) * round.rooms.length - round.luckyCount;
}

function isLastPoolingRound(rounds: TournamentRound[], index: number): boolean {
  const round = rounds[index];
  const next = rounds[index + 1];
  return Boolean(round && (round.isQual || round.isSwiss) && !(next?.isQual || next?.isSwiss));
}

type PredecessorEdge =
  | { sourceIndex: number; edge: 'winners' | 'losers' }
  | { sourceIndex: number; edge: 'waterfall'; room: number; ranks: number[] }
  | { sourceIndex: number; edge: 'standings'; ranks: number[] }
  | { sourceIndex: number; edge: 'best' };

type WaterfallEdge = Extract<PredecessorEdge, { edge: 'waterfall' }>;

/**
 * A waterfall round can feed a target from more than one of its own rooms
 * (an N-way convergence, not just 2 named winners/losers sides), and a
 * given room's own contribution can be a non-contiguous set of ranks (e.g.
 * "ranks 5 and 8" -- see waterfall-bracket.ts's own per-rank routes shape),
 * so this returns one edge per contributing room, each carrying its own
 * exact (ascending) rank list rather than a single fromRank/toRank range.
 */
function predecessorsOf(rounds: TournamentRound[], targetIndex: number): PredecessorEdge[] {
  const predecessors: PredecessorEdge[] = [];
  for (let sourceIndex = 0; sourceIndex < targetIndex; sourceIndex += 1) {
    const source = rounds[sourceIndex];
    if (!source) continue;
    if (source.bracket) {
      if (source.winnersTo === targetIndex) predecessors.push({ sourceIndex, edge: 'winners' });
      if (source.losersTo === targetIndex) predecessors.push({ sourceIndex, edge: 'losers' });
    } else if (source.standingsRoutes) {
      // The last qualification round of a waterfall graph with a Qual source routes its final standings.
      const ranks = source.standingsRoutes
        .map((destination, rankOffset) => ({ destination, rank: rankOffset + 1 }))
        .filter(({ destination }) => destination === targetIndex)
        .map(({ rank }) => rank);
      if (ranks.length > 0) predecessors.push({ sourceIndex, edge: 'standings', ranks });
    } else if (source.isWaterfall) {
      if (source.waterfallBest?.destination === targetIndex) predecessors.push({ sourceIndex, edge: 'best' });
      (source.waterfallRoutes ?? []).forEach((roomRoutes, roomOffset) => {
        const ranks = roomRoutes
          .map((destination, rankOffset) => ({ destination, rank: rankOffset + 1 }))
          .filter(({ destination }) => destination === targetIndex)
          .map(({ rank }) => rank);
        if (ranks.length > 0)
          predecessors.push({ sourceIndex, edge: 'waterfall', room: roomOffset + 1, ranks });
      });
    } else if (sourceIndex === targetIndex - 1) {
      predecessors.push({ sourceIndex, edge: 'winners' });
    }
  }
  return predecessors;
}

function tierKeyOf(entry: ProjectedSlotLabel): string {
  switch (entry.kind) {
    case 'room-rank':
      return `rank:${entry.sourceRound}:${entry.rank}`;
    case 'waterfall-rank':
      return `waterfall:${entry.sourceRound}:${entry.rank}`;
    case 'standings-rank':
      return `standings:${entry.rank}`;
    case 'best-place':
      return `best:${entry.sourceRound}`;
    case 'round-edge':
      return `edge:${entry.sourceRoundIndex}:${entry.edge}`;
    case 'lucky':
      return 'lucky';
    case 'fair-cut-chance':
      return `fair-cut:${entry.sourceLabel}:${entry.lucky}`;
    case 'qualifier-cutoff':
      return 'qualifier-cutoff';
  }
}

/**
 * Distributes a tier-major-ordered pool (see projectFutureRoundSlots' doc
 * comment) across a target round's rooms so every room receives a spread
 * across tiers, not a block from just the leading tier(s) -- the flaw a
 * plain sequential chop has whenever a room's size spans more than one
 * source-room's worth of a single tier (e.g. 4 source rooms feeding an
 * 8-slot room chops the first two whole rank-tiers into that one room).
 *
 * Walks the pool in its existing tier-major order, round-robin-assigning
 * each tier's own entries across rooms that still have remaining capacity,
 * and rotates the round-robin's starting room by one every time the tier
 * changes (not per entry) -- so a room's contents mix source rooms across
 * tiers instead of correlating with the same source room every time.
 * Collapses to plain sequential chunking when there's only one target room,
 * since there's nothing left to rotate against.
 */
function distributeTierMajorPool(pool: ProjectedSlotLabel[], roomSizes: number[]): ProjectedSlotLabel[][] {
  const byRoom: ProjectedSlotLabel[][] = roomSizes.map(() => []);
  const remaining = [...roomSizes];
  let offset = 0;
  let previousTierKey: string | null = null;
  let indexInTier = 0;

  for (const entry of pool) {
    const tierKey = tierKeyOf(entry);
    if (tierKey !== previousTierKey) {
      if (previousTierKey !== null) offset += 1;
      previousTierKey = tierKey;
      indexInTier = 0;
    }

    for (let attempt = 0; attempt < roomSizes.length; attempt += 1) {
      const roomIndex = (offset + indexInTier + attempt) % roomSizes.length;
      if (remaining[roomIndex] > 0) {
        byRoom[roomIndex].push(entry);
        remaining[roomIndex] -= 1;
        break;
      }
    }
    indexInTier += 1;
  }

  return byRoom;
}

/**
 * Places a pool made only of standings places the way the real draw does (`seedPoolByStanding`): best place first
 * into the rooms by the snake, so the best meets the weakest. The places are sorted first, as the real draw sorts
 * by exit rank (a line can route several bands into one round, e.g. `1-2,7-8`).
 */
function snakeStandingsPool(pool: ProjectedSlotLabel[], roomSizes: number[]): ProjectedSlotLabel[][] {
  const byPlace = [...pool].sort((first, second) => standingsRankOf(first) - standingsRankOf(second));
  const byRoom: ProjectedSlotLabel[][] = roomSizes.map(() => []);
  snakeSeed(
    byPlace.map((_, index) => String(index)),
    roomSizes,
  ).forEach(({ room }, index) => {
    if (room !== null) byRoom[room - 1].push(byPlace[index]);
  });
  return byRoom;
}

function standingsRankOf(entry: ProjectedSlotLabel): number {
  return entry.kind === 'standings-rank' ? entry.rank : 0;
}

/**
 * The `tierRank` the real pending pool gives a unit arriving as `slot`, or null for a slot a Custom bracket round
 * is never fed by. `routeWaterfallRound` tags an arrival with its room place counted from 0 (a best of a place
 * carries the place it takes); `routeStandings` numbers the arrivals of a destination in standings order from 0.
 */
function realTierRank(slot: ProjectedSlotLabel, standingsPlaces: number[]): number | null {
  switch (slot.kind) {
    case 'waterfall-rank':
      return slot.rank - 1;
    case 'best-place':
      return slot.place - 1;
    case 'standings-rank':
      return standingsPlaces.indexOf(slot.rank);
    default:
      return null;
  }
}

/** The seed a pick stands in with: picks are ranked apart from the seeds, so it only makes the pool count as fully seeded. */
const PICK_PLACEHOLDER_SEED = 0;

/**
 * Places a Custom bracket round's pool by the real draw: `drawCustomBracketPool`, the function the round's transition
 * calls, over stand-in units named in pool order. Each carries the `tierRank`, `seed` and `from` it would arrive with.
 * A best of a place has no known seed: where the round's draw ranks the picks apart (`ranksPicksLast`) it stands in as
 * a pick, in the order of its source round's slots; elsewhere it leaves its pool to the draw without seed lines (a
 * known drift). The only history is the room it comes from (`roomHistory`: the source round, for every pair from one
 * source room), so the preview matches the real draw whenever the real history adds nothing. Where the seed lines draw
 * the round, every slot from a room names that room (`roomKnown`), since the line makes it known. Returns null when a slot has no real
 * counterpart or the draw does not fill the declared rooms, and the caller falls back to the approximation.
 */
function drawPoolAsRealDraw(
  pool: ProjectedSlotLabel[],
  roomSizes: number[],
  rounds: TournamentRound[],
  targetRoundIndex: number,
  sourceIndexOf: ReadonlyMap<ProjectedSlotLabel, number>,
  seedOf: (slot: ProjectedSlotLabel) => number | undefined,
  state: Parameters<typeof ranksPicksLast>[0],
): ProjectedSlotLabel[][] | null {
  const ranksPicks = ranksPicksLast(state, roomSizes);
  const standingsRound = rounds.findIndex((round) => round.standingsRoutes);
  const standingsPlaces = pool
    .map(standingsRankOf)
    .filter((rank) => rank > 0)
    .sort((first, second) => first - second);
  const standIns: PendingBracketSeed[] = [];
  const roomHistory: Record<string, number> = {};
  const seenFrom = new Map<string, string[]>();
  for (const [index, slot] of pool.entries()) {
    const tierRank = realTierRank(slot, standingsPlaces);
    if (tierRank === null) return null;
    const name = `s${String(index).padStart(4, '0')}`;
    const sourceIndex = sourceIndexOf.get(slot);
    const pick = ranksPicks && slot.kind === 'best-place' ? slot.pick : undefined;
    const seed = pick === undefined ? seedOf(slot) : PICK_PLACEHOLDER_SEED;
    const from = slot.kind === 'standings-rank' ? standingsRound : sourceIndex;
    standIns.push({
      name,
      isLucky: false,
      tierRank,
      pct: 1,
      ...(seed === undefined ? {} : { seed }),
      ...(from === undefined ? {} : { from }),
      ...(pick === undefined ? {} : { pick }),
    });
    if (slot.kind !== 'waterfall-rank' || sourceIndex === undefined) continue;
    const sourceRoom = `${sourceIndex}:${slot.room}`;
    for (const other of seenFrom.get(sourceRoom) ?? []) roomHistory[roomPairKey(name, other)] = sourceIndex;
    seenFrom.set(sourceRoom, [...(seenFrom.get(sourceRoom) ?? []), name]);
  }

  const seeded = drawCustomBracketPool({
    pool: standIns,
    roomSizes,
    roomHistory,
    rounds,
    targetRoundIndex,
    likelyAbsent: new Set(),
    searchWholeDraw: searchesWholeDraw(state),
    picksLast: seedsPicksLastInEveryDraw(state),
  });
  // Each room lists its slots in pool order, as the other placements do.
  const poolIndexesByRoom: number[][] = roomSizes.map(() => []);
  for (const { name, room } of seeded) {
    if (room !== null) poolIndexesByRoom[room - 1]?.push(Number(name.slice(1)));
  }
  const byRoom = poolIndexesByRoom.map((indexes) =>
    indexes.sort((first, second) => first - second).map((index) => pool[index]),
  );
  if (!byRoom.every((slots, index) => slots.length === roomSizes[index])) return null;
  // Only a draw the caller uses names the room: the seed lines make each slot's source room known.
  if (usesSeedLines(standIns, roomSizes)) {
    for (const slot of pool) if (slot.kind === 'waterfall-rank') slot.roomKnown = true;
  }
  return byRoom;
}

/**
 * The room sizes a round's units actually sit in, for a round already reached
 * (its planned sizes can be a unit or two more than it seated after a
 * removal); the planned sizes otherwise.
 */
function seatedRoomSizes(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
  roundIndex: number,
): number[] {
  const planned = state.rounds[roundIndex].rooms;
  const seated = isRoundReached(state, roundIndex) ? (state.assignments?.[roundIndex] ?? []) : [];
  if (seated.length === 0) return planned;
  return planned.map((_, index) => seated.filter((entry) => entry.room === index + 1).length);
}

/** A source room under the fair cut: places 1 to `direct` always go on, places past `lastChance` never do. */
interface CutSlotRoom {
  direct: number;
  lastChance: number;
}

/**
 * What a source round's rooms send on under the fair cut: each room's direct and chance places, and the lucky losers
 * left of `target` (the units that go on) once the direct places are counted. `survivors`: the contested rooms' share.
 */
function fairCutSlotPlan(
  roomSizes: number[],
  survivors: number,
  target: number,
): { rooms: CutSlotRoom[]; lucky: number } {
  const { groups } = fairCutShape(roomSizes, survivors);
  const rooms = roomSizes.map((size, index): CutSlotRoom => {
    const group = groups.find((candidate) => candidate.rooms.includes(index + 1));
    if (!group) return { direct: Math.min(size, 1), lastChance: Math.min(size, 1) };
    const places = group.chancePlaces.map((chance) => chance.place);
    return { direct: group.direct, lastChance: Math.max(group.direct, ...places) };
  });
  const lucky = target - rooms.reduce((sum, room) => sum + room.direct, 0);
  return { rooms, lucky: Math.max(0, lucky) };
}

/** Each room's places `from` to `to` (1-based, inclusive), tier-major: every room's first place, then every room's next. */
function tierMajorPlaces(ranges: Array<{ from: number; to: number }>): Array<{ room: number; rank: number }> {
  const places: Array<{ room: number; rank: number }> = [];
  for (let rank = 1; rank <= Math.max(0, ...ranges.map((range) => range.to)); rank += 1) {
    for (const [index, range] of ranges.entries()) {
      if (rank >= range.from && rank <= range.to) places.push({ room: index + 1, rank });
    }
  }
  return places;
}

/** One feeder of a target round, as the projection reads it. */
interface Feeder {
  source: TournamentRound;
  sourceIndex: number;
  sourceLabel: string;
  sourceRound: number;
  /** Whether a slot can name the room it comes from (the target has one room). */
  roomKnown: boolean;
}

/** The slots of the pooling standings a Qual line routes to the target: one per standings place. */
function standingsSlots(
  round: TournamentRound,
  { sourceIndex, ranks }: Extract<PredecessorEdge, { edge: 'standings' }>,
): ProjectedSlotLabel[] {
  const slots: ProjectedSlotLabel[] = [];
  for (const rank of ranks) {
    slots.push({ kind: 'standings-rank', rank, ...winsNeededFields(round, sourceIndex) });
  }
  return slots;
}

/**
 * The slots a Custom bracket source's rooms send the target, for all of its rooms at once. Each slot is entered in
 * `waterfallSourceIndex`, which the stand-in draw and the projected seeds read.
 */
function waterfallSlots(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
  { feeder, round, targetIndex, predecessors, waterfallSourceIndex }: WaterfallSlotInput,
): ProjectedSlotLabel[] {
  const cutSlots = customFairCutSlots(state, {
    feeder,
    round,
    targetIndex,
    predecessors,
    waterfallSourceIndex,
  });
  if (cutSlots) return cutSlots;
  const { source, sourceIndex } = feeder;
  // Several of this source's own rooms can each contribute their own
  // (possibly non-contiguous) rank list to this same target -- handled
  // once per source round (not once per predecessor entry), walking
  // ranks outer/rooms inner across ALL of that source's contributing
  // rooms together, so the tier-major convention (every room's own
  // rank 1, then every room's own rank 2, ...) still holds even though
  // no single room's contribution spans a uniform 1..advPerRoom range.
  const edgesForSource = predecessors.filter(
    (candidate): candidate is WaterfallEdge =>
      candidate.edge === 'waterfall' && candidate.sourceIndex === sourceIndex,
  );
  const maxRank = Math.max(0, ...edgesForSource.flatMap((candidate) => candidate.ranks));
  const slots: ProjectedSlotLabel[] = [];
  for (let rank = 1; rank <= maxRank; rank += 1) {
    const sending = edgesForSource.filter((candidate) => candidate.ranks.includes(rank));
    const left = sending.slice(0, sending.length - bestUnitsLeaving(source, rank, targetIndex));
    for (const candidate of left) {
      const slot = waterfallRankSlot(feeder, round, candidate.room, rank);
      slots.push(slot);
      waterfallSourceIndex.set(slot, sourceIndex);
    }
  }
  return slots;
}

/** What the slots of one Custom bracket source read. */
interface WaterfallSlotInput {
  feeder: Feeder;
  round: TournamentRound;
  targetIndex: number;
  predecessors: PredecessorEdge[];
  waterfallSourceIndex: Map<ProjectedSlotLabel, number>;
}

/** The slot of place `rank` of a Custom bracket source's room `room`. */
function waterfallRankSlot(
  feeder: Feeder,
  round: TournamentRound,
  room: number,
  rank: number,
): ProjectedSlotLabel {
  const { source, sourceIndex, sourceLabel, sourceRound, roomKnown } = feeder;
  return {
    kind: 'waterfall-rank',
    room,
    rank,
    sourceRound,
    sourceLabel,
    sourceRoomCount: source.rooms.length,
    roomKnown,
    ...winsNeededFields(round, sourceIndex),
  };
}

/**
 * The slots a Custom bracket source the fair cut shares (`oneBoundaryOf`, under `roomSizeCutVersion` 1) gives the
 * target, from its seated sizes: on its `on` side, each room's direct places then the lucky losers; on its `rest` side,
 * each room's places past its last chance place then the chance units the cut does not take. Null for any other source.
 */
function customFairCutSlots(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
  { feeder, round, targetIndex, waterfallSourceIndex }: WaterfallSlotInput,
): ProjectedSlotLabel[] | null {
  const { source, sourceIndex, sourceLabel } = feeder;
  const boundary = comparesBySize(state) ? oneBoundaryOf(source) : null;
  if (!boundary) return null;
  const sizes = seatedRoomSizes(state, sourceIndex);
  const target = sizes.reduce((sum, size) => sum + Math.min(boundary.keep, size), 0);
  const lone = sizes.filter((size) => size === 1).length;
  const { rooms, lucky } = fairCutSlotPlan(sizes, Math.max(0, target - lone), target);
  const onSide = targetIndex === boundary.on;
  const ranges = rooms.map((room, index) =>
    onSide ? { from: 1, to: room.direct } : { from: room.lastChance + 1, to: sizes[index] },
  );
  const chanceUnits = rooms.reduce((sum, room) => sum + room.lastChance - room.direct, 0);
  const slots = [
    ...tierMajorPlaces(ranges).map(({ room, rank }) => waterfallRankSlot(feeder, round, room, rank)),
    ...Array.from({ length: onSide ? lucky : chanceUnits - lucky }, (): ProjectedSlotLabel => ({
      kind: 'fair-cut-chance',
      sourceLabel,
      lucky: onSide,
    })),
  ];
  for (const slot of slots) waterfallSourceIndex.set(slot, sourceIndex);
  return slots;
}

/** The slots of the units a winners-bracket source drops to the target. */
function droppedSlots(feeder: Feeder): ProjectedSlotLabel[] {
  const { source, sourceIndex, sourceLabel } = feeder;
  const slots: ProjectedSlotLabel[] = [];
  for (let i = 0; i < losersSideCount(source); i += 1) {
    slots.push({
      kind: 'round-edge',
      sourceRoundIndex: sourceIndex,
      edge: 'dropped',
      label: `Dropped from ${sourceLabel}`,
    });
  }
  return slots;
}

/** The slots of the units a losers-bracket source sends on to the target. */
function advancedSlots(feeder: Feeder): ProjectedSlotLabel[] {
  const { source, sourceIndex, sourceLabel } = feeder;
  const slots: ProjectedSlotLabel[] = [];
  for (let i = 0; i < winnersSideCount(source); i += 1) {
    slots.push({
      kind: 'round-edge',
      sourceRoundIndex: sourceIndex,
      edge: 'advanced',
      label: `Advanced from ${sourceLabel}`,
    });
  }
  return slots;
}

/** The slots of a source that cuts nobody: one per seat of each of its rooms. */
function noElimSlots(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
  feeder: Feeder,
): ProjectedSlotLabel[] {
  const { sourceIndex, sourceLabel, sourceRound, roomKnown } = feeder;
  // Nobody is cut, but everyone's rank within their own room still
  // carries forward (roomBasedComputeAdvancement ranks a no-elim
  // room's occupants by score before handing the whole room on) --
  // project every position of every room using that room's own size,
  // rather than treating a no-elim round as unknowable. Room sizes can
  // differ (e.g. [8,8,7,7,7]), so this must be computed per room, not
  // from a single round-wide advPerRoom the way every other room-based
  // round already is. Tier-major (rank outer, room inner) -- see
  // projectFutureRoundSlots' doc comment for why.
  const sourceRoomSizes = seatedRoomSizes(state, sourceIndex);
  const maxRoomSize = Math.max(0, ...sourceRoomSizes);
  const slots: ProjectedSlotLabel[] = [];
  for (let rank = 1; rank <= maxRoomSize; rank += 1) {
    for (let room = 1; room <= sourceRoomSizes.length; room += 1) {
      const roomSize = sourceRoomSizes[room - 1];
      if (rank > roomSize) continue;
      slots.push({
        kind: 'room-rank',
        room,
        rank,
        advPerRoom: roomSize,
        sourceRound,
        sourceLabel,
        roomKnown,
      });
    }
  }
  return slots;
}

/** The slots of a source cut by the fair cut: its places per room, then the target's lucky losers. */
function fairCutSlots(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
  feeder: Feeder,
): ProjectedSlotLabel[] {
  const { source, sourceIndex, sourceLabel, sourceRound, roomKnown } = feeder;
  // The fair cut: each room size sends its own number of places on, the rest of the target are lucky losers.
  const sizes = seatedRoomSizes(state, sourceIndex);
  const { rooms, lucky } = fairCutSlotPlan(
    sizes,
    fairCutSurvivors(source, sizes),
    source.advTotal - source.byeCount,
  );
  const slots = tierMajorPlaces(rooms.map((room) => ({ from: 1, to: room.direct }))).map(
    ({ room, rank }): ProjectedSlotLabel => ({
      kind: 'room-rank',
      room,
      rank,
      advPerRoom: rooms[room - 1].direct,
      sourceRound,
      sourceLabel,
      roomKnown,
    }),
  );
  for (let i = 0; i < lucky; i += 1) slots.push({ kind: 'lucky' });
  return slots;
}

/** The slots of a source cut the earlier way: the same number of places from every room, then its lucky losers. */
function cutRoundSlots(feeder: Feeder): ProjectedSlotLabel[] {
  const { source, sourceLabel, sourceRound, roomKnown } = feeder;
  const slots: ProjectedSlotLabel[] = [];
  const advPerRoom = source.advPerRoom ?? 0;
  // Tier-major (rank outer, room inner) -- see projectFutureRoundSlots' doc comment.
  for (let rank = 1; rank <= advPerRoom; rank += 1) {
    for (let room = 1; room <= source.rooms.length; room += 1)
      slots.push({ kind: 'room-rank', room, rank, advPerRoom, sourceRound, sourceLabel, roomKnown });
  }
  for (let i = 0; i < source.luckyCount; i += 1) slots.push({ kind: 'lucky' });
  return slots;
}

/**
 * Structural, score-independent projection of where each future round's slots will
 * likely come from. Computed once per render over the whole rounds array. A no-elim
 * predecessor (e.g. the "None" pooling phase's warmup rounds, or a mid-Qualification-
 * Table round) still contributes a real per-room projection -- nobody is cut, but
 * roomBasedComputeAdvancement ranks each room's occupants by score before handing the
 * whole room on, so the same room-rank shape applies, just with every position filled
 * instead of a top-N cut.
 *
 * Both noElimSlots and cutRoundSlots build their
 * room-rank tokens tier-major (every room's own rank-1 finisher, then every room's
 * own rank-2, ...) rather than room-major, and the pool is then distributed across
 * target rooms tier-by-tier with a rotating round-robin (see distributeTierMajorPool)
 * rather than chopped sequentially -- together this spreads same-source-room
 * candidates across different target rooms AND spreads every target room's own
 * contents across the full range of ranks, matching in spirit (though not exactly)
 * what the real transition's tiered/diversity-aware seeding (tieredSeed, wave-draw.ts)
 * actually tends to do, instead of a room-major ordering's worst-case collapse into
 * "every room carries straight over unchanged," or a tier-major pool's own worst-case
 * collapse into "the first room is nothing but the top rank(s)" once naively chopped.
 * A Custom bracket round is placed by the real draw instead (see the placement comment below).
 *
 * A round index maps to null when its origin genuinely can't be resolved ahead of
 * time (group-stage and fixed-draw rounds -- handled by real names elsewhere; Swiss --
 * handled by the existing pairingTBD note; a mid-pooling-phase hop; or a structural token-count
 * mismatch, e.g. an unmodeled bye). A null result poisons every downstream round fed
 * (even indirectly) by that round.
 *
 * Each room-rank token also carries the source round's own roundNum (via
 * bracketRoundLabels, which always mirrors it -- see that function) so
 * `projectedSlotLabelText` can render e.g. "Room 1A, Rank 2" instead of a
 * bare "Room A, Rank 2" -- once rooms are lettered, "Room A" alone no
 * longer identifies which round it's from.
 */
export function projectFutureRoundSlots(
  state: ColumnState & Partial<Pick<TournamentState, 'assignments'>>,
): Record<number, ProjectedSlotLabel[][] | null> {
  const { rounds } = state;
  const labels = bracketRoundLabels({ rounds });
  const result: Record<number, ProjectedSlotLabel[][] | null> = {};
  const unresolved = new Set<number>();
  // The round index each slot of a waterfall round (a room's line or a best of a place) comes from: the stand-in draw's
  // history and order of picks, and the seed of a room (drawPoolAsRealDraw).
  const waterfallSourceIndex = new Map<ProjectedSlotLabel, number>();
  const seedOf = projectedSeeds({
    assignments: state.assignments ?? [],
    projected: result,
    sourceIndexOf: waterfallSourceIndex,
  });

  for (const targetIndex of undrawnRounds(state)) {
    const round = rounds[targetIndex];
    if (
      !round ||
      round.isGroupStage ||
      round.pairingTBD ||
      round.isKingsValley ||
      round.fixedRoomAssignments
    ) {
      result[targetIndex] = null;
      continue;
    }

    const predecessors = predecessorsOf(rounds, targetIndex);
    if (!predecessors.length) {
      result[targetIndex] = null;
      continue;
    }
    if (predecessors.some((edge) => unresolved.has(edge.sourceIndex))) {
      result[targetIndex] = null;
      unresolved.add(targetIndex);
      continue;
    }

    const cutoff = predecessors.some(
      ({ sourceIndex, edge }) =>
        edge !== 'standings' &&
        (isLastPoolingRound(rounds, sourceIndex) || isLastGroupStageRound(rounds, sourceIndex)),
    );
    if (cutoff) {
      result[targetIndex] = round.rooms.map((size) =>
        Array.from({ length: size }, (): ProjectedSlotLabel => ({ kind: 'qualifier-cutoff' })),
      );
      continue;
    }

    // A target of several rooms is drawn from results, so a slot can't name the room it comes from, only the place.
    const roomKnown = round.rooms.length === 1;
    const pool: ProjectedSlotLabel[] = [];
    const resolvedWaterfallSources = new Set<number>();
    for (const predecessor of predecessors) {
      const { sourceIndex, edge } = predecessor;
      const source = rounds[sourceIndex];
      const sourceLabel = labels[sourceIndex]?.label ?? `Round ${source.roundNum}`;
      const sourceRound = labels[sourceIndex]?.roundNumber ?? source.roundNum;
      const feeder: Feeder = { source, sourceIndex, sourceLabel, sourceRound, roomKnown };
      if (predecessor.edge === 'standings') {
        pool.push(...standingsSlots(round, predecessor));
        continue;
      }
      if (edge === 'best') {
        const picks = bestPlaceSlots(source, sourceLabel, sourceRound);
        for (const slot of picks) waterfallSourceIndex.set(slot, sourceIndex);
        pool.push(...picks);
        continue;
      }
      if (edge === 'waterfall') {
        if (resolvedWaterfallSources.has(sourceIndex)) continue;
        resolvedWaterfallSources.add(sourceIndex);
        pool.push(
          ...waterfallSlots(state, { feeder, round, targetIndex, predecessors, waterfallSourceIndex }),
        );
        continue;
      }
      if (edge === 'losers') {
        pool.push(...droppedSlots(feeder));
        continue;
      }
      if (source.bracket === 'losers') {
        pool.push(...advancedSlots(feeder));
        continue;
      }
      if (source.isNoElim) {
        pool.push(...noElimSlots(state, feeder));
        continue;
      }
      if (roundCoversFairCut(source)) {
        pool.push(...fairCutSlots(state, feeder));
        continue;
      }
      pool.push(...cutRoundSlots(feeder));
    }

    const expected = round.rooms.reduce((total, size) => total + size, 0);
    if (pool.length !== expected) {
      result[targetIndex] = null;
      unresolved.add(targetIndex);
      continue;
    }

    // Every projected room shows exactly its declared size; where a slot lands can still drift from the real draw.
    // - A pool of standings places only: its order is known before any score, so it takes the real draw's snake
    //   (seedPoolByStanding), minus the separation passes, which depend on results.
    // - A Custom bracket round fed by a waterfall room or a best of a place: the real draw itself
    //   (drawCustomBracketPool) over stand-ins whose only history is their source room (drawPoolAsRealDraw).
    // - Any other pool (single and double elimination, Semis): distributeTierMajorPool, an approximation of the
    //   real draw's wave fill that needs no history.
    const standingsOnly = predecessors.every(({ edge }) => edge === 'standings');
    const realDraw =
      !standingsOnly && round.isWaterfall
        ? drawPoolAsRealDraw(pool, round.rooms, rounds, targetIndex, waterfallSourceIndex, seedOf, state)
        : null;
    result[targetIndex] = standingsOnly
      ? snakeStandingsPool(pool, round.rooms)
      : (realDraw ?? distributeTierMajorPool(pool, round.rooms));
  }
  return result;
}
