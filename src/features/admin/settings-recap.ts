import {
  ODD_COUNT_STRATEGY_LABELS,
  POOLING_PHASE_LABELS,
  SCHEDULE_LOGIC_LABELS,
  TEAM_SCORING_RULE_LABELS,
  deriveRoomSize,
  getGameFormat,
  resolveOddCountStrategy,
} from '../../domain/tournament/formats';
import { ENTRY_ROUND_RECAP, formHasEntryRound } from '../../domain/tournament/entry-round';
import { matchResultSettings } from '../../domain/tournament/match-results';
import { usesScaledPoints } from '../../domain/tournament/rule-versions';
import { scoringSystemLabel } from '../../domain/tournament/scoring';
import { groupExitIsTotal } from '../../domain/tournament/group-exit';
import { poolingRoundsOf, type PoolingRounds } from '../../domain/tournament/pooling-rounds';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import { parseMatchOverrides } from '../../domain/tournament/round-match-formats';
import { roundNoteNames } from '../../domain/tournament/round-notes';
import { readTournamentSettings } from '../../domain/tournament/tournament-settings';
import type { TournamentSettings, TournamentState } from '../../domain/tournament/types';
import { parseMatchFormatToken } from '../../domain/tournament/match-format';
import { waterfallGraphQualAdvance } from '../../domain/tournament/waterfall-draft';
import { standingsKindOfSetup } from '../../domain/tournament/waterfall-numbering';
import {
  DEFAULT_LOWER_WINS,
  DEFAULT_UPPER_WINS,
  UNEVEN_WINS_ON,
} from '../../domain/tournament/upper-lower-wins';
import {
  DRAW_PUBLICATION_LABELS,
  GROUP_EXIT_LABELS,
  ROUND_ROBIN_LABELS,
  bracketStageLabel,
  matchLabelOf,
  visibleFormatFields,
  type FormatField,
} from './setup/format-fields';
import { isDraft } from '../tournaments/tournament-lifecycle';
import { plural } from './setup/plural';

interface RecapItem {
  label: string;
  value: string;
}

export interface RecapGroup {
  title: string;
  items: RecapItem[];
}

type RecapTitle = 'FORMAT' | 'POOLING' | 'SCORING' | 'BRACKET';

interface RecapEntry {
  group: RecapTitle;
  label: string | ((settings: TournamentSettings) => string);
  value: (settings: TournamentSettings, state: TournamentState) => string;
}

const orDefault = (value: string, fallback: string) => value.trim() || fallback;

/** "Advance to bracket" as typed; left empty, the number the app worked out for the tournament. */
function advanceText(settings: TournamentSettings, state: TournamentState): string {
  const automatic = state.cfg.qualAdv === undefined ? '—' : `${state.cfg.qualAdv} (automatic)`;
  return orDefault(settings.qualAdv, automatic);
}

/** A pooling number left empty: the one the tournament plays for its head count, "None" for no uncounted round. */
function automaticPoolingText(
  settings: TournamentSettings,
  state: TournamentState,
  number: keyof PoolingRounds,
): string {
  if (state.cfg.n === undefined) return '—';
  const { value } = poolingRoundsOf(settings, state.cfg.n)[number];
  return `${number === 'nonCounting' && value === 0 ? 'None' : value} (automatic)`;
}

/** "Non-counting rounds" as typed, "None" for none; left empty, the app's number. */
function nonCountingText(settings: TournamentSettings, state: TournamentState): string {
  const raw = settings.nonCountingRounds.trim();
  if (!raw) return automaticPoolingText(settings, state, 'nonCounting');
  return Number.parseInt(raw, 10) > 0 ? raw : 'None';
}

const matchOf = (games: string, bestOf: string) =>
  matchLabelOf(Number.parseInt(games, 10) || 1, Number.parseInt(bestOf, 10) || undefined);

/** The Best of N settings are read through the format rows of their stage, and the match-result settings through the scoring system row, not listed of their own. The pooling switch is no setting anyone sees. */
type RecapField = Exclude<
  FormatField,
  | 'semisBestOf'
  | 'finalsBestOf'
  | 'poolingBestOf'
  | 'bracketBestOf'
  | 'losersBestOf'
  | 'matchResultPoints'
  | 'tieMargin'
  | 'waterfallNumberedFrom'
  | 'poolingDefaultsVersion'
  | 'finalsUnevenWins'
  | 'finalsUpperWins'
  | 'finalsLowerWins'
>;

