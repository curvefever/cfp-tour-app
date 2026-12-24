import {
  findNextPosition,
  nextWinnersPosition,
  toRoundIndex,
  type RaceDoubleEliminationConfig,
} from './double-elimination';
import {
  MAX_WB_ROUNDS_BEFORE_LB,
  planSharedFinalInFullRooms,
  type SharedBracketPlan,
  type SharedLosersRound,
  type SharedWinnersRound,
} from './double-elimination-full-rooms';
import { newRound } from './new-round';
import { distributeRoomsWithBye, isSeatable, splitAdvancement } from './room-distribution';
import { withoutFullRooms } from './room-size-policy';
import { computeCleanTargets, computeEliminationRoundCount, computeTargets } from './single-elimination';
import type { RoomSize, TournamentRound } from './types';

/**
 * Double elimination, the shared-Final variant: rooms of several units, the winners and the losers bracket feeding one
 * Final (`sharedFinalDoubleEliminationBracketPhase`), with the planning that keeps every round one the rooms can seat.
 */

export interface SharedFinalDoubleEliminationConfig extends RaceDoubleEliminationConfig {
  finalSize: number;
  lbQualifiers: number;
  /** Organiser-supplied ordered WB survivor-count targets, replacing the automatic geometric-decay curve entirely when set. Pre-validated by the caller (generation.ts). */
  explicitTargets?: number[];
  /** Organiser-supplied fixed reseed mode per WB round, index-aligned with explicitTargets -- only ever applied to a WB round's own continuation into the next WB round (double-elimination-advance.ts), never an LB-bound drop. */
  explicitSeedingOverrides?: Array<'diversity' | 'balance' | 'random' | undefined>;
  /** The tournament plans full rooms where its room size asks for them (rules version 3) and no targets are typed. */
  fullRoomsPlan?: boolean;
}

/**
 * The genuine cut a losers-bracket round is forced to make once
 * MAX_WB_ROUNDS_BEFORE_LB is reached and computeTargets' own room-size-aware
 * search (snapFriendly) found nothing to cut -- relaxing roomSize.min to 1
 * for just this one computeTargets call lets the same geometric-decay curve
 * propose a real intermediate value instead of either no cut at all (the
 * bug) or collapsing straight to lbQualifiers in one shot (what reusing
 * computeCleanTargets' own single-round fallback would do here -- too
 * aggressive for an early forced round).
 */
function forcedLosersSurvivorTarget(
  players: number,
  lbQualifiers: number,
  roundsLeft: number,
  roomSize: RoomSize,
): number {
  if (players <= lbQualifiers) return players;
  const relaxed = computeTargets(players, lbQualifiers, roundsLeft, { ...roomSize, min: 1 });
  return Math.min(Math.max(relaxed[0], lbQualifiers), players - 1);
}

function buildSharedWinnersRound(
  players: number,
  target: number,
  config: SharedFinalDoubleEliminationConfig,
): SharedWinnersRound {
  const distribution = distributeRoomsWithBye(players, config.roomSize, config.oddCountStrategy);
  return {
    ...distribution,
    players,
    advTotal: target,
    ...splitAdvancement(target, distribution.byeCount, distribution.rooms.length),
    dropCount: players - target,
  };
}

/** The candidate nearest `original`; on a tie the higher one (the smaller cut, more units survive). */
function nearestCandidate(original: number, candidates: number[]): number | undefined {
  let best: number | undefined;
  for (const candidate of candidates) {
    if (best === undefined) {
      best = candidate;
      continue;
    }
    const distance = Math.abs(candidate - original);
    const bestDistance = Math.abs(best - original);
    if (distance < bestDistance || (distance === bestDistance && candidate > best)) best = candidate;
  }
  return best;
}

function integersBetween(low: number, high: number): number[] {
  return Array.from({ length: Math.max(0, high - low + 1) }, (_, offset) => low + offset);
}

/** Lever 1: a new survivor target for the previous losers round so that, with the pending drops, this round can be seated. */
function seatableEarlierLosersTarget(
  previous: SharedLosersRound,
  pendingDrop: number,
  config: SharedFinalDoubleEliminationConfig,
): number | undefined {
  const candidates = integersBetween(config.lbQualifiers, previous.players - 1).filter((target) =>
    isSeatable(target + pendingDrop, config.roomSize),
  );
  return nearestCandidate(previous.advTotal, candidates);
}

function retargetLosersRound(round: SharedLosersRound, target: number): void {
  round.advTotal = target;
  Object.assign(round, splitAdvancement(target, round.byeCount, round.rooms.length));
}

