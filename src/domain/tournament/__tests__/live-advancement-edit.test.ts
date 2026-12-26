import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { applyAdvancementEdit, advancementEditScope } from '../live-advancement-edit';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { applyTournamentSettings } from '../tournament-settings';
import type { TournamentState } from '../types';
import { scoreCurrentRound, scoreThenPress, settleFairCutTies } from './play-through';
import { fixedIdSource, rosterFor, startedState } from './test-fixtures';

function build(count: number, overrides: Parameters<typeof createDefaultSetup>[0]): TournamentState {
  const setup = createDefaultSetup({ gameFormat: 'ffa-individual', ...overrides });
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(setup.gameFormat, count) }),
      setup,
      createTournamentRuntime({ ids: fixedIdSource() }),
    ),
  );
}

/** Plays until the current round is the first elimination round. */
function playToFirstElimination(state: TournamentState): TournamentState {
  let current = state;
  while (current.rounds[current.curRound].isNoElim || current.rounds[current.curRound].isQual) {
    current = scoreThenPress(current);
  }
  return current;
}

function unwrap(result: ReturnType<typeof applyAdvancementEdit>): TournamentState {
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

const eliminationAdvTotals = (state: TournamentState) =>
  state.rounds
    .filter((round) => !round.isNoElim && !round.isQual && !round.isSemis && !round.isFinal)
    .map((round) => round.advTotal);

function bracketScope(state: TournamentState) {
  const scope = advancementEditScope(state);
  if (scope.kind !== 'bracket') throw new Error('expected bracket scope');
  return scope;
}

describe('advancement edit: pooling', () => {
  const start = () =>
    build(37, { scheduleLogic: 'single-elimination', poolingPhase: 'qual-table', qualAdv: '24' });

  it('rebuilds the bracket from a new qualAdv and targets, leaving pooling rounds untouched', () => {
    const state = start();
    const edited = unwrap(
      applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '20', targetsText: '18,16' }),
    );
    const poolingCount = state.rounds.findIndex((round) => !round.isQual);
    expect(edited.rounds.slice(0, poolingCount)).toEqual(state.rounds.slice(0, poolingCount));
    expect(edited.rounds[poolingCount].players).toBe(20);
    expect(eliminationAdvTotals(edited)).toEqual([18, 16]);
    expect(edited.cfg.qualAdv).toBe(20);
    expect(edited.settings?.qualAdv).toBe('20');
    expect(edited.settings?.eliminationRoundTargets).toBe('18,16');
    expect(edited.gamemodeConfig.explicitTargets).toEqual([18, 16]);
    expect(edited.byes).toHaveLength(edited.rounds.length);
    expect(edited.luckyLosers).toHaveLength(edited.rounds.length);
  });

  it('blank targets go back to automatic', () => {
    const state = unwrap(
      applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '24', targetsText: '20,16' }),
    );
    const back = unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText: '' }));
    expect(back.gamemodeConfig.explicitTargets).toBeUndefined();
    expect(back.settings?.eliminationRoundTargets).toBe('');
  });

  it('refuses an out-of-range qualAdv rather than clamping it', () => {
    const state = start();
    const high = applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '38', targetsText: '' });
    expect(high).toEqual({ ok: false, error: expect.stringContaining('between 12 and 37') });
    expect(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '11', targetsText: '' }).ok).toBe(false);
    expect(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: 'abc', targetsText: '' }).ok).toBe(false);
  });

  it('lowering qualAdv to 13 shrinks Semis to [7, 6] with no elimination round; 11 is refused', () => {
    const edited = unwrap(applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '13', targetsText: '' }));
    expect(eliminationAdvTotals(edited)).toEqual([]);
    const semis = edited.rounds.find((round) => round.isSemis);
    expect(semis?.players).toBe(13);
    expect(semis?.rooms).toEqual([7, 6]);
    expect(edited.gamemodeConfig.semisSize).toBe(13);
    expect(applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '11', targetsText: '' }).ok).toBe(false);
  });

  it('raising qualAdv back above 16 restores the full Semis of 16', () => {
    const lowered = unwrap(
      applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '13', targetsText: '' }),
    );
    const raised = unwrap(applyAdvancementEdit(lowered, { kind: 'pooling', qualAdv: '24', targetsText: '' }));
    expect(raised.gamemodeConfig.semisSize).toBe(16);
    expect(eliminationAdvTotals(raised)).toEqual([20, 16]);
  });

  it('validates targets against the new qualAdv', () => {
    const result = applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '20', targetsText: '22,16' });
    expect(result.ok).toBe(false);
  });

  it('refuses a targets list of a different length when seeding overrides exist', () => {
    const state = build(37, {
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      eliminationRoundTargets: '20,16',
      eliminationSeedingOverrides: 'balance,random',
    });
    const result = applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText: '20,18,16' });
    expect(result).toEqual({ ok: false, error: expect.stringContaining('exactly 2 entries') });
    expect(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText: '' }).ok).toBe(false);
    expect(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText: '22,16' }).ok).toBe(
      true,
    );
  });

  it('drops a stale qual-cutoff tie resolution only when qualAdv changes', () => {
    const state = { ...start(), tieResolutions: { 'qual-cutoff': ['P1', 'P2'], 'r0-room1-x': ['P3'] } };
    const moved = unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '20', targetsText: '' }));
    expect(moved.tieResolutions).toEqual({ 'r0-room1-x': ['P3'] });
    const same = unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText: '' }));
    expect(same.tieResolutions).toEqual(state.tieResolutions);
  });

  it('keeps the future pooling rounds exactly as published', () => {
    const fixed = build(37, {
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      drawPublication: 'fixed',
    });
    const advanced = scoreThenPress(fixed);
    // A published (possibly patched) draw: reverse a future round's seating so a rebuild would visibly differ.
    const poolingCount = advanced.rounds.findIndex((round) => !round.isQual);
    const state = {
      ...advanced,
      rounds: advanced.rounds.map((round, index) =>
        index === poolingCount - 1
          ? { ...round, fixedRoomAssignments: [...(round.fixedRoomAssignments ?? [])].reverse() }
          : round,
      ),
    };
    const edited = unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '20', targetsText: '' }));
    expect(state.rounds[poolingCount - 1].fixedRoomAssignments?.length).toBeGreaterThan(0);
    expect(edited.rounds.slice(0, poolingCount)).toEqual(state.rounds.slice(0, poolingCount));
  });

  it('reports the scope for the pooling phase', () => {
    expect(advancementEditScope(start())).toMatchObject({
      kind: 'pooling',
      qualAdvEditable: true,
      qualAdv: 24,
      minQualAdv: 12,
      maxQualAdv: 37,
    });
  });
});

