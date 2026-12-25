import { groupExitEntryCount, groupExitShape } from './group-exit';
import { groupSizesOf } from './group-settings';
import { newRound } from './new-round';
import { stageMatchFields } from './match-format';
import { distributeRoomsWithBye } from './room-distribution';
import { roomLetter } from './room-letter';
import type {
  DrawPublicationKey,
  GroupExitMode,
  GroupStageMatch,
  OddCountStrategyKey,
  RoomSize,
  RoundAssignment,
  RoundRobinMode,
  RulesVersion,
  TournamentGroup,
  TournamentRound,
  TournamentState,
} from './types';

export const QUALIFICATION_ROUNDS = 3;

/** The rounds played when there is no pooling phase: two warm-up rounds before the bracket. */
export const WARMUP_ROUNDS = 2;
const MIN_SWISS_ROUNDS = 3;
const MAX_SWISS_ROUNDS = 7;

/** A pooling round (warm-up, qualification table, Swiss or group stage): never an elimination round, Semis or the Final. */
export const isPoolingRound = (round: TournamentRound): boolean =>
  (round.isQual || !!round.isSwiss || round.isNoElim) && !round.isFinal && !round.isSemis;

/** A Swiss whose last round carries the routing of a Qual line (`standingsRoutes`); one generated with no line stores none and has one entry round. */
export const swissRoutesItsStandings = (state: Pick<TournamentState, 'cfg' | 'rounds'>): boolean =>
  state.cfg.poolingPhase === 'swiss' && state.rounds.some((round) => round.isSwiss && round.standingsRoutes);

/** Whether the tournament's pooling phase is a Swiss: it has Swiss rounds, adaptive or fixed (a tournament has one pooling kind). */
export const hasSwissPooling = (state: Pick<TournamentState, 'rounds'>): boolean =>
  state.rounds.some((round) => round.isSwiss);

/** A qualification or Swiss round whose result counts toward the standings (the rule of `computeQualificationStandings`). */
export const isCountedPoolingRound = (round: TournamentRound): boolean =>
  (round.isQual || !!round.isSwiss) && !round.excludeFromStandings;

export interface PoolingConfig {
  n: number;
  qualAdv: number;
  groupSize: number;
  roundRobinMode: RoundRobinMode;
  qualifiersPerGroup: number;
  /** Absent means 'per-group'. With a total mode `qualAdv` is the total entering the bracket. */
  groupExit?: GroupExitMode;
}

export interface PoolingFormatConfig {
  roomSize: RoomSize;
  oddCountStrategy?: OddCountStrategyKey;
  qualRounds: number;
  swissRounds: number;
  nonCountingRounds: number;
  /** Only meaningful for qual-table/Swiss -- see fixed-draws.ts and schedule-generation.ts's buildPoolingPhase. */
  drawPublication?: DrawPublicationKey;
  /** The rules the tournament plays: a published qualification table counts meetings from version 2 (`countsMeetings`). */
  rulesVersion?: RulesVersion;
}

export interface PoolingPhaseResult {
  rounds: TournamentRound[];
  seedTotal: number;
  nextRoundNum: number;
  groups?: TournamentGroup[];
}

export interface CircleMethodSchedule {
  numRounds: number;
  phantomPosition: number | null;
  rounds: Array<Array<[number, number]>>;
}

interface RoundRobinRound {
  matches: GroupStageMatch[];
  byes: string[];
}

export function computeSwissRoundCount(count: number): number {
  const ideal = count > 1 ? Math.ceil(Math.log2(count)) : 1;
  return Math.max(MIN_SWISS_ROUNDS, Math.min(ideal, MAX_SWISS_ROUNDS));
}

function createPoolingRound(
  roundNum: number,
  total: number,
  rooms: number[],
  byeCount: number,
): TournamentRound {
  return newRound({ roundNum, players: total, rooms, byeCount, isNoElim: true, advTotal: total });
}

/** Both Swiss seeders pair units two by two and always give an odd unit a real bye, whatever the odd-count strategy. */
function swissShape(roomSize: RoomSize): RoomSize {
  return { min: roomSize.ideal, max: roomSize.ideal, ideal: roomSize.ideal };
}

/**
 * A pooling round not yet reached, reshaped for `n` units the way generation would shape it. Everything else
 * on the round (its flags, its standings routes) is kept; an advancement total that was the whole pool follows it.
 */
