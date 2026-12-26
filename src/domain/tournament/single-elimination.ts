import { unitCount, unitLabelLower } from './formats';
import { newRound } from './new-round';
import { distributeRooms, distributeRoomsWithBye, splitAdvancement } from './room-distribution';
import type { GameFormatKey, OddCountStrategyKey, RoomSize, TournamentRound, TournamentState } from './types';

const TARGET_ROUND_SURVIVAL_RATIO = 0.8;
const MAX_ELIMINATION_ROUNDS = 8;

export interface SingleEliminationConfig {
  roomSize: RoomSize;
  oddCountStrategy?: OddCountStrategyKey;
  semisSize: number;
  finalSize: number;
  /** Organiser-supplied ordered survivor-count targets, replacing the automatic geometric-decay curve entirely when set. Pre-validated by the caller (generation.ts). */
  explicitTargets?: number[];
  /** Organiser-supplied fixed reseed mode per elimination round, index-aligned with explicitTargets. Stamped onto each round's own seedingOverride field (types.ts) -- see transitions.ts/wave-draw.ts for how it's consumed. */
  explicitSeedingOverrides?: Array<'diversity' | 'balance' | 'random' | undefined>;
}

function snapFriendly(count: number, roomSize: RoomSize): number {
  for (let distance = 0; distance <= roomSize.min; distance += 1) {
    for (const direction of [1, -1]) {
      const candidate = count + direction * distance;
      if (candidate < roomSize.min) continue;
      const rooms = Math.ceil(candidate / roomSize.ideal);
      if (rooms >= 1 && Math.floor(candidate / rooms) >= roomSize.min) {
        return candidate;
      }
    }
  }
  return count;
}

/** The full-room count closest to `count`, the larger on a tie. */
const snapFullRooms = (count: number, { ideal }: RoomSize): number => Math.round(count / ideal) * ideal;

export function computeTargets(start: number, end: number, numRounds: number, roomSize: RoomSize): number[] {
  if (numRounds <= 0) return [];
  if (numRounds === 1) return [end];
  if (start <= end) return Array.from({ length: numRounds }, () => end);

  const ratio = Math.pow(end / start, 1 / numRounds);
  const snap = roomSize.fullRooms ? snapFullRooms : snapFriendly;
  const targets: number[] = [];
  let previous = start;
  for (let index = 1; index <= numRounds; index += 1) {
    let target: number;
    if (index === numRounds) {
      target = end;
    } else {
      target = snap(Math.round(start * Math.pow(ratio, index)), roomSize);
      target = Math.min(target, previous);
      target = Math.max(target, end);
    }
    targets.push(target);
    previous = target;
  }
  return targets;
}

export function computeEliminationRoundCount(total: number, floor: number, roomSize: RoomSize): number {
  if (total <= floor) return 0;
  const ideal = Math.log(floor / total) / Math.log(TARGET_ROUND_SURVIVAL_RATIO);
  let rounds = Math.min(Math.ceil(ideal), MAX_ELIMINATION_ROUNDS);
  if (roomSize.ideal === 2) {
    const halvingRounds = Math.ceil(Math.log(total / floor) / Math.log(2));
    rounds = Math.min(rounds, halvingRounds);
  }
  return rounds;
}

/** Of a curve that never rises, the targets that cut below the one before them. */
const cuttingTargets = (total: number, targets: number[]): number[] =>
  targets.filter((target, index) => target < (targets[index - 1] ?? total));

/**
 * Targets that cut in every round: the curve of `requestedRounds` rounds, or of fewer until it does. With full rooms
 * the curve of `requestedRounds` rounds stays, and each count that cuts nothing is left out.
 */
export function computeCleanTargets(
  total: number,
  floor: number,
  requestedRounds: number,
  roomSize: RoomSize,
): number[] {
  let rounds = Math.max(1, requestedRounds);
  if (roomSize.fullRooms) return cuttingTargets(total, computeTargets(total, floor, rounds, roomSize));
  while (rounds > 1) {
    const candidate = computeTargets(total, floor, rounds, roomSize);
    let previous = total;
    if (
      candidate.every((target) => {
        const decreasing = target < previous;
        previous = target;
        return decreasing;
      })
    ) {
      return candidate;
    }
    rounds -= 1;
  }
  return computeTargets(total, floor, 1, roomSize);
}

