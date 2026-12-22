import { joinWithAnd } from '../../lib/join-with-and';
import { absentInRoom } from './absences';
import { type BestPlaceTie, bestPlaceTie } from './best-place';
import { type FairCutTie, fairCutAdvancement, fairCutTies, usesFairCut } from './fair-cut';
import {
  groupDirectCounts,
  groupExitSelection,
  groupExitShapeOf,
  groupExitTiePoints,
  type GroupExitSelection,
} from './group-exit';
import {
  absentOpponentWins,
  type GroupMatchPoints,
  groupRoomOutcomes,
  groupSeats,
  playedMatchOf,
  withHeadToHead,
} from './group-standings';
import { kingsValleyRoundMoves } from './kings-valley';
import { type LevelRun, levelRuns } from './level-runs';
import { lateJoinersOf } from './late-joiners';
import {
  comparableRoomTotal,
  comparableScore,
  heldTieDecision,
  isRoomScored,
  orderRoomByScore,
  orderRoomWithPlaces,
} from './scoring';
import { applyPointsByHand } from './hand-points';
import { forfeitWinIsTieWin, ranksHeadToHeadFirst, sweepsHeadToHead } from './rule-versions';
import { rosterKeys } from './roster';
import { plainRoundName } from './round-name';
import type { TournamentRound, TournamentStanding, TournamentState } from './types';
import { isCurrentRound, roundsInPlay } from './round-columns';
import { isLastGroupStageRound, isLastStandingsRound, isStandingsCutoffRound } from './cutoff-rounds';
import { compareStandings, rankingPoints, sameStanding, sameTableStanding } from './standing-compare';
import {
  activeGroupByes,
  isAbsentBye,
  isWalkoverRoom,
  playedOutcomes,
  relativeRoomShare,
  roomFinishOrder,
  roomUnitCount,
  roundHasBegun,
  type RoundOutcome,
  scoreRoom,
  type WalkoverKind,
  walkoverOutcome,
} from './room-results';
import { detectTieBreaks, type RoomTieCluster } from './room-ties';

/** What the results decide: lucky losers, the collected ties, the cut-off and band ties, the group exit, the standings tables, who advances and the advancement tiers. */

interface CutoffTieCluster {
  key: string;
  players: TournamentStanding[];
  /** Standings (or group exit) rank of the cluster's first unit, set only for clusters found against a Qual or Groups source's band boundaries. */
  firstRank?: number;
  fp: number;
  roomShare: number | null;
  rm: null;
  groupLabel?: string;
}

export function isTieResolved(
  key: string,
  cluster:
    | Pick<RoomTieCluster, 'players'>
    | Pick<CutoffTieCluster, 'players'>
    | Pick<BestPlaceTie | FairCutTie, 'players' | 'spots'>,
  state: Pick<TournamentState, 'tieResolutions'>,
): boolean {
  const { ranked, shared } = heldTieDecision(state, key, cluster);
  // A tie across rooms (best place, fair cut) needs one pick per spot; every other tie ranks all its units but the last.
  const needed = 'spots' in cluster ? cluster.spots : cluster.players.length - 1;
  return ranked.length >= needed || shared.length > 0;
}

export type TournamentTieCluster = RoomTieCluster | CutoffTieCluster | BestPlaceTie | FairCutTie;

/**
 * Recomputes the live cumulative tables before a last-pooling-round cutoff is
 * checked for ties. A caller that holds a frozen snapshot passes it to
 * `getAllTies` directly instead of calling this.
 */
export function refreshRoundStandings(state: TournamentState, roundIndex: number): TournamentState {
  if (!state.rounds[roundIndex]) return state;
  let nextState = state;
  if (isLastStandingsRound(state, roundIndex)) {
    nextState = { ...nextState, qualTable: computeQualificationStandings(state) };
  }
  if (isLastGroupStageRound(state.rounds, roundIndex)) {
    nextState = {
      ...nextState,
      groupStandings: computeGroupStandings(nextState),
    };
  }
  return nextState;
}

/** Collect every currently relevant tie: in a room, at a standings cut-off, at a best place and in the fair cut. */
export function getAllTies(state: TournamentState, roundIndex: number): Record<string, TournamentTieCluster> {
  const round = state.rounds[roundIndex];
  if (!round) return {};
  const ties: Record<string, TournamentTieCluster> = {
    ...detectTieBreaks(roundIndex, round, state),
  };
  // The stored tables are not kept up to date while a round is scored, so the current round checks fresh ones.
  const standings = isCurrentRound(state, roundIndex) ? refreshRoundStandings(state, roundIndex) : state;
  if (isLastStandingsRound(state, roundIndex)) {
    for (const cutoff of detectQualCutoffTies(standings)) ties[cutoff.key] = cutoff;
  }
  if (isLastGroupStageRound(state.rounds, roundIndex)) {
    for (const group of state.groups) {
      const cutoff = detectGroupCutoffTie(group.label, standings);
      if (cutoff) ties[cutoff.key] = cutoff;
    }
    for (const exitTie of detectGroupExitTies(standings)) ties[exitTie.key] = exitTie;
    for (const bandTie of rankGroupExit(standings, standings.groupStandings).bandTies) {
      ties[bandTie.key] = bandTie;
    }
  }
  const bestTie = bestPlaceTie(state, roundIndex);
  if (bestTie) ties[bestTie.key] = bestTie;
  for (const fairCutTie of fairCutTies(state, roundIndex)) ties[fairCutTie.key] = fairCutTie;
  return ties;
}

export function hasPendingTies(state: TournamentState, roundIndex: number): boolean {
  return Object.entries(getAllTies(state, roundIndex)).some(
    ([key, cluster]) => !isTieResolved(key, cluster, state),
  );
}