export function refitPoolingRound(
  round: TournamentRound,
  n: number,
  roomSize: RoomSize,
  oddCountStrategy: OddCountStrategyKey | undefined,
): TournamentRound {
  const distribution = round.isSwiss
    ? distributeRoomsWithBye(n, swissShape(roomSize), 'bye')
    : distributeRoomsWithBye(n, roomSize, oddCountStrategy);
  // A Best of N needs as many games as its largest room can use, which a re-fitted room may change.
  const match =
    round.bestOf === undefined ? {} : stageMatchFields(1, round.bestOf, Math.max(1, ...distribution.rooms));
  return {
    ...round,
    ...match,
    players: n,
    rooms: distribution.rooms,
    byeCount: distribution.byeCount,
    advTotal: round.advTotal === round.players ? n : round.advTotal,
  };
}

export function qualificationTablePoolingPhase(
  config: Pick<PoolingConfig, 'n' | 'qualAdv'>,
  format: Pick<PoolingFormatConfig, 'roomSize' | 'oddCountStrategy' | 'qualRounds' | 'nonCountingRounds'>,
): PoolingPhaseResult {
  const rounds = Array.from({ length: format.qualRounds }, (_, index) => {
    const distribution = distributeRoomsWithBye(config.n, format.roomSize, format.oddCountStrategy);
    return {
      ...createPoolingRound(index + 1, config.n, distribution.rooms, distribution.byeCount),
      isQual: true,
      ...(index < format.nonCountingRounds ? { excludeFromStandings: true } : {}),
    };
  });
  return {
    rounds,
    seedTotal: config.qualAdv,
    nextRoundNum: rounds.length + 1,
  };
}

export function swissPoolingPhase(
  config: Pick<PoolingConfig, 'n' | 'qualAdv'>,
  format: Pick<PoolingFormatConfig, 'roomSize' | 'oddCountStrategy' | 'swissRounds' | 'nonCountingRounds'>,
): PoolingPhaseResult {
  // Both Swiss seeders (swissPair, buildFixedSwissSchedule) pair units two
  // by two and always give an odd unit a real bye, whatever the odd-count
  // strategy, so the declared shape is always that of a head-to-head bye.
  const headToHead = swissShape(format.roomSize);
  const rounds = Array.from({ length: format.swissRounds }, (_, index) => {
    const distribution = distributeRoomsWithBye(config.n, headToHead, 'bye');
    return {
      ...createPoolingRound(index + 1, config.n, distribution.rooms, distribution.byeCount),
      isSwiss: true,
      ...(index > 0 ? { pairingTBD: true } : {}),
      ...(index < format.nonCountingRounds ? { excludeFromStandings: true } : {}),
    };
  });
  return {
    rounds,
    seedTotal: config.qualAdv,
    nextRoundNum: rounds.length + 1,
  };
}

export function circleMethodSchedule(groupSize: number): CircleMethodSchedule {
  const isOdd = groupSize % 2 !== 0;
  const positionCount = isOdd ? groupSize + 1 : groupSize;
  const numRounds = positionCount - 1;
  let positions = Array.from({ length: positionCount }, (_, index) => index);
  const rounds: CircleMethodSchedule['rounds'] = [];

  for (let roundIndex = 0; roundIndex < numRounds; roundIndex += 1) {
    const pairs: Array<[number, number]> = [];
    for (let index = 0; index < positionCount / 2; index += 1) {
      pairs.push([positions[index], positions[positionCount - 1 - index]]);
    }
    rounds.push(pairs);
    positions = [positions[0], positions[positionCount - 1], ...positions.slice(1, -1)];
  }

  return {
    numRounds,
    phantomPosition: isOdd ? groupSize : null,
    rounds,
  };
}

function assignGroupMembers(sortedUnits: string[], groupSizes: number[]): TournamentGroup[] {
  const groups = groupSizes.map((_, index) => ({
    label: roomLetter(index + 1),
    members: [] as string[],
  }));
  let direction = 1;
  let groupIndex = 0;
  let unitIndex = 0;

  while (unitIndex < sortedUnits.length) {
    if (groups[groupIndex].members.length < groupSizes[groupIndex]) {
      groups[groupIndex].members.push(sortedUnits[unitIndex]);
      unitIndex += 1;
    }
    groupIndex += direction;
    if (groupIndex >= groups.length) {
      groupIndex = groups.length - 1;
      direction = -1;
    } else if (groupIndex < 0) {
      groupIndex = 0;
      direction = 1;
    }
  }

  return groups;
}

