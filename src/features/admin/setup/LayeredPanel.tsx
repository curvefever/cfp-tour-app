import { Alert, Button, ButtonRow, SectionPanel } from '../../../components/ui';
import { formHasEntryRound } from '../../../domain/tournament/entry-round';
import { layeredByHand, usualValuesOf } from '../../../domain/tournament/layered-form';
import { loadedUnitCount } from '../../../domain/tournament/roster';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { LayeredGrids } from './LayeredGrid';
import { layeredSummary } from './layered-summary';
import { LayeredTopCounts, TypedTopCounts } from './LayeredTopCounts';
import { PlanNumberList, UsualValuesNote } from './PlanParts';
import { NO_TYPED_COUNT, writtenBracketCount, type AppPlan } from './useAppPlan';
import { useSetupUpdate } from './useSetupChange';

/** Asked before "Adjust rounds by hand" hands the rounds over: the app stops working the rooms out. */
const HAND_CONFIRM =
  'The rounds become a Custom bracket graph that you edit yourself: the app will no longer work the levels and rooms out. Choosing "Layered bracket" again works them out again and drops the graph. Continue?';

/** The layered bracket's levels, rooms and rounds, read only, where the Custom bracket's graph sits: the app works them out from the head count and what is typed. */
export function LayeredPanel({ appPlan = NO_TYPED_COUNT }: { appPlan?: Pick<AppPlan, 'count' | 'tooMany'> }) {
  const { state, setup } = useTournamentApp();
  const updateSetup = useSetupUpdate();
  if (setup.scheduleLogic !== 'layered') return null;
  const roster = loadedUnitCount(state) || null;
  const summary = layeredSummary(setup, writtenBracketCount(roster, appPlan));

  function adjustByHand() {
    const text = layeredByHand(setup, roster ?? 0);
    if (!text.ok || !window.confirm(HAND_CONFIRM)) return;
    updateSetup((current) => ({ ...current, scheduleLogic: 'waterfall-bracket', waterfallGraph: text.text }));
  }

  function setTopCounts(text: string) {
    updateSetup((current) => ({ ...current, layeredTopCounts: text }));
  }

  function useUsualValues() {
    updateSetup((current) => ({ ...current, ...usualValuesOf(current) }));
  }

  return (
    <SectionPanel
      hint='worked out from the head count and what you type; type a number to plan around it'
      title='LAYERED BRACKET'
    >
      {summary.kind === 'waiting' ? (
        <p className='text-sm text-muted' id='layered-summary'>
          {summary.message}
        </p>
      ) : summary.kind === 'refused' ? (
        <div id='layered-summary'>
          <Alert tone='danger'>{summary.message}</Alert>
          <TypedTopCounts
            lines={summary.typedTopCounts}
            onTopCounts={setTopCounts}
            topCountsText={setup.layeredTopCounts}
          />
        </div>
      ) : (
        <div className='flex flex-col gap-4' id='layered-summary'>
          <p className='text-sm font-semibold'>{summary.heading}</p>
          <PlanNumberList id='layered-numbers' numbers={summary.numbers} />
          <LayeredTopCounts
            bestLosers={summary.bestLosers}
            lastResort={summary.lastResort}
            rests={summary.rests}
            noLongerApply={summary.noLongerApply}
            rows={summary.topCounts}
            onSemiOthers={(value) => updateSetup((current) => ({ ...current, layeredSemiOthers: value }))}
            onTopCounts={setTopCounts}
            semiOthers={summary.semiOthers}
            topCountsText={setup.layeredTopCounts}
          />
          {summary.flags.length > 0 ? (
            <ul className='flex flex-col gap-1 text-sm text-warning' id='layered-flags'>
              {summary.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          ) : null}
          <LayeredGrids grid={summary.grid} id='layered-grid' />
          {summary.differsFromUsual ? (
            <UsualValuesNote
              entryRound={formHasEntryRound(setup)}
              id='layered-usual'
              onUse={useUsualValues}
            />
          ) : null}
          {/* The graph it writes is for the roster's count: with only a typed count there is none to write it for. */}
          {roster === null ? null : (
            <ButtonRow>
              <Button onClick={adjustByHand}>Adjust rounds by hand</Button>
            </ButtonRow>
          )}
        </div>
      )}
    </SectionPanel>
  );
}
