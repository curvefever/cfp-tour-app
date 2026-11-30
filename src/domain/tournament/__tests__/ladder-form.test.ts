import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import {
  LADDER_FORMATS,
  LADDER_POOLING_PHASES,
  ladderByHand,
  ladderGateRefusal,
  ladderTypedOf,
  planLadderFor,
  planLadderForUncached,
} from '../ladder-form';
import { generateTournament } from '../generation';
import { createDefaultTournamentState } from '../state-defaults';
import { FIRST_LADDER_ROUND, builtLadder, generateLadder, ladderForm } from './ladder-test-support';
import { rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';

/** The form of a ladder: where it is offered, its typed numbers, "Adjust rounds by hand". */

const OTHERS =
  'the upper and lower bracket, single elimination or the Custom bracket (built by hand) instead';

describe('where a ladder is offered', () => {
  it('is written for free-for-all rooms after a qualification table, in two lists', () => {
    expect(LADDER_FORMATS).toEqual(['ffa-individual']);
    expect(LADDER_POOLING_PHASES).toEqual(['qual-table']);
    expect(ladderGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'qual-table' })).toBeNull();
  });

  it.each([
    ['swiss', 'after a Swiss'],
    ['group-stage', 'after a group stage'],
    ['none', 'without a pooling phase'],
  ] as const)('refuses the pooling phase "%s" in words that name the alternatives', (poolingPhase, where) => {
    const message = `A ladder cannot be written ${where} yet: it follows the qualification table. Choose a qualification table, or pick Kings Valley, ${OTHERS}.`;
    expect(ladderGateRefusal({ gameFormat: 'ffa-individual', poolingPhase })).toBe(message);
    expect(generateLadder(31, { poolingPhase })).toEqual({ status: 'invalid', message });
  });

  it('refuses a team format, naming Kings Valley, which plays it', () => {
    expect(ladderGateRefusal({ gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table' })).toBe(
      `A ladder is not available for 2v2v2v2 yet: it is written for FFA. Please pick Kings Valley, ${OTHERS}.`,
    );
  });

  it('refuses head to head without naming Kings Valley, which does not play it', () => {
    expect(ladderGateRefusal({ gameFormat: 'individual-1v1', poolingPhase: 'qual-table' })).toBe(
      `A ladder is not available for 1v1 yet: it is written for FFA. Please pick ${OTHERS}.`,
    );
  });
});

describe('the numbers typed into the form', () => {
  it('are none when every field is empty', () => {
    expect(ladderTypedOf(ladderForm(), FIRST_LADDER_ROUND)).toEqual({ ok: true, typed: {}, orphans: [] });
  });

  it('read each field as its own number, and each line out of a round by its round', () => {
    const form = ladderForm({
      ladderExpected: '26',
      ladderInLadder: ' 22 ',
      ladderRounds: '5',
      ladderOutCounts: 'Round 6: 3\nRound 5: 2',
    });
    expect(ladderTypedOf(form, FIRST_LADDER_ROUND)).toEqual({
      ok: true,
      typed: {
        play: 26,
        inLadder: 22,
        bracketRounds: 5,
        outCounts: [
          { round: 1, out: 3 },
          { round: 0, out: 2 },
        ],
      },
      orphans: [],
    });
  });

  it('keeps a line for a name no ladder round can have aside: it no longer applies', () => {
    const form = ladderForm({ ladderOutCounts: 'Round 4: 3\nSemi-Final A: 2' });
    expect(ladderTypedOf(form, FIRST_LADDER_ROUND)).toEqual({
      ok: true,
      typed: {},
      orphans: [
        { name: 'Round 4', value: '3' },
        { name: 'Semi-Final A', value: '2' },
      ],
    });
  });

  it.each([
    [{ ladderExpected: 'ten' }, 'Expected to play must be a whole number — got "ten".'],
    [{ ladderInLadder: '0' }, 'In the ladder must be a whole number — got "0".'],
    [{ ladderRounds: '5.5' }, 'Bracket rounds must be a whole number — got "5.5".'],
    [{ ladderOutCounts: 'Round 6: two' }, 'The number out in Round 6 must be a whole number — got "two".'],
  ] as Array<[Setup, string]>)('refuses %j', (setup, message) => {
    expect(ladderTypedOf(ladderForm(setup), FIRST_LADDER_ROUND)).toEqual({ ok: false, message });
    expect(generateLadder(31, setup)).toEqual({ status: 'invalid', message });
  });

  it('numbers the rounds on from the table of the form', () => {
    const three = planLadderFor(ladderForm({ qualRoundsOverride: '3' }), 31);
    expect(three.ok && three.firstRound).toBe(4);
    const four = planLadderFor(ladderForm(), 31);
    expect(four.ok && [four.firstRound, four.plan.games]).toEqual([5, 13]);
  });

  it('gives the plan it would give without keeping it', () => {
    for (const registered of [31, 43, 20]) {
      const form = ladderForm();
      expect(planLadderFor(form, registered)).toEqual(planLadderForUncached(form, registered));
      expect(planLadderFor(form, registered)).toBe(planLadderFor(form, registered));
    }
  });
});

describe('"Adjust rounds by hand"', () => {
  function byHand(setup: Setup = {}): string {
    const result = ladderByHand(ladderForm(setup), 31);
    if (!result.ok) throw new Error(result.message);
    return result.text;
  }
  const lineOf = (text: string, name: string) =>
    text.split('\n').find((line) => line.startsWith(`${name} = `));

  it('writes each round with the format the selects give it, and none on the Final', () => {
    const text = byHand();
    expect(lineOf(text, 'Round 5 - Room 1')).toBe('Round 5 - Room 1 = 8');
    expect(lineOf(text, 'Semi-Final A')).toBe('Semi-Final A = 8 GAMES 2');
    expect(lineOf(text, 'Round 8 - Room 2')).toBe('Round 8 - Room 2 = 8');
    expect(lineOf(text, 'Semi-Final B')).toBe('Semi-Final B = 8 GAMES 2');
    expect(lineOf(text, 'Final')).toBe('Final = 8 FINAL');
  });

  it('gives the ladder rounds and the second room the bracket rounds format, and takes a round’s own override', () => {
    const text = byHand({ bracketBestOf: '3', matchOverrides: 'Round 6 - Room 2: BO5' });
    expect(lineOf(text, 'Round 5 - Room 1')).toBe('Round 5 - Room 1 = 8 BO3');
    expect(lineOf(text, 'Round 6 - Room 2')).toBe('Round 6 - Room 2 = 7 BO5');
    expect(lineOf(text, 'Round 8 - Room 2')).toBe('Round 8 - Room 2 = 8 BO3');
  });

  it('generates as a Custom bracket of the organiser’s own, with the ladder’s rooms and no mark', () => {
    const form = ladderForm({ scheduleLogic: 'waterfall-bracket', waterfallGraph: byHand() });
    const state = startedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: 31, players: rosterFor(form.gameFormat, 31) }),
        form,
        testRuntime(),
      ),
    );
    expect(bracketLogicOf(state)).toBe('waterfall-bracket');
    expect(state.gamemodeConfig.ladderVersion).toBeUndefined();
    const rooms = (from: typeof state) =>
      from.rounds.filter((round) => round.isWaterfall).map((round) => [round.customLabel, round.rooms]);
    expect(rooms(state)).toEqual(rooms(builtLadder(31)));
  });

  it('is refused where there is no ladder', () => {
    expect(ladderByHand(ladderForm(), 20)).toMatchObject({ ok: false });
  });
});
