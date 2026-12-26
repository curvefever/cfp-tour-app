import { getGameFormat, isOneScorePerTeam } from './formats';
import { roomMatch } from './match-format';
import { buildTeamMap } from './roster';
import { roundsInPlay } from './round-columns';
import { absentInRoom } from './absences';
import { keepsVacatedSlotScores, scoresWalkoverWithoutScore } from './rule-versions';
import type { ScoringSystemKey, TeamScoringRuleKey, TournamentRound, TournamentState } from './types';

export function scoreOrDefault(
  raw: string | number | null | undefined,
  fallback: number | null,
): number | null {
  return raw !== null && raw !== undefined && raw !== '' ? Number.parseInt(String(raw), 10) : fallback;
}

function computeTeamScore(individualScores: number[], rule: TeamScoringRuleKey, designatedIndex = 0): number {
  return rule === 'designated-player'
    ? individualScores[designatedIndex] || 0
    : individualScores.reduce((total, score) => total + score, 0);
}

export function getDefenderIndex(
  state: Pick<TournamentState, 'defenderChanges'>,
  teamId: string | undefined,
  roundIndex: number,
): number {
  const changes = teamId ? (state.defenderChanges[teamId] ?? []) : [];
  let bestIndex = 0;
  let bestRound = -1;
  for (const change of changes) {
    if (change.round <= roundIndex && change.round > bestRound) {
      bestRound = change.round;
      bestIndex = change.memberIdx;
    }
  }
  return bestIndex;
}

/**
 * The member slots of a team that take a score: the defender alone in Save your Buddy (the team's score is only ever
 * the defender's), every slot of the team otherwise. The one place that tells the two apart for entering, completing
 * and asking about absences; `roundIndex` is the round the team plays (the Final's index in the Final).
 */
export function scoredMemberSlots(
  state: Pick<TournamentState, 'defenderChanges' | 'gamemodeConfig'>,
  teamKey: string | undefined,
  roundIndex: number,
  teamSize: number,
): number[] {
  if (state.gamemodeConfig.teamScoringRule === 'designated-player') {
    return [getDefenderIndex(state, teamKey, roundIndex)];
  }
  return Array.from({ length: teamSize }, (_, slot) => slot);
}

/** Per-member score keys a unit has: the team size, or `undefined` when a unit takes one score (individual format, One score per team). */
export function scoredTeamSize(
  state: Pick<TournamentState, 'gameFormat' | 'gamemodeConfig'>,
): number | undefined {
  if (isOneScorePerTeam(state)) return undefined;
  return getGameFormat(state.gameFormat)?.teamSize;
}

/**
 * The key a score is stored under: `r{round}-rm{room}-p{position}`, then `-g{game}` in a round of several games
 * (`game` null: no game part), then `-m{member}` for one member of a team. Absence answers are keyed the same way.
 */
export function scoreKey(
  roundIndex: number,
  room: number,
  position: number,
  game: number | null = null,
  memberIndex: number | null = null,
): string {
  return (
    `${roomKeyPrefix(roundIndex, room)}p${position}` +
    (game === null ? '' : `-g${game}`) +
    (memberIndex === null ? '' : `-m${memberIndex}`)
  );
}

/** What every key of a round starts with: its scores, tie decisions and absence answers. */
export function roundKeyPrefix(roundIndex: number): string {
  return `r${roundIndex}-`;
}

/** What every key of one room of a round starts with. */
export function roomKeyPrefix(roundIndex: number, room: number): string {
  return `${roundKeyPrefix(roundIndex)}rm${room}-`;
}

/** What every key of one seat starts with (its games and members); the seat's own key is `scoreKey` without them. */
export function seatKeyPrefix(roundIndex: number, room: number, position: number): string {
  return `${scoreKey(roundIndex, room, position)}-`;
}

/** The parts of a score key; `game` and `memberIndex` are null when the key has no such part. */
export interface ParsedScoreKey {
  roundIndex: number;
  room: number;
  position: number;
  game: number | null;
  memberIndex: number | null;
}

const SCORE_KEY_PATTERN = /^r(\d+)-rm(\d+)-p(\d+)(?:-g(\d+))?(?:-m(\d+))?$/;

