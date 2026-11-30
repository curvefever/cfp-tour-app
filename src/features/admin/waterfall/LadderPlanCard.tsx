import { parseTypedLines, withTypedLine } from '../../../domain/tournament/app-plan-form';
import { generatedConfig } from '../../../domain/tournament/generated-config';
import type { LadderPlan } from '../../../domain/tournament/ladder-plan';
import {
  LADDER_OVERRIDE_KEYS,
  acceptLadderPlan,
  checkLadderPlan,
  keepLadderPlan,
  type LadderOverrides,
} from '../../../domain/tournament/ladder-replan';
import type { TournamentSettings, TournamentState } from '../../../domain/tournament/types';
import {
  ladderFlags,
  ladderGridOf,
  ladderHeading,
  ladderSummary,
  type LadderGridModel,
} from '../setup/ladder-summary';
import { LadderFields } from '../setup/LadderFields';
import { LadderGrids } from '../setup/LadderGrid';
import { NoLongerApplies, TypedLinesToClear } from '../setup/PlanParts';
import { AppPlanCard } from './AppPlanCard';
import { useAppPlanCard, type AppPlanActions } from './useAppPlanCard';

const LADDER_ACTIONS: AppPlanActions<LadderPlan, LadderOverrides> = {
  check: checkLadderPlan,
  accept: acceptLadderPlan,
  keep: keepLadderPlan,
  overrideKeys: LADDER_OVERRIDE_KEYS,
};

const outWords = (value: string): string => `${value} out`;

/** One plan: the line over it, its flags and its rooms by round. With `onOutCount`, the numbers out can be typed. */
function LadderPlanSummary({
  heading,
  flags,
  grid,
  onOutCount,
}: {
  heading: string;
  flags: string[];
  grid: LadderGridModel;
  onOutCount?: (round: string, value: string) => void;
}) {
  return (
    <>
      <p className='mb-2 text-sm font-semibold'>{heading}</p>
      {flags.map((flag) => (
        <p className='mb-2 text-sm text-warning' key={flag}>
          {flag}
        </p>
      ))}
      <LadderGrids grid={grid} onOutCount={onOutCount} />
    </>
  );
}

/** The new plan of a ladder while the table runs (`AppPlanCard`). */
export function LadderPlanCard({ state }: { state: TournamentState }) {
  const card = useAppPlanCard(state, LADDER_ACTIONS);
  const { waiting, proposal } = card;
  const roomSize = generatedConfig(state)?.roomSize;
  if (waiting.kind !== 'new' || !state.settings || !roomSize) return null;

  // The card has a waiting plan only when the tournament has its settings.
  const typed = card.typed as TournamentSettings;
  const { registered, firstRound, inUse } = waiting;
  const form = { ...typed, ladderExpected: `${waiting.playNow}` };
  const summary = ladderSummary(form, registered, firstRound);

  const setOutCount = (round: string, value: string) =>
    card.type('ladderOutCounts', withTypedLine(typed.ladderOutCounts, round, value));
  const clearOutCount = (round: string) => setOutCount(round, '');

  return (
    <AppPlanCard
      changed={card.changed}
      error={card.error}
      fields={
        <>
          <div className='grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-x-4'>
            <LadderFields
              firstRoundNumber={firstRound}
              form={form}
              hide={['ladderExpected']}
              idPrefix='live'
              onChange={(key, value) => key !== 'ladderExpected' && card.type(key, value)}
              registered={registered}
            />
          </div>
          <p className='text-xs text-muted'>
            The number out of a ladder round is typed in the new plan’s rooms.
          </p>
        </>
      }
      id='ladder-plan'
      inUse={
        inUse ? (
          <LadderPlanSummary
            flags={ladderFlags(inUse, roomSize)}
            grid={ladderGridOf(inUse, firstRound)}
            heading={ladderHeading(inUse, Math.max(registered, inUse.play.value))}
          />
        ) : null
      }
      madeFor={inUse?.play.value ?? null}
      next={
        proposal.kind === 'new' && summary.kind === 'ready' ? (
          <>
            <LadderPlanSummary
              flags={summary.flags}
              grid={summary.grid}
              heading={summary.heading}
              onOutCount={setOutCount}
            />
            {summary.noLongerApply.length > 0 ? (
              <ul className='mt-2 flex flex-col gap-1.5'>
                {summary.noLongerApply.map((line) => (
                  <NoLongerApplies
                    key={line.name}
                    name={line.name}
                    onClear={clearOutCount}
                    what={outWords(line.value)}
                  />
                ))}
              </ul>
            ) : null}
          </>
        ) : null
      }
      onAccept={card.acceptPlan}
      onKeep={card.keepPlan}
      playNow={waiting.playNow}
      refusal={proposal.kind === 'refused' ? proposal.message : 'No new plan.'}
      refusalExtra={
        summary.kind === 'refused' ? (
          <TypedLinesToClear
            id='ladder-plan-typed-out-counts'
            lines={parseTypedLines(typed.ladderOutCounts).map(({ name, value }) => ({
              name,
              what: outWords(value),
            }))}
            onClear={clearOutCount}
          />
        ) : null
      }
      stacked
    />
  );
}
