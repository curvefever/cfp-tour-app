import { useMemo } from 'react';
import {
  ODD_COUNT_STRATEGY_LABELS,
  POOLING_PHASE_WORDS,
  SCHEDULE_LOGIC_WORDS,
  TEAM_SCORING_RULE_LABELS,
  deriveRoomSize,
  getGameFormat,
  resolveOddCountStrategy,
} from '../../../domain/tournament/formats';
import { headToHeadRooms } from '../../../domain/tournament/layered-search';
import { clampAdvanceToBracket } from '../../../domain/tournament/bracket-entry';
import {
  ENTRY_ROUND_NONE_LABEL,
  ENTRY_ROUND_SETUP_NOTE,
  formHasEntryRound,
} from '../../../domain/tournament/entry-round';
import { parseAdvanceToBracket } from '../../../domain/tournament/bracket-entry-default';
import { defaultTieMargin, matchResultsAllowed } from '../../../domain/tournament/match-results';
import { SCORING_SYSTEM_OPTION_LABELS } from '../../../domain/tournament/scoring';
import type { RoundStage } from '../../../domain/tournament/round-match-formats';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { Alert, Button, ButtonRow, Input, SectionPanel, Select, cn } from '../../../components/ui';
import { EditingTag } from '../../presence/EditingTag';
import { PresenceField } from '../../presence/PresenceField';
import { useTournamentApp } from '../../tournament/TournamentProvider';
import { groupExitIsTotal } from '../../../domain/tournament/group-exit';
import { MAX_WIN_TARGET, MIN_WIN_TARGET } from '../../../domain/tournament/match-format';
import {
  DEFAULT_LOWER_WINS,
  DEFAULT_UPPER_WINS,
  UNEVEN_WINS_ON,
} from '../../../domain/tournament/finals-wins';
import {
  DRAW_PUBLICATION_LABELS,
  GROUP_EXIT_LABELS,
  ROUND_ROBIN_LABELS,
  bracketStageLabel,
  UNEVEN_WINS_VALUE,
  matchFromSelectValue,
  visibleFormatFields,
} from './format-fields';
import { GameFormatFields } from './GameFormatFields';
import {
  isHeadToHead,
  isRaceCompatible,
  setupAfterFormatChange,
  setupAfterPoolingChange,
  setupAfterOddCountChange,
  setupAfterScoringChange,
} from './format-change-rules';
import { AppValueInput, WouldUseLine, appPlaceholder, type AppValue } from './AppValueInput';
import { automaticAdvanceText } from './bracket-entry-text';
import { groupExitHelpLine, groupsLineExitText } from './group-exit-help';
import { upperLowerAutomaticPlaceholder } from './upper-lower-summary';
import { ladderGateRefusal } from '../../../domain/tournament/ladder-form';
import { layeredGateRefusal } from '../../../domain/tournament/layered-form';
import { LadderFields } from './LadderFields';
import { LayeredFields } from './LayeredFields';
import { MatchSelect } from './MatchSelect';
import { RoundOverrideList } from './RoundOverrideList';
import { setupDerived } from './setup-derived';
import { loadedUnitCount } from '../../../domain/tournament/roster';
import { writtenBracketCount, type AppPlan } from './useAppPlan';
import { useMatchSettingsChange } from './useMatchSettingsChange';
import { useSetupChange, useSetupUpdate } from './useSetupChange';

/** The line under the group exit field: what the roster would do, or why generation would refuse it. */
/** "Advance to bracket" or "Qualifiers per group" when the Groups line of the custom bracket graph decides it: read only. */
function GroupsLineExitField({
  total,
  perGroup,
  groupCount,
}: {
  total: number;
  perGroup: boolean;
  groupCount: number | null;
}) {
  const id = perGroup ? 'cfg-qualifiers-per-group' : 'cfg-group-exit-total';
  return (
    <PresenceField htmlFor={id} label={perGroup ? 'Qualifiers per group' : 'Advance to bracket'}>
      <p className='text-sm' id={id}>
        {groupsLineExitText({ total, perGroup, groupCount })}
      </p>
    </PresenceField>
  );
}

/** Under the odd-count select in head to head with an app-written bracket: it is read by the pooling rounds only. */
const ODD_COUNT_HINTS: Partial<Record<PersistedSetup['scheduleLogic'], string>> = {
  layered: 'For the pooling rounds; the layered bracket always plays rooms of two.',
  ladder: 'For the pooling rounds; the ladder always plays rooms of two.',
};

