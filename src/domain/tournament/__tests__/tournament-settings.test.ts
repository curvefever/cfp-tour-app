import { describe, expect, it } from 'vitest';
import type { PersistedSetup } from '../types';
import { createDefaultSetup } from '../state-defaults';
import {
  ROSTER_KEYS,
  SETTING_KEYS,
  applyTournamentSettings,
  formDiffersFromSettings,
  readTournamentSettings,
  settingsFromForm,
} from '../tournament-settings';

describe('SETTING_KEYS / ROSTER_KEYS -- key-partition invariant', () => {
  it('covers every key of createDefaultSetup() exactly once between the two lists', () => {
    const defaultKeys = Object.keys(createDefaultSetup()).sort();
    const covered = [...SETTING_KEYS, ...ROSTER_KEYS].sort();
    expect(covered).toEqual(defaultKeys);
  });
});

/** A valid value for every setting key, distinct from createDefaultSetup()'s own value for that key. */
const ALTERNATE_SETTINGS: Pick<PersistedSetup, (typeof SETTING_KEYS)[number]> = {
  scheduleLogic: 'kings-valley',
  gameFormat: 'team-2v2v2v2',
  scoring: 'positional-points',
  positionalPointsTable: '10,8,6',
  matchResultPoints: '5, 3, 2, 0',
  tieMargin: '150',
  drawPublication: 'fixed',
  poolingPhase: 'qual-table',
  poolingDefaultsVersion: '1',
  qualAdv: '16',
  nonCountingRounds: '2',
  groupSize: '5',
  roundRobinMode: 'double',
  qualifiersPerGroup: '3',
  groupExit: 'fair-cut',
  finalsGames: '5',
  semisGames: '2',
  finalsBestOf: '5',
  semisBestOf: '3',
  poolingGames: '2',
  poolingBestOf: '3',
  bracketGames: '3',
  bracketBestOf: '5',
  losersGames: '4',
  losersBestOf: '7',
  grandFinalWbTarget: '4',
  grandFinalLbTarget: '5',
  semisOverride: '12',
  finalOverride: '8',
  qualRoundsOverride: '3',
  swissRoundsOverride: '4',
  eliminationRoundTargets: '32,24',
  eliminationSeedingOverrides: 'diversity,balance',
  waterfallGraph: 'ROUNDS:\nFinal = 4 FINAL\nROUTES:',
  waterfallNumberedFrom: '4',
  upperLowerAdvance: '24',
  upperLowerUpper: '15',
  finalsUnevenWins: 'yes',
  finalsUpperWins: '2',
  finalsLowerWins: '3',
  layeredExpected: '28',
  layeredInBracket: '23',
  layeredRounds: '6',
  layeredLevels: '3',
  layeredTop: '16',
  layeredTopCounts: 'Round 6 - Middle: 3',
  layeredSemiOthers: 'wait',
  ladderExpected: '26',
  ladderInLadder: '22',
  ladderRounds: '6',
  ladderOutCounts: 'Round 6: 3',
  gamesTarget: '14',
  oddCountStrategy: 'bye',
  teamScoringRule: 'sum-members',
  matchOverrides: 'Round 2: GAMES 2\nSemis: BO3',
};

describe('settingsFromForm', () => {
  it('has no roster keys', () => {
    const form = createDefaultSetup({ roster: 'P1\nP2', reserves: 'R1', reserveIndividuals: 'I1' });
    const settings = settingsFromForm(form);
    expect(settings).not.toHaveProperty('roster');
    expect(settings).not.toHaveProperty('reserves');
    expect(settings).not.toHaveProperty('reserveIndividuals');
  });

  it('defaults lbQualifiers to "2" when the form has none', () => {
    const form = createDefaultSetup();
    expect(settingsFromForm(form).lbQualifiers).toBe('2');
  });

  it('carries an explicit lbQualifiers through', () => {
    const form = createDefaultSetup();
    expect(settingsFromForm({ ...form, lbQualifiers: '3' }).lbQualifiers).toBe('3');
  });

  it('copies every other setting field verbatim', () => {
    const form = createDefaultSetup({
      scheduleLogic: 'waterfall-bracket',
      waterfallGraph: 'ROUNDS:\nFinal = 4 FINAL\nROUTES:',
    });
    const settings = settingsFromForm(form);
    expect(settings.scheduleLogic).toBe('waterfall-bracket');
    expect(settings.waterfallGraph).toBe('ROUNDS:\nFinal = 4 FINAL\nROUTES:');
  });

  it('equals the form with the roster keys stripped and lbQualifiers defaulted, built independently of settingsFromForm itself', () => {
    const form = createDefaultSetup({
      ...ALTERNATE_SETTINGS,
      roster: 'P1\nP2',
      reserves: 'R1',
      reserveIndividuals: 'I1',
    });
    const { roster: _roster, reserves: _reserves, reserveIndividuals: _reserveIndividuals, ...rest } = form;
    expect(settingsFromForm(form)).toEqual({ ...rest, lbQualifiers: '2' });
  });
});

