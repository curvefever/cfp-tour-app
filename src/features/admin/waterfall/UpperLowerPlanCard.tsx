import { unitLabelPluralLower } from '../../../domain/tournament/formats';
import { generatedConfig } from '../../../domain/tournament/generated-config';
import type { RoomSize, TournamentState } from '../../../domain/tournament/types';
import {
  acceptUpperLowerPlan,
  checkUpperLowerPlan,
  keepUpperLowerPlan,
  upperLowerShortfall,
  type UpperLowerPlanned,
} from '../../../domain/tournament/upper-lower-replan';
import { upperLowerHeading, upperLowerRoomLines } from '../setup/upper-lower-summary';
import { UpperLowerRoomList } from '../setup/UpperLowerRoomList';
import { AppPlanCard } from './AppPlanCard';
import { useAppPlanCard, type AppPlanActions } from './useAppPlanCard';

/** Nothing is typed in this card: "Advance to bracket" and "Upper rooms" are the live fields above it. */
const UPPER_LOWER_ACTIONS: AppPlanActions<UpperLowerPlanned, Record<never, never>> = {
  check: checkUpperLowerPlan,
  accept: acceptUpperLowerPlan,
  keep: keepUpperLowerPlan,
  overrideKeys: [],
};

/** Said under a new plan that splits the rooms evenly because the typed "Upper rooms" no longer seats. */
const evenSplitText = (plan: UpperLowerPlanned): string =>
  `Upper rooms (${plan.unseatedUpper}) can't be seated with ${plan.entry} in the bracket: the new plan splits the rooms evenly, and using it clears that number.`;

/** One plan: who is in the bracket, then its rooms by round. */
function PlanLines({ plan, roomSize }: { plan: UpperLowerPlanned; roomSize: RoomSize }) {
  return (
    <>
      <p className='text-sm font-semibold'>{upperLowerHeading(plan.units, plan.entry)}</p>
      <UpperLowerRoomList {...upperLowerRoomLines(plan, roomSize)} />
    </>
  );
}

/** The new plan of an upper and lower bracket while the table runs (`AppPlanCard`). */
export function UpperLowerPlanCard({ state }: { state: TournamentState }) {
  const card = useAppPlanCard(state, UPPER_LOWER_ACTIONS);
  const { waiting } = card;
  const roomSize = generatedConfig(state)?.roomSize;
  if (waiting.kind !== 'new' || !roomSize) return null;
  const { inUse, next, playNow } = waiting;
  const units = unitLabelPluralLower(state.gameFormat);
  const shortfall = upperLowerShortfall(state);

  return (
    <AppPlanCard
      cannotKeep={
        shortfall
          ? `The plan in use takes ${shortfall.takes} in the bracket and ${shortfall.units} are left: it can't start the bracket.`
          : undefined
      }
      changed={false}
      counts={`${playNow} ${units} now, and the plan in use was made for ${inUse?.units ?? 'another number'}.`}
      error={card.error}
      id='upper-lower-plan'
      inUse={inUse ? <PlanLines plan={inUse} roomSize={roomSize} /> : null}
      next={
        <>
          <PlanLines plan={next} roomSize={roomSize} />
          {next.unseatedUpper === null ? null : (
            <p className='mt-2 text-sm text-warning' id='upper-lower-plan-even-split'>
              {evenSplitText(next)}
            </p>
          )}
        </>
      }
      onAccept={card.acceptPlan}
      onKeep={card.keepPlan}
      stacked
    />
  );
}
