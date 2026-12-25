import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { removeUnitBeforeStart } from '../pre-start-edits';
import { isFinalComplete } from '../rankings';
import { addReserveUnit, addWalkUpIndividual } from '../reserves';
import { retiredPlayRefusal, withoutRetiredLogic } from '../retired-brackets';
import { roundExitRule } from '../room-exits';
import { setFinalScore } from '../score-edits';
import { finalScoreKey } from '../scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState, TournamentTeam } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { resolveEveryTie, scoreRound } from './dependency-play-fixtures';
import { loadStored } from './old-tournaments-pins';
import { retiredKingsValley } from './retired-brackets/retired-kings-valley';
import { rosterFor, testRuntime, type Setup } from './test-fixtures';

/** Kings Valley is no longer in the app (`retired-brackets.ts`): a stored one is viewed, and not played on. */

const REFUSAL = 'Kings Valley is no longer in the app. Choose the ladder in Setup and generate again.';
const PLAY_REFUSAL =
  'Kings Valley is no longer in the app: this tournament can be viewed, but not played on.';

/** A tournament stored before the code went, as the app loads it. */
const frozen = (name: string): TournamentState =>
  loadStored(JSON.parse(readFileSync(new URL(`./retired-brackets/${name}.json`, import.meta.url), 'utf8')));

const IN_TABLE = 'kings-valley-2v2v2v2-37-table';
const IN_LADDER = ['kings-valley-2v2v2v2-37-ladder', 'kings-valley-1v1-13-ladder'];
const UNFINISHED = [IN_TABLE, ...IN_LADDER];

const unitIn = (state: TournamentState) =>
  state.assignments[state.curRound].find((entry) => entry.room !== null)?.name as string;

const LATE_TEAM: TournamentTeam = {
  teamId: 'late',
  teamName: 'Late Team',
  members: ['w', 'x', 'y', 'z'].map((name) => ({ name })),
};

describe('the stored states the tests build', () => {
  const cases: [string, number, Setup][] = [
    [IN_TABLE, 37, { gameFormat: 'team-2v2v2v2', qualAdv: '24' }],
    ['kings-valley-31-finished', 31, { qualAdv: '24' }],
    ['kings-valley-1v1-13-ladder', 13, { gameFormat: 'individual-1v1', qualAdv: '12' }],
    ['kings-valley-12', 12, { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' }],
  ];

  it.each(cases)('has the rounds the generator planned in %s', (name, count, setup) => {
    const built = retiredKingsValley(count, setup);
    // The frozen file holds the moves of each round too, which the app no longer reads or writes.
    const planned = frozen(name).rounds.map((round) =>
      Object.fromEntries(Object.entries(round).filter(([key]) => !key.startsWith('kv'))),
    );
    expect(JSON.parse(JSON.stringify(built.rounds))).toEqual(JSON.parse(JSON.stringify(planned)));
  });
});

describe.each(UNFINISHED)('%s, stored unfinished', (name) => {
  it('refuses Next Round, and nothing changes', () => {
    const stored = frozen(name);
    const scored = resolveEveryTie(scoreRound(stored, stored.curRound), stored.curRound);
    expect(advanceTournamentRound(scored)).toEqual({
      status: 'blocked',
      reason: 'retired-format',
      message: PLAY_REFUSAL,
      state: scored,
    });
  });

  it('takes a removal, and keeps every round as drawn', () => {
    const stored = frozen(name);
    const removed = removeRosterUnit(stored, unitIn(stored));
    expect(removed.players).toHaveLength(stored.players.length - 1);
    expect(removed.rounds).toEqual(stored.rounds);
  });
});

describe('a stored Kings Valley', () => {
  it('takes a reserve team in its table, and keeps every round as drawn', () => {
    const stored = frozen(IN_TABLE);
    const joined = addReserveUnit({ ...stored, reserves: [LATE_TEAM] }, 'late', { allowLateJoin: true });
    if (joined.status !== 'added') throw new Error(JSON.stringify(joined));
    expect(joined.state.players).toHaveLength(38);
    expect(joined.state.rounds).toEqual(stored.rounds);
  });

  it('takes a late player during a warm-up, and keeps every round as drawn', () => {
    const stored = { ...retiredKingsValley(31, { poolingPhase: 'none' }), started: true };
    const joined = addWalkUpIndividual(stored, 'Late', { allowLateJoin: true }, testRuntime());
    if (joined.status !== 'added') throw new Error(JSON.stringify(joined));
    expect(joined.state.rounds).toEqual(stored.rounds);
  });

  it('takes the score of a Final already drawn, and finishes', () => {
    const finished = frozen('kings-valley-31-finished');
    let state: TournamentState = { ...finished, finalScores: {} };
    expect(isFinalComplete(state)).toBe(false);
    const games = state.rounds[state.curRound].numGames ?? 1;
    for (let game = 1; game <= games; game += 1) {
      state.assignments[state.curRound].forEach((entry, place) => {
        state = setFinalScore(state, finalScoreKey(game, entry.name), 100 - 7 * place);
      });
    }
    expect(isFinalComplete(state)).toBe(true);
    expect(advanceTournamentRound(state)).toMatchObject({ status: 'noop', reason: 'last-round' });
  });

  it('keeps its promote, stay, demote and eliminate chips', () => {
    const stored = frozen('kings-valley-2v2v2v2-37-ladder');
    const rule = roundExitRule(stored, stored.curRound);
    if (rule.kind !== 'per-room') throw new Error(rule.kind);
    const kinds = new Set(rule.rooms.flat().map((band) => band.kind));
    expect([...kinds].sort()).toEqual(['demote', 'eliminate', 'promote', 'stay']);
  });
});

describe('Kings Valley in a Setup form', () => {
  it('reads as the ladder', () => {
    const form = createDefaultSetup({ scheduleLogic: 'kings-valley' });
    expect(withoutRetiredLogic(form).scheduleLogic).toBe('ladder');
    expect(retiredPlayRefusal('ladder')).toBeNull();
    expect(retiredPlayRefusal('upper-lower')).toBeNull();
  });

  it('is refused by generation, in words that name the ladder', () => {
    const current = createDefaultTournamentState({
      confirmedCount: 31,
      players: rosterFor('ffa-individual', 31),
    });
    const form = createDefaultSetup({ scheduleLogic: 'kings-valley' });
    expect(generateTournament(current, form, testRuntime())).toEqual({ status: 'invalid', message: REFUSAL });
  });

  it('is refused too when a roster change before the start would draw a stored one again', () => {
    const stored = retiredKingsValley(31);
    const edit = removeUnitBeforeStart(stored, (stored.players as string[])[0], testRuntime());
    expect(edit.confirmClear).toBe(REFUSAL);
    expect(edit.state).toBe(stored);
  });

  it('at 16 in FFA is refused by the ladder that took its place, naming the layered bracket', () => {
    const current = createDefaultTournamentState({
      confirmedCount: 16,
      players: rosterFor('ffa-individual', 16),
    });
    const form = withoutRetiredLogic(createDefaultSetup({ scheduleLogic: 'kings-valley' }));
    const result = generateTournament(current, form, testRuntime());
    if (result.status !== 'invalid') throw new Error(result.status);
    expect(result.message).toContain('layered bracket');
    expect(result.message).not.toContain('Kings Valley');
  });
});