/** The units in a tie of the round (in a room or at the cut) that the organiser has not resolved yet. */
export function pendingTieNames(state: TournamentState, roundIndex: number): Set<string> {
  return new Set(
    Object.entries(getAllTies(state, roundIndex))
      .filter(([key, tie]) => !isTieResolved(key, tie, state))
      .flatMap(([, tie]) => tie.players.map((entry) => entry.name)),
  );
}

/** The ties of every round in play: the column in play, or in dependency play every round drawn and not sent on. */
export function getAllColumnTies(state: TournamentState): Record<string, TournamentTieCluster> {
  let ties: Record<string, TournamentTieCluster> = {};
  for (const index of roundsInPlay(state)) ties = { ...ties, ...getAllTies(state, index) };
  return ties;
}

/** True when a tie anywhere in the rounds in play is still undecided. */
export function hasPendingColumnTies(state: TournamentState): boolean {
  return Object.entries(getAllColumnTies(state)).some(
    ([key, cluster]) => !isTieResolved(key, cluster, state),
  );
}

/** Tie-resolution key of the cluster that holds the last routed qualification rank (the single cut-off without a Qual source). */
const QUAL_CUTOFF_KEY = 'qual-cutoff';
/** Key prefix of the other clusters that straddle a band boundary of the standings routing. */
const QUAL_BAND_KEY_PREFIX = 'qual-band-';

/** True for every tie-resolution key the qualification table's cut-offs use. */
export function isQualCutoffKey(key: string): boolean {
  return key === QUAL_CUTOFF_KEY || key.startsWith(QUAL_BAND_KEY_PREFIX);
}

/** The standings routing of the qualification round that carries one (a waterfall graph with a Qual source). */
export function qualStandingsRoutes(state: Pick<TournamentState, 'rounds'>) {
  return state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes;
}

/**
 * Names the destinations a band-boundary tie decides between ("R1 and R1C", "R1C and elimination"), or null
 * when the tie isn't against a Qual source's bands.
 */
export function qualTieBoundaryText(
  state: Pick<TournamentState, 'rounds'>,
  tie: { firstRank?: number; players: unknown[] },
): string | null {
  const routes = qualStandingsRoutes(state);
  if (!routes || tie.firstRank === undefined) return null;
  const names: string[] = [];
  for (let rank = tie.firstRank; rank < tie.firstRank + tie.players.length; rank += 1) {
    const destination = routes[rank - 1] ?? 'eliminated';
    const name = destination === 'eliminated' ? 'elimination' : plainRoundName(state.rounds[destination]);
    if (!names.includes(name)) names.push(name);
  }
  if (names.length < 2) return null;
  return joinWithAnd(names);
}

function cutoffCluster(
  key: string,
  players: Array<TournamentStanding & { totalFP: number }>,
): CutoffTieCluster {
  return {
    key,
    players,
    fp: players[0].totalFP,
    roomShare: players[0].roomShare ?? null,
    rm: null,
  };
}

/**
 * With a Qual source: one cluster per distinct tied standing that straddles a band boundary (a
 * position whose destination differs from the next position's, eliminated counting as a
 * destination). A cluster is keyed `qual-cutoff` when it holds the last routed rank, otherwise
 * `qual-band-<its first rank>`; its resolution fully orders it, so it settles every boundary inside it.
 */
function detectQualBandTies(
  table: Array<TournamentStanding & { totalFP: number }>,
  routes: NonNullable<TournamentRound['standingsRoutes']>,
): CutoffTieCluster[] {
  const destinationAt = (rank: number) => routes[rank - 1] ?? 'eliminated';
  const clusters: CutoffTieCluster[] = [];
  for (const { first, last } of levelRuns(table, sameTableStanding)) {
    const firstRank = first + 1;
    const lastRank = last + 1;
    const straddles = Array.from({ length: lastRank - firstRank }, (_, offset) => firstRank + offset).some(
      (rank) => destinationAt(rank) !== destinationAt(rank + 1),
    );
    if (straddles) {
      const holdsLastRoutedRank = firstRank <= routes.length && routes.length <= lastRank;
      const key = holdsLastRoutedRank ? QUAL_CUTOFF_KEY : `${QUAL_BAND_KEY_PREFIX}${firstRank}`;
      clusters.push({ ...cutoffCluster(key, table.slice(first, last + 1)), firstRank });
    }
  }
  return clusters;
}

function detectQualCutoffTies(
  state: Pick<TournamentState, 'qualTable' | 'cfg' | 'rounds'>,
): CutoffTieCluster[] {
  const table = state.qualTable.filter(
    (entry): entry is TournamentStanding & { totalFP: number } => entry.totalFP !== null,
  );
  const routes = qualStandingsRoutes(state);
  if (routes) return detectQualBandTies(table, routes);
  const qualifiers = state.cfg.qualAdv;
  if (!qualifiers || qualifiers >= table.length) return [];
  const boundary = table[qualifiers - 1];
  const players = table.filter((entry) => sameTableStanding(entry, boundary));
  return players.length < 2 ? [] : [cutoffCluster(QUAL_CUTOFF_KEY, players)];
}

/** How many places of the group always go through: its direct count (the qualifiers per group, or its size class's share of a total). */
function groupDirectCount(state: Pick<TournamentState, 'groups' | 'cfg'>, label: string): number {
  const index = state.groups.findIndex((group) => group.label === label);
  return groupDirectCounts(groupExitShapeOf(state), state.groups.length)[index] ?? 0;
}

/**
 * A group's table for the exit: every unit, those without a counted match last. Until some unit of the stage has a
 * result nothing is ranked, so the table is empty, as it was before the first score.
 */
function exitTable(
  groupStandings: Record<string, TournamentStanding[]>,
  label: string,
): TournamentStanding[] {
  const started = Object.values(groupStandings).some((table) =>
    table.some((entry) => entry.totalFP !== null),
  );
  return started ? (groupStandings[label] ?? []) : [];
}

