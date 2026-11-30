import {
  LAYERED_OVERRIDE_KEYS,
  checkLayeredPlan,
  keepLayeredPlan,
  acceptLayeredPlan,
  type LayeredOverrides,
} from '../../../domain/tournament/layered-replan';
import type { LayeredPlan } from '../../../domain/tournament/layered-plan';
import type { TournamentSettings, TournamentState } from '../../../domain/tournament/types';
import { LayeredFields, type LayeredFieldKey } from '../setup/LayeredFields';
import { LayeredGrids } from '../setup/LayeredGrid';
import { LayeredTopCounts, TypedTopCounts } from '../setup/LayeredTopCounts';
import { gridOf, layeredSummary, planHeading } from '../setup/layered-summary';
import { AppPlanCard } from './AppPlanCard';
import { useAppPlanCard, type AppPlanActions } from './useAppPlanCard';

const LAYERED_ACTIONS: AppPlanActions<LayeredPlan, LayeredOverrides> = {
  check: checkLayeredPlan,
  accept: acceptLayeredPlan,
  keep: keepLayeredPlan,
  overrideKeys: LAYERED_OVERRIDE_KEYS,
};

/** One plan: the line over it and the rounds by levels. */
function LayeredPlanSummary({
  plan,
  registered,
  firstRound,
}: {
  plan: LayeredPlan;
  registered: number;
  firstRound: number;
}) {
  return (
    <>
      <p className='mb-2 text-sm font-semibold'>{planHeading(plan, registered)}</p>
      <LayeredGrids grid={gridOf(plan, firstRound)} />
    </>
  );
}

/** The new plan of a layered bracket while the table runs (`AppPlanCard`). */
export function LayeredPlanCard({ state }: { state: TournamentState }) {
  const card = useAppPlanCard(state, LAYERED_ACTIONS);
  const { waiting, proposal } = card;
  if (waiting.kind !== 'new' || !state.settings) return null;

  // The card has a waiting plan only when the tournament has its settings.
  const typed = card.typed as TournamentSettings;
  const registered = waiting.registered;
  const form = { ...typed, layeredExpected: `${waiting.playNow}` };
  const summary = layeredSummary(form, registered, waiting.firstRound);

  function change(key: LayeredFieldKey, value: string) {
    if (key !== 'layeredExpected') card.type(key, value);
  }

  const setTopCounts = (text: string) => card.type('layeredTopCounts', text);

  return (
    <AppPlanCard
      changed={card.changed}
      error={card.error}
      fields={
        <>
          <div className='grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-4'>
            <LayeredFields
              form={form}
              hide={['layeredExpected']}
              idPrefix='live'
              onChange={change}
              registered={registered}
            />
          </div>
          {summary.kind === 'ready' ? (
            <LayeredTopCounts
              noLongerApply={summary.noLongerApply}
              onSemiOthers={(value) => card.type('layeredSemiOthers', value)}
              onTopCounts={setTopCounts}
              rows={summary.topCounts}
              semiOthers={summary.semiOthers}
              topCountsText={typed.layeredTopCounts}
            />
          ) : null}
        </>
      }
      id='layered-plan'
      inUse={
        waiting.inUse ? (
          <LayeredPlanSummary
            firstRound={waiting.firstRound}
            plan={waiting.inUse}
            registered={Math.max(registered, waiting.inUse.play.value)}
          />
        ) : null
      }
      madeFor={waiting.inUse?.play.value ?? null}
      next={
        proposal.kind === 'new' ? (
          <LayeredPlanSummary firstRound={proposal.firstRound} plan={proposal.next} registered={registered} />
        ) : null
      }
      onAccept={card.acceptPlan}
      onKeep={card.keepPlan}
      playNow={waiting.playNow}
      refusal={proposal.kind === 'refused' ? proposal.message : 'No new plan.'}
      refusalExtra={
        summary.kind === 'refused' ? (
          <TypedTopCounts
            lines={summary.typedTopCounts}
            onTopCounts={setTopCounts}
            topCountsText={typed.layeredTopCounts}
          />
        ) : null
      }
    />
  );
}
