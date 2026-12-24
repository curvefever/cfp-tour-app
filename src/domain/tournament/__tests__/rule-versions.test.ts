import { describe, expect, it } from 'vitest';
import {
  columnHoldsRound,
  comparesBySize,
  countsMeetings,
  searchesWholeDraw,
  seedsPicksLastInEveryDraw,
  countsWalkoverAsBye,
  CURRENT_RULES_VERSION,
  forfeitWinIsTieWin,
  hasDependencyPlayVersion,
  hasAppWrittenMark,
  isLadderBracket,
  isLayeredBracket,
  isUpperLowerBracket,
  ladderKeptPlayOf,
  ladderPlayOf,
  layeredKeptPlayOf,
  layeredPlayOf,
  keepsVacatedSlotScores,
  pairsLikelyAbsentees,
  plansSharedFinalInFullRooms,
  ranksHeadToHeadFirst,
  routesAbsenteesByLastPlace,
  asksOneScorePerTeamZeros,
  scalesLargerRooms,
  scoresMatchPerRound,
  scoresWalkoverWithoutScore,
  seedsBestLosersLast,
  storedBeforeRulesVersion,
  sweepsHeadToHead,
  tracksLikelyAbsentees,
  usesAbsences,
  usesScaledPoints,
  withLadderKept,
  withLadderPlay,
  withLayeredKept,
  withLayeredPlay,
  withoutAppWrittenMark,
  asksBeforeUpperLowerReplan,
  upperLowerKeptPlayOf,
  upperLowerPlayOf,
  withUpperLowerKept,
  withUpperLowerPlay,
} from '../rule-versions';
import type { GameFormatKey, PoolingPhaseKey, TournamentState } from '../types';
import { generated, type Setup } from './test-fixtures';

function withConfig(config: Record<string, unknown>): Pick<TournamentState, 'gamemodeConfig'> {
  return { gamemodeConfig: config };
}