function detectGroupCutoffTie(
  label: string,
  state: Pick<TournamentState, 'groupStandings' | 'groups' | 'cfg'>,
): CutoffTieCluster | null {
  const table = exitTable(state.groupStandings, label);
  const qualifiers = groupDirectCount(state, label);
  if (!qualifiers || qualifiers >= table.length) return null;
  const boundary = table[qualifiers - 1];
  const players = table.filter((entry) => sameTableStanding(entry, boundary));
  if (players.length < 2) return null;
  return {
    key: groupCutoffKey(label),
    players,
    fp: boundary.totalFP ?? 0,
    roomShare: boundary.roomShare ?? null,
    rm: null,
    groupLabel: label,
  };
}

function applyCutoffOrder(
  table: TournamentStanding[],
  tie: CutoffTieCluster | null,
  state: Pick<TournamentState, 'tieResolutions'>,
): TournamentStanding[] {
  if (!tie) return table;
  const output = [...table];
  const start = output.findIndex((entry) => sameTableStanding(entry, tie.players[0]));
  if (start < 0) return table;
  // The tie's own units, each once, over the tie's own rows: nothing outside the tie is ever overwritten.
  const inOrder = picksFirst(tie.players, heldTieDecision(state, tie.key, tie).ranked);
  for (const [offset, entry] of inOrder.entries()) {
    if (output[start + offset] !== undefined) output[start + offset] = entry;
  }
  return output;
}

/** The tied units with the organiser's picks first, in the order they were made, then the others as they were. */
function picksFirst<T extends { name: string }>(tied: readonly T[], picked: readonly string[]): T[] {
  const rank = (entry: T) => {
    const index = picked.indexOf(entry.name);
    return index < 0 ? picked.length : index;
  };
  return [...tied].sort((first, second) => rank(first) - rank(second));
}

export function applyQualCutoffOrder(
  table: TournamentStanding[],
  state: Pick<TournamentState, 'qualTable' | 'cfg' | 'tieResolutions' | 'rounds'>,
): TournamentStanding[] {
  return detectQualCutoffTies(state).reduce((ordered, tie) => applyCutoffOrder(ordered, tie, state), table);
}

/**
 * The units the organiser's picks place at the cut-off ties as the standings in `state` have them, per tie key: the
 * qualification table's, or with `groupLabel` that group's. A pick that no longer holds places nobody.
 */
export function heldCutoffPicks(
  state: Pick<
    TournamentState,
    'qualTable' | 'groupStandings' | 'groups' | 'cfg' | 'tieResolutions' | 'rounds'
  >,
  groupLabel?: string,
): Map<string, string[]> {
  const ties =
    groupLabel === undefined
      ? detectQualCutoffTies(state)
      : [detectGroupCutoffTie(groupLabel, state)].flatMap((tie) => tie ?? []);
  return new Map(ties.map((tie) => [tie.key, heldTieDecision(state, tie.key, tie).ranked]));
}

/** The qualification standings with every cut-off tie resolution applied, units with no result yet left out. */
export function orderedQualificationTable(state: TournamentState): {
  qualTable: TournamentStanding[];
  ordered: TournamentStanding[];
} {
  const qualTable = computeQualificationStandings(state);
  const ordered = applyQualCutoffOrder(
    qualTable.filter((entry) => entry.totalFP !== null),
    { ...state, qualTable },
  );
  return { qualTable, ordered };
}

export function applyGroupCutoffOrder(
  label: string,
  table: TournamentStanding[],
  state: Pick<TournamentState, 'groupStandings' | 'groups' | 'cfg' | 'tieResolutions'>,
): TournamentStanding[] {
  return applyCutoffOrder(table, detectGroupCutoffTie(label, state), state);
}

/** Who goes through from the groups, from their standings: each group's table with its cut-off order applied, then the group exit rule. */
export function selectGroupExit(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'gamemodeConfig'>,
  groupStandings: Record<string, TournamentStanding[]>,
): GroupExitSelection {
  const withStandings = { ...state, groupStandings };
  const tables = state.groups.map((group) =>
    applyGroupCutoffOrder(group.label, exitTable(groupStandings, group.label), withStandings),
  );
  return groupExitSelection(state, tables);
}

/** The cross-group ties at the chance spots of a total group exit, as cut-off clusters, each under its own key. */
function detectGroupExitTies(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'groupStandings' | 'gamemodeConfig'>,
): CutoffTieCluster[] {
  return selectGroupExit(state, state.groupStandings).ties.map((tie) => ({
    key: tie.key,
    players: tie.players.map((player) => player.entry),
    fp: groupExitTiePoints(tie),
    roomShare: tie.players[0].entry.roomShare ?? null,
    rm: null,
  }));
}

/** Key prefix of the tie at the cut-off inside one group (a group's last direct place). */
const GROUP_CUTOFF_KEY_PREFIX = 'group-cutoff-';

/** The tie-resolution key of the cut-off tie inside the group with this label. */
export function groupCutoffKey(label: string): `group-cutoff-${string}` {
  return `${GROUP_CUTOFF_KEY_PREFIX}${label}`;
}

/** True for the tie-resolution keys of the cut-off ties inside a group. */
export function isGroupCutoffKey(key: string): boolean {
  return key.startsWith(GROUP_CUTOFF_KEY_PREFIX);
}

/** Key prefix of the ties between groups at a band boundary of a Groups line's routing. */
export const GROUP_BAND_KEY_PREFIX = 'group-band-';

/** True for the tie-resolution keys of a Groups line's band-boundary ties. */
export function isGroupBandKey(key: string): boolean {
  return key.startsWith(GROUP_BAND_KEY_PREFIX);
}

interface GroupExitRanking {
  /** The group exit order, rank 1 first, with the organiser's picks at the band-boundary ties applied. */
  ordered: TournamentStanding[];
  bandTies: CutoffTieCluster[];
}