/** The Finals format: the stage's games or Best of N, or in an upper and lower bracket of a head-to-head format with uneven wins "Uneven wins: upper finalist 1, lower finalist 2" (an empty box is its default, 1 and 2). */
function finalsFormatText(settings: TournamentSettings): string {
  if (settings.finalsUnevenWins === UNEVEN_WINS_ON && visibleFormatFields(settings).has('finalsUnevenWins')) {
    const upper = orDefault(settings.finalsUpperWins, String(DEFAULT_UPPER_WINS));
    const lower = orDefault(settings.finalsLowerWins, String(DEFAULT_LOWER_WINS));
    return `Uneven wins: upper finalist needs ${upper}, lower finalist needs ${lower}`;
  }
  return matchOf(settings.finalsGames, settings.finalsBestOf);
}

/** "Match results: 3 / 2 / 1 / 0, tie margin 100" for a tournament scored by match results (its resolved settings), else the system's name. */
function scoringText(settings: TournamentSettings, state: TournamentState): string {
  const results = matchResultSettings(state);
  if (settings.scoring === 'match-results' && results) {
    return `Match results: ${results.points.join(' / ')}, tie margin ${results.tieMargin}`;
  }
  return scoringSystemLabel(
    settings.poolingPhase === 'none' && !formHasEntryRound(settings) ? 'fairpoints' : settings.scoring,
    usesScaledPoints(state),
  );
}

/** "Round 3: Best of 3, Semis: 2 games": the overrides of the rounds the schedule has, in schedule order; '—' for none. */
function overridesText(settings: TournamentSettings, state: TournamentState): string {
  const overrides = parseMatchOverrides(settings.matchOverrides);
  const listed = roundNoteNames(state).flatMap((name) => {
    const match = parseMatchFormatToken(overrides[name] ?? '');
    return match
      ? [`${name}: ${match.bestOf === undefined ? plural(match.games, 'game') : `Best of ${match.bestOf}`}`]
      : [];
  });
  return listed.length > 0 ? listed.join(', ') : '—';
}

/**
 * One entry per Setup setting, in the order the recap lists them. Typed over every setting, so a new Setup
 * field that is left out of this table does not compile.
 */
