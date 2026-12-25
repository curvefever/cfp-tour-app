import { isAppWrittenLogic } from '../../../domain/tournament/app-written-bracket';
import { formHasEntryRound } from '../../../domain/tournament/entry-round';
import { getGameFormat } from '../../../domain/tournament/formats';
import { matchResultsAllowed } from '../../../domain/tournament/match-results';
import type { MatchSettings, RoundStage } from '../../../domain/tournament/round-match-formats';
import type { PersistedSetup, TournamentSettings } from '../../../domain/tournament/types';
import { matchFormatToken, parseMatchFormatToken } from '../../../domain/tournament/match-format';
import { isHeadToHead } from './format-change-rules';

/** A setting of the Setup form. */
export type FormatField = keyof TournamentSettings;

/** What decides which settings apply: the format, the schedule logic, the pooling phase and the scoring system. */
export type FormatChoices = Pick<
  PersistedSetup,
  'gameFormat' | 'scheduleLogic' | 'poolingPhase' | 'scoring'
> &
  Partial<Pick<PersistedSetup, 'oddCountStrategy'>>;

/** How Setup and the Admin recap word the choices of the draw publication and the round-robin settings. */
export const DRAW_PUBLICATION_LABELS = {
  adaptive: 'Adaptive — reseeded live from real results each round',
  fixed: 'Fixed — full schedule published upfront, no live reseeding',
} as const;

export const ROUND_ROBIN_LABELS = {
  single: 'Single — every pair meets once',
  double: 'Double — every pair meets twice',
} as const;

/** How Setup and the Admin recap word how a group stage sends teams to the bracket. */
export const GROUP_EXIT_LABELS = {
  'per-group': 'Qualifiers per group',
  'even-split': 'Advance to bracket — even split',
  'fair-cut': 'Advance to bracket — fair cut',
} as const;

/** "Single game" or "3 games (sum)": how a Semis or Finals game count is worded. */
export function gamesLabel(games: number): string {
  return games === 1 ? 'Single game' : `${games} games (sum)`;
}

export { bracketStageLabel } from '../../../domain/tournament/round-match-formats';

/** The format the setup gives a stage, worded as the stage's select words it. */
export function stageFormatLabel(stage: RoundStage, setup: MatchSettings): string {
  const [games, bestOf] = {
    pooling: [setup.poolingGames, setup.poolingBestOf],
    bracket: [setup.bracketGames, setup.bracketBestOf],
    losers: [setup.losersGames, setup.losersBestOf],
    semis: [setup.semisGames, setup.semisBestOf],
    finals: [setup.finalsGames, setup.finalsBestOf],
  }[stage];
  return matchLabelOf(Number.parseInt(games, 10) || 1, Number.parseInt(bestOf, 10) || undefined);
}

/** The select value an override token stands for ("BO3" is "bo3", "GAMES 2" is "2"), '' for none. */
export function overrideSelectValue(token: string): string {
  const match = parseMatchFormatToken(token);
  if (!match) return '';
  return match.bestOf === undefined ? String(match.games) : `bo${match.bestOf}`;
}

/** The override token a select value stands for, '' for the stage's own format. */
export function overrideTokenOf(value: string): string {
  if (!value) return '';
  return value.startsWith('bo')
    ? matchFormatToken({ games: 1, bestOf: Number(value.slice(2)) })
    : matchFormatToken({ games: Number(value) });
}

/** The value of the Finals format select's "Uneven wins" option. */
export const UNEVEN_WINS_VALUE = 'wins';

/** The Best of N the Semis and Finals format selects offer. */
export const SETUP_BEST_OF = [3, 5, 7];

/** "Single game", "3 games (sum)" or "Best of 3": how the Semis or Finals format is worded. */
export function matchLabelOf(games: number, bestOf: number | undefined): string {
  return bestOf === undefined ? gamesLabel(games) : `Best of ${bestOf}`;
}

/** The value of a Semis or Finals format select: the number of summed games, or "bo3" for a Best of 3. */
export function matchSelectValue(games: string, bestOf: string): string {
  return bestOf.trim() ? `bo${bestOf.trim()}` : games;
}

/** What a select value sets: summed games clear the Best of N, a Best of N leaves the games as they were. */
export function matchFromSelectValue(value: string): { games?: string; bestOf: string } {
  return value.startsWith('bo') ? { bestOf: value.slice(2) } : { games: value, bestOf: '' };
}

/**
 * The settings of the Setup form that apply to these choices: the ones the Format panel shows (and the
 * waterfall panel, for the graph). The Setup form and the running Admin's recap both read this list, so
 * a setting is shown, or hidden, in both at once.
 */