/** A list at the pooling exit, and each run of two or more of its units that no result orders. */
interface ExitLevelRuns {
  ranked: TournamentStanding[];
  runs: LevelRun[];
}

/**
 * The units through from the groups in exit order, before any band pick, and their level runs: one group place, level on
 * points per match and room share (`sameStanding`). A 1st always ranks before a 2nd, so only units of one place can be
 * level; units without points are in no run.
 */
function groupExitRuns(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'gamemodeConfig'>,
  groupStandings: Record<string, TournamentStanding[]>,
): ExitLevelRuns {
  const selection = selectGroupExit(state, groupStandings);
  const byName = new Map(
    Object.values(groupStandings).flatMap((table) => table.map((entry) => [entry.name, entry])),
  );
  const ranked = selection.advancing.flatMap((name) => byName.get(name) ?? []);
  const placeOf = new Map(
    selection.throughByGroup.flatMap((names) => names.map((name, index) => [name, index + 1] as const)),
  );
  const levelInPlace = (entry: TournamentStanding, start: TournamentStanding) =>
    placeOf.get(entry.name) === placeOf.get(start.name) && sameStanding(entry, start);
  const runs = levelRuns(ranked, levelInPlace).filter(
    ({ first, last }) => last > first && rankingPoints(ranked[first]) !== null,
  );
  return { ranked, runs };
}

/** The level runs of the table a Qual line routes (the qualification table, a Swiss or an entry round). */
function qualExitRuns(state: TournamentState): ExitLevelRuns {
  const ranked = computeQualificationStandings(state).filter((entry) => entry.totalFP !== null);
  return { ranked, runs: levelRuns(ranked, sameTableStanding).filter(({ first, last }) => last > first) };
}

/** The names of each run of two or more units level at the pooling exit: no result orders them. */
export function levelExitRuns(state: TournamentState): string[][] {
  const { ranked, runs } =
    state.cfg.poolingPhase === 'group-stage'
      ? groupExitRuns(state, computeGroupStandings(state))
      : qualExitRuns(state);
  return runs.map(({ first, last }) => ranked.slice(first, last + 1).map((entry) => entry.name));
}

/**
 * The group exit order against a Groups line's routing: a level run (`groupExitRuns`) that straddles a band boundary (a
 * rank whose destination differs from the next one's, eliminated counting as a destination) is one tie, keyed
 * `group-band-<first rank>`. The organiser's picks order a cluster inside its ranks. Without a Groups line (no
 * `standingsRoutes`) the order is the group exit's own and there are no band ties.
 */
function rankGroupExit(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'rounds' | 'gamemodeConfig'>,
  groupStandings: Record<string, TournamentStanding[]>,
): GroupExitRanking {
  const { ranked: natural, runs } = groupExitRuns(state, groupStandings);
  const routes = qualStandingsRoutes(state);
  if (!routes) return { ordered: natural, bandTies: [] };
  const destinationAt = (rank: number) => routes[rank - 1] ?? 'eliminated';
  const ordered = [...natural];
  const bandTies: CutoffTieCluster[] = [];
  for (const { first, last } of runs) {
    const firstRank = first + 1;
    const straddles = Array.from({ length: last - first }, (_, offset) => firstRank + offset).some(
      (rank) => destinationAt(rank) !== destinationAt(rank + 1),
    );
    if (straddles) {
      const players = natural.slice(first, last + 1);
      const key = `${GROUP_BAND_KEY_PREFIX}${firstRank}`;
      bandTies.push({
        key,
        players,
        firstRank,
        fp: rankingPoints(players[0]) ?? 0,
        roomShare: players[0].roomShare ?? null,
        rm: null,
      });
      const inOrder = picksFirst(players, heldTieDecision(state, key, { players }).ranked);
      for (const [offset, entry] of inOrder.entries()) ordered[first + offset] = entry;
    }
  }
  return { ordered, bandTies };
}

/** The group exit order with a Groups line's band-tie picks applied, rank 1 first (what the line routes). */
export function orderedGroupExit(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'rounds' | 'gamemodeConfig'>,
  groupStandings: Record<string, TournamentStanding[]>,
): TournamentStanding[] {
  return rankGroupExit(state, groupStandings).ordered;
}

/**
 * Competition ranking by standing -- units level in the table (equal points,
 * head-to-head level and room share: `sameTableStanding`) share one rank, and the next distinct standing's
 * rank skips ahead by the tie's size (a three-way tie at rank 2 is followed by
 * rank 5, not rank 3). A unit the organiser placed in a cut-off tie
 * (`resolvedNames`) never shares a rank with its neighbour: A, B, C tied with
 * only A picked gives A its own rank and B and C a shared one; with A then B
 * picked all three are distinct. An entrant with no rounds played yet
 * (totalFP === null) gets rank: null rather than a misleading sequential number.
 */
export function rankStandings(
  entries: readonly TournamentStanding[],
  resolvedNames: ReadonlySet<string> = new Set(),
): Array<TournamentStanding & { rank: number | null }> {
  let rank = 0;
  return entries.map((entry, index) => {
    if (entry.totalFP === null) return { ...entry, rank: null };
    const previous = entries[index - 1];
    const sharesRank =
      previous !== undefined &&
      sameTableStanding(previous, entry) &&
      !resolvedNames.has(previous.name) &&
      !resolvedNames.has(entry.name);
    if (!sharesRank) rank = index + 1;
    return { ...entry, rank };
  });
}

export interface StandingAccumulator {
  name: string;
  rounds: RoundOutcome[];
  /** Counted matches worth 0 that belong to no round: a group stage joiner's missed matches (`missedGroupMatches`). */
  missed?: number;
}

/**
 * A unit's totals over its counted rounds. totalFP (the name is persisted) is the SUM of the round points,
 * higher is better: a counted round not played earns 0, a bye earns 1st-place points (a Tie Win under match results). It stays null until the
 * unit has a result. The tie-breaker roomShare averages the relative room share over the rounds played in a
 * room (byes skipped). `averaged` (a group stage with per-match standings) adds the counted matches and the points
 * per match, which then rank the table.
 */
