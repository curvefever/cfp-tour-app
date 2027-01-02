import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { ladderByHand, planLadderFor } from '../ladder-form';
import { acceptLadderPlan } from '../ladder-replan';
import { layeredByHand, planLayeredFor } from '../layered-form';
import { acceptLayeredPlan } from '../layered-replan';
import { roomMatch } from '../match-format';
import { isFinalComplete } from '../rankings';
import { roomFinishOrder } from '../room-results';
import { qualTableKindOf } from '../qual-table-kind';
import { rosterKeys } from '../roster';
import { hasAppWrittenMark } from '../rule-versions';
import { finalScoreKey } from '../scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { applyStageMatchEdit, stageMatchScope, UNEVEN_FINAL_REASON } from '../stage-match-edit';
import { applyTournamentSettings, settingsFromForm } from '../tournament-settings';
import type { TournamentState } from '../types';
import { finalsMatchOf, serializeWaterfallDraft, waterfallDraftFromRounds } from '../waterfall-draft';
import { applyHandGraphEdit } from '../waterfall-live-edit';
import { indexOf, playColumns, playToBracketEntry } from './dependency-play-fixtures';
import { playRound, players } from './layered-test-support';
import { withoutDependencyPlay } from './qual-waterfall';
import { generatedState, rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';

/** The uneven-wins Final (`finals-wins.ts`): in head to head, the layered bracket and the ladder. */

const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;
const UNEVEN = { finalsUnevenWins: 'yes' } as const;
const TWO_AND_THREE = { ...UNEVEN, finalsUpperWins: '2', finalsLowerWins: '3' } as const;

const KINDS = {
  layered: { planFor: planLayeredFor, byHand: layeredByHand, accept: acceptLayeredPlan },
  ladder: { planFor: planLadderFor, byHand: ladderByHand, accept: acceptLadderPlan },
} as const;

type Kind = keyof typeof KINDS;

const formOf = (kind: Kind, setup: Setup = {}) =>
  createDefaultSetup({ scheduleLogic: kind, ...ONE_V_ONE, ...setup });

function generate(kind: Kind, count: number, setup: Setup) {
  const form = formOf(kind, setup);
  return generateTournament(
    createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
    form,
    testRuntime(),
  );
}

const built = (kind: Kind, count: number, setup: Setup = UNEVEN): TournamentState =>
  generatedState(generate(kind, count, setup));

const finalIndex = (state: TournamentState) => state.rounds.findIndex((round) => round.isFinal);
const targetsOf = (state: TournamentState) => state.rounds[finalIndex(state)].winTargets?.map((t) => t.wins);

/** The Final drawn, with the winner of each semi-final: Semi-Final A's needs the upper number of wins. */
function atFinal(kind: Kind, count: number, setup: Setup = UNEVEN) {
  const start = withoutDependencyPlay(startedState(generate(kind, count, setup)));
  const state = playColumns(playToBracketEntry(start));
  const winnerOf = (label: string) => roomFinishOrder(state, indexOf(state, label), 1)[0];
  return { state, upper: winnerOf('Semi-Final A'), lower: winnerOf('Semi-Final B') };
}

const stampsOf = (state: TournamentState) =>
  Object.fromEntries(state.assignments[finalIndex(state)].map((entry) => [entry.name, entry.winsNeeded]));

/** The Final with one game typed per entry: who wins it. */
function withGames({ state, upper, lower }: ReturnType<typeof atFinal>, winners: Array<'upper' | 'lower'>) {
  const finalScores = { ...state.finalScores };
  winners.forEach((winner, game) => {
    finalScores[finalScoreKey(game + 1, upper)] = winner === 'upper' ? 2 : 1;
    finalScores[finalScoreKey(game + 1, lower)] = winner === 'lower' ? 2 : 1;
  });
  return { ...state, finalScores };
}

describe.each([
  ['layered', [5, 9, 31]],
  ['ladder', [9, 31, 37]],
] as const)('the Final of a %s bracket with uneven wins', (kind, counts) => {
  it.each(counts)('writes WINS with the defaults, and the typed numbers, at %i registered', (count) => {
    const defaults = built(kind, count);
    expect(targetsOf(defaults)).toEqual([1, 2]);
    expect(defaults.rounds[finalIndex(defaults)].numGames).toBe(2);
    const typed = built(kind, count, TWO_AND_THREE);
    expect(targetsOf(typed)).toEqual([2, 3]);
    expect(typed.rounds[finalIndex(typed)].numGames).toBe(4);
  });

  it('writes the Final line and the numbers on the two bands into it', () => {
    const text = KINDS[kind].byHand(formOf(kind, TWO_AND_THREE), 31);
    if (!text.ok) throw new Error(text.message);
    expect(text.text).toContain('Final = 2 FINAL WINS');
    expect(text.text).toMatch(/Semi-Final A: 1->Final WINS 2, 2->/);
    expect(text.text).toContain('Semi-Final B: 1->Final WINS 3');
  });

  it('stamps Semi-Final A’s winner with 1 and Semi-Final B’s with 2, by source round', () => {
    const { state, upper, lower } = atFinal(kind, 31);
    const final = state.rounds[finalIndex(state)];
    expect(final.winTargets).toEqual([
      { from: indexOf(state, 'Semi-Final A'), wins: 1 },
      { from: indexOf(state, 'Semi-Final B'), wins: 2 },
    ]);
    expect(stampsOf(state)).toEqual({ [upper]: 1, [lower]: 2 });
    expect(
      roomMatch(state, finalIndex(state), 1)
        ?.units.map((unit) => unit.needed)
        .sort(),
    ).toEqual([1, 2]);
  });

  it('is decided 1-0 for the upper finalist, and 0-2 for the lower one', () => {
    const drawn = atFinal(kind, 31);
    expect(isFinalComplete(withGames(drawn, ['upper']))).toBe(true);
    expect(isFinalComplete(withGames(drawn, ['lower']))).toBe(false);
    expect(isFinalComplete(withGames(drawn, ['lower', 'lower']))).toBe(true);
  });

  it('keeps the numbers through "Use the new plan"', () => {
    const state = startedState(generate(kind, 31, TWO_AND_THREE));
    const fewer = playRound(state, players(state).slice(0, 5));
    const saved = KINDS[kind].accept(fewer);
    if (!saved.ok) throw new Error(saved.message);
    expect(targetsOf(saved.state)).toEqual([2, 3]);
  });

  it('keeps the numbers through "Adjust rounds by hand"', () => {
    const state = startedState(generate(kind, 31, TWO_AND_THREE));
    const text = KINDS[kind].byHand(formOf(kind, TWO_AND_THREE), 31);
    if (!text.ok) throw new Error(text.message);
    const edited = applyHandGraphEdit(state, text.text);
    expect(edited.ok ? targetsOf(edited.state) : edited).toEqual([2, 3]);
  });

  it('counts the Final’s games as one short of the two targets together', () => {
    const gamesOf = (setup: Setup) => {
      const planned = KINDS[kind].planFor(formOf(kind, setup), 31);
      if (!planned.ok) throw new Error(planned.message);
      return planned.plan.games;
    };
    const uneven = gamesOf({ ...UNEVEN, finalsUpperWins: '3', finalsLowerWins: '4' });
    expect(uneven - gamesOf(UNEVEN)).toBe(4);
    // Wins of 1 and 2 take two games at most, as a Final of two games does.
    expect(gamesOf(UNEVEN)).toBe(gamesOf({ finalsGames: '2' }));
  });

  it('refuses a number outside 1 to 9, in the panel and at generation in the same words', () => {
    const setup = { ...UNEVEN, finalsUpperWins: '10' };
    const message = 'Upper finalist needs must be a whole number from 1 to 9 — got "10".';
    expect(KINDS[kind].planFor(formOf(kind, setup), 31)).toEqual({ ok: false, message });
    expect(generate(kind, 31, setup)).toEqual({ status: 'invalid', message });
  });

  it('plays the Final as the Finals format when the option is off', () => {
    const state = built(kind, 31, { finalsGames: '3' });
    expect(state.rounds[finalIndex(state)].winTargets).toBeUndefined();
    expect(state.rounds[finalIndex(state)].numGames).toBe(3);
    const text = KINDS[kind].byHand(formOf(kind), 31);
    expect(text.ok && text.text).not.toContain('WINS');
  });

  it('leaves the Finals Best of fields as they were underneath', () => {
    const fields = { finalsBestOf: '5', finalsGames: '3' };
    const uneven = built(kind, 31, { ...UNEVEN, ...fields });
    expect(uneven.settings?.finalsBestOf).toBe('5');
    expect(targetsOf(uneven)).toEqual([1, 2]);
    const off = built(kind, 31, fields);
    expect(off.rounds[finalIndex(off)].bestOf).toBe(5);
  });

  it.each([
    ['ffa-individual', 31],
    ['ffa-individual', 37],
    ['team-2v2v2', 31],
  ] as const)('ignores the fields in %s, whose Final holds more than two (%i)', (gameFormat, count) => {
    const setup = { gameFormat, ...UNEVEN, finalsUpperWins: '10' };
    const text = KINDS[kind].byHand(formOf(kind, setup), count);
    expect(text.ok && text.text).toContain('FINAL');
    expect(text.ok && text.text).not.toContain('WINS');
  });

  it('locks the Final in the live Match format panel', () => {
    const state = startedState(generate(kind, 31, UNEVEN));
    const scope = stageMatchScope(state);
    if (scope.kind !== 'stages') throw new Error(scope.kind);
    const finals = scope.stages.find((entry) => entry.stage === 'finals');
    expect(finals).toMatchObject({ locked: true, lockedReason: UNEVEN_FINAL_REASON });
    expect(UNEVEN_FINAL_REASON).toBe(
      'The Final plays uneven wins. To change them, use "Edit graph" under "Custom bracket graph".',
    );
    expect(applyStageMatchEdit(state, { finals: { games: 3, bestOf: 5 } }).ok).toBe(false);
  });
});

describe('the settings of uneven wins', () => {
  it('are copied with the Setup settings', () => {
    const settings = settingsFromForm(formOf('layered', TWO_AND_THREE));
    const copied = applyTournamentSettings(createDefaultSetup(), settings);
    expect([copied.finalsUnevenWins, copied.finalsUpperWins, copied.finalsLowerWins]).toEqual([
      'yes',
      '2',
      '3',
    ]);
  });
});

/** The graph text "Edit graph" opens with: built from the rounds, as the running Admin builds it. */
const graphText = (state: TournamentState) =>
  serializeWaterfallDraft(
    waterfallDraftFromRounds(state.rounds, {
      rankCount: rosterKeys(state.players).length,
      finalsMatch: finalsMatchOf(state.gamemodeConfig.finalsGames, state.gamemodeConfig.finalsBestOf),
      qualTable: qualTableKindOf(state),
    }),
  );

describe.each([
  ['layered', [9, 31, 43]],
  ['ladder', [31, 37, 53]],
] as const)('a graph edit of a drawn %s Final with uneven wins', (kind, counts) => {
  it.each(counts)('changes the numbers at %i and makes it a Custom bracket', (count) => {
    const { state, upper, lower } = atFinal(kind, count, TWO_AND_THREE);
    const text = graphText(state)
      .replace('1->Final WINS 2', '1->Final WINS 1')
      .replace('1->Final WINS 3', '1->Final WINS 4');
    const edited = applyHandGraphEdit(state, text);
    expect(edited.ok ? '' : edited.error).toBe('');
    if (!edited.ok) return;
    expect(targetsOf(edited.state)).toEqual([1, 4]);
    expect(edited.state.rounds[finalIndex(edited.state)].numGames).toBe(4);
    expect(stampsOf(edited.state)).toEqual({ [upper]: 1, [lower]: 4 });
    expect(hasAppWrittenMark(edited.state.gamemodeConfig)).toBe(false);
    expect(edited.state.settings?.scheduleLogic).toBe('waterfall-bracket');
  });
});
