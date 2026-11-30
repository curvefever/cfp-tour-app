import { createDefaultSetup } from './state-defaults';
import type { PersistedSetup, TournamentSettings } from './types';

/**
 * Every TournamentSettings key except `lbQualifiers` (outside PersistedSetup
 * -- see GenerationForm in generation.ts). Written out explicitly, not
 * spread-and-delete, so the key-partition invariant test below (against
 * ROSTER_KEYS) catches a new Setup field left out of both lists.
 */
export const SETTING_KEYS = [
  'scheduleLogic',
  'gameFormat',
  'scoring',
  'positionalPointsTable',
  'matchResultPoints',
  'tieMargin',
  'drawPublication',
  'poolingPhase',
  'poolingDefaultsVersion',
  'qualAdv',
  'nonCountingRounds',
  'groupSize',
  'roundRobinMode',
  'qualifiersPerGroup',
  'groupExit',
  'finalsGames',
  'semisGames',
  'finalsBestOf',
  'semisBestOf',
  'poolingGames',
  'poolingBestOf',
  'bracketGames',
  'bracketBestOf',
  'losersGames',
  'losersBestOf',
  'matchOverrides',
  'grandFinalWbTarget',
  'grandFinalLbTarget',
  'semisOverride',
  'finalOverride',
  'qualRoundsOverride',
  'swissRoundsOverride',
  'eliminationRoundTargets',
  'eliminationSeedingOverrides',
  'waterfallGraph',
  'waterfallNumberedFrom',
  'upperLowerAdvance',
  'upperLowerUpper',
  'finalsUnevenWins',
  'finalsUpperWins',
  'finalsLowerWins',
  'layeredExpected',
  'layeredInBracket',
  'layeredRounds',
  'layeredLevels',
  'layeredTop',
  'layeredTopCounts',
  'layeredSemiOthers',
  'ladderExpected',
  'ladderInLadder',
  'ladderRounds',
  'ladderOutCounts',
  'gamesTarget',
  'oddCountStrategy',
  'teamScoringRule',
] as const satisfies readonly (keyof PersistedSetup)[];

/** The three PersistedSetup fields a settings snapshot never carries. */
export const ROSTER_KEYS = [
  'roster',
  'reserves',
  'reserveIndividuals',
] as const satisfies readonly (keyof PersistedSetup)[];

const DEFAULT_LB_QUALIFIERS = '2';

export function settingsFromForm(form: PersistedSetup & { lbQualifiers?: string }): TournamentSettings {
  const settings: Record<string, string> = { lbQualifiers: form.lbQualifiers ?? DEFAULT_LB_QUALIFIERS };
  for (const key of SETTING_KEYS) {
    settings[key] = form[key];
  }
  return settings as unknown as TournamentSettings;
}

/** `null` unless `raw` is a plain object -- e.g. a state with no `settings` (no Generate has run), or a non-object value. */
export function readTournamentSettings(raw: unknown): TournamentSettings | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const defaults = createDefaultSetup();
  const settings: Record<string, string> = { lbQualifiers: DEFAULT_LB_QUALIFIERS };
  for (const key of SETTING_KEYS) {
    settings[key] = defaults[key];
  }
  for (const key of [...SETTING_KEYS, 'lbQualifiers'] as const) {
    const value = record[key];
    if (typeof value === 'string') settings[key] = value;
  }
  return settings as unknown as TournamentSettings;
}

/**
 * Whether the Setup form now asks for something else than the settings a schedule was generated with. False for a
 * schedule with no stored settings: there is nothing to compare with.
 */
export function formDiffersFromSettings(
  generatedWith: unknown,
  form: PersistedSetup & { lbQualifiers?: string },
): boolean {
  const generated = readTournamentSettings(generatedWith);
  if (!generated) return false;
  const now = settingsFromForm(form);
  return [...SETTING_KEYS, 'lbQualifiers' as const].some((key) => generated[key] !== now[key]);
}

/** Every setting key from `settings`, the roster fields from `setup`, and no `qual` key (`poolingPhase` decides). */
export function applyTournamentSettings(setup: PersistedSetup, settings: TournamentSettings): PersistedSetup {
  const next: PersistedSetup = { ...setup };
  for (const key of SETTING_KEYS) {
    (next as unknown as Record<string, string>)[key] = settings[key];
  }
  delete next.qual;
  return next;
}