/** One plain-cut elimination round: `players` enter, `target` survive. */
export function eliminationRound(
  players: number,
  target: number,
  roundNum: number,
  config: SingleEliminationConfig,
  seedingOverride?: TournamentRound['seedingOverride'],
): TournamentRound {
  const distribution = distributeRoomsWithBye(players, config.roomSize, config.oddCountStrategy);
  const split = splitAdvancement(target, distribution.byeCount, distribution.rooms.length);
  return newRound({
    roundNum,
    players,
    rooms: distribution.rooms,
    byeCount: distribution.byeCount,
    advPerRoom: split.advPerRoom,
    advTotal: target,
    luckyCount: split.luckyCount,
    ...(seedingOverride ? { seedingOverride } : {}),
  });
}

/** Two rooms of the ideal size, or everyone who enters the bracket when that is fewer. */
export function defaultSemisSize(roomSize: RoomSize, bracketEntryCount: number): number {
  return Math.min(2 * roomSize.ideal, bracketEntryCount);
}

/** The units in the Semis: the last survivor count of the list, else the typed Semis size, else the default. */
export function semisSizeOf({
  targets,
  typed,
  roomSize,
  bracketEntryCount,
}: {
  targets: number[] | undefined;
  typed: number | null;
  roomSize: RoomSize;
  bracketEntryCount: number;
}): number {
  return targets?.at(-1) ?? typed ?? defaultSemisSize(roomSize, bracketEntryCount);
}

/** The Semis size the organiser typed in Setup, or null. */
export function typedSemisSize({ settings }: Pick<TournamentState, 'settings'>): number | null {
  return Number.parseInt(settings?.semisOverride ?? '', 10) || null;
}

const leavesNobodyAlone = (count: number, roomSize: RoomSize) =>
  !distributeRooms(count, roomSize).includes(1);

/** The smallest Semis that works: more units than the Final, and no unit alone in a room. */
export function smallestSemisSize(finalSize: number, roomSize: RoomSize): number {
  let size = finalSize + 1;
  while (!leavesNobodyAlone(size, roomSize)) size += 1;
  return size;
}

/** Why a Semis of this size can't be played before a Final of `finalSize`, or null when it can. */
export function semisSizeRefusal(
  semisSize: number,
  finalSize: number,
  roomSize: RoomSize,
  gameFormat: GameFormatKey | undefined,
): string | null {
  if (semisSize <= finalSize) {
    return `The Semis (${unitCount(semisSize, gameFormat)}) must be larger than the Final (${unitCount(finalSize, gameFormat)}): at least ${smallestSemisSize(finalSize, roomSize)}.`;
  }
  if (!leavesNobodyAlone(semisSize, roomSize)) {
    return `A Semis of ${unitCount(semisSize, gameFormat)} would leave a ${unitLabelLower(gameFormat)} alone in a room.`;
  }
  return null;
}

/**
 * The Semis of a bracket that `seedTotal` units enter: the planned size, or everyone when fewer than that enter (a
 * lowered "Advance to bracket", withdrawals). Too few to cut before the Final keeps the plan, and Next Round fits it.
 */
function semisSizeFor(seedTotal: number, { semisSize, finalSize }: SingleEliminationConfig): number {
  return seedTotal > finalSize ? Math.min(semisSize, seedTotal) : semisSize;
}

function automaticTargets(seedTotal: number, config: SingleEliminationConfig): number[] {
  if (seedTotal <= config.semisSize) return [];
  return computeCleanTargets(
    seedTotal,
    config.semisSize,
    computeEliminationRoundCount(seedTotal, config.semisSize, config.roomSize),
    config.roomSize,
  );
}

export function singleEliminationBracketPhase(
  seedTotal: number,
  startRoundNum: number,
  config: SingleEliminationConfig,
): TournamentRound[] {
  const targets = config.explicitTargets ?? automaticTargets(seedTotal, config);
  const semisSize = config.explicitTargets ? config.semisSize : semisSizeFor(seedTotal, config);
  const rounds: TournamentRound[] = targets.map((target, index) =>
    eliminationRound(
      index === 0 ? seedTotal : targets[index - 1],
      target,
      startRoundNum + index,
      config,
      config.explicitSeedingOverrides?.[index],
    ),
  );

  const semisRoundNum = startRoundNum + targets.length;
  rounds.push(
    { ...eliminationRound(semisSize, config.finalSize, semisRoundNum, config), isSemis: true },
    newRound({
      roundNum: semisRoundNum + 1,
      players: config.finalSize,
      rooms: [config.finalSize],
      isFinal: true,
      advPerRoom: 1,
      advTotal: 1,
    }),
  );

  return rounds;
}