/** How many rounds a group stage plays: the longest group's schedule (a round robin, twice over in a double one). */
export function groupStageRoundCount(groupSizes: readonly number[], roundRobinMode: RoundRobinMode): number {
  const longest = Math.max(0, ...groupSizes.map((size) => circleMethodSchedule(size).numRounds));
  return roundRobinMode === 'double' ? 2 * longest : longest;
}

function buildRoundRobinRounds(groups: TournamentGroup[], roundRobinMode: RoundRobinMode): RoundRobinRound[] {
  const schedules = groups.map((group) => {
    const schedule = circleMethodSchedule(group.members.length);
    const rounds = roundRobinMode === 'double' ? [...schedule.rounds, ...schedule.rounds] : schedule.rounds;
    return { group, phantomPosition: schedule.phantomPosition, rounds };
  });
  const maxRounds = groupStageRoundCount(
    groups.map((group) => group.members.length),
    roundRobinMode,
  );

  return Array.from({ length: maxRounds }, (_, roundIndex) => {
    const matches: GroupStageMatch[] = [];
    const byes: string[] = [];
    for (const schedule of schedules) {
      const pairs = schedule.rounds[roundIndex];
      if (!pairs) {
        byes.push(...schedule.group.members);
        continue;
      }
      for (const [first, second] of pairs) {
        if (first === schedule.phantomPosition) {
          byes.push(schedule.group.members[second]);
        } else if (second === schedule.phantomPosition) {
          byes.push(schedule.group.members[first]);
        } else {
          matches.push({
            group: schedule.group.label,
            pair: [schedule.group.members[first], schedule.group.members[second]],
          });
        }
      }
    }
    return { matches, byes };
  });
}

/** What the group exit is told: the total of a total mode, else the qualifiers per group. */
const exitAmount = (
  config: Pick<PoolingConfig, 'qualifiersPerGroup'> & Partial<Pick<PoolingConfig, 'qualAdv' | 'groupExit'>>,
) =>
  config.groupExit && config.groupExit !== 'per-group' ? (config.qualAdv ?? 0) : config.qualifiersPerGroup;

export function groupStagePoolingPhase(
  config: Pick<PoolingConfig, 'n' | 'groupSize' | 'roundRobinMode' | 'qualifiersPerGroup'> &
    Partial<Pick<PoolingConfig, 'qualAdv' | 'groupExit'>>,
  roster: string[],
): PoolingPhaseResult {
  const groupSizes = groupSizesOf(config.n, config.groupSize);
  const groups = assignGroupMembers(roster, groupSizes);
  const roundRobinRounds = buildRoundRobinRounds(groups, config.roundRobinMode);
  const rounds = roundRobinRounds.map((round, index): TournamentRound => ({
    ...createPoolingRound(
      index + 1,
      config.n,
      round.matches.map(() => 2),
      round.byes.length,
    ),
    roomGroups: round.matches.map((match) => match.group),
    matches: round.matches,
    groupByes: round.byes,
    isGroupStage: true,
  }));

  return {
    rounds,
    seedTotal: groupExitEntryCount(
      groupExitShape(groupSizes, config.groupExit ?? 'per-group', exitAmount(config)),
      groups.length,
    ),
    nextRoundNum: rounds.length + 1,
    groups,
  };
}

export function seedFromGroupStageRound(
  round: Pick<TournamentRound, 'matches' | 'groupByes'>,
): RoundAssignment[] {
  const assignments: RoundAssignment[] = [];
  for (const [index, match] of (round.matches ?? []).entries()) {
    assignments.push(
      { name: match.pair[0], room: index + 1, isLucky: false },
      { name: match.pair[1], room: index + 1, isLucky: false },
    );
  }
  for (const name of round.groupByes ?? []) {
    assignments.push({ name, room: null, isLucky: false });
  }
  return assignments;
}

export function noEliminationWarmupPoolingPhase(
  config: Pick<PoolingConfig, 'n'>,
  format: Pick<PoolingFormatConfig, 'roomSize' | 'oddCountStrategy'>,
): PoolingPhaseResult {
  const rounds = Array.from({ length: WARMUP_ROUNDS }, (_, index) => {
    const distribution = distributeRoomsWithBye(config.n, format.roomSize, format.oddCountStrategy);
    return createPoolingRound(index + 1, config.n, distribution.rooms, distribution.byeCount);
  });
  return { rounds, seedTotal: config.n, nextRoundNum: rounds.length + 1 };
}