describe('advancement edit: the Semis size', () => {
  const start = (overrides: Parameters<typeof createDefaultSetup>[0] = {}) =>
    build(37, {
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      ...overrides,
    });
  const poolingEdit = (state: TournamentState, targetsText: string) =>
    unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '24', targetsText }));
  const semisOf = (state: TournamentState) => state.rounds.find((round) => round.isSemis);

  /** "Copy settings" of the edited tournament, generated for the same roster. */
  function expectCopyToGenerateTheSame(state: TournamentState, count = 37) {
    const copied = applyTournamentSettings(createDefaultSetup(), state.settings!);
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(copied.gameFormat, count) }),
      copied,
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
    const again = startedState(result);
    expect(again.rounds).toHaveLength(state.rounds.length);
    const { players, rooms, advTotal } = semisOf(state)!;
    expect(semisOf(again)).toMatchObject({ players, rooms, advTotal });
  }

  it('while pooling, takes the end of the list, and a blank list brings the default back', () => {
    const twenty = poolingEdit(start(), '20');
    expect(semisOf(twenty)).toMatchObject({ players: 20, rooms: [7, 7, 6] });
    expect(twenty.gamemodeConfig.semisSize).toBe(20);
    const twelve = poolingEdit(twenty, '20,12');
    expect(semisOf(twelve)).toMatchObject({ players: 12, rooms: [6, 6] });
    const blank = poolingEdit(twelve, '');
    expect(semisOf(blank)).toMatchObject({ players: 16, rooms: [8, 8] });
    expect(blank.gamemodeConfig.semisSize).toBe(16);
  });

  it('while pooling, refuses a list ending no larger than the Final', () => {
    expect(applyAdvancementEdit(start(), { kind: 'pooling', qualAdv: '24', targetsText: '20,8' })).toEqual({
      ok: false,
      error: expect.stringContaining('at least 9'),
    });
  });

  it('keeps a typed Semis size while the list agrees or is blank, and copies the settings', () => {
    const typed = start({ semisOverride: '16' });
    for (const targets of ['20,16', '']) {
      const edited = poolingEdit(typed, targets);
      expect(edited.settings?.semisOverride).toBe('16');
      expect(edited.gamemodeConfig.semisSize).toBe(16);
      expectCopyToGenerateTheSame(edited);
    }
  });

  it('keeps a typed Semis size that is not the default through a blank list', () => {
    const edited = poolingEdit(start({ semisOverride: '12' }), '');
    expect(edited.gamemodeConfig.semisSize).toBe(12);
    expect(semisOf(edited)).toMatchObject({ players: 12, rooms: [6, 6] });
    expect(edited.settings?.semisOverride).toBe('12');
    expectCopyToGenerateTheSame(edited);
  });

  it('clears a typed Semis size a list saved while pooling contradicts, and copies the settings', () => {
    const edited = poolingEdit(start({ semisOverride: '16' }), '20,12');
    expect(edited.settings?.semisOverride).toBe('');
    expectCopyToGenerateTheSame(edited);
  });

  it('clears a typed Semis size a mid-bracket edit contradicts, and copies the settings', () => {
    const base = playToFirstElimination(start({ semisOverride: '16' }));
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    values[values.length - 1] = 12;
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    expect(edited.settings?.semisOverride).toBe('');
    expectCopyToGenerateTheSame(edited);
  });

  it('keeps a typed Semis size a mid-bracket edit agrees with', () => {
    const base = playToFirstElimination(start({ semisOverride: '16' }));
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    expect(edited.settings?.semisOverride).toBe('16');
    expectCopyToGenerateTheSame(edited);
  });

  /** 1v1, 31 of 37 in the bracket, with a typed Semis of 8 before a Final of 6: above the default Semis of 4. */
  const duel = () =>
    start({ gameFormat: 'individual-1v1', qualAdv: '31', semisOverride: '8', finalOverride: '6' });

  function expectDuelCopy(edited: TournamentState, semisSize: number) {
    expect(semisOf(edited)).toMatchObject({ players: semisSize, advTotal: 6 });
    expect(edited.settings?.semisOverride).toBe('');
    expectCopyToGenerateTheSame(edited);
  }

  it.each([
    ['12', 12],
    ['12,10', 10],
  ])(
    'copies the settings of a Final above the default Semis after %s is saved while pooling',
    (list, size) => {
      const edit = { kind: 'pooling' as const, qualAdv: '31', targetsText: list };
      expectDuelCopy(unwrap(applyAdvancementEdit(duel(), edit)), size);
    },
  );

  it.each([10, 12])('copies those settings after a mid-bracket edit ends the list at %i', (size) => {
    const base = playToFirstElimination(duel());
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    values[values.length - 1] = size;
    expectDuelCopy(unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values })), size);
  });

  /** `start` for any head count, with a typed Semis size, then "Advance to bracket" saved as each of `qualAdvs`. */
  function lowered(count: number, semisOverride: string, ...qualAdvs: number[]): TournamentState {
    const typed = build(count, {
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      semisOverride,
    });
    return qualAdvs.reduce(
      (state, qualAdv) =>
        unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: String(qualAdv), targetsText: '' })),
      typed,
    );
  }

  /** Scores and presses Next Round until the Semis is in play. */
  function playToSemis(state: TournamentState): TournamentState {
    let current = state;
    while (!current.rounds[current.curRound].isSemis) {
      current = scoreThenPress(settleFairCutTies(scoreCurrentRound(current, 0)));
    }
    return current;
  }

  it.each(
    [31, 37, 43, 53].flatMap((count) => [
      { count, typed: '16', qualAdv: 14, rooms: [7, 7], kept: '' },
      { count, typed: '16', qualAdv: 13, rooms: [7, 6], kept: '' },
      { count, typed: '20', qualAdv: 18, rooms: [6, 6, 6], kept: '18' },
    ]),
  )(
    '$count players, Semis $typed typed, $qualAdv advance: everyone who enters plays the Semis',
    ({ count, typed, qualAdv, rooms, kept }) => {
      const edited = lowered(count, typed, qualAdv);
      expect(semisOf(edited)).toMatchObject({ players: qualAdv, rooms });
      expect(edited.gamemodeConfig.semisSize).toBe(qualAdv);
      expect(edited.settings?.semisOverride).toBe(kept);
      expectCopyToGenerateTheSame(edited, count);

      const semis = playToSemis(edited);
      expect(semis.rounds[semis.curRound]).toMatchObject({ players: qualAdv, rooms });
      expect(semis.assignments[semis.curRound]).toHaveLength(qualAdv);
    },
  );

  it('gives the Semis of 16 back when "Advance to bracket" is lowered to 14 and raised again', () => {
    const back = lowered(37, '16', 14, 24);
    expect(semisOf(back)).toMatchObject({ players: 16, rooms: [8, 8] });
    expectCopyToGenerateTheSame(back);
  });

  it('keeps a typed Semis size that still fits who advances', () => {
    const edited = lowered(37, '16', 18);
    expect(semisOf(edited)).toMatchObject({ players: 16, rooms: [8, 8] });
    expect(edited.settings?.semisOverride).toBe('16');
    expectCopyToGenerateTheSame(edited);
  });

  describe('1v1 at 37, Semis 10 and Final 6 typed', () => {
    const typed = () =>
      start({ gameFormat: 'individual-1v1', qualAdv: '31', semisOverride: '10', finalOverride: '6' });
    const lower = (qualAdv: string) =>
      applyAdvancementEdit(typed(), { kind: 'pooling', qualAdv, targetsText: '' });

    it('saves 8 as a Semis of 8', () => {
      const edited = unwrap(lower('8'));
      expect(semisOf(edited)).toMatchObject({ players: 8, advTotal: 6 });
      expect(edited.settings?.semisOverride).toBe('8');
      expectCopyToGenerateTheSame(edited);
    });

    it.each(['9', '7'])('refuses %s, which leaves a player alone in the Semis', (qualAdv) => {
      expect(lower(qualAdv)).toEqual({
        ok: false,
        error: `A Semis of ${qualAdv} players would leave a player alone in a room.`,
      });
    });

    it('refuses 5, a Semis smaller than the Final', () => {
      expect(lower('5')).toEqual({
        ok: false,
        error: expect.stringContaining('must be larger than the Final'),
      });
    });
  });

  it('leaves the Semis size of a shared Final as typed when fewer advance', () => {
    const shared = build(43, {
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase: 'qual-table',
      qualAdv: '24',
      semisOverride: '20',
    });
    const edited = unwrap(applyAdvancementEdit(shared, { kind: 'pooling', qualAdv: '18', targetsText: '' }));
    expect(edited.cfg.qualAdv).toBe(18);
    expect(edited.settings?.semisOverride).toBe('20');
  });

  it('leaves the unused Semis size of a shared Final alone', () => {
    const shared = build(43, {
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase: 'none',
      semisOverride: '16',
    });
    const edited = unwrap(
      applyAdvancementEdit(shared, { kind: 'pooling', qualAdv: '', targetsText: '24,12,6' }),
    );
    expect(edited.settings?.semisOverride).toBe('16');
  });
});