function GroupExitHelpText({ help }: { help: ReturnType<typeof groupExitHelpLine> }) {
  if (!help) return null;
  return <p className={cn('text-xs', help.refused ? 'text-warning' : 'text-muted')}>{help.text}</p>;
}

/** No plan: each field keeps its own words, and the app's number is worked out for the registered count. */
const NO_PLAN: Pick<AppPlan, 'count' | 'tooMany' | 'appValue'> = {
  count: null,
  tooMany: false,
  appValue: () => ({ value: null, typed: false }),
};

/** "Advance to bracket": empty, the app works the number out, and the field says which and why. */
function AdvanceToBracketInput({
  id,
  setup,
  registered,
  planCount,
  app,
  onChange,
}: {
  id: string;
  setup: PersistedSetup;
  registered: number | null;
  /** The head count of the app's plan, which the app's number is for. */
  planCount: number | null;
  app: AppValue;
  onChange: (value: string) => void;
}) {
  const automatic = automaticAdvanceText(setup, planCount);
  return (
    <>
      <Input
        id={id}
        type='number'
        min='1'
        max={registered ?? undefined}
        placeholder={appPlaceholder(app, automatic.placeholder)}
        value={setup.qualAdv}
        onChange={(e) => onChange(cappedAdvance(e.target.value, registered))}
      />
      <WouldUseLine app={app} />
      {setup.qualAdv.trim() ? null : <p className='text-xs text-muted'>{automatic.hint}</p>}
    </>
  );
}

