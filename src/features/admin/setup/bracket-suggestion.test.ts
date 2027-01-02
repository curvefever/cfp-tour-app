import { describe, expect, it } from 'vitest';
import { planLadderFor } from '../../../domain/tournament/ladder-form';
import { planLayeredFor } from '../../../domain/tournament/layered-form';
import { UNEVEN_WINS_ON } from '../../../domain/tournament/finals-wins';
import { roundsBeforeBracket } from '../../../domain/tournament/pooling-rounds';
import { newTournamentSetup } from '../../../domain/tournament/state-defaults';
import type { GameFormatKey, PersistedSetup } from '../../../domain/tournament/types';
import { ladderFrom, suggestedBracket, takesEnough, type Suggestion } from './bracket-suggestion';
import { setupAfterFormatChange } from './format-change-rules';

/** A new tournament's Setup after choosing the format. */
const formOf = (gameFormat: GameFormatKey, setup: Partial<PersistedSetup> = {}): PersistedSetup => ({
  ...setupAfterFormatChange(newTournamentSetup(), gameFormat),
  ...setup,
});

/** "30/39, 11": those in the suggested plan's bracket, those expected to play, and its rounds in all. */
function figuresOf(form: PersistedSetup, count: number, { logic, typed }: Suggestion): string {
  const changed = typed ? { ...form, [typed.field]: typed.value } : form;
  const rounds = (bracketRounds: number) => roundsBeforeBracket(changed, count) + bracketRounds;
  if (logic === 'ladder') {
    const planned = planLadderFor(changed, count);
    if (!planned.ok) throw new Error(planned.message);
    const { inLadder, play, bracketRounds } = planned.plan;
    return `${inLadder.value}/${play.value}, ${rounds(bracketRounds.value)}`;
  }
  const planned = planLayeredFor(changed, count);
  if (!planned.ok) throw new Error(planned.message);
  const { inBracket, play, bracketRounds } = planned.plan;
  return `${inBracket.value}/${play.value}, ${rounds(bracketRounds.value)}`;
}

const WHY: ReadonlyArray<readonly [RegExp, string]> = [
  [/^In simulations the ladder ranked the strongest best at this length\./, 'best'],
  [/^The app has no ladder for this field\./, 'no ladder'],
  [/^The app plans no ladder of 12 rounds or fewer in all for this field\./, 'none short enough'],
  [/^A ladder of \d+ rounds in all takes only (\d+) of the (\d+) /, 'takes $1 of $2'],
  [/^In simulations a ladder of \d+ rounds in all did not rank clearly better\./, 'not better'],
];

/** The reason in short: which of its sentences it is. */
function whyOf(reason: string): string {
  const [pattern, short] = WHY.find(([sentence]) => sentence.test(reason)) ?? [/.*/, reason];
  const found = pattern.exec(reason);
  return short.replace(/\$(\d)/g, (_, group) => found?.[Number(group)] ?? '');
}

/** "ladder 8 rounds 36/48, 12 (best)", or "none". */
function suggestedAt(form: PersistedSetup, count: number): string {
  const suggestion = suggestedBracket(form, count);
  if (!suggestion) return 'none';
  const { logic, typed, reason } = suggestion;
  const rounds = typed ? ` ${typed.value} rounds` : '';
  return `${logic}${rounds} ${figuresOf(form, count, suggestion)} (${whyOf(reason)})`;
}

const bracketOf = (form: PersistedSetup, count: number) => {
  const suggestion = suggestedBracket(form, count);
  return suggestion && [suggestion.logic, suggestion.typed?.value ?? 'own'];
};