export function materializeStandings(entries: StandingAccumulator[], averaged = false): TournamentStanding[] {
  return entries
    .map((entry) => {
      const shares = entry.rounds.flatMap((round) => (round.share === null ? [] : [round.share]));
      const missed = entry.missed ?? 0;
      const counted = entry.rounds.length + missed;
      const totalFP = counted ? entry.rounds.reduce((total, round) => total + round.points, 0) : null;
      return {
        name: entry.name,
        totalFP,
        totalScore: entry.rounds.reduce((total, round) => total + (round.score ?? 0), 0),
        played: shares.length,
        roomShare: shares.length ? shares.reduce((total, share) => total + share, 0) / shares.length : null,
        rounds: entry.rounds.map(({ share: _share, ...result }) => result),
        ...(averaged ? { matches: counted } : {}),
        ...(averaged && missed ? { missedMatches: missed } : {}),
        ...(averaged && totalFP !== null ? { averagePoints: totalFP / counted } : {}),
      };
    })
    .sort(compareStandings);
}

/**
 * Display options. `liveRound` is the round still being played; its partly scored rooms are left out of the standings
 * until their last score lands. `beforeRound` keeps only the rounds before it (the table going into that round, for
 * the order of its rooms' rows). Advancement and mutations omit both.
 */
export interface StandingsOptions {
  liveRound?: number;
  beforeRound?: number;
}

/** Whether the standings read this round: every round, or only those before `beforeRound`. */
function countsBefore(roundIndex: number, options: StandingsOptions | undefined): boolean {
  return options?.beforeRound === undefined || roundIndex < options.beforeRound;
}

export function isHeldBackLiveRoom(
  state: TournamentState,
  roundIndex: number,
  room: number,
  options: StandingsOptions | undefined,
): boolean {
  return options?.liveRound === roundIndex && !isRoomScored(state, roundIndex, room);
}

/** The units that sit a counted round out: those on a bye, and those alone in a room (their opponent was removed or absent). */
export interface Walkovers {
  byes: Set<string>;
  lone: Set<string>;
}

export function walkoverNames(state: TournamentState, roundIndex: number, round: TournamentRound): Walkovers {
  const walkovers: Walkovers = { byes: new Set(), lone: new Set() };
  if (!roundHasBegun(state, roundIndex)) return walkovers;
  walkovers.byes = new Set(
    round.isGroupStage ? activeGroupByes(state, round) : (state.byes[roundIndex] ?? []),
  );
  for (let room = 1; room <= round.rooms.length; room += 1) {
    if (!isWalkoverRoom(state, roundIndex, room)) continue;
    const absent = new Set(absentInRoom(state, roundIndex, room));
    for (const entry of state.assignments[roundIndex]) {
      if (entry.room === room && !absent.has(entry.name)) walkovers.lone.add(entry.name);
    }
  }
  return walkovers;
}

/** The result of a bye taken while likely absent: no points, no score and no room share, a bye cell that says why. */
function absentByeOutcome(roundIndex: number): RoundOutcome {
  return { roundIndex, score: null, rank: null, points: 0, bye: true, share: null, absentBye: true };
}

/**
 * A unit alone in its room (its opponent was removed or absent) wins the round: the winner's points of a room of 1, or
 * under match results a Win for each game. Used before `pointsVersion` 4 (and by the earlier group rule); from 4 a
 * pooling lone unit takes `POOLING_BYE`.
 */
export const SOLO_WIN: WalkoverKind = { roomSize: 1, bye: true, walkover: false };

/**
 * A bye in Swiss or a qualification table, and from `pointsVersion` 4 a lone unit's win too: the winner's points of a
 * room of 1, or under match results a Tie Win for each game.
 */
const POOLING_BYE: WalkoverKind = { ...SOLO_WIN, tieWin: true };

/** The label the matches of a Swiss or qualification table carry for the head-to-head engine (one table, no groups). */
const QUAL_TABLE_MATCHES = 'qual';

/**
 * The match a counted room of a Swiss or qualification table records: a room of exactly two units, both present and
 * both with a place. A bye, a walkover and a room both missed are not matches.
 */
function qualMatchOf(
  state: TournamentState,
  roundIndex: number,
  room: number,
  outcomes: ReturnType<typeof playedOutcomes>,
): GroupMatchPoints | null {
  return roomUnitCount(state, roundIndex, room) === 2 ? playedMatchOf(QUAL_TABLE_MATCHES, outcomes) : null;
}

/**
 * The cumulative standings of the Swiss or qualification rounds, best first. From `pointsVersion` 5, in a Swiss or a
 * head-to-head qualification table (`ranksHeadToHeadFirst`), units level on points that all played each other are
 * ordered by head to head before room share. From `pointsVersion` 7 (`sweepsHeadToHead`), units level in which not every two
 * met are also ordered by Sweep (a unit that beat every other first, one that lost to every other last).
 */