/** The game format, schedule logic, pooling and scoring settings, and the Generate Schedule button. */
export function FormatPanel({
  appPlan = NO_PLAN,
  error,
  onGenerate,
}: {
  /** The plan THE APP'S PLAN shows: the override fields read their numbers for the same head count. */
  appPlan?: Pick<AppPlan, 'count' | 'tooMany' | 'appValue'>;
  error: string;
  onGenerate: () => void;
}) {
  const { state, setup } = useTournamentApp();
  const updateSetup = useSetupUpdate();
  const change = useSetupChange();
  const changeMatchSettings = useMatchSettingsChange();
  const registered = state.confirmedCount ?? null;
  const { appValue } = appPlan;
  const planCount = appPlan.count ?? registered;
  const bracketCount = writtenBracketCount(loadedUnitCount(state), appPlan);
  const format = getGameFormat(setup.gameFormat);
  const shown = visibleFormatFields(setup);
  // Who each uneven-wins number is for: the semi-finals by name, where an upper and lower bracket has two shapes.
  const [upperFinalist, lowerFinalist] =
    setup.scheduleLogic === 'upper-lower'
      ? ['the finalist the upper side sends straight to the Final', 'the winner of the last Semi-Final']
      : ["Semi-Final A's winner", "Semi-Final B's winner"];
  const entryRound = formHasEntryRound(setup);
  const layeredOffered = layeredGateRefusal(setup) === null;
  const ladderOffered = ladderGateRefusal(setup) === null;
  const exitHelp = groupExitHelpLine(setup, registered, (format?.unitLabelPlural ?? 'players').toLowerCase());
  const raceCompatible = isRaceCompatible(format, setup.oddCountStrategy);
  const scheduleOptions = useMemo(
    () =>
      raceCompatible
        ? [{ value: 'double-elimination', label: SCHEDULE_LOGIC_WORDS['double-elimination'].setup }]
        : [
            {
              value: 'double-elimination-shared-final',
              label: SCHEDULE_LOGIC_WORDS['double-elimination-shared-final'].setup,
            },
          ],
    [raceCompatible],
  );
  // Swiss pairing and Group Stage round-robin scheduling both only make
  // sense for a head-to-head (exactly 2 units per room) format — neither can
  // represent a multi-way FFA/team room.
  const headToHeadOnly = isHeadToHead(format);
  const poolingPhaseOptions = useMemo(
    () => [
      { value: 'none', label: entryRound ? ENTRY_ROUND_NONE_LABEL : POOLING_PHASE_WORDS.none.setup },
      { value: 'qual-table', label: POOLING_PHASE_WORDS['qual-table'].setup },
      ...(headToHeadOnly
        ? [
            { value: 'swiss', label: POOLING_PHASE_WORDS.swiss.setup },
            { value: 'group-stage', label: POOLING_PHASE_WORDS['group-stage'].setup },
          ]
        : []),
    ],
    [headToHeadOnly, entryRound],
  );

  function changeOddCountStrategy(value: string) {
    updateSetup((current) => setupAfterOddCountChange(current, value));
  }

  /** A stage's format select writes both of its settings: the summed games and the Best of N. */
  function changeMatch(stage: RoundStage, value: string) {
    const { games, bestOf } = matchFromSelectValue(value);
    changeMatchSettings({
      ...(games === undefined ? {} : { [`${stage}Games`]: games }),
      [`${stage}BestOf`]: bestOf,
    });
  }

  /**
   * The Finals format select. "Uneven wins" (an upper and lower bracket of a head-to-head format) sets
   * `finalsUnevenWins` and leaves the games and Best of N as they were; any other format clears it and its two boxes.
   */
  function changeFinals(value: string) {
    if (value === UNEVEN_WINS_VALUE) {
      updateSetup((current) => ({ ...current, finalsUnevenWins: UNEVEN_WINS_ON }));
      return;
    }
    updateSetup((current) => ({
      ...current,
      finalsUnevenWins: '',
      finalsUpperWins: '',
      finalsLowerWins: '',
    }));
    changeMatch('finals', value);
  }

  /** The format select of a stage before the Semis, where the schedule has one. */
  function stageSelect(stage: 'pooling' | 'bracket' | 'losers', label: string) {
    if (!shown.has(`${stage}Games`)) return null;
    const matchResultsLimit = stage === 'pooling' && shown.has('matchResultPoints');
    return (
      <PresenceField htmlFor={`cfg-${stage}-games`} label={label}>
        <MatchSelect
          bestOf={setup[`${stage}BestOf`]}
          games={setup[`${stage}Games`]}
          id={`cfg-${stage}-games`}
          maxBestOf={matchResultsLimit ? 3 : undefined}
          onChange={(value) => changeMatch(stage, value)}
        />
        {matchResultsLimit ? (
          <p className='mt-1 text-xs text-muted'>
            Match results score a Best of 3 as one match. A Best of 5 or 7 can't be scored this way yet.
          </p>
        ) : null}
      </PresenceField>
    );
  }

  function changeScoring(value: PersistedSetup['scoring']) {
    updateSetup((current) => setupAfterScoringChange(current, value));
  }

  function changeFormat(value: PersistedSetup['gameFormat']) {
    updateSetup((current) => setupAfterFormatChange(current, value));
  }

  const {
    derivedAdvance,
    isShared,
    sharedFinalShare,
    totalPoolingRounds,
    waterfallGroupSizes,
    waterfallStandingsKind,
    waterfallStandingsSource,
  } = setupDerived(setup, state);
  const setByGroupsLine = waterfallStandingsKind === 'groups';
  return (
    <SectionPanel title='FORMAT'>
      <div className='grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-x-4'>
        <GameFormatFields gameFormat={setup.gameFormat} onChange={changeFormat} />
        <PresenceField htmlFor='cfg-schedule-logic' label='Schedule logic'>
          <Select
            id='cfg-schedule-logic'
            value={setup.scheduleLogic}
            onChange={(e) => change('scheduleLogic', e.target.value)}
          >
            <option value='single-elimination'>{SCHEDULE_LOGIC_WORDS['single-elimination'].setup}</option>
            {scheduleOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
            {headToHeadOnly ? null : (
              <option value='kings-valley'>{SCHEDULE_LOGIC_WORDS['kings-valley'].setup}</option>
            )}
            <option value='upper-lower'>{SCHEDULE_LOGIC_WORDS['upper-lower'].setup}</option>
            {layeredOffered || setup.scheduleLogic === 'layered' ? (
              <option value='layered'>{SCHEDULE_LOGIC_WORDS.layered.setup}</option>
            ) : null}
            {ladderOffered || setup.scheduleLogic === 'ladder' ? (
              <option value='ladder'>{SCHEDULE_LOGIC_WORDS.ladder.setup}</option>
            ) : null}
            <option value='waterfall-bracket'>{SCHEDULE_LOGIC_WORDS['waterfall-bracket'].setup}</option>
          </Select>
        </PresenceField>
        {shown.has('teamScoringRule') ? (
          <PresenceField htmlFor='cfg-team-scoring-rule' label='Team scoring'>
            <Select
              id='cfg-team-scoring-rule'
              value={setup.teamScoringRule || 'sum-members'}
              onChange={(e) => change('teamScoringRule', e.target.value)}
            >
              {Object.entries(TEAM_SCORING_RULE_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </PresenceField>
        ) : null}
        <PresenceField htmlFor='cfg-pooling-phase' label='Pooling phase'>
          <Select
            id='cfg-pooling-phase'
            value={setup.poolingPhase}
            onChange={(e) => {
              const poolingPhase = e.target.value as PersistedSetup['poolingPhase'];
              updateSetup((current) => setupAfterPoolingChange(current, poolingPhase));
            }}
          >
            {poolingPhaseOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
          {entryRound ? <p className='mt-1 text-xs text-muted'>{ENTRY_ROUND_SETUP_NOTE}</p> : null}
        </PresenceField>
        {shown.has('drawPublication') ? (
          <PresenceField htmlFor='cfg-draw-publication' label='Draw publication'>
            <Select
              id='cfg-draw-publication'
              value={setup.drawPublication}
              onChange={(e) => change('drawPublication', e.target.value)}
            >
              <option value='adaptive'>{DRAW_PUBLICATION_LABELS.adaptive}</option>
              <option value='fixed'>{DRAW_PUBLICATION_LABELS.fixed}</option>
            </Select>
            {setup.drawPublication === 'fixed' ? (
              <p className='mt-1 text-xs text-muted'>
                Every pooling round is drawn when you press Generate, in a random order, with rematches
                avoided where possible. Results never change it.
              </p>
            ) : null}
          </PresenceField>
        ) : null}
        {shown.has('groupSize') ? (
          <>
            <PresenceField htmlFor='cfg-group-size' label='Group size'>
              <Input
                id='cfg-group-size'
                type='number'
                min='3'
                max='5'
                value={setup.groupSize}
                onChange={(e) => change('groupSize', e.target.value)}
              />
            </PresenceField>
            <PresenceField htmlFor='cfg-round-robin-mode' label='Round-robin'>
              <Select
                id='cfg-round-robin-mode'
                value={setup.roundRobinMode}
                onChange={(e) => change('roundRobinMode', e.target.value)}
              >
                <option value='single'>{ROUND_ROBIN_LABELS.single}</option>
                <option value='double'>{ROUND_ROBIN_LABELS.double}</option>
              </Select>
            </PresenceField>
            <PresenceField htmlFor='cfg-group-exit' label='Teams out of the groups'>
              <Select
                id='cfg-group-exit'
                value={setup.groupExit}
                onChange={(e) => change('groupExit', e.target.value)}
              >
                {(Object.keys(GROUP_EXIT_LABELS) as Array<keyof typeof GROUP_EXIT_LABELS>).map((mode) => (
                  <option key={mode} value={mode}>
                    {GROUP_EXIT_LABELS[mode]}
                  </option>
                ))}
              </Select>
            </PresenceField>
            {!shown.has('qualifiersPerGroup') ? null : setByGroupsLine ? (
              <GroupsLineExitField
                groupCount={waterfallGroupSizes?.length ?? null}
                perGroup={!groupExitIsTotal(setup)}
                total={derivedAdvance}
              />
            ) : groupExitIsTotal(setup) ? (
              <PresenceField htmlFor='cfg-group-exit-total' label='Advance to bracket'>
                <AdvanceToBracketInput
                  app={appValue('qualAdv')}
                  id='cfg-group-exit-total'
                  planCount={planCount}
                  setup={setup}
                  registered={registered}
                  onChange={(value) => change('qualAdv', value)}
                />
                <GroupExitHelpText help={exitHelp} />
              </PresenceField>
            ) : (
              <PresenceField htmlFor='cfg-qualifiers-per-group' label='Qualifiers per group'>
                <Input
                  id='cfg-qualifiers-per-group'
                  type='number'
                  min='1'
                  value={setup.qualifiersPerGroup}
                  onChange={(e) => change('qualifiersPerGroup', e.target.value)}
                />
                <GroupExitHelpText help={exitHelp} />
              </PresenceField>
            )}
          </>
        ) : null}
        {shown.has('qualAdv') || shown.has('nonCountingRounds') ? (
          <>
            {!shown.has('qualAdv') ? null : waterfallStandingsSource ? (
              <PresenceField htmlFor='cfg-qual-adv' label='Advance to bracket'>
                <p className='text-sm' id='cfg-qual-adv'>
                  {derivedAdvance > 0
                    ? `${derivedAdvance}, set by the custom bracket graph`
                    : 'not set yet — route ranks of the qualification table in the custom bracket graph below'}
                </p>
              </PresenceField>
            ) : (
              <PresenceField htmlFor='cfg-qual-adv' label='Advance to bracket'>
                <AdvanceToBracketInput
                  app={appValue('qualAdv')}
                  id='cfg-qual-adv'
                  planCount={planCount}
                  setup={setup}
                  registered={registered}
                  onChange={(value) => change('qualAdv', value)}
                />
                {registered !== null && (parseAdvanceToBracket(setup.qualAdv) ?? 0) > registered ? (
                  <p className='text-xs text-muted'>
                    More than the {registered} registered: everyone advances.
                  </p>
                ) : null}
              </PresenceField>
            )}
            <PresenceField htmlFor='cfg-non-counting-rounds' label='Non-counting rounds (optional)'>
              <AppValueInput
                app={appValue('nonCountingRounds')}
                id='cfg-non-counting-rounds'
                type='number'
                min='0'
                max={Math.max(0, totalPoolingRounds - 1)}
                value={setup.nonCountingRounds}
                onChange={(e) => change('nonCountingRounds', e.target.value)}
              />
            </PresenceField>
          </>
        ) : null}
        {shown.has('finalsUnevenWins') && setup.finalsUnevenWins === UNEVEN_WINS_ON ? (
          <>
            <PresenceField htmlFor='cfg-finals-upper-wins' label='Upper finalist needs'>
              <Input
                id='cfg-finals-upper-wins'
                type='number'
                min={MIN_WIN_TARGET}
                max={MAX_WIN_TARGET}
                placeholder={String(DEFAULT_UPPER_WINS)}
                value={setup.finalsUpperWins}
                onChange={(e) => change('finalsUpperWins', e.target.value)}
              />
              <p className='text-xs text-muted'>
                Game wins {upperFinalist} needs. Empty: {DEFAULT_UPPER_WINS}.
              </p>
            </PresenceField>
            <PresenceField htmlFor='cfg-finals-lower-wins' label='Lower finalist needs'>
              <Input
                id='cfg-finals-lower-wins'
                type='number'
                min={MIN_WIN_TARGET}
                max={MAX_WIN_TARGET}
                placeholder={String(DEFAULT_LOWER_WINS)}
                value={setup.finalsLowerWins}
                onChange={(e) => change('finalsLowerWins', e.target.value)}
              />
              <p className='text-xs text-muted'>
                Game wins {lowerFinalist} needs. Empty: {DEFAULT_LOWER_WINS}. Applies when the schedule is
                generated.
              </p>
            </PresenceField>
          </>
        ) : null}
        {shown.has('upperLowerAdvance') ? (
          <PresenceField htmlFor='cfg-upper-lower-advance' label='Advance to bracket (optional)'>
            <Input
              id='cfg-upper-lower-advance'
              type='number'
              min='1'
              max={registered ?? undefined}
              placeholder={upperLowerAutomaticPlaceholder(setup, registered)}
              value={setup.upperLowerAdvance}
              onChange={(e) => change('upperLowerAdvance', cappedAdvance(e.target.value, registered))}
            />
            <p className='text-xs text-muted'>
              Empty, it follows the pooling setting: more than the units there are means everyone who fits. A
              number overrides it, and must make two or four rooms.
            </p>
          </PresenceField>
        ) : null}
        {shown.has('upperLowerUpper') ? (
          <PresenceField htmlFor='cfg-upper-lower-upper' label='Upper rooms (optional)'>
            <Input
              id='cfg-upper-lower-upper'
              type='number'
              min='1'
              max={registered ?? undefined}
              placeholder='half'
              value={setup.upperLowerUpper}
              onChange={(e) => change('upperLowerUpper', cappedAdvance(e.target.value, registered))}
            />
            <p className='text-xs text-muted'>
              How many of those entering start in the upper rooms. Automatic: half, the larger rooms first.
            </p>
          </PresenceField>
        ) : null}
        {shown.has('layeredExpected') ? (
          <LayeredFields form={setup} onChange={change} registered={bracketCount} />
        ) : null}
        {shown.has('ladderExpected') ? (
          <LadderFields form={setup} onChange={change} registered={bracketCount} />
        ) : null}
        {format?.supportedOddCountStrategies && shown.has('oddCountStrategy') ? (
          <PresenceField htmlFor='cfg-odd-count-strategy' label='Odd-count strategy'>
            <Select
              id='cfg-odd-count-strategy'
              value={resolveOddCountStrategy(format, setup.oddCountStrategy)}
              onChange={(e) => changeOddCountStrategy(e.target.value)}
            >
              {format.supportedOddCountStrategies.map((key) => (
                <option key={key} value={key}>
                  {ODD_COUNT_STRATEGY_LABELS[key]}
                </option>
              ))}
            </Select>
            {headToHeadRooms(deriveRoomSize(format)) && ODD_COUNT_HINTS[setup.scheduleLogic] ? (
              <p className='text-xs text-muted' id='cfg-odd-count-hint'>
                {ODD_COUNT_HINTS[setup.scheduleLogic]}
              </p>
            ) : null}
          </PresenceField>
        ) : null}
        {setup.poolingPhase !== 'none' || entryRound ? (
          <>
            <PresenceField htmlFor='cfg-scoring' label='Scoring system'>
              <Select
                id='cfg-scoring'
                value={setup.scoring}
                onChange={(e) => changeScoring(e.target.value as PersistedSetup['scoring'])}
              >
                <option value='fairpoints'>{SCORING_SYSTEM_OPTION_LABELS.fairpoints}</option>
                <option value='positional-points'>{SCORING_SYSTEM_OPTION_LABELS['positional-points']}</option>
                {matchResultsAllowed(
                  entryRound ? 'qual-table' : setup.poolingPhase,
                  setup.gameFormat,
                  setup.oddCountStrategy,
                ) ? (
                  <option value='match-results'>{SCORING_SYSTEM_OPTION_LABELS['match-results']}</option>
                ) : null}
              </Select>
            </PresenceField>
            {shown.has('matchResultPoints') ? (
              <PresenceField
                htmlFor='cfg-match-result-points'
                label={
                  <>
                    Match result points{' '}
                    <span className='font-normal normal-case tracking-normal text-muted'>
                      — Win, Tie win, Tie loss, Loss
                    </span>
                  </>
                }
              >
                <Input
                  id='cfg-match-result-points'
                  type='text'
                  placeholder='e.g. 3, 2, 1, 0'
                  value={setup.matchResultPoints}
                  onChange={(e) => change('matchResultPoints', e.target.value)}
                />
                <p className='mt-1 text-xs text-muted'>
                  Each round is one match: its games are added up, and a win by more than the tie margin is a
                  Win, a win by the margin or less a Tie win, a loss by the margin or less a Tie loss, a
                  larger loss a Loss. Equal totals are a Tie, worth the average of Tie win and Tie loss. The
                  points must not increase from Win to Loss.
                </p>
              </PresenceField>
            ) : null}
            {shown.has('tieMargin') ? (
              <PresenceField htmlFor='cfg-tie-margin' label='Tie margin (points)'>
                <Input
                  id='cfg-tie-margin'
                  type='text'
                  inputMode='numeric'
                  placeholder={defaultTieMargin(setup.gameFormat)?.toString() ?? 'e.g. 100'}
                  value={setup.tieMargin}
                  onChange={(e) => change('tieMargin', e.target.value)}
                />
                <p className='mt-1 text-xs text-muted'>
                  {defaultTieMargin(setup.gameFormat) === undefined
                    ? 'No default is known for this game format yet: enter the margin. '
                    : ''}
                  It applies to the round's total. The same margin applies when a team plays a player short.
                </p>
              </PresenceField>
            ) : null}
            {shown.has('positionalPointsTable') ? (
              <PresenceField
                htmlFor='cfg-positional-points-table'
                label={
                  <>
                    Custom points table{' '}
                    <span className='font-normal normal-case tracking-normal text-muted'>
                      — one entry per rank, highest rank first, e.g. "10,8,6,5,4,3,2,1"
                    </span>
                  </>
                }
              >
                <Input
                  id='cfg-positional-points-table'
                  type='text'
                  placeholder='e.g. 10,8,6,5,4,3,2,1'
                  value={setup.positionalPointsTable}
                  onChange={(e) => change('positionalPointsTable', e.target.value)}
                />
                <p className='mt-1 text-xs text-muted'>
                  Points must not increase from rank to rank, and the table needs at least one entry per unit
                  in the largest room this format can produce — points are summed across every counted round.
                  A smaller room reads the table scaled to its size: 1st and last place keep the table's first
                  and last points, the places between are spread evenly, in half points.
                </p>
              </PresenceField>
            ) : null}
          </>
        ) : (
          <PresenceField htmlFor='cfg-scoring' label='Scoring system'>
            <Select id='cfg-scoring' value='fairpoints' disabled>
              <option value='fairpoints'>{SCORING_SYSTEM_OPTION_LABELS.fairpoints}</option>
            </Select>
          </PresenceField>
        )}
        {stageSelect('pooling', 'Pooling rounds')}
        {stageSelect('bracket', bracketStageLabel(setup.scheduleLogic))}
        {stageSelect('losers', 'Losers rounds')}
        {shown.has('semisGames') ? (
          <>
            {shown.has('semisOverride') ? (
              <PresenceField htmlFor='cfg-semis-override' label='Semis size override (optional)'>
                <AppValueInput
                  app={appValue('semisOverride')}
                  fallback='derived'
                  id='cfg-semis-override'
                  type='number'
                  min='1'
                  value={setup.semisOverride}
                  onChange={(e) => change('semisOverride', e.target.value)}
                />
              </PresenceField>
            ) : null}
            <PresenceField htmlFor='cfg-semis-games' label='Semis format'>
              <MatchSelect
                bestOf={setup.semisBestOf}
                games={setup.semisGames}
                id='cfg-semis-games'
                onChange={(value) => changeMatch('semis', value)}
              />
            </PresenceField>
          </>
        ) : null}
        {shown.has('finalsGames') ? (
          <PresenceField htmlFor='cfg-finals-games' label='Finals format'>
            <MatchSelect
              bestOf={setup.finalsBestOf}
              games={setup.finalsGames}
              id='cfg-finals-games'
              onChange={changeFinals}
              unevenWins={
                shown.has('finalsUnevenWins')
                  ? { chosen: setup.finalsUnevenWins === UNEVEN_WINS_ON }
                  : undefined
              }
            />
          </PresenceField>
        ) : (
          <PresenceField
            htmlFor='cfg-grand-final-wb-target'
            label={
              <>
                Grand Final — wins needed to take the title
                <EditingTag field='grandFinalLbTarget' />
              </>
            }
          >
            <div className='flex gap-2.5'>
              <Input
                id='cfg-grand-final-wb-target'
                aria-label='Winners bracket target'
                type='number'
                min='1'
                value={setup.grandFinalWbTarget}
                onChange={(e) => change('grandFinalWbTarget', e.target.value)}
              />
              <Input
                id='cfg-grand-final-lb-target'
                aria-label='Losers bracket target'
                type='number'
                min='1'
                value={setup.grandFinalLbTarget}
                onChange={(e) => change('grandFinalLbTarget', e.target.value)}
              />
            </div>
          </PresenceField>
        )}
        {shown.has('lbQualifiers') ? (
          <PresenceField htmlFor='cfg-lb-qualifiers' label='LB qualifiers into the Final'>
            <Input
              id='cfg-lb-qualifiers'
              type='number'
              min='1'
              value={setup.lbQualifiers}
              onChange={(e) => change('lbQualifiers', e.target.value)}
            />
          </PresenceField>
        ) : null}
        {shown.has('finalOverride') ? (
          <PresenceField htmlFor='cfg-final-override' label='Final size override (optional)'>
            <AppValueInput
              app={appValue('finalOverride')}
              fallback='derived'
              id='cfg-final-override'
              type='number'
              min='1'
              value={setup.finalOverride}
              onChange={(e) => change('finalOverride', e.target.value)}
            />
          </PresenceField>
        ) : null}
      </div>
      <RoundOverrideList />
      {shown.has('qualRoundsOverride') ||
      shown.has('swissRoundsOverride') ||
      shown.has('eliminationRoundTargets') ? (
        <details className='group'>
          <summary className='w-fit cursor-pointer list-none text-sm font-bold text-cfp-sky select-none hover:underline [&::-webkit-details-marker]:hidden'>
            Advanced round overrides <span className='inline-block transition group-open:rotate-90'>›</span>
          </summary>
          <div className='mt-3'>
            {shown.has('qualRoundsOverride') ? (
              <PresenceField
                htmlFor='cfg-qual-rounds-override'
                label='Qualification Table round count override'
              >
                <AppValueInput
                  app={appValue('qualRoundsOverride')}
                  fallback='derived'
                  id='cfg-qual-rounds-override'
                  type='number'
                  min='1'
                  max='12'
                  value={setup.qualRoundsOverride}
                  onChange={(e) => change('qualRoundsOverride', e.target.value)}
                />
              </PresenceField>
            ) : null}
            {shown.has('swissRoundsOverride') ? (
              <PresenceField htmlFor='cfg-swiss-rounds-override' label='Swiss round count override'>
                <AppValueInput
                  app={appValue('swissRoundsOverride')}
                  fallback='derived'
                  id='cfg-swiss-rounds-override'
                  type='number'
                  min='1'
                  max='12'
                  value={setup.swissRoundsOverride}
                  onChange={(e) => change('swissRoundsOverride', e.target.value)}
                />
              </PresenceField>
            ) : null}
            {shown.has('eliminationRoundTargets') ? (
              <>
                <PresenceField
                  htmlFor='cfg-elimination-round-targets'
                  label={
                    <>
                      Elimination round targets{' '}
                      <span className='font-normal normal-case tracking-normal text-muted'>
                        — ordered survivor counts, can repeat if a round eliminates no one, e.g. "24,24,12,6"
                      </span>
                    </>
                  }
                >
                  <AppValueInput
                    app={appValue('eliminationRoundTargets')}
                    fallback='e.g. 24,24,12,6'
                    id='cfg-elimination-round-targets'
                    type='text'
                    value={setup.eliminationRoundTargets}
                    onChange={(e) => change('eliminationRoundTargets', e.target.value)}
                  />
                  {isShared ? (
                    <p className='mt-1 text-xs text-muted'>
                      The list is the whole winners bracket and must end at the Final's winners-bracket share
                      (Final size − LB qualifiers
                      {sharedFinalShare >= 1 ? `, currently ${sharedFinalShare}` : ''}).
                    </p>
                  ) : null}
                </PresenceField>
                <PresenceField
                  htmlFor='cfg-elimination-seeding-overrides'
                  label={
                    <>
                      Elimination seeding overrides{' '}
                      <span className='font-normal normal-case tracking-normal text-muted'>
                        — one per target above, comma-separated; leave an entry blank for automatic
                      </span>
                    </>
                  }
                >
                  <Input
                    id='cfg-elimination-seeding-overrides'
                    type='text'
                    placeholder={
                      setup.eliminationRoundTargets.trim()
                        ? 'e.g. ,diversity,balance'
                        : 'set round targets above first'
                    }
                    disabled={!setup.eliminationRoundTargets.trim()}
                    value={setup.eliminationSeedingOverrides}
                    onChange={(e) => change('eliminationSeedingOverrides', e.target.value)}
                  />
                  <p className='mt-1 text-xs text-muted'>
                    Options: <strong>diversity</strong> (spread players who've faced each other into different
                    rooms), <strong>balance</strong> (balance apparent skill/seed across rooms),{' '}
                    <strong>random</strong> (shuffle rooms, ignoring both history and skill). Blank keeps the
                    automatic taper for that round.
                  </p>
                </PresenceField>
              </>
            ) : null}
          </div>
        </details>
      ) : null}
      {error ? (
        <Alert id='generate-error' tone='danger'>
          {error}
        </Alert>
      ) : null}
      <ButtonRow>
        <Button variant='primary' onClick={onGenerate}>
          ▶ Generate Schedule
        </Button>
      </ButtonRow>
    </SectionPanel>
  );
}

/** "Advance to bracket" as typed, lowered to the registered count once a roster is loaded. */
function cappedAdvance(raw: string, registered: number | null): string {
  const requested = parseAdvanceToBracket(raw);
  return registered !== null && requested !== null
    ? String(clampAdvanceToBracket(requested, registered))
    : raw;
}