/** Reads a score key back into its parts; null for any other key (a tie key, a Final's key). */
export function parseScoreKey(key: string): ParsedScoreKey | null {
  const match = SCORE_KEY_PATTERN.exec(key);
  if (!match) return null;
  return {
    roundIndex: Number(match[1]),
    room: Number(match[2]),
    position: Number(match[3]),
    game: match[4] === undefined ? null : Number(match[4]),
    memberIndex: match[5] === undefined ? null : Number(match[5]),
  };
}

/** One game of one unit, read from the room's score keys (the members' scores combined by the team scoring rule). */
export function getUnitScoreForGame(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  game: number | null,
  fallback: number | null,
): number | null {
  const teamSize = scoredTeamSize(state);
  if (!teamSize) {
    return scoreOrDefault(state.scores[scoreKey(roundIndex, room, position, game)], fallback);
  }

  const roomAssignments = (state.assignments[roundIndex] ?? []).filter(
    (assignment) => assignment.room === room,
  );
  const seated = roomAssignments[position];
  const team = seated ? buildTeamMap(state)[seated.name] : undefined;
  // A team that has left the roster (removed or swapped out) is in no list any more, but its past rooms still hold
  // the scores it played: read its slots from the stored keys.
  const withdrawn = seated !== undefined && team === undefined;
  const slots = scoredMemberSlots(state, seated?.name, roundIndex, teamSize);
  const values: number[] = [];
  let anyMissing = false;
  for (let memberIndex = 0; memberIndex < teamSize; memberIndex += 1) {
    // A slot that takes no score (a teammate of the defender in Save your Buddy) reads 0 and is never missing.
    if (!slots.includes(memberIndex)) {
      values.push(0);
      continue;
    }
    // A slot vacated after it played keeps its stored scores (`vacantSlotVersion`), as a team that left the roster does.
    if (withdrawn || (keepsVacatedSlotScores(state) && !team?.members?.[memberIndex])) {
      values.push(
        scoreOrDefault(state.scores[scoreKey(roundIndex, room, position, game, memberIndex)], null) ?? 0,
      );
      continue;
    }
    if (!team?.members?.[memberIndex]) {
      values.push(0);
      continue;
    }
    let value = scoreOrDefault(state.scores[scoreKey(roundIndex, room, position, game, memberIndex)], null);
    if (value === null) {
      anyMissing = true;
      value = 0;
    }
    values.push(value);
  }
  if (anyMissing && fallback === null) return null;
  const rule = state.gamemodeConfig.teamScoringRule ?? 'sum-members';
  return computeTeamScore(values, rule, getDefenderIndex(state, seated?.name, roundIndex));
}

/** The rooms (1-based) of a round that have units, in order. */
export function occupiedRooms(state: Pick<TournamentState, 'assignments'>, roundIndex: number): number[] {
  const assignments = state.assignments[roundIndex] ?? [];
  return [...new Set(assignments.flatMap((entry) => (entry.room === null ? [] : [entry.room])))].sort(
    (first, second) => first - second,
  );
}

/**
 * A room of two or more units where all but one are answered absent in every game (`absenceVersion` 6): the unit that
 * is present has the walkover, so the room needs no score of it.
 */
function isUnplayedWalkover(state: TournamentState, roundIndex: number, room: number): boolean {
  if (!scoresWalkoverWithoutScore(state)) return false;
  const seated = (state.assignments[roundIndex] ?? []).filter((entry) => entry.room === room).length;
  return seated >= 2 && seated - absentInRoom(state, roundIndex, room).length === 1;
}

/** Whether every unit of the room has a score (every game, in a round of several games; a Best-of room: decided, or every game used), or the room is a walkover. */
export function isRoomScored(state: TournamentState, roundIndex: number, room: number): boolean {
  if (isUnplayedWalkover(state, roundIndex, room)) return true;
  const match = roomMatch(state, roundIndex, room);
  if (match) return match.complete;
  return (state.assignments[roundIndex] ?? [])
    .filter((entry) => entry.room === room)
    .every((_, position) => getUnitScore(state, roundIndex, room, position, null) !== null);
}

export function getUnitScore(
  state: TournamentState,
  roundIndex: number,
  room: number,
  position: number,
  fallback: number | null,
): number | null {
  const round = state.rounds[roundIndex];
  const games = round?.numGames && round.numGames > 1 ? round.numGames : 1;
  if (games === 1) {
    return getUnitScoreForGame(state, roundIndex, room, position, null, fallback);
  }
  let total = 0;
  let anyMissing = false;
  for (let game = 1; game <= games; game += 1) {
    let value = getUnitScoreForGame(state, roundIndex, room, position, game, null);
    if (value === null) {
      anyMissing = true;
      value = 0;
    }
    total += value;
  }
  return anyMissing && fallback === null ? null : total;
}

