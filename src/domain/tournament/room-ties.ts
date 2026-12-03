import { unitsAwaitingAnswer } from './absences';
import { bestPlaceTie, bestPlaceTieKey } from './best-place';
import { fairCutTies, isFairCutTieKey } from './fair-cut';
import { matchResultSettings } from './match-results';
import { type ScoredUnit, scoreRoom } from './room-results';
import {
  compareRankScores,
  decisionHolds,
  groupByScore,
  roomKeyPrefix,
  roomTieKey,
  type TiedUnits,
} from './scoring';
import type { TournamentRound, TournamentState } from './types';

/** The ties inside a room (and the best-place race and the fair cut): which scores are level, and the dropping of decisions a score edit breaks. */

export interface RoomTieCluster {
  players: ScoredUnit[];
  rm: number;
  score: number;
}

export function detectTieBreaks(
  roundIndex: number,
  round: TournamentRound,
  state: TournamentState,
): Record<string, RoomTieCluster> {
  if (round.isFinal) return {};
  // Equal scores are a defined result under match results (a Tie), and the place in the room feeds no points: no room tie.
  if ((round.isGroupStage || round.isQual || round.isSwiss) && matchResultSettings(state)) return {};
  const ties: Record<string, RoomTieCluster> = {};
  for (let room = 1; room <= round.rooms.length; room += 1) {
    const scored = scoreRoom(state, roundIndex, room, null).sort(compareRankScores);
    const awaiting = unitsAwaitingAnswer(state, roundIndex, room);
    for (const cluster of groupByScore(scored)) {
      if (cluster.length < 2) continue;
      // Units at 0 may have been absent: a tie there waits for the bar's answers.
      if (cluster[0].score === 0 && cluster.some((entry) => awaiting.has(entry.name))) continue;
      const key = roomTieKey(roundIndex, room, cluster[0]);
      ties[key] = { players: cluster, rm: room, score: cluster[0].score };
    }
  }
  return ties;
}

/** Drop the room's tie decisions, and the round's best-place and fair-cut ones, that no longer hold for the tie as it stands. */
export function invalidateStaleTieResolutions(
  state: TournamentState,
  roundIndex: number,
  room: number,
): TournamentState {
  const round = state.rounds[roundIndex];
  if (!round) return state;
  const currentTies: Record<string, TiedUnits> = detectTieBreaks(roundIndex, round, state);
  const bestTie = bestPlaceTie(state, roundIndex);
  if (bestTie) currentTies[bestTie.key] = bestTie;
  for (const fairCutTie of fairCutTies(state, roundIndex)) currentTies[fairCutTie.key] = fairCutTie;
  const prefix = roomKeyPrefix(roundIndex, room);
  const bestKey = bestPlaceTieKey(roundIndex);
  const tieResolutions = { ...state.tieResolutions };
  let changed = false;
  for (const key of Object.keys(tieResolutions)) {
    if (!key.startsWith(prefix) && key !== bestKey && !isFairCutTieKey(roundIndex, key)) continue;
    if (!decisionHolds(state, key, currentTies[key])) {
      delete tieResolutions[key];
      changed = true;
    }
  }
  return changed ? { ...state, tieResolutions } : state;
}