describe('advancement edit: pooling, a team format', () => {
  const start = () =>
    startedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: 31, players: rosterFor('team-2v2v2v2', 31) }),
        createDefaultSetup({ gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '' }),
        createTournamentRuntime({ ids: fixedIdSource() }),
      ),
    );
  const targetsAfterAdvancing28 = (state: TournamentState) =>
    eliminationAdvTotals(
      unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '28', targetsText: '' })),
    );

  it('plans full rooms for a tournament stored with the mark', () => {
    expect(start().gamemodeConfig.roomSize).toMatchObject({ fullRooms: true });
    expect(targetsAfterAdvancing28(start())).toEqual([24, 20, 16, 12, 8]);
  });

  it('plans short rooms for a tournament stored without the mark, as before', () => {
    const state = start();
    const stored: TournamentState = {
      ...state,
      gamemodeConfig: { ...state.gamemodeConfig, roomSize: { min: 3, max: 4, ideal: 4 } },
    };
    expect(targetsAfterAdvancing28(stored)).toEqual([23, 18, 15, 12, 10, 8]);
  });
});

describe('advancement edit: shared-Final double elimination warm-up', () => {
  const start = () => build(43, { scheduleLogic: 'double-elimination-shared-final', poolingPhase: 'none' });

  it('keeps qualAdv fixed and requires the last target to equal the winners-bracket share', () => {
    const state = start();
    expect(advancementEditScope(state)).toMatchObject({ kind: 'pooling', qualAdvEditable: false });
    const bad = applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '', targetsText: '24,12,8' });
    expect(bad).toEqual({ ok: false, error: expect.stringContaining('exactly 6') });
    const edited = unwrap(
      applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '', targetsText: '24,12,6' }),
    );
    expect(edited.gamemodeConfig.explicitTargets).toEqual([24, 12, 6]);
    expect(edited.rounds[0]).toEqual(state.rounds[0]);
  });

  it('is locked once the bracket has started', () => {
    const inBracket = playToFirstElimination(start());
    expect(advancementEditScope(inBracket).kind).toBe('none');
  });
});