const RECAP: Record<RecapField, RecapEntry> = {
  gameFormat: {
    group: 'FORMAT',
    label: 'Game format',
    value: (settings) => {
      const format = getGameFormat(settings.gameFormat);
      if (!format) return settings.gameFormat;
      const { min, max } = deriveRoomSize(format, resolveOddCountStrategy(format, settings.oddCountStrategy));
      return `${format.label} · rooms of ${min === max ? min : `${min}–${max}`}`;
    },
  },
  scheduleLogic: {
    group: 'FORMAT',
    label: 'Schedule logic',
    value: (settings) => SCHEDULE_LOGIC_LABELS[settings.scheduleLogic],
  },
  teamScoringRule: {
    group: 'FORMAT',
    label: 'Team scoring',
    value: (settings) => TEAM_SCORING_RULE_LABELS[settings.teamScoringRule || 'sum-members'],
  },
  oddCountStrategy: {
    group: 'FORMAT',
    label: 'Odd-count strategy',
    value: (settings) => {
      const format = getGameFormat(settings.gameFormat);
      const strategy = format && resolveOddCountStrategy(format, settings.oddCountStrategy);
      return strategy ? ODD_COUNT_STRATEGY_LABELS[strategy] : '—';
    },
  },
  drawPublication: {
    group: 'FORMAT',
    label: 'Draw publication',
    value: (settings) => DRAW_PUBLICATION_LABELS[settings.drawPublication],
  },
  waterfallGraph: {
    group: 'FORMAT',
    label: 'Custom bracket graph',
    value: () => 'Organiser-authored, shown below',
  },
  poolingPhase: {
    group: 'POOLING',
    label: 'Pooling phase',
    value: (settings) =>
      formHasEntryRound(settings) ? ENTRY_ROUND_RECAP : POOLING_PHASE_LABELS[settings.poolingPhase],
  },
  qualAdv: {
    group: 'POOLING',
    label: 'Advance to bracket',
    value: (settings, state) => {
      if (standingsKindOfSetup(settings) !== 'qual') {
        return advanceText(settings, state);
      }
      const advancing = waterfallGraphQualAdvance(settings.waterfallGraph);
      return advancing > 0 ? `${advancing}, set by the custom bracket graph` : '—';
    },
  },
  upperLowerAdvance: {
    group: 'POOLING',
    label: 'Advance to bracket',
    value: (settings) => orDefault(settings.upperLowerAdvance, 'Automatic'),
  },
  upperLowerUpper: {
    group: 'POOLING',
    label: 'Upper rooms',
    value: (settings) => orDefault(settings.upperLowerUpper, 'Evenly'),
  },
  layeredExpected: {
    group: 'POOLING',
    label: 'Expected to play',
    value: (settings) => orDefault(settings.layeredExpected, 'Automatic'),
  },
  layeredInBracket: {
    group: 'POOLING',
    label: 'In the bracket',
    value: (settings) => orDefault(settings.layeredInBracket, 'Automatic'),
  },
  layeredRounds: {
    group: 'POOLING',
    label: 'Bracket rounds',
    value: (settings) => orDefault(settings.layeredRounds, 'Automatic'),
  },
  layeredLevels: {
    group: 'POOLING',
    label: 'Levels',
    value: (settings) => orDefault(settings.layeredLevels, 'Automatic'),
  },
  layeredTop: {
    group: 'POOLING',
    label: 'Top level',
    value: (settings) => orDefault(settings.layeredTop, 'Automatic'),
  },
  layeredTopCounts: {
    group: 'POOLING',
    label: 'Top places of each room',
    value: (settings) => orDefault(settings.layeredTopCounts.split('\n').join(', '), 'Automatic'),
  },
  layeredSemiOthers: {
    group: 'POOLING',
    label: 'Semi-Final A, the rest',
    value: (settings) =>
      ({ '': 'Automatic', 'play-on': 'Play on', wait: 'Wait' })[settings.layeredSemiOthers],
  },
  ladderExpected: {
    group: 'POOLING',
    label: 'Expected to play',
    value: (settings) => orDefault(settings.ladderExpected, 'Automatic'),
  },
  ladderInLadder: {
    group: 'POOLING',
    label: 'In the ladder',
    value: (settings) => orDefault(settings.ladderInLadder, 'Automatic'),
  },
  ladderRounds: {
    group: 'POOLING',
    label: 'Bracket rounds',
    value: (settings) => orDefault(settings.ladderRounds, 'Automatic'),
  },
  ladderOutCounts: {
    group: 'POOLING',
    label: 'Out of the ladder rounds',
    value: (settings) => orDefault(settings.ladderOutCounts.split('\n').join(', '), 'Automatic'),
  },
  gamesTarget: {
    group: 'BRACKET',
    label: 'Games in all',
    value: (settings) => settings.gamesTarget,
  },
  nonCountingRounds: {
    group: 'POOLING',
    label: 'Non-counting rounds',
    value: (settings, state) => nonCountingText(settings, state),
  },
  groupSize: {
    group: 'POOLING',
    label: 'Group size',
    value: (settings) => orDefault(settings.groupSize, '—'),
  },
  roundRobinMode: {
    group: 'POOLING',
    label: 'Round-robin',
    value: (settings) => ROUND_ROBIN_LABELS[settings.roundRobinMode],
  },
  groupExit: {
    group: 'POOLING',
    label: 'Teams out of the groups',
    value: (settings) => GROUP_EXIT_LABELS[settings.groupExit],
  },
  qualifiersPerGroup: {
    group: 'POOLING',
    // An upper and lower bracket has an "Advance to bracket" row of its own: the groups' total is named apart.
    label: (settings) => {
      if (!groupExitIsTotal(settings)) return 'Qualifiers per group';
      return settings.scheduleLogic === 'upper-lower' ? 'Total out of the groups' : 'Advance to bracket';
    },
    value: (settings, state) =>
      groupExitIsTotal(settings)
        ? `${advanceText(settings, state)} in all`
        : orDefault(settings.qualifiersPerGroup, '—'),
  },
  qualRoundsOverride: {
    group: 'POOLING',
    label: 'Qualification rounds',
    value: (settings, state) =>
      orDefault(settings.qualRoundsOverride, automaticPoolingText(settings, state, 'rounds')),
  },
  swissRoundsOverride: {
    group: 'POOLING',
    label: 'Swiss rounds',
    value: (settings, state) =>
      orDefault(settings.swissRoundsOverride, automaticPoolingText(settings, state, 'rounds')),
  },
  scoring: {
    group: 'SCORING',
    label: 'Scoring system',
    value: (settings, state) => scoringText(settings, state),
  },
  positionalPointsTable: {
    group: 'SCORING',
    label: 'Points table',
    value: (settings) => orDefault(settings.positionalPointsTable, '—'),
  },
  poolingGames: {
    group: 'POOLING',
    label: 'Pooling rounds',
    value: (settings) => matchOf(settings.poolingGames, settings.poolingBestOf),
  },
  bracketGames: {
    group: 'BRACKET',
    label: (settings) => bracketStageLabel(settings.scheduleLogic),
    value: (settings) => matchOf(settings.bracketGames, settings.bracketBestOf),
  },
  losersGames: {
    group: 'BRACKET',
    label: 'Losers rounds',
    value: (settings) => matchOf(settings.losersGames, settings.losersBestOf),
  },
  semisGames: {
    group: 'BRACKET',
    label: 'Semis format',
    value: (settings) => matchOf(settings.semisGames, settings.semisBestOf),
  },
  finalsGames: {
    group: 'BRACKET',
    label: 'Finals format',
    value: (settings) => finalsFormatText(settings),
  },
  grandFinalWbTarget: {
    group: 'BRACKET',
    label: 'Grand Final, winners bracket',
    value: (settings) => `${orDefault(settings.grandFinalWbTarget, '—')} wins needed`,
  },
  grandFinalLbTarget: {
    group: 'BRACKET',
    label: 'Grand Final, losers bracket',
    value: (settings) => `${orDefault(settings.grandFinalLbTarget, '—')} wins needed`,
  },
  semisOverride: {
    group: 'BRACKET',
    label: 'Semis size',
    value: (settings) => orDefault(settings.semisOverride, 'Derived'),
  },
  finalOverride: {
    group: 'BRACKET',
    label: 'Final size',
    value: (settings) => orDefault(settings.finalOverride, 'Derived'),
  },
  lbQualifiers: {
    group: 'BRACKET',
    label: 'LB qualifiers into the Final',
    value: (settings) => orDefault(settings.lbQualifiers, '—'),
  },
  eliminationRoundTargets: {
    group: 'BRACKET',
    label: 'Elimination round targets',
    value: (settings) => orDefault(settings.eliminationRoundTargets, 'Automatic'),
  },
  eliminationSeedingOverrides: {
    group: 'BRACKET',
    label: 'Elimination seeding',
    value: (settings) => orDefault(settings.eliminationSeedingOverrides, 'Automatic'),
  },
  matchOverrides: {
    group: 'BRACKET',
    label: 'Round overrides',
    value: (settings, state) => overridesText(settings, state),
  },
};

