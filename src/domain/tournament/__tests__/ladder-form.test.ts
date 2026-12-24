import { describe, expect, it } from 'vitest';
import { appRoomSize, groupExitSendable, poolingSourceOf } from '../app-plan-form';
import { bracketLogicOf } from '../app-written-bracket';
import { deriveRoomSize } from '../formats';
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
import { requireGameFormat, rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';

/** The form of a ladder: where it is offered, its typed numbers, "Adjust rounds by hand". */

const TEAM_ROOMS = ['team-2v2v2', 'team-3v3v3', 'team-2v2v2v2', 'team-2v2v2v2v2'] as const;

describe('where a ladder is offered', () => {
  it('is written for free-for-all rooms, head to head and rooms of teams, after any pooling phase that plays them, in two lists', () => {
    expect(LADDER_FORMATS).toEqual([
      'ffa-individual',
      'individual-1v1',
      'team-2v2',
      'team-3v3',
      'team-4v4',
      'team-5v5',
      'team-2v2v2',
      'team-3v3v3',
      'team-2v2v2v2',
      'team-2v2v2v2v2',
    ]);
    expect(LADDER_POOLING_PHASES).toEqual(['qual-table', 'none', 'swiss', 'group-stage']);
    expect(ladderGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'qual-table' })).toBeNull();
  });

  it.each([
    ['swiss', "Swiss isn't available for FFA"],
    ['group-stage', "Group Stage isn't available for FFA"],
  ] as const)(
    'leaves FFA after "%s" to the pooling phase’s own refusal: it plays only head to head',
    (poolingPhase, words) => {
      expect(ladderGateRefusal({ gameFormat: 'ffa-individual', poolingPhase })).toBeNull();
      const generated = generateLadder(31, { poolingPhase });
      expect(generated.status).toBe('invalid');
      expect('message' in generated ? generated.message : '').toContain(words);
    },
  );

  it('accepts no pooling phase: its warm-up and entry round are a table', () => {
    expect(ladderGateRefusal({ gameFormat: 'ffa-individual', poolingPhase: 'none' })).toBeNull();
    expect(generateLadder(31, { poolingPhase: 'none' }).status).toBe('generated');
  });

  it.each(TEAM_ROOMS)(
    'offers %s, rooms of three to five teams, after a table and with no pooling phase',
    (gameFormat) => {
      for (const poolingPhase of ['qual-table', 'none'] as const) {
        expect(ladderGateRefusal({ gameFormat, poolingPhase }), poolingPhase).toBeNull();
        expect(generateLadder(31, { gameFormat, poolingPhase }).status, poolingPhase).toBe('generated');
      }
    },
  );

  it.each([
    ['swiss', "Swiss isn't available for 2v2v2v2"],
    ['group-stage', "Group Stage isn't available for 2v2v2v2"],
  ] as const)(
    'leaves rooms of teams after "%s" to the pooling phase’s own refusal',
    (poolingPhase, words) => {
      const generated = generateLadder(31, { gameFormat: 'team-2v2v2v2', poolingPhase });
      expect('message' in generated ? generated.message : '').toContain(words);
    },
  );

  it.each(['individual-1v1', 'team-2v2', 'team-3v3', 'team-4v4', 'team-5v5'] as const)(
    'offers head to head (%s) after any pooling phase',
    (gameFormat) => {
      for (const poolingPhase of ['qual-table', 'swiss', 'group-stage', 'none'] as const) {
        expect(ladderGateRefusal({ gameFormat, poolingPhase }), poolingPhase).toBeNull();
      }
    },
  );
});