/**
 * Lever 3: a new survivor target for winners round `index` such that the
 * round after it is seatable, the curve stays strictly decreasing, and the
 * losers round it feeds (with `otherPlayers` already waiting) is seatable.
 */
function seatableWinnersTarget(
  winners: SharedWinnersRound[],
  index: number,
  otherPlayers: number,
  config: SharedFinalDoubleEliminationConfig,
): number | undefined {
  const current = winners[index];
  const candidates = integersBetween(winners[index + 1].advTotal + 1, current.players - 1).filter(
    (target) =>
      isSeatable(target, config.roomSize) &&
      isSeatable(otherPlayers + current.players - target, config.roomSize),
  );
  return nearestCandidate(current.advTotal, candidates);
}

type SharedSequenceEntry =
  { type: 'wb'; wbIndex: number } | { type: 'lb'; lbIndex: number } | { type: 'final' };

/** The winners bracket: its survivor targets (the organiser's own, or computed) and every round with its rooms. */
function sharedWinnersRounds(
  seedTotal: number,
  winnersQualifiers: number,
  config: SharedFinalDoubleEliminationConfig,
): SharedWinnersRound[] {
  let winnersTargets: number[];
  if (config.explicitTargets) {
    winnersTargets = config.explicitTargets;
  } else {
    const requestedRounds = computeEliminationRoundCount(seedTotal, winnersQualifiers, config.roomSize);
    if (requestedRounds < 1) {
      throw new Error(
        `This double elimination has no winners-bracket round: ${seedTotal} in the bracket for ${winnersQualifiers} places in the Final from the winners bracket. Lower the Final size or LB qualifiers, or let more into the bracket.`,
      );
    }
    winnersTargets = computeCleanTargets(seedTotal, winnersQualifiers, requestedRounds, config.roomSize);
  }
  const winners: SharedWinnersRound[] = winnersTargets.map((target, index) =>
    buildSharedWinnersRound(index === 0 ? seedTotal : winnersTargets[index - 1], target, config),
  );
  return winners;
}

/** Retargets the previous losers round with lever 1's target and returns it; `undefined` when there is none. */
function retargetEarlierLosersRound(
  losers: SharedLosersRound[],
  pendingDrop: number,
  config: SharedFinalDoubleEliminationConfig,
): number | undefined {
  const previous = losers[losers.length - 1];
  const earlierTarget = previous && seatableEarlierLosersTarget(previous, pendingDrop, config);
  if (earlierTarget !== undefined) {
    retargetLosersRound(previous, earlierTarget);
  }
  return earlierTarget;
}

/** Lever 2: whether the pending drops may wait for the next winners round's, so one losers round takes both. */
function canDeferToNextWinnersRound(
  pendingFrom: number[],
  winnersIndex: number,
  winners: SharedWinnersRound[],
): boolean {
  return pendingFrom.length < MAX_WB_ROUNDS_BEFORE_LB && winnersIndex < winners.length - 1;
}

/**
 * Rebuilds winners round `winnersIndex` with lever 3's target, and the round after it to match, writing both into
 * `winners` by index. Returns the pending drop count after the change, the same as before when there is no target.
 */
function retargetWinnersRound({
  winners,
  winnersIndex,
  players,
  pendingDrop,
  config,
}: {
  winners: SharedWinnersRound[];
  winnersIndex: number;
  players: number;
  pendingDrop: number;
  config: SharedFinalDoubleEliminationConfig;
}): number {
  const target = seatableWinnersTarget(
    winners,
    winnersIndex,
    players - winners[winnersIndex].dropCount,
    config,
  );
  if (target !== undefined) {
    const round = winners[winnersIndex];
    winners[winnersIndex] = buildSharedWinnersRound(round.players, target, config);
    winners[winnersIndex + 1] = buildSharedWinnersRound(target, winners[winnersIndex + 1].advTotal, config);
    pendingDrop += winners[winnersIndex].dropCount - round.dropCount;
  }
  return pendingDrop;
}

/**
 * For a losers round the rooms can't seat, tries the three levers in order. Returns `'defer'` when the round waits for
 * the next winners round, else the losers survivors and the pending drops after whichever lever applied, if any.
 */
function applySeatingLevers({
  winners,
  winnersIndex,
  losers,
  losersSurvivors,
  pendingDrop,
  pendingFrom,
  players,
  config,
}: {
  winners: SharedWinnersRound[];
  winnersIndex: number;
  losers: SharedLosersRound[];
  losersSurvivors: number;
  pendingDrop: number;
  pendingFrom: number[];
  players: number;
  config: SharedFinalDoubleEliminationConfig;
}): 'defer' | { losersSurvivors: number; pendingDrop: number } {
  const earlierTarget = retargetEarlierLosersRound(losers, pendingDrop, config);
  if (earlierTarget !== undefined) {
    losersSurvivors = earlierTarget;
  } else if (canDeferToNextWinnersRound(pendingFrom, winnersIndex, winners)) {
    return 'defer';
  } else if (!config.explicitTargets && winnersIndex < winners.length - 1) {
    pendingDrop = retargetWinnersRound({ winners, winnersIndex, players, pendingDrop, config });
  }
  return { losersSurvivors, pendingDrop };
}