/** The Final's score key for one game of a unit (a player, a team id, or an anonymous alias), and for one member of a team. */
export function finalScoreKey(game: number, key: string, memberIndex?: number): string {
  return `game${game}-${key}` + (memberIndex === undefined ? '' : `-m${memberIndex}`);
}

export function getFinalUnitScore(
  state: TournamentState,
  key: string,
  game: number,
  fallback: number | null,
): number | null {
  const teamSize = scoredTeamSize(state);
  if (!teamSize) {
    return scoreOrDefault(state.finalScores[finalScoreKey(game, key)], fallback);
  }
  const team = buildTeamMap(state)[key];
  const finalRoundIndex = state.rounds.findIndex((round) => round.isFinal);
  const slots = scoredMemberSlots(state, key, finalRoundIndex, teamSize);
  const values: number[] = [];
  let anyMissing = false;
  for (let memberIndex = 0; memberIndex < teamSize; memberIndex += 1) {
    if (!slots.includes(memberIndex)) {
      values.push(0);
      continue;
    }
    // A team that has left the roster keeps the scores it played: read its slots from the stored keys. So does a slot
    // vacated after it played (`vacantSlotVersion`); earlier a vacant slot read 0.
    if (team && !team.members?.[memberIndex] && !keepsVacatedSlotScores(state)) {
      values.push(0);
      continue;
    }
    if (!team || !team.members?.[memberIndex]) {
      values.push(scoreOrDefault(state.finalScores[finalScoreKey(game, key, memberIndex)], null) ?? 0);
      continue;
    }
    const value = scoreOrDefault(state.finalScores[finalScoreKey(game, key, memberIndex)], null);
    values.push(value ?? 0);
    if (value === null) anyMissing = true;
  }
  if (anyMissing && fallback === null) return null;
  const rule = state.gamemodeConfig.teamScoringRule ?? 'sum-members';
  return computeTeamScore(values, rule, getDefenderIndex(state, key, finalRoundIndex));
}

export function scoreKeysForPosition(options: {
  roundIndex: number;
  room: number;
  position: number;
  numGames?: number;
  teamSize?: number;
}): string[] {
  const { roundIndex, room, position, numGames = 1, teamSize } = options;
  const keys: string[] = [];
  for (let game = 1; game <= numGames; game += 1) {
    const gamePart = numGames > 1 ? game : null;
    if (teamSize) {
      for (let member = 0; member < teamSize; member += 1) {
        keys.push(scoreKey(roundIndex, room, position, gamePart, member));
      }
    } else {
      keys.push(scoreKey(roundIndex, room, position, gamePart));
    }
  }
  return keys;
}

/**
 * Standard points for one counted round: 1st place earns the tournament's largest room size, minus one per
 * place (floored at 0). The same place earns the same points whatever the size of the room it was played in.
 */
export function standardPoints(place: number, maxRoomSize: number): number {
  return Math.max(0, maxRoomSize + 1 - place);
}

/** Standard tables for the largest rooms; smaller formats keep maxRoomSize…1. */
const LARGE_ROOM_STANDARD_TABLES: Record<number, readonly number[]> = {
  10: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  9: [10, 8, 7, 6, 5, 4, 3, 2, 1],
  8: [10, 8, 6, 5, 4, 3, 2, 1],
};

/** The Standard table of a format whose largest room is `maxRoomSize`, 1st first. */
export function standardPointsTable(maxRoomSize: number): number[] {
  return [
    ...(LARGE_ROOM_STANDARD_TABLES[maxRoomSize] ??
      Array.from({ length: maxRoomSize }, (_, index) => standardPoints(index + 1, maxRoomSize))),
  ];
}

/**
 * The points of each place in a room of `roomSize` units, 1st first, from a table for rooms of `maxRoomSize`.
 * The largest room reads the table as it is. Another size reads it at its share of opponents beaten (a smaller room,
 * and with `scaleLargerRooms` a larger one too; without it a larger room gets the table as it is): place p
 * sits at position 1 + (maxRoomSize − 1)(p − 1)/(roomSize − 1), interpolated linearly and rounded to the
 * nearest half point (half up), so 1st and last always earn the table's first and last entries. Integer
 * arithmetic keeps the rounding exact. A lone unit earns the first entry.
 */
