import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import {
  USUAL_FORM_VALUES,
  cleanAlternativesFor,
  differsFromUsualValues,
  layeredByHand,
  layeredGamesOf,
  layeredTypedOf,
  planLayeredFor,
  planLayeredForUncached,
  usualValuesOf,
} from '../layered-form';
import { bracketGames, USUAL_GAMES } from '../layered-plan';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { rosterFor, testRuntime } from './test-fixtures';

/** The form of a layered bracket: its typed numbers, the games it counts, "Adjust rounds by hand". */

type Setup = Parameters<typeof createDefaultSetup>[0];

const FFA_QUAL = { gameFormat: 'ffa-individual', poolingPhase: 'qual-table' } as const;
const ROOM = { min: 6, ideal: 8, max: 8 };

const formOf = (setup: Setup = {}) => createDefaultSetup({ scheduleLogic: 'layered', ...FFA_QUAL, ...setup });

function generate(count: number, setup: Setup = {}) {
  const form = formOf(setup);
  return generateTournament(
    createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
    form,
    testRuntime(),
  );
}

function generated(count: number, setup: Setup = {}) {
  const result = generate(count, setup);
  if (result.status !== 'generated') throw new Error(JSON.stringify(result));
  return result.state;
}

describe('the answers kept for a form', () => {
  const form = formOf({ gameFormat: 'individual-1v1', layeredInBracket: '20' });

  it('are given again, after an edit to a field no plan reads too', () => {
    const plan = planLayeredFor(form, 30);
    const alternatives = cleanAlternativesFor(form, 30);
    expect(cleanAlternativesFor(form, 30)).toBe(alternatives);
    const edited = { ...form, reserves: 'Ann', roster: 'Ben', tieMargin: '3' };
    expect(cleanAlternativesFor(edited, 30)).toBe(alternatives);
    expect(planLayeredFor(edited, 30)).toBe(plan);
  });

  it('are worked out again after an edit to a field the plan reads', () => {
    const alternatives = cleanAlternativesFor(form, 30);
    const other = cleanAlternativesFor({ ...form, layeredInBracket: '24' }, 30);
    expect([alternatives.sizes, other.sizes]).toEqual(['16 or 24', '16']);
  });
});

describe('the numbers typed into the form', () => {
  it('are none when every field is empty', () => {
    expect(layeredTypedOf(formOf(), 4)).toEqual({ ok: true, typed: {}, orphans: [] });
  });

  it('read each field as its own number', () => {
    expect(
      layeredTypedOf(
        formOf({
          layeredExpected: '26',
          layeredInBracket: '20',
          layeredRounds: '5',
          layeredLevels: '3',
          layeredTop: '14',
        }),
        4,
      ),
    ).toEqual({
      ok: true,
      typed: { play: 26, inBracket: 20, bracketRounds: 5, levels: 3, topLevel: 14 },
      orphans: [],
    });
  });

  it.each([
    [{ layeredExpected: 'many' }, 'Expected to play must be a whole number — got "many".'],
    [{ layeredInBracket: '0' }, 'In the bracket must be a whole number — got "0".'],
    [{ layeredRounds: '4.5' }, 'Bracket rounds must be a whole number — got "4.5".'],
    [{ layeredTop: '-8' }, 'Top level must be a whole number — got "-8".'],
    [{ layeredLevels: '4' }, 'Levels must be 2 or 3 — got "4".'],
  ])('refuse %j in words', (setup, message) => {
    expect(layeredTypedOf(formOf(setup), 4)).toEqual({ ok: false, message });
  });
});