export function computeQualificationStandings(
  state: TournamentState,
  options?: StandingsOptions,
): TournamentStanding[] {
  const accumulators = new Map<string, StandingAccumulator>(
    rosterKeys(state.players).map((name) => [name, { name, rounds: [] }]),
  );
  const matches: GroupMatchPoints[] = [];
  for (const [roundIndex, round] of state.rounds.entries()) {
    if (!(round.isQual || round.isSwiss) || round.excludeFromStandings || !countsBefore(roundIndex, options))
      continue;
    for (let room = 1; room <= round.rooms.length; room += 1) {
      if (isWalkoverRoom(state, roundIndex, room) || isHeldBackLiveRoom(state, roundIndex, room, options))
        continue;
      const outcomes = playedOutcomes(state, roundIndex, room);
      for (const { name, ...outcome } of outcomes) {
        accumulators.get(name)?.rounds.push(outcome);
      }
      const match = qualMatchOf(state, roundIndex, room, outcomes);
      if (match) matches.push(match);
    }
    const { byes, lone } = walkoverNames(state, roundIndex, round);
    for (const name of byes) {
      const outcome = isAbsentBye(state, roundIndex, name)
        ? absentByeOutcome(roundIndex)
        : walkoverOutcome(state, roundIndex, POOLING_BYE);
      accumulators.get(name)?.rounds.push(outcome);
    }
    const loneWin = forfeitWinIsTieWin(state) ? POOLING_BYE : SOLO_WIN;
    for (const name of lone) accumulators.get(name)?.rounds.push(walkoverOutcome(state, roundIndex, loneWin));
    applyPointsByHand(state, roundIndex, (name) => accumulators.get(name));
  }
  const table = materializeStandings([...accumulators.values()]);
  return ranksHeadToHeadFirst(state)
    ? withHeadToHead(table, matches, { everyPairMet: true, sweep: sweepsHeadToHead(state) })
    : table;
}

export function computeGroupStandings(
  state: TournamentState,
  options?: StandingsOptions,
): Record<string, TournamentStanding[]> {
  const byGroup = new Map<string, Map<string, StandingAccumulator>>();
  for (const group of state.groups) {
    byGroup.set(
      group.label,
      new Map(
        group.members.map((name) => [
          name,
          {
            name,
            rounds: [],
            ...(state.missedGroupMatches?.[name] ? { missed: state.missedGroupMatches[name] } : {}),
          },
        ]),
      ),
    );
  }

  const seats = groupSeats(state);
  const playedMatches: GroupMatchPoints[] = [];

  for (const [roundIndex, round] of state.rounds.entries()) {
    if (!round.isGroupStage || !countsBefore(roundIndex, options)) continue;
    for (let room = 1; room <= round.rooms.length; room += 1) {
      const groupLabel = round.roomGroups?.[room - 1];
      if (!groupLabel) continue;
      const outcomes = groupRoomOutcomes(
        state,
        roundIndex,
        room,
        seats,
        isHeldBackLiveRoom(state, roundIndex, room, options),
      );
      for (const { name, ...outcome } of outcomes) {
        byGroup.get(groupLabel)?.get(name)?.rounds.push(outcome);
      }
      const match = playedMatchOf(groupLabel, outcomes);
      if (match) playedMatches.push(match);
    }
    applyPointsByHand(state, roundIndex, (name) => groupEntryOf(byGroup, seats.holderOf(name)));
  }

  countAbsentOpponentWins([...byGroup.values()], winsBefore(absentOpponentWins(state, seats), options));

  return Object.fromEntries(
    [...byGroup].map(([label, entries]) => {
      const table = materializeStandings([...entries.values()], true);
      const groupMatches = playedMatches.filter((match) => match.group === label);
      return [label, withHeadToHead(table, groupMatches)];
    }),
  );
}

/** The accumulator of the unit in whichever group holds it. */
function groupEntryOf(
  byGroup: ReadonlyMap<string, Map<string, StandingAccumulator>>,
  name: string,
): StandingAccumulator | undefined {
  for (const entries of byGroup.values()) {
    const entry = entries.get(name);
    if (entry) return entry;
  }
  return undefined;
}

/** The absent-opponent wins of the rounds the standings read (`countsBefore`). */
function winsBefore(
  wins: ReadonlyMap<string, RoundOutcome[]>,
  options: StandingsOptions | undefined,
): ReadonlyMap<string, RoundOutcome[]> {
  return new Map(
    [...wins].map(([name, outcomes]) => [
      name,
      outcomes.filter((outcome) => countsBefore(outcome.roundIndex, options)),
    ]),
  );
}

/** A unit with no counted match at all takes a win for each match its opponent did not turn up for; with one counted match, those stay void. */
function countAbsentOpponentWins(
  groups: ReadonlyArray<Map<string, StandingAccumulator>>,
  wins: ReadonlyMap<string, RoundOutcome[]>,
): void {
  for (const entries of groups) {
    for (const entry of entries.values()) {
      if (entry.rounds.length === 0 && !entry.missed) entry.rounds.push(...(wins.get(entry.name) ?? []));
    }
  }
}

function computeGroupStageAdvancement(state: TournamentState): {
  advancing: Array<{ name: string; isLucky: false }>;
  luckyNames: null;
  groupStandings: Record<string, TournamentStanding[]>;
  groupExit: GroupExitSelection;
} {
  const groupStandings = computeGroupStandings(state);
  const groupExit = selectGroupExit(state, groupStandings);
  const advancing = groupExit.advancing.map((name) => ({ name, isLucky: false as const }));
  return { advancing, luckyNames: null, groupStandings, groupExit };
}

interface AdvancementResult {
  advancing: Array<{ name: string; isLucky: boolean }>;
  luckyNames: string[] | null;
  qualTable?: TournamentStanding[];
  groupStandings?: Record<string, TournamentStanding[]>;
  /** Set when the groups are left: who went through, for the bracket's seeding. */
  groupExit?: GroupExitSelection;
}

export function roomBasedComputeAdvancement(state: TournamentState, roundIndex: number): AdvancementResult {
  const round = state.rounds[roundIndex];
  if (isLastStandingsRound(state, roundIndex)) {
    const { qualTable, ordered } = orderedQualificationTable(state);
    return {
      advancing: ordered.slice(0, state.cfg.qualAdv).map((entry) => ({ name: entry.name, isLucky: false })),
      luckyNames: null,
      qualTable,
    };
  }

  if (isLastGroupStageRound(state.rounds, roundIndex)) {
    return computeGroupStageAdvancement(state);
  }

  if (usesFairCut(state, roundIndex)) {
    const { advancing, luckyNames } = fairCutAdvancement(state, roundIndex);
    return { advancing, luckyNames };
  }

  // Every round with lucky spots takes the fair cut above: what is left sends on its places through, or everyone.
  const advancing: Array<{ name: string; isLucky: boolean }> = [];
  for (let room = 1; room <= round.rooms.length; room += 1) {
    const names = round.isNoElim
      ? // Nobody is cut, an absentee included: it stays in the draw.
        roomFinishOrder(state, roundIndex, room)
      : orderRoomByScore(scoreRoom(state, roundIndex, room, 0), roundIndex, room, state)
          .slice(0, round.advPerRoom ?? 0)
          .map(({ name }) => name);
    advancing.push(...names.map((name) => ({ name, isLucky: false })));
  }
  return { advancing, luckyNames: [] };
}

