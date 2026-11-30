import { describe, expect, it } from 'vitest';
import { bracketLogicOf } from '../app-written-bracket';
import { ladderKeptPlayOf, ladderPlayOf } from '../rule-versions';
import { rosterKeys } from '../roster';
import { applyStageMatchEdit } from '../stage-match-edit';
import { readTournamentSettings } from '../tournament-settings';
import type { TournamentState } from '../types';
import { finalsMatchOf, serializeWaterfallDraft, waterfallDraftFromRounds } from '../waterfall-draft';
import { applyHandGraphEdit } from '../waterfall-live-edit';
import { indexOf } from './dependency-play-fixtures';
import { builtLadder, generateLadder, ladderPlanFor, ladderRoomName } from './ladder-test-support';
import type { Setup } from './test-fixtures';

/** A ladder generated from the Setup form: a Custom bracket the app marks, whose rounds and rooms are the plan's. */

describe('generating a ladder', () => {
  it('FFA 31: a Custom bracket the app marks as a ladder, planned for the 28 who play', () => {
    const state = builtLadder(31);
    expect(state.scheduleLogic).toBe('waterfall-bracket');
    expect(state.gamemodeConfig.bracketPhase).toBe('waterfall-bracket');
    expect(bracketLogicOf(state)).toBe('ladder');
    expect(state.gamemodeConfig.ladderVersion).toBe(1);
    expect([ladderPlayOf(state), ladderKeptPlayOf(state)]).toEqual([28, undefined]);
    expect(state.gamemodeConfig.layeredVersion).toBeUndefined();
    expect(state.gamemodeConfig.upperLowerVersion).toBeUndefined();
    expect(state.settings?.scheduleLogic).toBe('ladder');
    expect(state.cfg.qualAdv).toBe(23);
  });

  it('FFA 31: the table sends ranks 1-8, 9-16 and 17-23 to the three rooms of Round 5', () => {
    const state = builtLadder(31);
    const routes = state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes;
    const room = (number: number, players: number) =>
      Array.from({ length: players }, () => indexOf(state, `Round 5 - Room ${number}`));
    expect(routes).toEqual([...room(1, 8), ...room(2, 8), ...room(3, 7)]);
  });

  it.each([22, 31, 37, 43, 53, 61])('FFA %i: the rounds and rooms are the plan’s', (count) => {
    const state = builtLadder(count);
    const plan = ladderPlanFor(count);
    const planned = [
      ...plan.rounds.flatMap((round, index) =>
        round.rooms.map((move, room) => [ladderRoomName(plan, index, room), [move.size]]),
      ),
      ...[0, 1].map((room) => [ladderRoomName(plan, plan.rounds.length, room), [8]]),
      ['Semi-Final B', [8]],
      ['Final', [8]],
    ];
    const bracket = state.rounds.filter((round) => round.isWaterfall);
    expect(bracket).toHaveLength(planned.length);
    expect(Object.fromEntries(bracket.map((round) => [round.customLabel, round.rooms]))).toEqual(
      Object.fromEntries(planned),
    );
    expect(state.cfg.qualAdv).toBe(plan.inLadder.value);
    expect(ladderPlayOf(state)).toBe(plan.play.value);
  });

  it('takes the typed numbers', () => {
    const state = builtLadder(31, { ladderExpected: '26', ladderInLadder: '20' });
    expect([ladderPlayOf(state), state.cfg.qualAdv]).toEqual([26, 20]);
  });

  it('refuses a field of 20 in the plan’s words', () => {
    expect(generateLadder(20)).toMatchObject({
      status: 'invalid',
      message: expect.stringMatching(/^A ladder needs at least 18 in it .*20 registered expect 18 to play\./),
    });
  });

  it('Copy settings carries the choice and the typed numbers, and the copy works its own rooms out', () => {
    const copied = readTournamentSettings(builtLadder(31, { ladderRounds: '6' }).settings);
    expect(copied).toMatchObject({ scheduleLogic: 'ladder', ladderRounds: '6', ladderInLadder: '' });
    const again = builtLadder(37, copied as Setup);
    expect(again.gamemodeConfig.ladderVersion).toBe(1);
    expect(again.cfg.qualAdv).toBe(ladderPlanFor(37).inLadder.value);
  });
});

describe('the match formats of a ladder', () => {
  const state = builtLadder(31, { bracketGames: '3', semisGames: '2', semisBestOf: '3', finalsBestOf: '5' });
  const formatOf = (current: TournamentState, label: string) => {
    const round = current.rounds[indexOf(current, label)];
    return { bestOf: round.bestOf, numGames: round.numGames };
  };

  it('marks the Semi-Finals Semis, the Final Finals and every other round, the second room too, bracket rounds', () => {
    const stages = new Map(
      state.rounds
        .filter((round) => round.isWaterfall)
        .map((round) => [round.customLabel ?? '', round.graphMatchStage]),
    );
    expect(stages.get('Semi-Final A')).toBe('semis');
    expect(stages.get('Semi-Final B')).toBe('semis');
    expect(stages.get('Final')).toBe('finals');
    const others = [...stages].filter(([label]) => label.startsWith('Round'));
    expect(others).toHaveLength(10);
    expect(others.every(([, stage]) => stage === 'bracket')).toBe(true);
  });

  it('gives each its own select’s format', () => {
    expect(formatOf(state, 'Round 5 - Room 1').numGames).toBe(3);
    expect(formatOf(state, 'Round 8 - Room 2').numGames).toBe(3);
    expect(formatOf(state, 'Semi-Final A').bestOf).toBe(3);
    expect(formatOf(state, 'Semi-Final B').bestOf).toBe(3);
    expect(formatOf(state, 'Final').bestOf).toBe(5);
  });

  it('a live change of the Finals format reaches the Final and keeps the mark', () => {
    const result = applyStageMatchEdit({ ...state, started: true }, { finals: { games: 3 } }, {});
    expect(result.ok ? '' : result.error).toBe('');
    if (!result.ok) return;
    expect(formatOf(result.state, 'Final').numGames).toBe(3);
    expect(result.state.gamemodeConfig.ladderVersion).toBe(1);
  });
});

describe('a hand edit of a ladder', () => {
  it('makes it a Custom bracket for good: the marks and the stages go', () => {
    const state = { ...builtLadder(31), started: true };
    const { finalsGames, finalsBestOf } = state.gamemodeConfig;
    const text = serializeWaterfallDraft(
      waterfallDraftFromRounds(state.rounds, {
        rankCount: rosterKeys(state.players).length,
        finalsMatch: finalsMatchOf(finalsGames, finalsBestOf),
      }),
    );
    const edited = applyHandGraphEdit(state, text);
    expect(edited.ok ? '' : edited.error).toBe('');
    if (!edited.ok) return;
    expect(bracketLogicOf(edited.state)).toBe('waterfall-bracket');
    expect(edited.state.gamemodeConfig.ladderVersion).toBeUndefined();
    expect(edited.state.gamemodeConfig.ladderPlay).toBeUndefined();
    expect(edited.state.settings?.scheduleLogic).toBe('waterfall-bracket');
    expect(edited.state.rounds.every((round) => round.graphMatchStage === undefined)).toBe(true);
  });
});