describe('advancement edit: single-elimination bracket', () => {
  const inBracket = () =>
    playToFirstElimination(build(31, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }));

  it('lists the editable rounds from the current one up to Semis', () => {
    const state = inBracket();
    const scope = bracketScope(state);
    expect(scope.rounds[0]).toMatchObject({ index: state.curRound, players: 31 });
    expect(scope.rounds.map((entry) => entry.advTotal)).toEqual(eliminationAdvTotals(state));
  });

  it('edits the current round after scores are entered, reshaping the next round and keeping its tie resolutions', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const state = {
      ...scoreCurrentRound(base, 0),
      tieResolutions: { [`r${base.curRound}-room1-x`]: ['P1'], 'r0-room1-x': ['P2'] },
    };
    const values = scope.rounds.map((entry) => entry.advTotal);
    const first = values[0];
    values[0] = first - 1;
    const edited = unwrap(applyAdvancementEdit(state, { kind: 'bracket', targets: values }));
    expect(edited.rounds[state.curRound].advTotal).toBe(first - 1);
    expect(edited.rounds[state.curRound].players).toBe(31);
    expect(edited.rounds[state.curRound + 1].players).toBe(first - 1);
    expect(edited.tieResolutions).toEqual(state.tieResolutions);
    expect(edited.settings?.eliminationRoundTargets).toBe(eliminationAdvTotals(edited).join(','));
    expect(edited.gamemodeConfig.explicitTargets).toEqual(eliminationAdvTotals(edited));
  });

  it('plays the edited shape through to the Final', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const values = scope.rounds.map((entry) => entry.advTotal);
    values[0] -= 1;
    let state = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    const expectedPlayers = [31, ...values];
    for (let index = 0; index < values.length; index += 1) {
      expect(state.rounds[state.curRound].players).toBe(expectedPlayers[index]);
      state = scoreThenPress(state);
    }
    expect(state.rounds[state.curRound].isSemis).toBe(true);
    state = scoreThenPress(state);
    expect(state.rounds[state.curRound].isFinal).toBe(true);
  });

  it('fits Semis to a last value above the planned Semis size', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const values = scope.rounds.map((entry) => entry.advTotal);
    values[values.length - 1] = 18;
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    const semis = edited.rounds.find((round) => round.isSemis);
    expect(semis?.players).toBe(18);
    expect(semis?.rooms.reduce((total, size) => total + size, 0)).toBe(18);
    expect(semis?.advTotal).toBe(edited.gamemodeConfig.finalSize);
    expect(edited.gamemodeConfig.semisSize).toBe(18);
  });

  it('makes the Semis smaller than planned, and plays it through to the Final', () => {
    const base = inBracket();
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    expect(values.at(-1)).toBe(16);
    values[values.length - 1] = 12;
    let state = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    expect(state.gamemodeConfig.semisSize).toBe(12);
    expect(state.rounds.find((round) => round.isSemis)).toMatchObject({ players: 12, rooms: [6, 6] });
    while (!state.rounds[state.curRound].isFinal) state = scoreThenPress(state);
    expect(state.rounds[state.curRound].players).toBe(8);
  });

  it('refuses a last value no larger than the Final, and gives the smallest that works', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const values = scope.rounds.map((entry) => entry.advTotal);
    values[values.length - 1] = 8;
    expect(scope.minSemisSize).toBe(9);
    expect(applyAdvancementEdit(base, { kind: 'bracket', targets: values })).toEqual({
      ok: false,
      error: 'The Semis (8 players) must be larger than the Final (8 players): at least 9.',
    });
  });

  it('gives 4 teams as the smallest 2v2 Semis: 3 would leave a team alone', () => {
    const state = playToFirstElimination(
      build(31, { gameFormat: 'team-2v2', scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
    );
    expect(bracketScope(state).minSemisSize).toBe(4);
  });

  it('keeps each later round seeding override', () => {
    const base = playToFirstElimination(
      build(31, {
        scheduleLogic: 'single-elimination',
        poolingPhase: 'none',
        eliminationRoundTargets: '24,20,16',
        eliminationSeedingOverrides: 'balance,random,diversity',
      }),
    );
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: [23, 20, 16] }));
    const overrides = edited.rounds
      .slice(base.curRound, base.curRound + 3)
      .map((round) => round.seedingOverride);
    expect(overrides).toEqual(['balance', 'random', 'diversity']);
  });

  it('accepts a plateau value', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const last = scope.rounds[scope.rounds.length - 1].advTotal;
    expect(applyAdvancementEdit(base, { kind: 'bracket', targets: scope.rounds.map(() => last) }).ok).toBe(
      true,
    );
  });

  it('refuses wrong length, increasing values, a last value below Semis and out-of-range current values', () => {
    const base = inBracket();
    const scope = bracketScope(base);
    const values = scope.rounds.map((entry) => entry.advTotal);
    const edit = (targets: number[]) => applyAdvancementEdit(base, { kind: 'bracket', targets });
    expect(edit([...values, 16]).ok).toBe(false);
    expect(edit(values.slice(0, -1)).ok).toBe(false);
    if (values.length > 1) expect(edit([values[0] - 1, values[0]]).ok).toBe(false);
    expect(edit([...values.slice(0, -1), scope.minSemisSize - 1]).ok).toBe(false);
    expect(edit([32, ...values.slice(1)]).ok).toBe(false);
  });
});