const TITLES: RecapTitle[] = ['FORMAT', 'POOLING', 'SCORING', 'BRACKET'];

/** The Setup form of a tournament, as typed when it was generated; the defaults for a state that has none. */
function settingsOf(state: TournamentState): TournamentSettings {
  return readTournamentSettings(state.settings) ?? createDefaultSetup();
}

function rosterItem(state: TournamentState): RecapItem {
  const unit = getGameFormat(state.gameFormat)?.teamSize ? 'team' : 'player';
  const count = state.confirmedCount ?? state.players.length;
  const reserves = state.reserves.length ? ` · ${plural(state.reserves.length, 'reserve')}` : '';
  return { label: 'Roster', value: `${plural(count, unit)}${reserves}` };
}

/** A draft has no "Copy viewer link" button: its link opens nothing for a viewer. */
function viewerLinkItem(state: TournamentState): RecapItem {
  const value = isDraft(state)
    ? 'None while this is a draft: publish it first'
    : 'Copy it with “Copy viewer link”, at the top';
  return { label: 'Viewer link', value };
}

/**
 * The settings fixed since the start, grouped for the running Admin: only the ones that apply to this format
 * (the Setup form's own rule, `visibleFormatFields`), then the roster and the viewer link.
 */
export function settingsRecapGroups(state: TournamentState): RecapGroup[] {
  const settings = settingsOf(state);
  const shown = visibleFormatFields(settings);
  // "Games in all" is optional: it is listed only when it was typed.
  const isListed = (field: RecapField) => field !== 'gamesTarget' || settings.gamesTarget.trim() !== '';
  const fields = (Object.keys(RECAP) as RecapField[]).filter((field) => shown.has(field) && isListed(field));
  const groups: RecapGroup[] = TITLES.map((title) => ({
    title,
    items: fields
      .filter((field) => RECAP[field].group === title)
      .map((field) => ({
        label: typeof RECAP[field].label === 'function' ? RECAP[field].label(settings) : RECAP[field].label,
        value: RECAP[field].value(settings, state),
      })),
  })).filter((group) => group.items.length > 0);
  groups.push({
    title: 'ROSTER AND SHARING',
    items: [rosterItem(state), viewerLinkItem(state)],
  });
  return groups;
}