export function scaledRoomPoints(
  table: readonly number[],
  maxRoomSize: number,
  roomSize: number,
  scaleLargerRooms = false,
): number[] {
  const used = table.slice(0, maxRoomSize);
  if (roomSize === maxRoomSize || (roomSize > maxRoomSize && !scaleLargerRooms)) return used;
  if (roomSize < 2) return used.slice(0, Math.max(roomSize, 0));
  const gaps = roomSize - 1;
  return Array.from({ length: roomSize }, (_, index) => {
    const steps = (maxRoomSize - 1) * index;
    const lower = Math.floor(steps / gaps);
    const rest = steps - lower * gaps;
    const from = used[lower] ?? 0;
    const scaledByGaps = from * gaps + ((used[lower + 1] ?? 0) - from) * rest;
    return Math.floor((4 * scaledByGaps + gaps) / (2 * gaps)) / 2;
  });
}

/** Organiser-supplied rank->points table lookup (1-indexed rank, highest rank first). A rank beyond the table's own length (shouldn't happen given generation.ts's validation) falls back to 0. */
export function positionalPoints(rank: number, table: readonly number[]): number {
  return table[rank - 1] ?? 0;
}

/** How Setup names each scoring system (players only ever see "Points"); a new tournament scores with the scaled rule. */
export const SCORING_SYSTEM_OPTION_LABELS: Record<ScoringSystemKey, string> = {
  fairpoints:
    'Standard points (FFA: 10, 8, 6, 5, 4, 3, 2, 1; other formats: 1st = largest room size, −1 per place; smaller rooms scaled)',
  'positional-points': 'Custom points table',
  'match-results': 'Match results (win, tie win, tie loss, loss)',
};

/** What the Admin recap calls Standard points in a tournament generated before `pointsVersion` existed. */
const EARLIER_STANDARD_POINTS_LABEL = 'Standard points (1st = largest room size, −1 per place)';

/** The recap's name for a tournament's scoring system: the earlier Standard label when the tournament does not scale points (`usesScaledPoints`). */
export function scoringSystemLabel(system: ScoringSystemKey, scaledPoints: boolean): string {
  return system === 'fairpoints' && !scaledPoints
    ? EARLIER_STANDARD_POINTS_LABEL
    : SCORING_SYSTEM_OPTION_LABELS[system];
}

/** Points as shown: whole numbers stay whole, a shared place's fractional average shows one decimal ("6.5", "6.3" for 6.333…). */
export function formatStandingValue(value: number): string {
  return String(Math.round(value * 10) / 10);
}

/** What ranks a unit in a room: its score, then its tiebreak (on a Best-of round the score is the wins and the tiebreak the total score). */
export interface RankScore {
  score: number;
  tiebreak?: number;
}

/** What a unit scored, for comparing units of different rooms: on a Best-of round the total of the counted games (its `score` is the wins), elsewhere the score. */
export function comparableScore(result: RankScore): number {
  return result.tiebreak ?? result.score;
}

/** The sum of `comparableScore` over a room; an all-zero room is not a contest. */
export function comparableRoomTotal(room: readonly RankScore[]): number {
  return room.reduce((total, result) => total + comparableScore(result), 0);
}

/** Orders best first: by score, then by tiebreak. */
export function compareRankScores(first: RankScore, second: RankScore): number {
  return second.score - first.score || (second.tiebreak ?? 0) - (first.tiebreak ?? 0);
}

/** The tie-resolution key of the units of a room that share a result; `-t{total}` is there only when a tiebreak is. */
export function roomTieKey(roundIndex: number, room: number, result: RankScore): string {
  return (
    `${roomKeyPrefix(roundIndex, room)}s${result.score}` +
    (result.tiebreak === undefined ? '' : `-t${result.tiebreak}`)
  );
}

export function groupByScore<T extends RankScore>(scoredDescending: T[]): T[][] {
  const clusters: T[][] = [];
  let index = 0;
  while (index < scoredDescending.length) {
    let end = index;
    while (
      end + 1 < scoredDescending.length &&
      compareRankScores(scoredDescending[end + 1], scoredDescending[index]) === 0
    ) {
      end += 1;
    }
    clusters.push(scoredDescending.slice(index, end + 1));
    index = end + 1;
  }
  return clusters;
}