describe('applyTournamentSettings', () => {
  it('overwrites every setting field, keeps the current roster/reserves/reserveIndividuals, and drops qual', () => {
    const setup = createDefaultSetup({
      roster: 'P1\nP2',
      reserves: 'R1',
      reserveIndividuals: 'I1',
      qual: 'yes',
    });
    const settings = settingsFromForm(createDefaultSetup(ALTERNATE_SETTINGS));
    const result = applyTournamentSettings(setup, settings);
    for (const key of SETTING_KEYS) {
      expect(result[key]).toBe(settings[key]);
    }
    expect(result.roster).toBe('P1\nP2');
    expect(result.reserves).toBe('R1');
    expect(result.reserveIndividuals).toBe('I1');
    expect(result.qual).toBeUndefined();
  });
});

describe('readTournamentSettings', () => {
  it.each([undefined, null, 'a string', ['an', 'array']])('returns null for %j', (raw) => {
    expect(readTournamentSettings(raw)).toBeNull();
  });

  it('fills a missing key from createDefaultSetup() defaults, plus lbQualifiers "2"', () => {
    const settings = readTournamentSettings({ scheduleLogic: 'kings-valley' });
    expect(settings).not.toBeNull();
    expect(settings?.scheduleLogic).toBe('kings-valley');
    expect(settings?.gameFormat).toBe(createDefaultSetup().gameFormat);
    expect(settings?.lbQualifiers).toBe('2');
  });

  it('ignores a non-string value and an unknown key', () => {
    const settings = readTournamentSettings({ qualAdv: 42, someFutureField: 'x' });
    expect(settings).not.toBeNull();
    expect(settings?.qualAdv).toBe(createDefaultSetup().qualAdv);
    expect(settings).not.toHaveProperty('someFutureField');
  });
});

describe('formDiffersFromSettings', () => {
  const form = createDefaultSetup({ poolingPhase: 'qual-table' });
  const generatedWith = settingsFromForm(form);

  it('is false for the form the settings were taken from, whatever the roster fields say', () => {
    expect(formDiffersFromSettings(generatedWith, { ...form, roster: 'P1\nP2' })).toBe(false);
  });

  it('is true once a setting or "LB qualifiers" differs', () => {
    expect(formDiffersFromSettings(generatedWith, { ...form, qualAdv: '30' })).toBe(true);
    expect(formDiffersFromSettings(generatedWith, { ...form, lbQualifiers: '3' })).toBe(true);
  });

  it('reads a snapshot that lacks a newer setting at its default', () => {
    const { poolingDefaultsVersion: _switch, ...older } = generatedWith;
    expect(formDiffersFromSettings(older, form)).toBe(false);
  });

  it('is false with no stored settings', () => {
    expect(formDiffersFromSettings(undefined, form)).toBe(false);
  });
});

describe('a Best-of round in the settings copy', () => {
  it('copies the graph text with its BO and GAMES tokens verbatim', () => {
    const graph = 'ROUNDS:\nSemi = 2 BO3 COLUMN 2\nFinal = 2 FINAL BO5\nROUTES:\nSemi: 1->Final';
    const settings = settingsFromForm(
      createDefaultSetup({ scheduleLogic: 'waterfall-bracket', waterfallGraph: graph }),
    );
    expect(settings.waterfallGraph).toBe(graph);
  });
});

describe('the stage match formats and the round overrides in the settings copy', () => {
  const form = createDefaultSetup(ALTERNATE_SETTINGS);

  it('round-trips every field through the snapshot, a stored copy and Copy settings', () => {
    const snapshot = settingsFromForm(form);
    expect(snapshot).toMatchObject({
      poolingGames: '2',
      poolingBestOf: '3',
      bracketGames: '3',
      bracketBestOf: '5',
      losersGames: '4',
      losersBestOf: '7',
      matchOverrides: 'Round 2: GAMES 2\nSemis: BO3',
    });
    const stored = JSON.parse(JSON.stringify(snapshot)) as unknown;
    expect(readTournamentSettings(stored)).toEqual(snapshot);
    const copied = applyTournamentSettings(createDefaultSetup({ roster: 'P1' }), snapshot);
    expect(copied).toMatchObject({
      poolingGames: '2',
      losersBestOf: '7',
      matchOverrides: snapshot.matchOverrides,
    });
  });

  it('reads a settings snapshot without them as one game everywhere and no overrides', () => {
    expect(readTournamentSettings({})).toMatchObject({
      poolingGames: '1',
      poolingBestOf: '',
      bracketGames: '1',
      losersGames: '1',
      matchOverrides: '',
    });
  });
});

describe('the pooling switch in the settings copy', () => {
  it('goes through the snapshot, a stored copy and Copy settings', () => {
    const snapshot = settingsFromForm(createDefaultSetup({ poolingDefaultsVersion: '1' }));
    const stored = JSON.parse(JSON.stringify(snapshot)) as unknown;
    expect(readTournamentSettings(stored)?.poolingDefaultsVersion).toBe('1');
    expect(applyTournamentSettings(createDefaultSetup(), snapshot).poolingDefaultsVersion).toBe('1');
  });

  it('reads a snapshot without it as the older rule, and copying that ends the app rule', () => {
    const settings = readTournamentSettings({ poolingPhase: 'qual-table' });
    expect(settings?.poolingDefaultsVersion).toBe('');
    const copied = applyTournamentSettings(createDefaultSetup({ poolingDefaultsVersion: '1' }), settings!);
    expect(copied.poolingDefaultsVersion).toBe('');
  });
});