/**
 * The real per-unit advancing set for a round that carries a cross-round standings cutoff
 * (the last qual-table/Swiss round, or the last group-stage round) -- these rounds are always
 * flagged `isNoElim: true` structurally (nobody is cut room-by-room), which is a separate
 * concept from "nobody is cut at all": the real cutoff is cross-room, decided by cumulative
 * standings, not by room position. Returns null for every other round (ordinary no-elim,
 * ordinary elimination, Kings Valley, double-elimination, Final), so callers know to keep
 * using their own per-room logic unchanged there.
 */
export function computeStandingsCutoffAdvancing(
  state: TournamentState,
  roundIndex: number,
): Set<string> | null {
  if (!state.rounds[roundIndex]) return null;
  if (!isStandingsCutoffRound(state, roundIndex)) return null;
  return new Set(roomBasedComputeAdvancement(state, roundIndex).advancing.map((entry) => entry.name));
}

interface AdvancementTierMember {
  name: string;
  /** Score relative to the room average in the round just completed (1 = average; `relativeRoomShare`) -- the in-tier order only, never comparable across tiers. Relative, so rooms of different sizes compare. */
  pct: number;
  sourceRoom: number;
}

export interface AdvancementTier {
  /** 0 = room winners (or a carried-over bye), 1 = runners-up, etc. */
  rank: number;
  members: AdvancementTierMember[];
}

/**
 * Groups `names` (an advancing/survivor list, however it was selected -- room
 * cutoffs, lucky losers, or even a global cumulative-standings cutoff like
 * Qualification Table's last round) by each unit's RANK POSITION within
 * whichever room they were actually in during `roundIndex`, using that
 * round's own scores -- independent of how `names` was chosen. This is the
 * diversity/rematch-avoidance signal for reseeding: rank position within
 * your own room is directly trustworthy, `pct` only breaks ties within a
 * rank (see the field comment above).
 */
export function buildAdvancementTiers(
  state: TournamentState,
  roundIndex: number,
  names: string[],
): AdvancementTier[] {
  const round = state.rounds[roundIndex];
  const remaining = new Set(names);
  const byRank = new Map<number, AdvancementTierMember[]>();

  if (round) {
    for (let room = 1; room <= round.rooms.length; room += 1) {
      const scored = orderRoomWithPlaces(scoreRoom(state, roundIndex, room, 0), roundIndex, room, state);
      const roomEntries = scored.map(({ entry }) => entry);
      for (const { entry, place } of scored) {
        const rank = place - 1;
        if (!remaining.has(entry.name)) continue;
        remaining.delete(entry.name);
        const member: AdvancementTierMember = {
          name: entry.name,
          pct: relativeRoomShare(entry, roomEntries),
          sourceRoom: room,
        };
        byRank.set(rank, [...(byRank.get(rank) ?? []), member]);
      }
      // An absentee ranks after every present unit of its room, with no share, so it is never taken for a bye winner.
      for (const [index, name] of absentInRoom(state, roundIndex, room).entries()) {
        if (!remaining.delete(name)) continue;
        const rank = scored.length + index;
        byRank.set(rank, [...(byRank.get(rank) ?? []), { name, pct: 0, sourceRoom: room }]);
      }
    }
  }

  // Units with no room: a bye counts as a win (tier 0, the highest relative score the round allows: a unit that took
  // all its room's points); a late joiner is an unknown, seeded as an average unit (relative score 1).
  const largestRoom = Math.max(1, ...(round?.rooms ?? []));
  const joiners = lateJoinersOf(state, roundIndex).filter((name) => remaining.has(name));
  const joinerSet = new Set(joiners);
  const byeMembers = [...remaining]
    .filter((name) => !joinerSet.has(name))
    .map((name): AdvancementTierMember => ({ name, pct: largestRoom, sourceRoom: 0 }));
  if (byeMembers.length > 0) byRank.set(0, [...(byRank.get(0) ?? []), ...byeMembers]);
  if (joiners.length > 0 && round) {
    const averageRank = Math.floor(Math.max(0, ...round.rooms) / 2);
    const joinerMembers = joiners.map((name): AdvancementTierMember => ({ name, pct: 1, sourceRoom: 0 }));
    byRank.set(averageRank, [...(byRank.get(averageRank) ?? []), ...joinerMembers]);
  }

  return [...byRank.entries()]
    .sort(([first], [second]) => first - second)
    .map(([rank, members]) => ({
      rank,
      members: members
        .slice()
        .sort(
          (first, second) =>
            second.pct - first.pct ||
            first.sourceRoom - second.sourceRoom ||
            first.name.localeCompare(second.name),
        ),
    }));
}

/** The tiers of a draw by the exit order (best first) of a pooling phase: every unit its own tier, the standings decide. */
export function exitOrderTiers(names: readonly string[]): AdvancementTier[] {
  return names.map((name, rank) => ({ rank, members: [{ name, pct: 0, sourceRoom: 0 }] }));
}

interface DoubleEliminationAdvancementResult {
  winners: Array<{ name: string }>;
  losers: Array<{ name: string }>;
  luckyNames: string[];
}

