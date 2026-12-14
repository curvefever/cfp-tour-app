import {
  getAllColumnTies,
  qualTieBoundaryText,
  type TournamentTieCluster,
} from '../../domain/tournament/advancement';
import { bracketRoundLabels, roomLetter } from '../../domain/tournament/bracket';
import { isGroupExitCutoffKey } from '../../domain/tournament/group-exit';
import { qualTableKindOf } from '../../domain/tournament/qual-table-kind';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import { formatStandingValue } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { namesItsRooms } from '../tournament/components/room-title';
import { bestPlaceHeading } from './best-place-heading';
import { cutoffTieHeading } from './cutoff-tie-heading';
import { fairCutTieHeading } from './fair-cut-tie-heading';

type RoundLabels = ReturnType<typeof bracketRoundLabels>;

/** The tied value of a cut-off tie: "7 pts", or "1.3 pts per match" in a group stage with per-match standings. */
function cutoffPointsText(tie: { fp: number; players: ReadonlyArray<{ averagePoints?: number }> }): string {
  const perMatch = tie.players[0]?.averagePoints;
  return perMatch === undefined
    ? `${formatStandingValue(tie.fp)} pts`
    : `${formatStandingValue(perMatch)} pts per match`;
}

/**
 * A room of a round in play as the Bracket names it. Several rounds in play name the round a room belongs to; the one
 * room of a Custom bracket round is named by its round alone.
 */
export function roomLabelInPlay(
  state: TournamentState,
  roundIndex: number,
  room: number,
  labels: RoundLabels = bracketRoundLabels(state),
): string {
  const roundName = labels[roundIndex]?.label ?? '';
  const round = state.rounds[roundIndex];
  if (round && !namesItsRooms(round)) return roundName;
  const roomName = `Room ${roomLetter(room)}`;
  return roundsInPlay(state).length > 1 && roundName ? `${roundName} · ${roomName}` : roomName;
}

/** The room a room tie belongs to (its key starts "r<round index>-"), named as `roomLabelInPlay` does. */
export function tiedRoomName(
  state: TournamentState,
  key: string,
  room: number,
  labels?: RoundLabels,
): string {
  return roomLabelInPlay(state, Number(/^r(\d+)-/.exec(key)?.[1]), room, labels);
}

/**
 * The heading of a tie: the one its card carries and its chip on the Decided strip repeats. A tie across rooms (a
 * best place, the fair cut) and a cut-off tie have their own wording; a room tie names its room and score. `ties` are
 * the ties in play (read from the state when not given): several group-exit ties change a cut-off's wording.
 */
export function tieHeading(
  state: TournamentState,
  key: string,
  tie: TournamentTieCluster,
  ties: Record<string, TournamentTieCluster> = getAllColumnTies(state),
): string {
  const labels = bracketRoundLabels(state);
  if ('kind' in tie) {
    return tie.kind === 'fair-cut' ? fairCutTieHeading(tie, labels) : bestPlaceHeading(tie, labels);
  }
  if ('score' in tie) {
    return `⚠ Tie-break required — ${tiedRoomName(state, key, tie.rm, labels)} (score ${tie.score})`;
  }
  const boundaryText = 'firstRank' in tie ? qualTieBoundaryText(state, tie) : null;
  const cutoffValue = 'fp' in tie ? cutoffPointsText(tie) : '';
  const severalExitTies = Object.keys(ties).filter(isGroupExitCutoffKey).length > 1;
  return cutoffTieHeading(key, tie, boundaryText, cutoffValue, qualTableKindOf(state), severalExitTies);
}
