import { Alert, Button, ButtonRow, SectionPanel } from '../../../components/ui';
import { withTypedLine } from '../../../domain/tournament/app-plan-form';
import { formHasEntryRound } from '../../../domain/tournament/entry-round';
import { ladderByHand } from '../../../domain/tournament/ladder-form';
import { usualValuesOf } from '../../../domain/tournament/layered-form';
import { loadedUnitCount } from '../../../domain/tournament/roster';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { ladderSummary } from './ladder-summary';
import { LadderGrids } from './LadderGrid';
import { NoLongerApplies, PlanNumberList, TypedLinesToClear, UsualValuesNote } from './PlanParts';
import { NO_TYPED_COUNT, writtenBracketCount, type AppPlan } from './useAppPlan';
import { useSetupUpdate } from './useSetupChange';

/** Asked before "Adjust rounds by hand" hands the rounds over: the app stops working the rooms out. */
const HAND_CONFIRM =
  'The rounds become a Custom bracket graph that you edit yourself: the app will no longer work the ladder out. Choosing "Ladder (the app writes it)" again works it out again and drops the graph. Continue?';

const outWords = (value: string): string => `${value} out`;

/** The ladder's rooms and rounds, where the Custom bracket's graph sits: the app works them out from the head count and what is typed. */
export function LadderPanel({ appPlan = NO_TYPED_COUNT }: { appPlan?: Pick<AppPlan, 'count' | 'tooMany'> }) {
  const { state, setup } = useTournamentApp();
  const updateSetup = useSetupUpdate();
  if (setup.scheduleLogic !== 'ladder') return null;
  const roster = loadedUnitCount(state) || null;
  const summary = ladderSummary(setup, writtenBracketCount(roster, appPlan));

  function adjustByHand() {
    const text = ladderByHand(setup, roster ?? 0);
    if (!text.ok || !window.confirm(HAND_CONFIRM)) return;
    updateSetup((current) => ({ ...current, scheduleLogic: 'waterfall-bracket', waterfallGraph: text.text }));
  }

  function setOutCount(round: string, value: string) {
    updateSetup((current) => ({
      ...current,
      ladderOutCounts: withTypedLine(current.ladderOutCounts, round, value),
    }));
  }

  const clearOutCount = (round: string) => setOutCount(round, '');

  function useUsualValues() {
    updateSetup((current) => ({ ...current, ...usualValuesOf(current) }));
  }

  return (
    <SectionPanel
      hint='worked out from the head count and what you type; type a number to plan around it'
      title='LADDER'
    >
      {summary.kind === 'waiting' ? (
        <p className='text-sm text-muted' id='ladder-summary'>
          {summary.message}
        </p>
      ) : summary.kind === 'refused' ? (
        <div id='ladder-summary'>
          <Alert tone='danger'>{summary.message}</Alert>
          <TypedLinesToClear
            id='ladder-typed-out-counts'
            lines={summary.typedOutCounts.map(({ name, value }) => ({ name, what: outWords(value) }))}
            onClear={clearOutCount}
          />
        </div>
      ) : (
        <div className='flex flex-col gap-4' id='ladder-summary'>
          <p className='text-sm font-semibold'>{summary.heading}</p>
          <PlanNumberList id='ladder-numbers' numbers={summary.numbers} />
          {summary.flags.length > 0 ? (
            <ul className='flex flex-col gap-1 text-sm text-warning' id='ladder-flags'>
              {summary.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          ) : null}
          <LadderGrids grid={summary.grid} id='ladder-grid' onOutCount={setOutCount} />
          {summary.noLongerApply.length > 0 ? (
            <ul className='flex flex-col gap-1.5' id='ladder-no-longer-apply'>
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
          {summary.differsFromUsual ? (
            <UsualValuesNote entryRound={formHasEntryRound(setup)} id='ladder-usual' onUse={useUsualValues} />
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
