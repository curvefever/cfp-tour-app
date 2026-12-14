import { type ProjectedSlotLabel, bracketRoundLabels } from '../../domain/tournament/bracket';
import type { ExpectedRound } from '../../domain/tournament/expected-draw';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import { ByeCard } from './ByeCard';
import { FinalColumn } from './FinalColumn';
import { PlaceholderRound } from './PlaceholderRound';
import { RoomCardSlot } from './RoomCardSlot';
import { SeatSwapHint } from './SeatSwap';
import { roundRoomContext } from './room-card-context';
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
  const context = roundRoomContext(state, roundIndex);
  const { points, resultCodes, handReasons } = context;
  const rowsEditable = editable && isCurrentRound(state, roundIndex);
  return (
    <>
      <SeatSwapHint roundIndex={roundIndex} />
      {round.rooms.map((_, roomIndex) => (
        <RoomCardSlot
          context={context}
          correctable={editable}
          followKey={followKey}
          key={roomIndex}
          labels={labels}
          roomIndex={roomIndex}
          roundIndex={roundIndex}
          rowsEditable={rowsEditable}
          state={state}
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
          admin={editable}
          followed={followKey === name}
          handReason={handReasons?.get(name)}
          key={name}
          manual={assignments.some((entry) => entry.name === name && entry.manual)}
          name={unitDisplay(state, name).label}
          points={
            points && (!round.isGroupStage || handReasons?.has(name)) ? (points.get(name) ?? null) : undefined
          }
          resultCode={resultCodes?.get(name)}
          roundIndex={roundIndex}
          state={state}
          unit={name}
          widePoints={resultCodes !== null}
        />
      ))}
    </>
  );
}