/** Stored in a tie's list between the ranked picks and the units that share the next place ("#" can't occur in a unit name). */
export const SHARED_TIE_MARK = '#shared';

/** Stored after a decision, before the units that were tied when it was made. */
export const TIED_UNITS_MARK = '#tied';

/** A tie's decision: the units picked to rank next, in order, and the units that share the next place (empty unless shared). */
export interface TieDecision {
  ranked: string[];
  shared: string[];
  /** The units tied when the decision was made; absent on a decision stored without that record. */
  tied?: string[];
}

/** A tie's decision as stored, whether or not it still holds: every reader that has the tie uses `heldTieDecision`. */
export function readTieResolution(state: Pick<TournamentState, 'tieResolutions'>, key: string): TieDecision {
  const value = state.tieResolutions[key];
  if (!value) return { ranked: [], shared: [] };
  const list = Array.isArray(value) ? value : [value];
  const tiedAt = list.indexOf(TIED_UNITS_MARK);
  const decided = tiedAt < 0 ? list : list.slice(0, tiedAt);
  const record = tiedAt < 0 ? {} : { tied: list.slice(tiedAt + 1) };
  const markAt = decided.indexOf(SHARED_TIE_MARK);
  if (markAt < 0) return { ranked: decided, shared: [], ...record };
  return { ranked: decided.slice(0, markAt), shared: decided.slice(markAt + 1), ...record };
}

/** A decision on a tie as it is stored: the ranked picks, the sharing units behind their mark, then the units tied now. */
export function tieDecisionList({ ranked, shared }: TieDecision, tie: TiedUnits): string[] {
  const sharing = shared.length > 0 ? [SHARED_TIE_MARK, ...shared] : [];
  return [...ranked, ...sharing, TIED_UNITS_MARK, ...tie.players.map((player) => player.name)];
}

/** What a stored tie decision is checked against: the units that are tied now. */
export interface TiedUnits {
  players: ReadonlyArray<{ name: string }>;
}

/** Whether the recorded names are exactly the tied units. */
function coversCluster(recorded: string[], cluster: TiedUnits): boolean {
  const names = new Set(recorded);
  return names.size === cluster.players.length && cluster.players.every((player) => names.has(player.name));
}

/**
 * Whether a stored decision still holds: the units tied now are exactly those tied when it was made, and a shared place
 * covers all of them. A decision stored without that record holds while every unit it names is still tied.
 */
export function decisionHolds(
  state: Pick<TournamentState, 'tieResolutions'>,
  key: string,
  cluster: TiedUnits | undefined,
): boolean {
  if (!cluster) return false;
  const { ranked, shared, tied } = readTieResolution(state, key);
  if (tied && !coversCluster(tied, cluster)) return false;
  const named = [...ranked, ...shared];
  const inCluster = named.every((name) => cluster.players.some((player) => player.name === name));
  return inCluster && (shared.length === 0 || coversCluster(named, cluster));
}

/**
 * The one reader of a tie's decision: the stored one while it holds for the units tied now, else no decision. The
 * standings can change under a stored decision (another tie decided, a score edit, a removal); it stays stored and
 * counts again if the tie returns to units it holds for.
 */
export function heldTieDecision(
  state: Pick<TournamentState, 'tieResolutions'>,
  key: string,
  tie: TiedUnits,
): TieDecision {
  return decisionHolds(state, key, tie) ? readTieResolution(state, key) : { ranked: [], shared: [] };
}

/** A decision's picks, with the last unit where only it is left: a tie of two decided by one pick or by both reads the same. */
export function decidedOrder({ ranked, shared }: TieDecision, { players }: TiedUnits): string[] {
  const left = players.map(({ name }) => name).filter((name) => !ranked.includes(name));
  return shared.length === 0 && left.length === 1 ? [...ranked, ...left] : ranked;
}

/** Whether two decisions of one tie give the same order and the same shared place. */
export function sameTieDecision(tie: TiedUnits, first: TieDecision, second: TieDecision): boolean {
  const [one, other] = [first, second].map((decision) => decidedOrder(decision, tie));
  return (
    one.length === other.length &&
    one.every((name, index) => name === other[index]) &&
    first.shared.length === second.shared.length &&
    first.shared.every((name) => second.shared.includes(name))
  );
}