/**
 * How many survive a losers round of `players`: the computed target, or the forced cut once the drops have waited as
 * long as they may. `null` when no losers round is played yet.
 */
function losersSurvivorTarget(
  players: number,
  pendingFromCount: number,
  roundsLeft: number,
  config: SharedFinalDoubleEliminationConfig,
): number | null {
  const rawTargets = computeTargets(players, config.lbQualifiers, roundsLeft, config.roomSize);
  let survivorTarget = Math.min(rawTargets[0], players);
  if (survivorTarget === players) {
    if (pendingFromCount < MAX_WB_ROUNDS_BEFORE_LB) return null;
    const forcedTarget = forcedLosersSurvivorTarget(
      players,
      config.lbQualifiers,
      roundsLeft,
      config.roomSize,
    );
    if (forcedTarget === players) return null;
    survivorTarget = forcedTarget;
  }
  return survivorTarget;
}

/**
 * The losers bracket, planned along the winners rounds: where each losers round falls, how many survive it, and which
 * losers round takes each winners round's drops. It changes `winners` in place: lever 3 rebuilds a winners round and the
 * one after it with a new target, and the steps after this one read the changed array.
 */
function planSharedLosersRounds(
  seedTotal: number,
  winners: SharedWinnersRound[],
  config: SharedFinalDoubleEliminationConfig,
): { losers: SharedLosersRound[]; losersDestinationByWinnersRound: Array<number | null> } {
  const losers: SharedLosersRound[] = [];
  const losersDestinationByWinnersRound: Array<number | null> = Array.from(
    { length: winners.length },
    () => null,
  );
  let losersSurvivors = 0;
  let pendingDrop = 0;
  let pendingFrom: number[] = [];

  for (let winnersIndex = 0; winnersIndex < winners.length; winnersIndex += 1) {
    pendingDrop += winners[winnersIndex].dropCount;
    pendingFrom.push(winnersIndex);
    let players = losersSurvivors + pendingDrop;
    if (players === 0) {
      pendingFrom = [];
      continue;
    }
    if (!isSeatable(players, config.roomSize)) {
      const seating = applySeatingLevers({
        winners,
        winnersIndex,
        losers,
        losersSurvivors,
        pendingDrop,
        pendingFrom,
        players,
        config,
      });
      if (seating === 'defer') continue;
      ({ losersSurvivors, pendingDrop } = seating);
      players = losersSurvivors + pendingDrop;
    }
    const roundsLeft = winners.length - winnersIndex;
    const survivorTarget = losersSurvivorTarget(players, pendingFrom.length, roundsLeft, config);
    if (survivorTarget === null) continue;

    const distribution = distributeRoomsWithBye(players, config.roomSize, config.oddCountStrategy);
    losers.push({
      ...distribution,
      players,
      advTotal: survivorTarget,
      ...splitAdvancement(survivorTarget, distribution.byeCount, distribution.rooms.length),
      afterWbIndex: winnersIndex,
    });
    const losersIndex = losers.length - 1;
    for (const sourceIndex of pendingFrom) {
      losersDestinationByWinnersRound[sourceIndex] = losersIndex;
    }
    pendingFrom = [];
    losersSurvivors = survivorTarget;
    pendingDrop = 0;
  }

  if (pendingFrom.length > 0) {
    throw new Error(
      `The losers bracket can't take everyone the winners bracket eliminates: LB qualifiers (${config.lbQualifiers}) is too many for ${seedTotal} in the bracket. Lower LB qualifiers.`,
    );
  }
  return { losers, losersDestinationByWinnersRound };
}

/** The order the rounds are played in: each winners round, then the losers rounds that fall after it; the Final last. */
function sharedOrderOfPlay(
  winners: SharedWinnersRound[],
  losers: SharedLosersRound[],
): SharedSequenceEntry[] {
  const sequence: SharedSequenceEntry[] = [];
  for (let winnersIndex = 0; winnersIndex < winners.length; winnersIndex += 1) {
    sequence.push({ type: 'wb', wbIndex: winnersIndex });
    for (const [losersIndex, round] of losers.entries()) {
      if (round.afterWbIndex === winnersIndex) {
        sequence.push({ type: 'lb', lbIndex: losersIndex });
      }
    }
  }
  sequence.push({ type: 'final' });
  return sequence;
}