describe('generating with typed numbers', () => {
  it('31 registered, 26 expected to play: 22 in the bracket, and the number the plan was made for is 26', () => {
    const state = generated(31, { layeredExpected: '26' });
    expect(state.cfg.qualAdv).toBe(22);
    expect(state.gamemodeConfig.layeredPlay).toBe(26);
  });

  it('a typed size is taken: 53 registered with 30 in the bracket', () => {
    expect(generated(53, { layeredInBracket: '30' }).cfg.qualAdv).toBe(30);
  });

  it('two levels asked of 53 registered, with the bracket rounds typed', () => {
    const state = generated(53, { layeredLevels: '2', layeredRounds: '5' });
    expect(state.rounds.filter((round) => round.isWaterfall).length).toBeGreaterThan(0);
  });

  it('refuses a typed number that is no number, in words, before anything is drawn', () => {
    expect(generate(31, { layeredExpected: 'many' })).toEqual({
      status: 'invalid',
      message: 'Expected to play must be a whole number — got "many".',
    });
  });

  it('refuses a typed bracket no plan seats, in the plan words', () => {
    expect(generate(31, { layeredInBracket: '99' })).toMatchObject({
      status: 'invalid',
      message: expect.stringMatching(/in the bracket is outside what a layered bracket takes/),
    });
  });

  it('the typed numbers are kept in the settings snapshot', () => {
    const state = generated(31, { layeredExpected: '26', layeredLevels: '2' });
    expect(state.settings).toMatchObject({ layeredExpected: '26', layeredLevels: '2', layeredTop: '' });
  });
});

describe('the games of the whole tournament, counted from the form', () => {
  it('default form: 3 table rounds of one game, single-game bracket rounds, a Final of three games', () => {
    expect(layeredGamesOf(formOf(), ROOM, 31)).toEqual({ table: 3, bracket: 1, semis: 1, final: 3 });
  });

  it('the usual values: 4 table rounds, two games for the Semi-Finals and the Final', () => {
    const games = layeredGamesOf(formOf(USUAL_FORM_VALUES), ROOM, 31);
    expect(games).toEqual({ table: 4, bracket: 1, semis: 2, final: 2 });
    expect(games).toMatchObject({
      table: USUAL_GAMES.table,
      semis: USUAL_GAMES.semis,
      final: USUAL_GAMES.final,
    });
  });

  it('counts a Best of N at the most games a full room can need', () => {
    const games = layeredGamesOf(formOf({ semisBestOf: '3', finalsBestOf: '5' }), ROOM, 31);
    expect(games.semis).toBe(9);
    expect(games.final).toBe(17);
  });

  it('counts the table rounds the form has: a rounds override and the games of the table format', () => {
    expect(layeredGamesOf(formOf({ qualRoundsOverride: '5', poolingGames: '2' }), ROOM, 31).table).toBe(10);
  });

  it('counts the games of an ordinary bracket round in the length, the first semi-final round taking the longer', () => {
    const usual = { ...USUAL_GAMES };
    expect(bracketGames(usual, 3)).toBe(12);
    expect(bracketGames({ ...usual, bracket: 1 }, 3)).toBe(12);
    // 4 table + 2 ordinary rounds of 3 + the round of the first semi-final (3) + the last semi-final (2) + the Final (2).
    expect(bracketGames({ ...usual, bracket: 3 }, 3)).toBe(4 + 6 + 3 + 2 + 2);
    // A first semi-final over more games than an ordinary round: it takes its own.
    expect(bracketGames({ table: 4, bracket: 1, semis: 3, final: 2 }, 3)).toBe(4 + 2 + 3 + 3 + 2);
  });
});

describe('the usual values', () => {
  it('differ from the default form, and from none of themselves', () => {
    expect(differsFromUsualValues(formOf(), 31)).toBe(true);
    expect(differsFromUsualValues(formOf(USUAL_FORM_VALUES), 31)).toBe(false);
  });

  it('are what the empty table fields give under the app rule, and not without the switch', () => {
    const empty = { ...USUAL_FORM_VALUES, qualRoundsOverride: '', nonCountingRounds: '' };
    expect(differsFromUsualValues(formOf({ ...empty, poolingDefaultsVersion: '1' }), 31)).toBe(false);
    expect(differsFromUsualValues(formOf(empty), 31)).toBe(true);
  });
});

