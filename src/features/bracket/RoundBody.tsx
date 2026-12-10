import { pendingTieNames } from '../../domain/tournament/advancement';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { type ProjectedSlotLabel, bracketRoundLabels } from '../../domain/tournament/bracket';
import type { ExpectedRound } from '../../domain/tournament/expected-draw';
import { matchResultSettings } from '../../domain/tournament/match-results';
import { heldTieDecision, type TiedUnits } from '../../domain/tournament/scoring';
import { describeStandings } from '../../domain/tournament/standings-display';
import { roundExitRule } from '../../domain/tournament/room-exits';
import { buildTeamMap, unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { ByeCard } from './ByeCard';
import { FinalColumn } from './FinalColumn';
import { PlaceholderRound } from './PlaceholderRound';
import { RoomCard } from './RoomCard';
import { rankingRoomPlaces } from '../../domain/tournament/ranking-places';
import { showsPoints } from './game-columns';
import { roomPoints, roomResultCodes, withSwappedNames } from './room-points';
import { luckyLoserNames } from './room-row-inputs';
import {
  BestPlaceRacePanel,
  JoiningPanel,
  LuckyLoserStandingsPanel,
  showsBestPlaceRace,
  showsLuckyRace,
} from './RoundNotes';
import {
  isCurrentRound,
  isRoundReached,
  nextColumnStart,
  usesDependencyPlay,
} from '../../domain/tournament/round-columns';

/** The organiser decided this tie: picked who ranks next, or shared the points. */
function hasOrganiserDecision(state: TournamentState, key: string, tie: TiedUnits): boolean {
  const { ranked, shared } = heldTieDecision(state, key, tie);
  return ranked.length > 0 || shared.length > 0;
}

export function RoundBody({
  state,
  roundIndex,
  editable,
  followKey,
  projected,
  labels,
  expected = null,
  finalTab,
  onFinalTabChange,
  preview = false,
}: {
  state: TournamentState;
  roundIndex: number;
  editable: boolean;
  followKey: string | null;
  projected: ProjectedSlotLabel[][] | null;
  labels: ReturnType<typeof bracketRoundLabels>;
  /** The expected draw of this round while it is not drawn yet (`expectedRounds`). */
  expected?: ExpectedRound | null;
  finalTab?: number;
  onFinalTabChange?: (tab: number) => void;
  /** The draw-free preview before the start (`draw-preview.ts`): a round nobody sits in yet shows its empty seats. */
  preview?: boolean;
}) {
  const round = state.rounds[roundIndex];
  const assignments = state.assignments[roundIndex] ?? [];
  if (!assignments.length) {
    // A round already reached with nobody in it (a removal left it no units).
    if (!preview && isRoundReached(state, roundIndex))
      return <div className='text-sm text-muted'>Nobody reached this round.</div>;
    return (
      <>
        <PlaceholderRound
          round={round}
          roundIndex={roundIndex}
          state={state}
          projected={projected}
          labels={labels}
          expected={expected}
        />
        {!preview && roundIndex === nextColumnStart(state) && !usesDependencyPlay(state) ? (
          <JoiningPanel state={state} />
        ) : null}
      </>
    );
  }
  if (round.isFinal)
    return (
      <FinalColumn
        state={state}
        roundIndex={roundIndex}
        editable={editable && isCurrentRound(state, roundIndex)}
        followed={followKey}
        tab={finalTab ?? 1}
        onTabChange={onFinalTabChange ?? (() => {})}
      />
    );
  const exitRule = roundExitRule(state, roundIndex);
  // Pooling rooms of a round that counts toward the standings show the points each place earned.
  const standings = showsPoints(state, roundIndex) ? describeStandings(state) : null;
  const swapped = round.isGroupStage;
  const points = standings ? roomPoints(standings, roundIndex) : null;
  if (points && swapped) withSwappedNames(points, state);
  // Under match results a pooling room also shows the result of each game beside the points.
  const resultCodes = standings && matchResultSettings(state) ? roomResultCodes(standings, roundIndex) : null;
  if (resultCodes && swapped) withSwappedNames(resultCodes, state);
  const teamMap = buildTeamMap(state);
  const rankingPlaces = rankingRoomPlaces(state, roundIndex);
  const rowsEditable = editable && isCurrentRound(state, roundIndex);
  const luckyNames = luckyLoserNames(state, roundIndex);
  const roomTies = detectTieBreaks(roundIndex, round, state);
  const resolvedTieNames = new Set(
    Object.entries(roomTies)
      .filter(([key, tie]) => hasOrganiserDecision(state, key, tie))
      .flatMap(([, tie]) => tie.players.map((entry) => entry.name)),
  );
  const pendingTies = pendingTieNames(state, roundIndex);
  return (
    <>
      {round.rooms.map((_, roomIndex) => (
        <RoomCard
          exitRule={exitRule}
          followKey={followKey}
          key={roomIndex}
          labels={labels}
          luckyNames={luckyNames}
          pendingTieNames={pendingTies}
          resolvedTieNames={resolvedTieNames}
          roomIndex={roomIndex}
          roundIndex={roundIndex}
          rowsEditable={rowsEditable}
          state={state}
          points={points}
          resultCodes={resultCodes}
          rankingPlaces={rankingPlaces}
          teamMap={teamMap}
        />
      ))}
      {showsBestPlaceRace(state, roundIndex) ? (
        <BestPlaceRacePanel state={state} roundIndex={roundIndex} />
      ) : null}
      {showsLuckyRace(state, roundIndex) ? (
        <LuckyLoserStandingsPanel state={state} roundIndex={roundIndex} />
      ) : null}
      {(state.byes[roundIndex] ?? []).map((name) => (
        <ByeCard
          followed={followKey === name}
          key={name}
          name={unitDisplay(state, name).label}
          points={points && !round.isGroupStage ? (points.get(name) ?? null) : undefined}
          resultCode={resultCodes?.get(name)}
          widePoints={resultCodes !== null}
        />
      ))}
    </>
  );
}