describe('rule versions: a tournament stored without a switch keeps the earlier rule', () => {
  it('reads each switch only at its own value', () => {
    const none = withConfig({});
    expect(usesScaledPoints(none)).toBe(false);
    expect([hasDependencyPlayVersion(none), isUpperLowerBracket(none), isLayeredBracket(none)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(usesScaledPoints(withConfig({ pointsVersion: 2 }))).toBe(true);
    expect(hasDependencyPlayVersion(withConfig({ dependencyPlayVersion: 1 }))).toBe(true);
    expect(hasDependencyPlayVersion(withConfig({ dependencyPlayVersion: 2 }))).toBe(true);
    expect(
      [undefined, 1, 2].map((dependencyPlayVersion) =>
        columnHoldsRound(withConfig({ dependencyPlayVersion })),
      ),
    ).toEqual([true, true, false]);
    expect(isUpperLowerBracket(withConfig({ upperLowerVersion: 1 }))).toBe(true);
    expect(isLayeredBracket(withConfig({ layeredVersion: 1 }))).toBe(true);
  });

  it('reads the points versions as steps: 3 scales smaller rooms too, and only 3 scales larger ones', () => {
    const read = (pointsVersion?: number) => {
      const state = withConfig(pointsVersion ? { pointsVersion } : {});
      return [usesScaledPoints(state), scalesLargerRooms(state)];
    };
    expect([read(), read(2), read(3)]).toEqual([
      [false, false],
      [true, false],
      [true, true],
    ]);
  });

  it('keeps the two app-written marks apart', () => {
    expect(isLayeredBracket(withConfig({ upperLowerVersion: 1 }))).toBe(false);
    expect(isUpperLowerBracket(withConfig({ layeredVersion: 1 }))).toBe(false);
  });

  it('reads the three absence steps as 1, 2 and 3 or more', () => {
    const steps = [undefined, 1, 2, 3].map((absenceVersion) => {
      const state = withConfig({ absenceVersion });
      return [usesAbsences(state), routesAbsenteesByLastPlace(state), tracksLikelyAbsentees(state)];
    });
    expect(steps).toEqual([
      [false, false, false],
      [true, false, false],
      [true, true, false],
      [true, true, true],
    ]);
  });

  it('answers false for a state with no config where a caller may pass one', () => {
    expect(hasDependencyPlayVersion({})).toBe(false);
  });

  it('takes either app-written mark off a config and leaves the rest', () => {
    const upperLower = { upperLowerVersion: 1, cutVersion: 2 } as TournamentState['gamemodeConfig'];
    const layered = { layeredVersion: 1, cutVersion: 2 } as TournamentState['gamemodeConfig'];
    expect(withoutAppWrittenMark(upperLower)).toEqual({ cutVersion: 2 });
    expect(withoutAppWrittenMark(layered)).toEqual({ cutVersion: 2 });
    expect(upperLower.upperLowerVersion).toBe(1);
    expect(layered.layeredVersion).toBe(1);
  });

  it('reads the number a layered plan was made for only from a layered bracket, and drops it with the mark', () => {
    expect(layeredPlayOf(withConfig({ layeredVersion: 1, layeredPlay: 28 }))).toBe(28);
    expect(layeredPlayOf(withConfig({ layeredVersion: 1 }))).toBeUndefined();
    expect(layeredPlayOf(withConfig({ upperLowerVersion: 1, layeredPlay: 28 }))).toBeUndefined();
    expect(layeredPlayOf(withConfig({}))).toBeUndefined();
    const config = { layeredVersion: 1, layeredPlay: 28, cutVersion: 2 } as TournamentState['gamemodeConfig'];
    expect(withoutAppWrittenMark(config)).toEqual({ cutVersion: 2 });
    expect(config.layeredPlay).toBe(28);
  });

  it('keeps the number a layered plan was kept at only for a layered bracket, and drops it with the mark', () => {
    expect(layeredKeptPlayOf(withConfig({ layeredVersion: 1, layeredKeptPlay: 26 }))).toBe(26);
    expect(layeredKeptPlayOf(withConfig({ layeredVersion: 1 }))).toBeUndefined();
    expect(layeredKeptPlayOf(withConfig({ upperLowerVersion: 1, layeredKeptPlay: 26 }))).toBeUndefined();
    const config = {
      layeredVersion: 1,
      layeredPlay: 28,
      layeredKeptPlay: 26,
      cutVersion: 2,
    } as TournamentState['gamemodeConfig'];
    expect(withoutAppWrittenMark(config)).toEqual({ cutVersion: 2 });
  });

  it('writes the number a plan was made for and clears the kept one, or keeps the plan in use at a number', () => {
    const config = {
      layeredVersion: 1,
      layeredPlay: 28,
      layeredKeptPlay: 26,
    } as TournamentState['gamemodeConfig'];
    expect(withLayeredPlay(config, 24)).toEqual({ layeredVersion: 1, layeredPlay: 24 });
    expect(withLayeredKept({ layeredVersion: 1, layeredPlay: 28 }, 26)).toEqual({
      layeredVersion: 1,
      layeredPlay: 28,
      layeredKeptPlay: 26,
    });
  });

  it('reads a ladder by its own mark and numbers, and drops them with the mark', () => {
    const marked = { ladderVersion: 1, ladderPlay: 28, ladderKeptPlay: 26 } as const;
    expect(isLadderBracket(withConfig(marked))).toBe(true);
    expect(isLadderBracket(withConfig({ layeredVersion: 1 }))).toBe(false);
    expect(isLayeredBracket(withConfig({ ladderVersion: 1 }))).toBe(false);
    expect([ladderPlayOf(withConfig(marked)), ladderKeptPlayOf(withConfig(marked))]).toEqual([28, 26]);
    const unmarked = withConfig({ layeredVersion: 1, ladderPlay: 28, ladderKeptPlay: 26 });
    expect([ladderPlayOf(unmarked), ladderKeptPlayOf(unmarked)]).toEqual([undefined, undefined]);
    const config = { ...marked, cutVersion: 2 } as TournamentState['gamemodeConfig'];
    expect(withoutAppWrittenMark(config)).toEqual({ cutVersion: 2 });
  });

  it('writes a ladder’s planned number and clears the kept one, or keeps the plan in use at a number', () => {
    const config = {
      ladderVersion: 1,
      ladderPlay: 28,
      ladderKeptPlay: 26,
    } as TournamentState['gamemodeConfig'];
    expect(withLadderPlay(config, 24)).toEqual({ ladderVersion: 1, ladderPlay: 24 });
    expect(withLadderKept({ ladderVersion: 1, ladderPlay: 28 }, 26)).toEqual(config);
  });

  it('leaves a config with no mark as it is', () => {
    const config = { cutVersion: 2 } as TournamentState['gamemodeConfig'];
    expect(withoutAppWrittenMark(config)).toEqual({ cutVersion: 2 });
  });

  it('says whether a config carries any app-written mark', () => {
    const marks = [{}, { upperLowerVersion: 1 }, { layeredVersion: 1 }, { ladderVersion: 1 }].map((config) =>
      hasAppWrittenMark(config as TournamentState['gamemodeConfig']),
    );
    expect(marks).toEqual([false, true, true, true]);
  });
});

describe('an upper and lower bracket that asks first (version 2)', () => {
  it('is told apart from version 1, which works its rooms out by itself', () => {
    expect(asksBeforeUpperLowerReplan(withConfig({ upperLowerVersion: 2 }))).toBe(true);
    expect(asksBeforeUpperLowerReplan(withConfig({ upperLowerVersion: 1 }))).toBe(false);
    expect(asksBeforeUpperLowerReplan(withConfig({}))).toBe(false);
    expect(isUpperLowerBracket(withConfig({ upperLowerVersion: 2 }))).toBe(true);
  });

  it('reads the numbers its plans were made for and kept at, at version 2 only', () => {
    const numbers = { upperLowerPlay: 31, upperLowerKeptPlay: 32 };
    const asking = withConfig({ upperLowerVersion: 2, ...numbers });
    expect([upperLowerPlayOf(asking), upperLowerKeptPlayOf(asking)]).toEqual([31, 32]);
    const earlier = withConfig({ upperLowerVersion: 1, ...numbers });
    expect([upperLowerPlayOf(earlier), upperLowerKeptPlayOf(earlier)]).toEqual([undefined, undefined]);
  });

  it('a new plan clears the kept number, and a hand edit drops both', () => {
    const config = withConfig({ upperLowerVersion: 2, upperLowerPlay: 31 }).gamemodeConfig;
    const kept = withUpperLowerKept(config, 32);
    expect(kept.upperLowerKeptPlay).toBe(32);
    expect(withUpperLowerPlay(kept, 33)).toEqual({ upperLowerVersion: 2, upperLowerPlay: 33 });
    expect(withoutAppWrittenMark(kept)).toEqual({});
  });
});

describe('head to head first (pointsVersion 5)', () => {
  const read = (
    poolingPhase: PoolingPhaseKey,
    gameFormat: GameFormatKey,
    gamemodeConfig: Record<string, unknown> = { pointsVersion: 5 },
  ) => ranksHeadToHeadFirst({ cfg: { poolingPhase }, gameFormat, gamemodeConfig });

  it('holds in a Swiss and in a qualification table of head-to-head rooms', () => {
    expect(read('swiss', 'individual-1v1')).toBe(true);
    expect(read('qual-table', 'individual-1v1')).toBe(true);
    expect(read('qual-table', 'team-3v3', { pointsVersion: 5, oddCountStrategy: 'bye' })).toBe(true);
  });

  it('holds in a Swiss with Flex (its rounds are always rooms of two), not in a qualification table with Flex', () => {
    const flex = { pointsVersion: 5, oddCountStrategy: 'flex' };
    expect(read('swiss', 'team-3v3', flex)).toBe(true);
    expect(read('qual-table', 'team-3v3', flex)).toBe(false);
  });

  it('does not hold in an FFA or team-room table, a group stage, or before version 5', () => {
    expect(read('qual-table', 'ffa-individual')).toBe(false);
    expect(read('qual-table', 'team-2v2v2v2')).toBe(false);
    expect(read('group-stage', 'individual-1v1')).toBe(false);
    expect(read('swiss', 'individual-1v1', { pointsVersion: 4 })).toBe(false);
    expect(read('swiss', 'individual-1v1', {})).toBe(false);
  });
});

describe('the rules version', () => {
  const swiss = { cfg: { poolingPhase: 'swiss' as const }, gameFormat: 'individual-1v1' as const };

  /** Every rule switch (not the format marks) read from one state, by name. */
  function ruleSwitches(state: TournamentState): Record<string, boolean> {
    return {
      usesScaledPoints: usesScaledPoints(state),
      scalesLargerRooms: scalesLargerRooms(state),
      forfeitWinIsTieWin: forfeitWinIsTieWin(state),
      scoresMatchPerRound: scoresMatchPerRound(state),
      countsWalkoverAsBye: countsWalkoverAsBye(state),
      ranksHeadToHeadFirst: ranksHeadToHeadFirst(state),
      sweepsHeadToHead: sweepsHeadToHead(state),
      hasDependencyPlayVersion: hasDependencyPlayVersion(state),
      columnHoldsRound: columnHoldsRound(state),
      comparesBySize: comparesBySize(state),
      seedsBestLosersLast: seedsBestLosersLast(state),
      usesAbsences: usesAbsences(state),
      routesAbsenteesByLastPlace: routesAbsenteesByLastPlace(state),
      pairsLikelyAbsentees: pairsLikelyAbsentees(state),
      asksOneScorePerTeamZeros: asksOneScorePerTeamZeros(state),
      scoresWalkoverWithoutScore: scoresWalkoverWithoutScore(state),
      tracksLikelyAbsentees: tracksLikelyAbsentees(state),
      keepsVacatedSlotScores: keepsVacatedSlotScores(state),
      countsMeetings: countsMeetings(state),
      searchesWholeDraw: searchesWholeDraw(state),
      seedsPicksLastInEveryDraw: seedsPicksLastInEveryDraw(state),
      plansSharedFinalInFullRooms: plansSharedFinalInFullRooms(state),
    };
  }

  /** A generated state's config with its rule stamps taken off and the rules version put on. */
  function withRulesVersionOnly(state: TournamentState): TournamentState {
    const {
      pointsVersion: _points,
      cutVersion: _cut,
      groupAverageVersion: _group,
      absenceVersion: _absence,
      vacantSlotVersion: _vacant,
      dependencyPlayVersion: _dependency,
      roomSizeCutVersion: _size,
      bestPickSeedVersion: _best,
      ...rest
    } = state.gamemodeConfig;
    return { ...state, gamemodeConfig: { ...rest, rulesVersion: 1 } };
  }

  it('version 1 reads as the rules before the rules version: every switch true but columnHoldsRound and the later versions’ four', () => {
    const state = { ...swiss, gamemodeConfig: { rulesVersion: 1 as const } } as unknown as TournamentState;
    const answers = ruleSwitches(state);
    const off = Object.entries(answers).filter(([, on]) => !on);
    expect(off.map(([name]) => name)).toEqual([
      'columnHoldsRound',
      'countsMeetings',
      'searchesWholeDraw',
      'seedsPicksLastInEveryDraw',
      'plansSharedFinalInFullRooms',
    ]);
  });

  it('version 3 adds the shared Final in full rooms, and is what a new tournament plays', () => {
    const state = generated(37, {});
    expect(CURRENT_RULES_VERSION).toBe(3);
    expect(state.gamemodeConfig.rulesVersion).toBe(3);
    expect(plansSharedFinalInFullRooms(state)).toBe(true);
    const onVersion2 = { gamemodeConfig: { ...state.gamemodeConfig, rulesVersion: 2 as const } };
    expect(plansSharedFinalInFullRooms(onVersion2)).toBe(false);
    expect(
      plansSharedFinalInFullRooms({ gamemodeConfig: storedBeforeRulesVersion(state.gamemodeConfig) }),
    ).toBe(false);
  });

  it('version 2 adds counted meetings, the whole-draw search and picks last in every draw', () => {
    const state = generated(37, {});
    expect(countsMeetings(state)).toBe(true);
    expect(countsMeetings(withRulesVersionOnly(state))).toBe(false);
    expect(searchesWholeDraw(state)).toBe(true);
    expect(searchesWholeDraw(withRulesVersionOnly(state))).toBe(false);
    expect(seedsPicksLastInEveryDraw(state)).toBe(true);
    expect(seedsPicksLastInEveryDraw(withRulesVersionOnly(state))).toBe(false);
  });

  it('a tournament stored before the rules version has no version 2 rule, one made from a version 2 config included', () => {
    const state = generated(37, {});
    const stored = { ...state, gamemodeConfig: storedBeforeRulesVersion(state.gamemodeConfig) };
    expect(countsMeetings(stored)).toBe(false);
    expect(searchesWholeDraw(stored)).toBe(false);
    expect(seedsPicksLastInEveryDraw(stored)).toBe(false);
  });

  it('wins over the stamps, even older ones that are present', () => {
    const state = withConfig({
      rulesVersion: 1,
      pointsVersion: 2,
      absenceVersion: 1,
      dependencyPlayVersion: 1,
    });
    expect(countsWalkoverAsBye(state)).toBe(true);
    expect(pairsLikelyAbsentees(state)).toBe(true);
    expect(hasDependencyPlayVersion(state)).toBe(true);
    expect(columnHoldsRound(state)).toBe(false);
  });

  const equivalenceCases: Array<[string, number, Setup]> = [
    ['FFA, 37', 37, {}],
    [
      'head to head Swiss with match results, 31',
      31,
      { gameFormat: 'individual-1v1', poolingPhase: 'swiss', scoring: 'match-results', tieMargin: '5' },
    ],
    ['group stage, 53', 53, { gameFormat: 'individual-1v1', poolingPhase: 'group-stage', groupSize: '4' }],
    ['upper and lower bracket, 43', 43, { scheduleLogic: 'upper-lower' }],
  ];

  it.each(equivalenceCases)(
    'reads every switch of a version 1 tournament as storedBeforeRulesVersion of it does: %s',
    (_name, count, setup) => {
      const version1 = withRulesVersionOnly(generated(count, setup));
      const stored = {
        ...version1,
        gamemodeConfig: storedBeforeRulesVersion(version1.gamemodeConfig),
      };
      expect(stored.gamemodeConfig.rulesVersion).toBeUndefined();
      expect(ruleSwitches(version1)).toEqual(ruleSwitches(stored));
      expect(ruleSwitches(version1).usesAbsences).toBe(true);
    },
  );

  it('storedBeforeRulesVersion writes the eight stamps and drops the rules version', () => {
    const config = { rulesVersion: 1, upperLowerVersion: 2 } as TournamentState['gamemodeConfig'];
    expect(storedBeforeRulesVersion(config)).toEqual({
      upperLowerVersion: 2,
      pointsVersion: 7,
      cutVersion: 2,
      groupAverageVersion: 2,
      absenceVersion: 6,
      vacantSlotVersion: 1,
      dependencyPlayVersion: 2,
      roomSizeCutVersion: 1,
      bestPickSeedVersion: 1,
    });
  });

  it('storedBeforeRulesVersion returns a config without a rules version as it is', () => {
    const config = { pointsVersion: 3 } as TournamentState['gamemodeConfig'];
    expect(storedBeforeRulesVersion(config)).toBe(config);
  });

  it('leaves the format marks as they are', () => {
    const marks = { upperLowerVersion: 2, upperLowerPlay: 31 };
    for (const config of [marks, { ...marks, rulesVersion: 1 }]) {
      const state = withConfig(config);
      expect([
        isUpperLowerBracket(state),
        asksBeforeUpperLowerReplan(state),
        upperLowerPlayOf(state),
      ]).toEqual([true, true, 31]);
    }
  });
});