describe('the usual values with an entry round', () => {
  const none = { poolingPhase: 'none', semisGames: '2', finalsGames: '2' } as const;

  it('have no table rounds to differ: only the games of the Semi-Finals and the Final can', () => {
    expect(differsFromUsualValues(formOf(none), 37)).toBe(false);
    expect(differsFromUsualValues(formOf({ ...none, semisGames: '1' }), 37)).toBe(true);
  });

  it('set only those games, and never the table rounds of a form that has none', () => {
    expect(usualValuesOf(formOf(none))).toEqual({
      semisGames: '2',
      semisBestOf: '',
      finalsGames: '2',
      finalsBestOf: '',
    });
    expect(usualValuesOf(formOf())).toBe(USUAL_FORM_VALUES);
  });
});

describe('"Adjust rounds by hand"', () => {
  it('writes the worked-out rounds with the format of each stage, the Final with none', () => {
    const text = layeredByHand(formOf({ semisBestOf: '3', bracketGames: '2' }), 31);
    if (!text.ok) throw new Error(text.message);
    expect(text.text).toContain('Semi-Final A = 8 BO3');
    expect(text.text).toContain('Semi-Final B = 8 BO3');
    expect(text.text).toContain('Round 4 - Lower = 8+7 GAMES 2');
    expect(text.text).toContain('Final = 8 FINAL\n');
  });

  it('a per-round override wins over its stage', () => {
    const text = layeredByHand(formOf({ bracketGames: '2', matchOverrides: 'Round 5 - Lower: BO5' }), 31);
    if (!text.ok) throw new Error(text.message);
    expect(text.text).toContain('Round 5 - Lower = 8 BO5');
    expect(text.text).toContain('Round 4 - Lower = 8+7 GAMES 2');
  });

  it('gives the refusal of the plan when there is no bracket', () => {
    expect(layeredByHand(formOf({ gameFormat: 'team-2v2v2' }), 6)).toMatchObject({ ok: false });
    expect(layeredByHand(formOf(), 14)).toMatchObject({ ok: false });
  });

  it.each([24, 31, 37, 43, 53])(
    'at %i registered the text, as a Custom bracket, generates the same rounds and rooms',
    (count) => {
      const text = layeredByHand(formOf(), count);
      if (!text.ok) throw new Error(text.message);
      const byHand = generated(count, { scheduleLogic: 'waterfall-bracket', waterfallGraph: text.text });
      const written = generated(count);
      const shape = (state: ReturnType<typeof generated>) =>
        state.rounds.filter((round) => round.isWaterfall).map((round) => [round.customLabel, round.rooms]);
      expect(shape(byHand)).toEqual(shape(written));
      expect(byHand.gamemodeConfig.layeredVersion).toBeUndefined();
    },
  );
});