describe('the suggested bracket of a new tournament', () => {
  it.each<[number, RegExp]>([
    [14, /^none$/],
    [15, /^layered .*\(no ladder\)$/],
    [23, /^layered .*\(not better\)$/],
    [27, /^layered .*\(not better\)$/],
    [31, /^ladder 23\/28, 10 \(best\)$/],
    [37, /^ladder 26\/33, 10 \(best\)$/],
    [43, /^ladder 30\/39, 11 \(best\)$/],
    [48, /^ladder 30\/43, 10 \(best\)$/],
    [49, /^layered .*\(takes 30 of 44\)$/],
    [50, /^ladder .*\(best\)$/],
    [53, /^ladder 8 rounds 36\/48, 12 \(best\)$/],
    [64, /^layered .*\(none short enough\)$/],
  ])('FFA at %i registered', (count, expected) => {
    expect(suggestedAt(formOf('ffa-individual'), count)).toMatch(expected);
  });

  it.each<[number, RegExp]>([
    [23, /^layered .*\(not better\)$/],
    [31, /^ladder 24\/28, 11 \(best\)$/],
    [37, /^ladder 28\/33, 12 \(best\)$/],
    [43, /^ladder 8 rounds 28\/39, 12 \(best\)$/],
    [45, /^layered .*\(takes 28 of 41\)$/],
    [53, /^layered .*\(takes 28 of 48\)$/],
  ])('2v2v2v2 at %i registered', (count, expected) => {
    expect(suggestedAt(formOf('team-2v2v2v2'), count)).toMatch(expected);
  });

  describe.each<GameFormatKey>(['team-2v2v2', 'team-3v3v3'])('%s', (gameFormat) => {
    it.each<[number, RegExp]>([
      [23, /^layered .*\(not better\)$/],
      [31, /^layered 21\/28, 10 \(not better\)$/],
      [37, /^layered .*\(takes 21 of 33\)$/],
      [43, /^layered .*\(takes 21 of 39\)$/],
      [53, /^layered .*\(takes 21 of 48\)$/],
    ])('at %i registered', (count, expected) => {
      expect(suggestedAt(formOf(gameFormat), count)).toMatch(expected);
    });
  });

  describe.each<GameFormatKey>(['individual-1v1', 'team-2v2', 'team-5v5'])(
    '%s after a Swiss',
    (gameFormat) => {
      it.each<[number, RegExp]>([
        [9, /^layered \d+\/8, \d+ \(not better\)$/],
        [23, /^layered .*\(takes 12 of 21\)$/],
        [31, /^layered .*\(takes 12 of 28\)$/],
        [37, /^layered .*\(takes 12 of 33\)$/],
        [43, /^layered 7 rounds 32\/39, 12 \(/],
        [80, /^layered \d+\/72, \d+ \(/],
      ])('at %i registered', (count, expected) => {
        expect(suggestedAt(formOf(gameFormat), count)).toMatch(expected);
      });
    },
  );

  it('says why in one sentence, with the ladder’s own rounds, numbers and unit', () => {
    const reasonAt = (gameFormat: GameFormatKey, count: number) =>
      suggestedBracket(formOf(gameFormat), count)?.reason;
    expect(reasonAt('ffa-individual', 31)).toBe(
      'In simulations the ladder ranked the strongest best at this length.',
    );
    expect(reasonAt('team-2v2v2', 43)).toBe(
      'A ladder of 12 rounds in all takes only 21 of the 39 teams expected to play.',
    );
    expect(reasonAt('team-2v2v2', 31)).toBe(
      'In simulations a ladder of 12 rounds in all did not rank clearly better.',
    );
    expect(reasonAt('ffa-individual', 64)).toBe(
      'The app plans no ladder of 12 rounds or fewer in all for this field.',
    );
    expect(reasonAt('ffa-individual', 15)).toBe('The app has no ladder for this field.');
  });

  it('adds the rounds of a layered bracket that is over 12 of them', () => {
    expect(suggestedBracket(formOf('individual-1v1'), 80)?.reason).toBe(
      'A ladder of 12 rounds in all takes only 12 of the 72 players expected to play. The layered bracket takes 13 rounds in all.',
    );
  });
});

describe('the sentence with numbers typed for the ladder', () => {
  const NONE = 'The app plans no ladder with the numbers typed in.';

  it.each<[string, Partial<PersistedSetup>, string]>([
    ['20 “Bracket rounds”', { ladderRounds: '20' }, NONE],
    ['“Bracket rounds” that are no number', { ladderRounds: 'abc' }, NONE],
    ['50 “In the ladder”', { ladderInLadder: '50' }, NONE],
    ['60 “Expected to play”', { ladderExpected: '60' }, NONE],
    ['a number out typed for round 5', { ladderOutCounts: 'Round 5: 8' }, NONE],
    [
      '44 “In the ladder”, too long for 12 rounds',
      { ladderInLadder: '44' },
      'The app plans no ladder of 12 rounds or fewer in all with the numbers typed in.',
    ],
    [
      '32 “In the ladder”, under 70%',
      { ladderInLadder: '32' },
      'With the numbers typed in, a ladder of 12 rounds in all takes only 32 of the 48 players expected to play.',
    ],
  ])('speaks of them, not of the field, with %s at FFA 53', (_name, setup, reason) => {
    expect(suggestedBracket(formOf('ffa-individual', setup), 53)?.reason).toBe(reason);
  });

  it('speaks of them with “Games in all” at 10: 2v2v2v2 at 43', () => {
    expect(suggestedBracket(formOf('team-2v2v2v2', { gamesTarget: '10' }), 43)?.reason).toBe(
      'With the numbers typed in, a ladder of 8 rounds in all takes only 12 of the 39 teams expected to play.',
    );
  });
});

describe('a length the organiser typed', () => {
  it.each<[string, Partial<PersistedSetup>, string]>([
    ['“Bracket rounds” at 9', { ladderRounds: '9' }, '36/48, 13'],
    ['“Games in all” at 16', { gamesTarget: '16' }, '40/48, 14'],
  ])('is judged as it is, with %s at FFA 53', (_name, setup, figures) => {
    const form = formOf('ffa-individual', setup);
    expect(bracketOf(form, 53)).toEqual(['ladder', 'own']);
    expect(figuresOf(form, 53, suggestedBracket(form, 53)!)).toBe(figures);
  });

  it('is each bracket’s own: the layered bracket’s "Bracket rounds" leaves the ladder’s to the app', () => {
    expect(bracketOf(formOf('ffa-individual', { layeredRounds: '8' }), 53)).toEqual(['ladder', '8']);
  });
});

describe('the length from which the ladder is suggested', () => {
  const lengths = [
    [23, 12],
    [31, 17],
    [37, 9],
  ] as const;

  it.each([
    [12, 12],
    [23, 12],
    [27, 17],
    [31, 17],
    [34, 17],
    [37, 9],
    [80, 9],
  ])('at %i registered is %i rounds: the longer of the simulated counts around it', (count, rounds) => {
    expect(ladderFrom(lengths, count)).toBe(rounds);
  });
});

describe('the share a ladder has to take', () => {
  it('is 70% as a rounded percentage: 30 of 43 (69.8%) passes, 30 of 44 (68%) does not', () => {
    expect(takesEnough(30, 43)).toBe(true);
    expect(takesEnough(30, 44)).toBe(false);
    expect(takesEnough(7, 10)).toBe(true);
  });
});

describe('where nothing was simulated', () => {
  it.each<[string, GameFormatKey, Partial<PersistedSetup>]>([
    ['FFA with no pooling phase', 'ffa-individual', { poolingPhase: 'none' }],
    ['1v1 with no pooling phase', 'individual-1v1', { poolingPhase: 'none' }],
    ['1v1 after groups', 'individual-1v1', { poolingPhase: 'group-stage' }],
    ['1v1 after a qualification table', 'individual-1v1', { poolingPhase: 'qual-table' }],
    ['rooms of five', 'team-2v2v2v2v2', {}],
  ])('suggests nothing: %s', (_name, gameFormat, setup) => {
    expect(suggestedBracket(formOf(gameFormat, setup), 31)).toBeNull();
  });
});

describe('the note on match formats that were not simulated', () => {
  const NOTE = 'The simulations played one game a round and three in the Final, not these match formats.';
  const reasonOf = (gameFormat: GameFormatKey, count: number, setup: Partial<PersistedSetup> = {}) =>
    suggestedBracket(formOf(gameFormat, setup), count)!.reason;

  const OTHER_FORMATS: ReadonlyArray<readonly [string, Partial<PersistedSetup>]> = [
    ['pooling rounds of 2 games', { poolingGames: '2' }],
    ['bracket rounds Best of 3', { bracketBestOf: '3' }],
    ['semi-finals of 2 games', { semisGames: '2' }],
    ['a Final of 2 games', { finalsGames: '2' }],
    ['a Final Best of 5', { finalsBestOf: '5' }],
    ['one round override', { matchOverrides: 'Round 99: BO3' }],
  ];

  describe.each<[string, GameFormatKey, number]>([
    ['ladder', 'ffa-individual', 37],
    ['layered', 'team-2v2v2', 43],
  ])('on a %s: %s at %i', (logic, gameFormat, count) => {
    it('is not there for a new tournament', () => {
      expect(suggestedBracket(formOf(gameFormat), count)?.logic).toBe(logic);
      expect(reasonOf(gameFormat, count)).not.toContain(NOTE);
    });

    it.each(OTHER_FORMATS)('follows the reason with %s', (_what, setup) => {
      expect(reasonOf(gameFormat, count, setup)).toBe(`${reasonOf(gameFormat, count)} ${NOTE}`);
    });

    it('is not there for a losers round format alone, which neither plays', () => {
      expect(reasonOf(gameFormat, count, { losersBestOf: '3', losersGames: '2' })).not.toContain(NOTE);
    });

    it('is not there for uneven wins left in the form of a format that has none', () => {
      expect(reasonOf(gameFormat, count, { finalsUnevenWins: UNEVEN_WINS_ON })).not.toContain(NOTE);
    });
  });

  it('follows the reason with uneven wins at 1v1', () => {
    const plain = reasonOf('individual-1v1', 43);
    expect(plain).not.toContain(NOTE);
    expect(reasonOf('individual-1v1', 43, { finalsUnevenWins: UNEVEN_WINS_ON })).toBe(`${plain} ${NOTE}`);
  });

  it('reads the formats of the suggested bracket, not of the schedule logic chosen', () => {
    // A Custom bracket has no bracket rounds format of its own in Setup; the ladder suggested here plays it.
    const setup = { scheduleLogic: 'waterfall-bracket', bracketBestOf: '3' } as const;
    expect(reasonOf('ffa-individual', 37, setup)).toContain(NOTE);
  });
});
