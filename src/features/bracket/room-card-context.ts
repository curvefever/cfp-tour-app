import { pendingTieNames } from '../../domain/tournament/advancement';
import { matchResultSettings } from '../../domain/tournament/match-results';
import { asSent } from '../../domain/tournament/round-as-sent';
import { rankingRoomPlaces, type RankingRoomPlaces } from '../../domain/tournament/ranking-places';
import { raceOutlook, type RaceOutlook } from '../../domain/tournament/race-outlook';
import { roundExitRule, type RoundExitRule } from '../../domain/tournament/room-exits';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { heldTieDecision, type TiedUnits } from '../../domain/tournament/scoring';
import { describeStandings } from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import { showsPoints } from './game-columns';
import { roomHandReasons, roomPoints, roomResultCodes, withSwappedNames } from './room-points';
import { luckyLoserNames } from './room-row-inputs';

/** The organiser decided this tie: picked who ranks next, or shared the points. */
function hasOrganiserDecision(state: TournamentState, key: string, tie: TiedUnits): boolean {
  const { ranked, shared } = heldTieDecision(state, key, tie);
  return ranked.length > 0 || shared.length > 0;
}

/** What every room card of one round reads from the state besides its own rows. */
export interface RoundRoomContext {
  /** The state the rows' Through and Out colours are read from: the round as it was sent on when it has a snapshot (a corrected room's units keep the colour of where they really went), else the state itself. */
  exitState: TournamentState;
  exitRule: RoundExitRule;
  /** What each unit earned in this round (a pooling round that counts), or null when the round shows no points. */
  points: Map<string, number> | null;
  /** Match-result scoring: each unit's result codes in this round; null otherwise. */
  resultCodes: Map<string, string> | null;
  /** The reason of each unit's points set by hand in this round; null when the round shows no points. */
  handReasons: Map<string, string> | null;
  rankingPlaces: RankingRoomPlaces | null;
  luckyNames: string[];
  /** What the round's race says of each candidate while the round is in play (empty otherwise): worked out once per round. */
  outlook: Map<string, RaceOutlook>;
  resolvedTieNames: Set<string>;
  pendingTieNames: Set<string>;
}

/**
 * The parts of a round's room cards that come from the whole round: its exits, points, result codes and ties. The
 * exit colours, the lucky stars and the pending-tie marks follow the round as it was sent on (`fromSent`, the
 * default); the correction box reads them from the scores typed in it (`fromSent` false).
 */
export function roundRoomContext(
  state: TournamentState,
  roundIndex: number,
  { fromSent = true }: { fromSent?: boolean } = {},
): RoundRoomContext {
  const round = state.rounds[roundIndex];
  const exitState = fromSent ? asSent(state) : state;
  // Pooling rooms of a round that counts toward the standings show the points each place earned.
  const standings = showsPoints(state, roundIndex) ? describeStandings(state) : null;
  const swapped = round.isGroupStage;
  const points = standings ? roomPoints(standings, roundIndex) : null;
  if (points && swapped) withSwappedNames(points, state);
  // Under match results a pooling room also shows the result of each game beside the points.
  const handReasons = standings ? roomHandReasons(standings, roundIndex) : null;
  if (handReasons && swapped) withSwappedNames(handReasons, state);
  const resultCodes = standings && matchResultSettings(state) ? roomResultCodes(standings, roundIndex) : null;
  if (resultCodes && swapped) withSwappedNames(resultCodes, state);
  const roomTies = detectTieBreaks(roundIndex, round, state);
  const resolvedTieNames = new Set(
    Object.entries(roomTies)
      .filter(([key, tie]) => hasOrganiserDecision(state, key, tie))
      .flatMap(([, tie]) => tie.players.map((entry) => entry.name)),
  );
  return {
    exitState,
    exitRule: roundExitRule(exitState, roundIndex),
    points,
    resultCodes,
    handReasons,
    rankingPlaces: rankingRoomPlaces(state, roundIndex),
    luckyNames: luckyLoserNames(exitState, roundIndex),
    outlook: raceOutlook(exitState, roundIndex),
    resolvedTieNames,
    pendingTieNames: pendingTieNames(exitState, roundIndex),
  };
}