describe('the pieces the ladder’s form shares with the layered bracket’s', () => {
  it('plans a head-to-head ladder in full rooms of two', () => {
    const planned = planLadderFor(ladderForm({ gameFormat: 'individual-1v1' }), 31);
    expect(planned.ok && planned.roomSize).toEqual({ min: 2, max: 2, ideal: 2, fullRooms: true });
  });

  it('generates a 1v1 ladder under the Flex odd-count strategy on an odd count in rooms of two, none of three', () => {
    const state = builtLadder(31, { gameFormat: 'individual-1v1', oddCountStrategy: 'flex' });
    const ladderRounds = state.rounds.filter((round) => round.isWaterfall);
    expect(ladderRounds).toHaveLength(63 + 4);
    expect(ladderRounds.every((round) => round.rooms.length === 1 && round.rooms[0] === 2)).toBe(true);
  });

  it('plans head to head in full rooms of two, whatever the odd-count strategy', () => {
    expect(appRoomSize(requireGameFormat('individual-1v1'))).toEqual({
      min: 2,
      max: 2,
      ideal: 2,
      fullRooms: true,
    });
    expect(appRoomSize(requireGameFormat('ffa-individual'))).toEqual(
      deriveRoomSize(requireGameFormat('ffa-individual')),
    );
  });

  it('names the ladder in the group exit’s refusal, and reads the pooling line from the pooling phase', () => {
    const form = {
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit: 'per-group',
      gameFormat: 'team-4v4',
    } as const;
    const sendable = groupExitSendable(form, 24, 'a ladder');
    expect([sendable?.accepts(18), sendable?.accepts(20)]).toEqual([true, false]);
    expect(sendable?.refusal).toBe(
      "6 groups can't each send the same number of teams to a ladder: choose Even split or Fair cut.",
    );
    expect(groupExitSendable({ ...form, poolingPhase: 'swiss' }, 24, 'a ladder')).toBeUndefined();
    expect([
      poolingSourceOf({ poolingPhase: 'group-stage' }),
      poolingSourceOf({ poolingPhase: 'swiss' }),
    ]).toEqual(['groups', 'qual']);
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

  it.each(['individual-1v1', 'team-3v3'] as const)(
    'take 0 out of a round in head to head (%s): that round sends nobody out',
    (gameFormat) => {
      const setup = { gameFormat, ladderOutCounts: 'Round 6: 0' };
      expect(ladderTypedOf(ladderForm(setup), FIRST_LADDER_ROUND)).toEqual({
        ok: true,
        typed: { outCounts: [{ round: 1, out: 0 }] },
        orphans: [],
      });
      const planned = planLadderFor(ladderForm(setup), 31);
      if (!planned.ok) throw new Error(planned.message);
      expect(planned.plan.rounds.map((round) => round.out)).toEqual([2, 0, 2, 2, 2, 2, 2, 2, 2, 2]);
      expect(planned.plan.bracketRounds.value).toBe(13);
    },
  );

  it('generates a head-to-head ladder with a typed 0: every match of that round goes on to the next', () => {
    const state = builtLadder(31, { gameFormat: 'individual-1v1', ladderOutCounts: 'Round 6: 0' });
    const playersIn = (round: string) =>
      state.rounds
        .filter((each) => each.customLabel?.startsWith(`${round} - `))
        .reduce((total, each) => total + each.players, 0);
    expect(['Round 5', 'Round 6', 'Round 7', 'Round 8'].map(playersIn)).toEqual([22, 20, 20, 18]);
  });

  it('take 0 out of a round of rooms of teams, and not of free-for-all rooms', () => {
    const typed = { ladderOutCounts: 'Round 6: 0' };
    const teams = ladderForm({ gameFormat: 'team-2v2v2v2', ...typed });
    expect(ladderTypedOf(teams, FIRST_LADDER_ROUND)).toEqual({
      ok: true,
      typed: { outCounts: [{ round: 1, out: 0 }] },
      orphans: [],
    });
    const planned = planLadderFor(teams, 31);
    expect(planned.ok && planned.plan.rounds.map((round) => round.out)).toEqual([4, 0, 4, 4, 4]);
    expect(ladderTypedOf(ladderForm(typed), FIRST_LADDER_ROUND)).toEqual({
      ok: false,
      message: 'The number out in Round 6 must be a whole number — got "0".',
    });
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

  it('after a group stage, writes the Groups line, not Qual', () => {
    const groups = {
      gameFormat: 'team-4v4',
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit: 'per-group',
    } as const;
    const result = ladderByHand(ladderForm(groups), 24);
    if (!result.ok) throw new Error(result.message);
    expect(result.text).toMatch(/^Groups: 1-2->Round 4 - Room 1, /m);
    expect(result.text).not.toMatch(/^Qual:/m);
  });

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

describe('"Games in all"', () => {
  function planOf(registered: number, setup: Setup = {}) {
    const planned = planLadderFor(ladderForm(setup), registered);
    if (!planned.ok) throw new Error(planned.message);
    return planned.plan;
  }

  /** The games, the bracket rounds and the number in the ladder. */
  const shapeOf = (registered: number, gamesTarget: string) => {
    const plan = planOf(registered, { gamesTarget });
    return [plan.games, plan.bracketRounds.value, plan.inLadder.value];
  };

  it.each([
    // registered, then [games, bracket rounds, in the ladder] with no condition, 12, 13 and 14
    [31, [13, 6, 23], [12, 5, 23], [13, 6, 23], [13, 6, 23]],
    [37, [13, 6, 26], [12, 5, 25], [13, 6, 26], [14, 7, 28]],
    [43, [14, 7, 30], [13, 6, 30], [13, 6, 30], [14, 7, 30]],
    [53, [16, 9, 36], [14, 7, 35], [14, 7, 35], [14, 7, 35]],
  ])('%i registered: the games asked for, or the closest', (registered, none, twelve, thirteen, fourteen) => {
    expect(['', '12', '13', '14'].map((target) => shapeOf(registered, target))).toEqual([
      none,
      twelve,
      thirteen,
      fourteen,
    ]);
  });

  it('after a table reaches for 11 or more bracket rounds when only they make the games asked for', () => {
    // The app's own plan at 53 takes 9 bracket rounds and makes 16 games: the search stops at 10, "Games in all" does not.
    const [none, ten, eleven, twelve] = ['', '17', '18', '19'].map((target) => shapeOf(53, target));
    expect(none).toEqual([16, 9, 36]);
    expect(ten[1]).toBe(10);
    expect(eleven[1]).toBe(11);
    expect(twelve[1]).toBe(12);
    expect(planOf(53, { gamesTarget: '19' }).bracketRounds.reason).toBe(
      '12 bracket rounds make 19 games, your games in all',
    );
  });

  it('in rooms of teams reaches the games by typed bracket rounds, the size of fewer rounds smaller', () => {
    const teams = { gameFormat: 'team-2v2v2v2' } as const;
    const shape = (gamesTarget: string) => {
      const plan = planOf(31, { ...teams, gamesTarget });
      return [plan.games, plan.bracketRounds.value, plan.inLadder.value];
    };
    expect(['', '12', '18'].map(shape)).toEqual([
      [14, 7, 24],
      [12, 5, 16],
      [18, 11, 24],
    ]);
  });

  it('says why the bracket rounds were taken: the games met, or the closest', () => {
    expect(planOf(43, { gamesTarget: '14' }).bracketRounds).toEqual({
      value: 7,
      setBy: 'app',
      reason: '7 bracket rounds make 14 games, your games in all',
    });
    expect(planOf(43, { gamesTarget: '6' }).bracketRounds).toEqual({
      value: 6,
      setBy: 'app',
      reason: 'the closest to your 6 games in all: 6 bracket rounds make 13',
    });
    expect(planOf(31, { gamesTarget: '1' }).bracketRounds.reason).toBe(
      'the closest to your 1 game in all: 4 bracket rounds make 11',
    );
  });

  it('left empty, changes nothing: the plan with the app’s own reason', () => {
    expect(planOf(43, { gamesTarget: '' }).bracketRounds.reason).toBe(
      '30 in the ladder need 7 bracket rounds so that no bottom room loses more than half',
    );
  });

  it('gives way to typed bracket rounds: the plan is the one without the condition', () => {
    const typed = planOf(43, { ladderRounds: '6' });
    expect(planOf(43, { ladderRounds: '6', gamesTarget: '16' })).toEqual(typed);
    expect(typed.games).toBe(13);
  });

  it('never leaves out a number typed for a round the app’s own ladder has', () => {
    // 12 games take 5 bracket rounds, whose two ladder rounds have no Round 7: they would drop the typed number.
    expect(planOf(31, { gamesTarget: '12' }).rounds).toHaveLength(2);
    const plan = planOf(31, { gamesTarget: '12', ladderOutCounts: 'Round 7: 3' });
    expect(plan.outCounts).toEqual([{ round: 2, out: 3, applies: true }]);
    expect([plan.games, plan.bracketRounds.value]).toEqual([13, 6]);
  });

  it('of two numbers of games as far from the one asked for, takes the fewer', () => {
    // Two games a bracket round: 5, 6 and 7 bracket rounds can only make 12, 14 and 16 games here.
    const gamesAt = (gamesTarget: string) => planOf(31, { bracketGames: '2', gamesTarget }).games;
    expect(planOf(31, { bracketGames: '2' }).games).toBe(16);
    // The app's own plan makes 16, the one over: the one under takes its place.
    expect(gamesAt('15')).toBe(14);
    // Neither is the app's own: the one under comes first, and the one over does not take its place.
    expect(gamesAt('13')).toBe(12);
  });

  it('where the games widen the range of sizes, does not call them numbers you typed', () => {
    const widened =
      'the best fit between 75% and 85% of the 30 who play, looked at 2 sizes wider each way because no size in that range makes a ladder in normal rooms';
    expect(planOf(33, { gamesTarget: '11' }).inLadder.reason).toBe(widened);
    expect(planOf(33, { ladderRounds: '4' }).inLadder.reason).toBe(`${widened} with the numbers you typed`);
  });

  it('keeps a number typed for a round no ladder of its own has as one that no longer applies', () => {
    const plan = planOf(43, { gamesTarget: '12', ladderOutCounts: 'Round 10: 3' });
    expect(plan.outCounts).toEqual([{ round: 5, out: 3, applies: false }]);
    expect(plan.games).toBe(13);
  });

  it.each(['many', '0', '61', '12.5', '-3'])('refuses "%s", in generation as in the plan', (gamesTarget) => {
    const message = `Games in all must be a whole number from 1 to 60 — got "${gamesTarget}".`;
    expect(planLadderFor(ladderForm({ gamesTarget }), 31)).toEqual({ ok: false, message });
    expect(generateLadder(31, { gamesTarget })).toEqual({ status: 'invalid', message });
  });

  it('takes 60, the most it may ask for', () => {
    expect(planOf(31, { gamesTarget: '60' }).bracketRounds.value).toBe(6);
  });

  it('is kept in the settings snapshot, and the generated ladder plays it', () => {
    const state = builtLadder(43, { gamesTarget: '13' });
    expect(state.settings?.gamesTarget).toBe('13');
    expect(state.cfg.qualAdv).toBe(30);
    // Six bracket rounds, so three ladder rounds: the two-room stage is Round 8.
    const names = state.rounds.map((round) => round.customLabel);
    expect(names).toContain('Round 8 - Room 2');
    expect(names).not.toContain('Round 8 - Room 1');
    expect(names).not.toContain('Round 9 - Room 2');
  });
});