/** The order of play as the tournament's rounds, each pointing to where its winners and losers go. */
function sharedRoundsFromOrder({
  sequence,
  winners,
  losers,
  losersDestinationByWinnersRound,
  startRoundNum,
  config,
}: {
  sequence: SharedSequenceEntry[];
  winners: SharedWinnersRound[];
  losers: SharedLosersRound[];
  losersDestinationByWinnersRound: Array<number | null>;
  startRoundNum: number;
  config: SharedFinalDoubleEliminationConfig;
}): TournamentRound[] {
  const finalPosition = sequence.length - 1;
  const losersSequencePosition = (winnersIndex: number): number | null => {
    const destination = losersDestinationByWinnersRound[winnersIndex];
    if (destination === null) return null;
    const position = sequence.findIndex((entry) => entry.type === 'lb' && entry.lbIndex === destination);
    return position === -1 ? null : position;
  };
  return sequence.map((entry, position): TournamentRound => {
    if (entry.type === 'final') {
      return newRound({
        roundNum: startRoundNum + position,
        players: config.finalSize,
        rooms: [config.finalSize],
        isFinal: true,
        advPerRoom: 1,
        advTotal: 1,
        winnersTo: null,
        losersTo: null,
      });
    }

    const isWinners = entry.type === 'wb';
    const source = isWinners ? winners[entry.wbIndex] : losers[entry.lbIndex];
    const nextLosersOrFinal = isWinners
      ? null
      : findNextPosition(sequence, position, (candidate) => candidate.type !== 'wb');
    const winnersTo = isWinners
      ? nextWinnersPosition(sequence, position, entry.wbIndex === winners.length - 1, finalPosition)
      : nextLosersOrFinal === -1
        ? finalPosition
        : nextLosersOrFinal;
    const losersTo = isWinners ? losersSequencePosition(entry.wbIndex) : null;
    return newRound({
      roundNum: startRoundNum + position,
      players: source.players,
      rooms: source.rooms,
      byeCount: source.byeCount,
      advPerRoom: source.advPerRoom,
      advTotal: source.advTotal,
      luckyCount: source.luckyCount,
      bracket: isWinners ? 'winners' : 'losers',
      winnersTo: toRoundIndex(startRoundNum, winnersTo),
      losersTo: toRoundIndex(startRoundNum, losersTo),
      ...(isWinners && config.explicitSeedingOverrides?.[entry.wbIndex]
        ? { seedingOverride: config.explicitSeedingOverrides[entry.wbIndex] }
        : {}),
    });
  });
}

/** The plan in full rooms, where the tournament plays it and there is one. */
function fullRoomsPlanOf(
  seedTotal: number,
  config: SharedFinalDoubleEliminationConfig,
): SharedBracketPlan | null {
  const applies = config.fullRoomsPlan && config.roomSize.fullRooms && !config.explicitTargets;
  return applies ? planSharedFinalInFullRooms(seedTotal, config) : null;
}

/** One curve for the winners bracket, and the losers bracket fitted around it, in rooms of any allowed size. */
function sharedCurvePlan(
  seedTotal: number,
  winnersQualifiers: number,
  config: SharedFinalDoubleEliminationConfig,
): SharedBracketPlan {
  const winners = sharedWinnersRounds(seedTotal, winnersQualifiers, config);
  return { winners, ...planSharedLosersRounds(seedTotal, winners, config) };
}

/** Builds a multi-unit bracket where the winners and losers brackets feed one shared final. */
export function sharedFinalDoubleEliminationBracketPhase(
  seedTotal: number,
  startRoundNum: number,
  config: SharedFinalDoubleEliminationConfig,
): TournamentRound[] {
  const winnersQualifiers = config.finalSize - config.lbQualifiers;
  if (!(config.lbQualifiers >= 1) || !(winnersQualifiers >= 1)) {
    throw new Error(
      `LB qualifiers must be at least 1 and below the Final size (${config.finalSize}); it is ${config.lbQualifiers}.`,
    );
  }

  const planning = { ...config, roomSize: withoutFullRooms(config.roomSize) };
  const { winners, losers, losersDestinationByWinnersRound } =
    fullRoomsPlanOf(seedTotal, config) ?? sharedCurvePlan(seedTotal, winnersQualifiers, planning);
  const sequence = sharedOrderOfPlay(winners, losers);
  return sharedRoundsFromOrder({
    sequence,
    winners,
    losers,
    losersDestinationByWinnersRound,
    startRoundNum,
    config: planning,
  });
}