export function doubleEliminationComputeAdvancement(
  state: TournamentState,
  roundIndex: number,
): DoubleEliminationAdvancementResult {
  const round = state.rounds[roundIndex];
  if (usesFairCut(state, roundIndex)) {
    const { advancing, eliminated, luckyNames } = fairCutAdvancement(state, roundIndex);
    return {
      winners: advancing.map(({ name }) => ({ name })),
      losers: eliminated.map((name) => ({ name })),
      luckyNames,
    };
  }
  // Every round with lucky spots takes the fair cut above: what is left sends on its places through.
  const winners: Array<{ name: string }> = [];
  const losers: Array<{ name: string }> = [];
  const advancingFromRoom = round.advPerRoom ?? 0;
  for (let room = 1; room <= round.rooms.length; room += 1) {
    const scored = orderRoomByScore(scoreRoom(state, roundIndex, room, 0), roundIndex, room, state);
    winners.push(...scored.slice(0, advancingFromRoom).map(({ name }) => ({ name })));
    // The absentees drop with the rest: they never take a spot the cut decides.
    losers.push(
      ...[
        ...scored.slice(advancingFromRoom).map(({ name }) => name),
        ...absentInRoom(state, roundIndex, room),
      ].map((name) => ({ name })),
    );
  }
  return { winners, losers, luckyNames: [] };
}

export interface LuckyLoserStanding {
  name: string;
  room: number;
  score: number;
  roomTotal: number;
  /** Score relative to the room average (1 = average). */
  share: number;
  /** The room has a score above 0; an all-zero room's unit has no share to show. */
  hasPoints: boolean;
  leading: boolean;
}

/**
 * The live lucky-loser race of a covered round (`usesFairCut`) with one room size: the units at its chance place,
 * best first, each with its room, score and share, and whether it is among the lucky losers if the round ended now.
 * Read from `fairCutAdvancement`, so it never disagrees with the advance. A room lists its candidate once it is scored;
 * one that scored all zeros shows it after every scored one at its place, with no share.
 * Null for any other round (several sizes show `fairCutRace` instead) and for one with no lucky spot.
 */
export function computeLuckyLoserStandings(
  state: TournamentState,
  roundIndex: number,
): LuckyLoserStanding[] | null {
  if (!usesFairCut(state, roundIndex)) return null;
  const result = fairCutAdvancement(state, roundIndex);
  const [group] = result.groups;
  if (result.groups.length !== 1 || group.maxSpots === 0) return null;
  const leading = new Set(result.luckyNames);
  // A room lists its candidate once every unit has a score (typed zeros count); "still playing" covers the rest.
  return group.candidates
    .filter((unit) => isRoomScored(state, roundIndex, unit.room))
    .map((unit) => {
      const scored = scoreRoom(state, roundIndex, unit.room, 0);
      const entry = scored.find(({ name }) => name === unit.name);
      return {
        name: unit.name,
        room: unit.room,
        score: entry ? comparableScore(entry) : 0,
        roomTotal: comparableRoomTotal(scored),
        share: unit.relative,
        hasPoints: unit.roomScored,
        leading: leading.has(unit.name),
      };
    });
}

/**
 * Kings Valley's per-room promote/stay/demote-or-eliminate split, merged into
 * one flat best-to-worst survivor order. Band counts are computed from each
 * room's REAL occupancy (kingsValleyRoundMoves, kings-valley.ts), not the
 * stored kv* fields planned at generation time -- a removal can shrink a room
 * below its planned size, and the stored counts would then overlap. A room
 * with fewer than 2 real occupants holds: its own single stay band keeps its
 * ladder position, promoting and cutting nobody. The elimination cut always
 * comes from the *effective bottom* -- the last room with a real match, not
 * necessarily the literal last room -- so a lone room below it is unaffected
 * by the cut and simply holds. Room i's next-round population is (room i's
 * own stay band) + (room i's own promote band, only for room 1, which has
 * nowhere to promote to) + (room i-1's demote band, only when room i-1 isn't
 * the effective bottom) + (room i+1's promote band) -- each room's
 * promote/demote band is counted in exactly one of those places, never
 * duplicated or dropped. The effective bottom's own cut band is excluded from
 * the merge entirely (surfaced only via eliminatedNames).
 */
export function kingsValleyComputeAdvancement(
  state: TournamentState,
  roundIndex: number,
): { nextRoomOrder: string[]; eliminatedNames: string[] } {
  const round = state.rounds[roundIndex];
  const roomCount = round.rooms.length;
  const roomNames: string[][] = [];
  for (let room = 1; room <= roomCount; room += 1) {
    roomNames.push(roomFinishOrder(state, roundIndex, room));
  }
  const { bands } = kingsValleyRoundMoves(
    roomNames.map((names) => names.length),
    state.gamemodeConfig.roomSize,
  );

  const promoteBands: string[][] = [];
  const cutBands: string[][] = []; // this room's own demote band, or its eliminate band when bands[index].eliminates
  let eliminatedNames: string[] = [];

  for (const [index, names] of roomNames.entries()) {
    const band = bands[index];
    const cut = names.slice(names.length - band.cut);
    promoteBands.push(names.slice(0, band.promote));
    cutBands.push(cut);
    if (band.eliminates) eliminatedNames = cut;
  }

  const nextRoomOrder: string[] = [];
  for (let room = 1; room <= roomCount; room += 1) {
    const index = room - 1;
    const isTop = room === 1;
    const isBottom = room === roomCount;
    const band = bands[index];
    const names = roomNames[index];
    const stay = names.slice(band.promote, names.length - band.cut);
    const inflowFromAbove = !isTop && !bands[index - 1].eliminates ? cutBands[index - 1] : [];
    nextRoomOrder.push(
      ...(isTop ? promoteBands[index] : inflowFromAbove),
      ...stay,
      ...(isBottom ? [] : promoteBands[index + 1]),
    );
  }

  return { nextRoomOrder, eliminatedNames };
}