export function visibleFormatFields(choices: FormatChoices): ReadonlySet<FormatField> {
  const { poolingPhase } = choices;
  // The entry round is a scored table: the scoring fields apply as they do after a qualification table.
  const scoredPhase = formHasEntryRound(choices) ? 'qual-table' : poolingPhase;
  const format = getGameFormat(choices.gameFormat);
  const isRace = choices.scheduleLogic === 'double-elimination';
  const isSingle = choices.scheduleLogic === 'single-elimination';
  const isShared = choices.scheduleLogic === 'double-elimination-shared-final';
  const isDouble = isRace || isShared;
  const isKings = choices.scheduleLogic === 'kings-valley';
  const isUpperLower = choices.scheduleLogic === 'upper-lower';
  // A layered bracket reads the same three selects as the upper and lower bracket, and works out how many it takes.
  const isLayered = choices.scheduleLogic === 'layered';
  const isAppWritten = isAppWrittenLogic(choices.scheduleLogic);
  const fields = new Set<FormatField>([
    'gameFormat',
    'scheduleLogic',
    'poolingPhase',
    'scoring',
    'poolingGames',
    'poolingBestOf',
    'matchOverrides',
  ]);
  const add = (condition: boolean, ...added: FormatField[]) => {
    if (condition) added.forEach((field) => fields.add(field));
  };
  add(Boolean(format?.teamSize), 'teamScoringRule');
  add(poolingPhase === 'qual-table' || poolingPhase === 'swiss', 'drawPublication');
  add(poolingPhase === 'group-stage', 'groupSize', 'roundRobinMode', 'groupExit');
  // After a group stage the exit (qualifiers per group, or the total) is what an upper and lower bracket takes automatically.
  add(poolingPhase === 'group-stage', 'qualifiersPerGroup');
  add(poolingPhase === 'qual-table' || poolingPhase === 'swiss', 'nonCountingRounds');
  // An upper and lower bracket has its own optional "Advance to bracket" after any pooling phase; left empty it reads the pooling setting (qualAdv, 24 by default, behind its placeholder).
  add((poolingPhase === 'qual-table' || poolingPhase === 'swiss') && !isAppWritten, 'qualAdv');
  add(isUpperLower && poolingPhase !== 'none', 'upperLowerAdvance', 'upperLowerUpper');
  // The Final's uneven wins: an upper and lower, layered or ladder bracket of a head-to-head format (two finalists).
  const unevenFinal =
    (isUpperLower || isLayered || choices.scheduleLogic === 'ladder') && isHeadToHead(format);
  add(unevenFinal, 'finalsUnevenWins', 'finalsUpperWins', 'finalsLowerWins');
  add(isLayered, 'layeredExpected', 'layeredInBracket', 'layeredRounds', 'layeredLevels', 'layeredTop');
  add(isLayered, 'layeredTopCounts', 'layeredSemiOthers');
  // "Games in all" is set in the versions panel, not the Format panel; the recap lists it once it is typed.
  add(isAppWritten, 'gamesTarget');
  add(
    choices.scheduleLogic === 'ladder',
    'ladderExpected',
    'ladderInLadder',
    'ladderRounds',
    'ladderOutCounts',
  );
  add((format?.supportedOddCountStrategies?.length ?? 0) > 1, 'oddCountStrategy');
  add(scoredPhase !== 'none' && choices.scoring === 'positional-points', 'positionalPointsTable');
  add(
    choices.scoring === 'match-results' &&
      matchResultsAllowed(scoredPhase, choices.gameFormat, choices.oddCountStrategy),
    'matchResultPoints',
    'tieMargin',
  );
  add(isRace, 'grandFinalWbTarget', 'grandFinalLbTarget');
  add(!isRace, 'finalsGames', 'finalsBestOf');
  add(isSingle || isDouble || isKings || isAppWritten, 'bracketGames', 'bracketBestOf');
  add(isDouble, 'losersGames', 'losersBestOf');
  add(isSingle, 'semisOverride');
  add(isSingle || isAppWritten, 'semisGames', 'semisBestOf');
  add(isShared, 'lbQualifiers');
  add(isSingle || isShared, 'finalOverride', 'eliminationRoundTargets', 'eliminationSeedingOverrides');
  add(poolingPhase === 'qual-table', 'qualRoundsOverride');
  add(poolingPhase === 'swiss', 'swissRoundsOverride');
  add(choices.scheduleLogic === 'waterfall-bracket', 'waterfallGraph', 'waterfallNumberedFrom');
  return fields;
}