describe('advancement edit: Best of N Semis and Final', () => {
  const bestOfSetup = {
    gameFormat: 'individual-1v1' as const,
    scheduleLogic: 'single-elimination' as const,
    semisBestOf: '3',
    finalsBestOf: '3',
  };

  it('keeps the Semis and the Final as Best of 3 when the bracket targets are edited', () => {
    const base = playToFirstElimination(build(31, { ...bestOfSetup, poolingPhase: 'none' }));
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    values[0] -= 1;
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    expect(edited.rounds.find((round) => round.isSemis)).toMatchObject({ bestOf: 3, numGames: 3 });
    expect(edited.rounds.find((round) => round.isFinal)).toMatchObject({ bestOf: 3, numGames: 3 });
  });

  it('takes a last target that gives a Best of 3 Semis four rooms of two, still Best of 3 over 3 games', () => {
    const base = playToFirstElimination(build(31, { ...bestOfSetup, poolingPhase: 'none' }));
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    values[values.length - 1] = 8;
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    expect(edited.rounds.find((round) => round.isSemis)).toMatchObject({
      rooms: [2, 2, 2, 2],
      bestOf: 3,
      numGames: 3,
    });
  });

  it('plays the rebuilt elimination rounds in the format of their stage, and the pooling rounds already played as they were', () => {
    const base = playToFirstElimination(
      build(53, {
        gameFormat: 'individual-1v1',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'none',
        poolingBestOf: '3',
        bracketBestOf: '3',
        matchOverrides: 'Round 5: GAMES 2',
      }),
    );
    const values = bracketScope(base).rounds.map((entry) => entry.advTotal);
    values[0] -= 1;
    const edited = unwrap(applyAdvancementEdit(base, { kind: 'bracket', targets: values }));
    const later = edited.rounds.filter(
      (round, index) => index > edited.curRound && !round.isSemis && !round.isFinal,
    );
    expect(later.length).toBeGreaterThan(1);
    for (const round of later) {
      expect(round).toMatchObject(round.roundNum === 5 ? { numGames: 2 } : { bestOf: 3, numGames: 3 });
    }
    expect(edited.rounds.slice(0, base.curRound)).toEqual(base.rounds.slice(0, base.curRound));
  });

  it('keeps them when the cut into the bracket is edited while pooling still runs', () => {
    const state = build(37, { ...bestOfSetup, poolingPhase: 'qual-table', qualAdv: '24' });
    const edited = unwrap(applyAdvancementEdit(state, { kind: 'pooling', qualAdv: '20', targetsText: '' }));
    expect(edited.rounds.find((round) => round.isSemis)).toMatchObject({ bestOf: 3, numGames: 3 });
    expect(edited.rounds.find((round) => round.isFinal)).toMatchObject({ bestOf: 3, numGames: 3 });
    expect(edited.gamemodeConfig).toMatchObject({ semisBestOf: 3, finalsBestOf: 3 });
  });
});

describe('advancement edit: out of scope', () => {
  const base = () =>
    build(37, { scheduleLogic: 'single-elimination', poolingPhase: 'qual-table', qualAdv: '24' });

  it('is none for formats and phases that cannot be edited', () => {
    for (const patch of [
      { scheduleLogic: 'kings-valley' as const },
      { scheduleLogic: 'double-elimination' as const },
      { scheduleLogic: 'waterfall-bracket' as const },
      { cfg: { ...base().cfg, poolingPhase: 'group-stage' as const } },
      { started: false },
    ]) {
      expect(advancementEditScope({ ...base(), ...patch }).kind).toBe('none');
    }
  });

  it('is none on Semis and the Final of single elimination', () => {
    let state = playToFirstElimination(base());
    while (!state.rounds[state.curRound].isSemis) state = scoreThenPress(state);
    expect(advancementEditScope(state).kind).toBe('none');
    expect(applyAdvancementEdit(state, { kind: 'bracket', targets: [8] }).ok).toBe(false);
    state = scoreThenPress(state);
    expect(advancementEditScope(state).kind).toBe('none');
  });
});