describe('"Games in all"', () => {
  const usual = (setup: Setup = {}) => formOf({ ...USUAL_FORM_VALUES, ...setup });

  function planOf(registered: number, setup: Setup = {}) {
    const planned = planLayeredFor(usual(setup), registered);
    if (!planned.ok) throw new Error(planned.message);
    return planned.plan;
  }

  /** The games, the bracket rounds and the number in the bracket. */
  const shapeOf = (registered: number, gamesTarget: string) => {
    const plan = planOf(registered, { gamesTarget });
    return [plan.games, plan.bracketRounds.value, plan.inBracket.value];
  };

  it.each([
    // registered, then [games, bracket rounds, in the bracket] with no condition, 12, 13 and 14
    [31, [11, 4, 23], [12, 5, 24], [12, 5, 24], [12, 5, 24]],
    [37, [12, 5, 28], [12, 5, 28], [13, 6, 28], [13, 6, 28]],
    [43, [12, 5, 32], [12, 5, 32], [13, 6, 32], [14, 7, 32]],
    [53, [12, 5, 40], [12, 5, 40], [13, 6, 40], [14, 7, 40]],
  ])('%i registered: the games asked for, or the closest', (registered, none, twelve, thirteen, fourteen) => {
    expect(['', '12', '13', '14'].map((target) => shapeOf(registered, target))).toEqual([
      none,
      twelve,
      thirteen,
      fourteen,
    ]);
  });

  it('says why the bracket rounds were taken: the games met, or the closest', () => {
    expect(planOf(43, { gamesTarget: '14' }).bracketRounds).toEqual({
      value: 7,
      setBy: 'app',
      reason: '7 bracket rounds make 14 games, your games in all',
    });
    expect(planOf(31, { gamesTarget: '14' }).bracketRounds.reason).toBe(
      'the closest to your 14 games in all: 5 bracket rounds make 12',
    );
    expect(planOf(43, { gamesTarget: '6' }).bracketRounds.reason).toBe(
      'the closest to your 6 games in all: 4 bracket rounds make 11',
    );
  });

  it('left empty, changes nothing: the plan with the app’s own reason', () => {
    expect(planOf(43, { gamesTarget: '' }).bracketRounds.reason).toBe(
      'the usual 5 bracket rounds for two levels',
    );
  });

  it('keeps the app’s own plan when it already makes the games asked for, whatever else makes them', () => {
    const own = planOf(37);
    const asked = planOf(37, { gamesTarget: '12' });
    expect({ ...asked, bracketRounds: own.bracketRounds }).toEqual(own);
  });

  it('of equal games, takes the app’s own plan over typed bracket rounds that make them', () => {
    const typed = planOf(60, { layeredRounds: '5' });
    expect([typed.games, typed.inBracket.value]).toEqual([12, 45]);
    expect([planOf(60).games, planOf(60).inBracket.value]).toEqual([12, 40]);
    expect(planOf(60, { gamesTarget: '12' }).inBracket.value).toBe(40);
  });

  it('gives way to typed bracket rounds: the plan is the one without the condition', () => {
    const typed = planOf(43, { layeredRounds: '5' });
    expect(planOf(43, { layeredRounds: '5', gamesTarget: '14' })).toEqual(typed);
    expect(typed.games).toBe(12);
  });

  it('never leaves out top places typed for a round the app’s own bracket has', () => {
    // 11 games take 4 bracket rounds, which have no Round 7 - Lower.
    expect(planOf(43, { gamesTarget: '11' }).bracketRounds.value).toBe(4);
    const plan = planOf(43, { gamesTarget: '11', layeredTopCounts: 'Round 7 - Lower: 4' });
    expect(plan.topCounts).toEqual([{ round: 2, level: 'Lower', top: 4, applies: true }]);
    expect([plan.games, plan.bracketRounds.value]).toEqual([12, 5]);
  });

  it('never takes bracket rounds that leave the typed other half of Semi-Final A no choice', () => {
    expect(planOf(43, { gamesTarget: '11' }).semiOthers.value).toBe('last-semi');
    // The app's own bracket has the choice: "wait" stays a choice, at a game more than asked.
    const plan = planOf(43, { gamesTarget: '11', layeredSemiOthers: 'wait' });
    expect(plan.semiOthers).toEqual({ value: 'wait', setBy: 'organiser' });
    expect(plan.games).toBe(12);
  });

  it('names the games in all where it leaves three levels too few bracket rounds', () => {
    expect(planOf(70, { gamesTarget: '12' }).levelCount.reason).toBe(
      'two levels: three levels need at least 6 bracket rounds, and your games in all allow 5',
    );
    expect(planOf(70, { layeredRounds: '5' }).levelCount.reason).toBe(
      'two levels: three levels need at least 6 bracket rounds, and you asked for 5',
    );
  });

  it('refuses what is no number of games, in generation as in the plan', () => {
    const message = 'Games in all must be a whole number from 1 to 60 — got "a lot".';
    expect(planLayeredFor(usual({ gamesTarget: 'a lot' }), 31)).toEqual({ ok: false, message });
    expect(generate(31, { gamesTarget: 'a lot' })).toEqual({ status: 'invalid', message });
  });

  it('is read by no other schedule logic: single elimination generates whatever it says', () => {
    expect(generate(31, { scheduleLogic: 'single-elimination', gamesTarget: 'a lot' }).status).toBe(
      'generated',
    );
  });

  it('is part of what a kept plan was made from', () => {
    const gamesOf = (gamesTarget: string) => planOf(43, { gamesTarget }).games;
    expect([gamesOf('14'), gamesOf('11'), gamesOf('14')]).toEqual([14, 11, 14]);
    expect(planLayeredFor(usual({ gamesTarget: '14' }), 43)).toEqual(
      planLayeredForUncached(usual({ gamesTarget: '14' }), 43),
    );
  });
});