/** A run of tied units with the organiser's picks first, in the order they were made, then the others as they were. */
export function withPicksFirst<T extends { name: string }>(
  run: readonly T[],
  picked: readonly string[],
): T[] {
  const inRun = new Map(run.map((unit) => [unit.name, unit]));
  const picks = picked.flatMap((name) => inRun.get(name) ?? []);
  return [...picks, ...run.filter((unit) => !picks.includes(unit))];
}

/** One unit of a room with the place it holds; `sharedBy` is 1 when alone, else how many units share `place`. */
export interface RoomPlace<T> {
  entry: T;
  place: number;
  sharedBy: number;
}

/** A room's units best first, each with its place: ranked picks first, then the units sharing the next place, then the rest of a tie in their order. */
export function orderRoomWithPlaces<T extends RankScore & { name: string }>(
  scored: T[],
  roundIndex: number,
  room: number,
  state: Pick<TournamentState, 'tieResolutions'>,
): Array<RoomPlace<T>> {
  const sorted = [...scored].sort(compareRankScores);
  const placed: Array<RoomPlace<T>> = [];
  for (const cluster of groupByScore(sorted)) {
    if (cluster.length < 2) {
      placed.push({ entry: cluster[0], place: placed.length + 1, sharedBy: 1 });
      continue;
    }
    const key = roomTieKey(roundIndex, room, cluster[0]);
    const { ranked: rankedNames, shared } = heldTieDecision(state, key, { players: cluster });
    const byName = new Map(cluster.map((entry) => [entry.name, entry]));
    const sharedNames = shared.filter((name) => !rankedNames.includes(name));
    const sharingNames = sharedNames.length >= 2 ? sharedNames : [];
    const taken = new Set([...rankedNames, ...sharingNames]);
    const remaining = cluster.map((entry) => entry.name).filter((name) => !taken.has(name));
    for (const name of rankedNames) {
      placed.push({ entry: byName.get(name) as T, place: placed.length + 1, sharedBy: 1 });
    }
    const sharedPlace = placed.length + 1;
    for (const name of sharingNames) {
      placed.push({ entry: byName.get(name) as T, place: sharedPlace, sharedBy: sharingNames.length });
    }
    for (const name of remaining) {
      placed.push({ entry: byName.get(name) as T, place: placed.length + 1, sharedBy: 1 });
    }
  }
  return placed;
}

export function orderRoomByScore<T extends RankScore & { name: string }>(
  scored: T[],
  roundIndex: number,
  room: number,
  state: Pick<TournamentState, 'tieResolutions'>,
): T[] {
  return orderRoomWithPlaces(scored, roundIndex, room, state).map((item) => item.entry);
}

/** The Final scores under `finalScores` (game{n}-{name} keys, no round index); every other round under `scores` (r{roundIndex}-... keys). */
export function roundHasAnyScore(
  state: Pick<TournamentState, 'scores' | 'finalScores'>,
  roundIndex: number,
  round: TournamentRound,
): boolean {
  if (round.isFinal) {
    return Object.values(state.finalScores).some((value) => value !== null && value !== '');
  }
  const prefix = roundKeyPrefix(roundIndex);
  return Object.entries(state.scores).some(([key, value]) => key.startsWith(prefix) && value !== null);
}

/** A room of the rounds in play with no score entered yet. */
export interface UnscoredRoom {
  roundIndex: number;
  room: number;
}

/**
 * The rooms of the rounds in play that hold two or more units and have no score entered at all (any game of
 * any unit counts as a score). A room of one unit routes uncontested and never counts; the Final ends with
 * Finish, not Next Round, so it is left out.
 */
export function unscoredRooms(state: TournamentState): UnscoredRoom[] {
  const unscored: UnscoredRoom[] = [];
  for (const roundIndex of roundsInPlay(state)) {
    if (state.rounds[roundIndex]?.isFinal) continue;
    const sizes = new Map<number, number>();
    for (const entry of state.assignments[roundIndex] ?? []) {
      if (entry.room !== null) sizes.set(entry.room, (sizes.get(entry.room) ?? 0) + 1);
    }
    for (const [room, size] of [...sizes].sort((first, second) => first[0] - second[0])) {
      const prefix = roomKeyPrefix(roundIndex, room);
      const scored = Object.entries(state.scores).some(
        ([key, value]) => key.startsWith(prefix) && value !== null,
      );
      if (size >= 2 && !scored) unscored.push({ roundIndex, room });
    }
  }
  return unscored;
}
