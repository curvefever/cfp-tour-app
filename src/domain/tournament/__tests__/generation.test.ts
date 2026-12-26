import { describe, expect, it } from 'vitest';
import { finalsProgressState } from '../finals';
import { generateTournament } from '../generation';
import { addReserveUnit } from '../reserves';
import { setFinalScore } from '../score-edits';
import { computeSwissRoundCount } from '../pooling';
import { computeRankings } from '../rankings';
import { getMinimumBracketUnits } from '../schedule-generation';
import { roomPairKey } from '../room-history';
import { CURRENT_RULES_VERSION } from '../rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { createTournamentRuntime } from '../runtime';
import { applyTournamentSettings } from '../tournament-settings';
import { fixedIdSource, generatedState, rosterFor, sequenceRandom } from './test-fixtures';
import { ONE_SCORE_PER_TEAM } from '../formats';

/** The stamps a tournament stored before the rules version carries; generation writes none of them. */
const OLD_RULE_STAMPS = [
  'pointsVersion',
  'cutVersion',
  'groupAverageVersion',
  'absenceVersion',
  'vacantSlotVersion',
  'dependencyPlayVersion',
  'roomSizeCutVersion',
  'bestPickSeedVersion',
] as const;

function names(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `P${index + 1}`);
}

describe('getMinimumBracketUnits', () => {
  it('returns 4 for double-elimination regardless of room size', () => {
    expect(getMinimumBracketUnits('double-elimination', { min: 6, max: 8, ideal: 8 })).toBe(4);
  });

  it('returns 2 * roomSize.min for single-elimination', () => {
    expect(getMinimumBracketUnits('single-elimination', { min: 2, max: 2, ideal: 2 })).toBe(4);
    expect(getMinimumBracketUnits('single-elimination', { min: 6, max: 8, ideal: 8 })).toBe(12);
    expect(getMinimumBracketUnits('single-elimination', { min: 3, max: 4, ideal: 4 })).toBe(6);
  });

  it('returns 2 * roomSize.ideal for double-elimination-shared-final -- NOT the flat 4 plain double-elimination gets (exact key match, not "any double-elim variant")', () => {
    expect(getMinimumBracketUnits('double-elimination-shared-final', { min: 6, max: 8, ideal: 8 })).toBe(16);
  });

  it("returns 1 for waterfall-bracket -- the real floor is enforced precisely against the organiser's own graph, not this early generic gate", () => {
    expect(getMinimumBracketUnits('waterfall-bracket', { min: 6, max: 8, ideal: 8 })).toBe(1);
  });
});

describe('generateTournament -- validation failures', () => {
  it('refuses when no roster has been confirmed', () => {
    const state = createDefaultTournamentState({ confirmedCount: null });
    const form = createDefaultSetup();
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Load a roster first');
    }
  });

  it('refuses when confirmedCount is below the format/schedule floor', () => {
    const state = createDefaultTournamentState({ confirmedCount: 10, players: names(10) });
    const form = createDefaultSetup({ gameFormat: 'ffa-individual', scheduleLogic: 'single-elimination' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('needs at least 12 registered players');
      expect(result.message).toContain('Semis needs 2 rooms of at least 6');
    }
  });

  it('refuses a "None" odd-count strategy when config.n and the actual bracket-entry count disagree', () => {
    // n=10 (even, passes a naive config.n check) but qualAdv clamps to 5
    // (odd) -- the number ACTUALLY entering the bracket. A validation that
    // only checked config.n would wrongly accept this.
    const state = createDefaultTournamentState({ confirmedCount: 10, players: names(10) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '5',
      oddCountStrategy: 'none',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('number advancing to the bracket');
      expect(result.message).toContain('must be an exact multiple of 2');
      expect(result.message).toContain('got 5');
    }
  });

  it('works an empty "Advance to bracket" out from the field instead of defaulting to 24', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status === 'generated') {
      expect(result.state.cfg.qualAdv).toBe(14);
    }
  });

  it('rejects "0" for "Advance to bracket" instead of silently defaulting to 24', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '0' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
  });

  it('rejects a negative "Advance to bracket" value', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '-3' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
  });

  it('ignores qualAdv validation entirely when poolingPhase is "none"', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'none', qualAdv: '' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });
});

describe('generateTournament -- the presses of a Custom bracket', () => {
  it('leaves none when it generates from a state that holds some', () => {
    const state = createDefaultTournamentState({
      confirmedCount: 20,
      players: names(20),
      waterfallSteps: [{ sent: [1], drew: [2] }],
    });
    const result = generateTournament(state, createDefaultSetup(), createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.waterfallSteps).toEqual([]);
  });
});

describe('generateTournament -- non-counting rounds', () => {
  it('flags exactly the leading N rounds excludeFromStandings for a qual-table tournament (fixed at 3 rounds)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', nonCountingRounds: '2' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    // Only the first 3 rounds are the qual-table pooling phase itself --
    // the rest is the trailing single-elimination bracket phase, which
    // excludeFromStandings has no bearing on.
    expect(result.state.rounds.slice(0, 3).map((round) => Boolean(round.excludeFromStandings))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('flags exactly the leading N rounds excludeFromStandings for a Swiss tournament (n=8 -> 3 rounds)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      nonCountingRounds: '1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.slice(0, 3).map((round) => Boolean(round.excludeFromStandings))).toEqual([
      true,
      false,
      false,
    ]);
  });

  it('defaults to 0 non-counting rounds (every round counts) when the field is left blank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', nonCountingRounds: '' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.every((round) => !round.excludeFromStandings)).toBe(true);
  });

  it('rejects a negative value instead of silently clamping to 0', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', nonCountingRounds: '-1' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('Non-counting rounds');
  });

  it('rejects a value that would leave zero counting rounds (qual-table has only 3 rounds total)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', nonCountingRounds: '3' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('at least one round that counts');
      expect(result.message).toContain('Qualification Table');
    }
  });

  it('rejects a value that would leave zero counting rounds for Swiss too (n=8 -> 3 rounds)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      nonCountingRounds: '3',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('at least one round that counts');
      expect(result.message).toContain('Swiss');
    }
  });

  it('ignores non-counting-rounds validation entirely for Group Stage -- it has its own separate standings mechanism', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      nonCountingRounds: '99',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });

  it('ignores non-counting-rounds validation entirely when poolingPhase is "none"', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'none', nonCountingRounds: '99' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });
});

describe('generateTournament -- pooling round-count override', () => {
  it('overrides the qual-table pooling phase to a non-default round count', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', qualRoundsOverride: '5' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.filter((round) => round.isQual)).toHaveLength(5);
  });

  it('overrides the Swiss pooling phase to a non-default round count', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      swissRoundsOverride: '4',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.filter((round) => round.isSwiss)).toHaveLength(4);
  });

  it('defaults to the normal derived round count when the override field is left blank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', qualRoundsOverride: '' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.filter((round) => round.isQual)).toHaveLength(3);
  });

  it.each(['0', '-2', '13', 'abc'])(
    'rejects an out-of-range or non-numeric qual-table override ("%s")',
    (value) => {
      const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
      const form = createDefaultSetup({ poolingPhase: 'qual-table', qualRoundsOverride: value });
      const result = generateTournament(state, form, createTournamentRuntime());
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') {
        expect(result.message).toContain('Qualification Table round count override');
      }
    },
  );

  it('is ignored (never even parsed) when poolingPhase is not qual-table/swiss', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'none', qualRoundsOverride: 'garbage' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });

  it('feeds the overridden round count into non-counting-rounds validation, not the un-overridden default', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    // Default qual-table is 3 rounds, so nonCountingRounds:'2' would normally
    // pass -- but overriding down to 2 rounds means 2 non-counting rounds
    // would leave nothing that counts.
    const tooMany = generateTournament(
      state,
      createDefaultSetup({ poolingPhase: 'qual-table', qualRoundsOverride: '2', nonCountingRounds: '2' }),
      createTournamentRuntime(),
    );
    expect(tooMany.status).toBe('invalid');
    const justRight = generateTournament(
      state,
      createDefaultSetup({ poolingPhase: 'qual-table', qualRoundsOverride: '2', nonCountingRounds: '1' }),
      createTournamentRuntime(),
    );
    expect(justRight.status).toBe('generated');
  });
});

describe('generateTournament -- Group Stage format gating', () => {
  it.each([
    ['ffa-individual', 20, 'FFA'],
    ['team-2v2v2v2', 10, '2v2v2v2'],
    ['team-3v3v3', 8, '3v3v3'],
  ] as const)(
    'refuses Group Stage for %s -- round-robin needs a head-to-head room shape',
    (gameFormat, confirmedCount, label) => {
      const state = createDefaultTournamentState({
        confirmedCount,
        players: rosterFor(gameFormat, confirmedCount),
      });
      const form = createDefaultSetup({ gameFormat, poolingPhase: 'group-stage' });
      const result = generateTournament(state, form, createTournamentRuntime());
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') {
        expect(result.message).toContain('Group Stage');
        expect(result.message).toContain(label);
      }
    },
  );

  it('still generates Group Stage successfully for a head-to-head format (individual-1v1)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 12, players: names(12) });
    const form = createDefaultSetup({ gameFormat: 'individual-1v1', poolingPhase: 'group-stage' });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds[0].isGroupStage).toBe(true);
    expect(result.state.groups.length).toBeGreaterThan(0);
  });
});

describe('generateTournament -- Swiss format gating', () => {
  it.each([
    ['ffa-individual', 20, 'FFA'],
    ['team-2v2v2v2', 10, '2v2v2v2'],
    ['team-3v3v3', 8, '3v3v3'],
  ] as const)(
    'refuses Swiss for %s -- Swiss pairing needs a head-to-head room shape',
    (gameFormat, confirmedCount, label) => {
      const state = createDefaultTournamentState({
        confirmedCount,
        players: rosterFor(gameFormat, confirmedCount),
      });
      const form = createDefaultSetup({ gameFormat, poolingPhase: 'swiss' });
      const result = generateTournament(state, form, createTournamentRuntime());
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') {
        expect(result.message).toContain('Swiss');
        expect(result.message).toContain(label);
      }
    },
  );

  it('still generates Swiss successfully for a head-to-head format (individual-1v1)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({ gameFormat: 'individual-1v1', poolingPhase: 'swiss' });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds[0].isSwiss).toBe(true);
  });
});

describe('generateTournament -- double-elimination format/odd-count-strategy gating', () => {
  it('refuses "double-elimination" for a non-head-to-head format', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ gameFormat: 'ffa-individual', scheduleLogic: 'double-elimination' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Double elimination');
      expect(result.message).toContain('FFA');
    }
  });

  it('refuses "double-elimination" combined with the "flex" odd-count strategy -- the stale UI-desync scenario (odd-count-strategy changed after schedule logic was picked)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 16, players: rosterFor('team-3v3', 16) });
    const form = createDefaultSetup({
      gameFormat: 'team-3v3',
      scheduleLogic: 'double-elimination',
      oddCountStrategy: 'flex',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Double elimination');
      expect(result.message).toContain('Flex');
    }
  });
});

describe('generateTournament -- double-elimination bracket-entry-count reachability', () => {
  it('refuses Group Stage + Double Elimination when too few qualifiers would actually reach the bracket', () => {
    // 6 players, groups of 3 (2 groups), 1 qualifier per group -> only 2
    // units would enter the bracket phase, below double-elimination's own
    // floor of 2 winners-bracket rounds (needs at least 3, floored to 4 by
    // getMinimumBracketUnits's conservative flat minimum).
    const state = createDefaultTournamentState({ confirmedCount: 6, players: names(6) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'double-elimination',
      poolingPhase: 'group-stage',
      groupSize: '3',
      qualifiersPerGroup: '1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('double-elimination bracket');
      expect(result.message).toContain('enter the bracket phase');
    }
  });

  it('refuses a Final size override for double-elimination-shared-final that needs more WB qualifiers than would actually enter the bracket', () => {
    const state = createDefaultTournamentState({ confirmedCount: 16, players: names(16) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase: 'none',
      finalOverride: '30',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Final size override');
      expect(result.message).toContain('winners-bracket qualifiers');
    }
  });
});

describe('generateTournament -- double-elimination-shared-final + Group Stage / Swiss (empirical smoke check)', () => {
  // Both combinations are only UI-reachable for a head-to-head format via
  // the 'flex' odd-count strategy (team-3v3 is the only format supporting
  // it) -- flex keeps raceCompatible false (so shared-final, not the race
  // variant, is offered) while leaving Group Stage/Swiss still available
  // (both only require idealRoomSize===2, unaffected by flex). Verified
  // structurally plausible during the audit but never executed -- these
  // anchors convert "looks fine on paper" into "confirmed by running it."
  it('generates successfully: team-3v3, Group Stage + double-elimination-shared-final', () => {
    const state = createDefaultTournamentState({ confirmedCount: 12, players: rosterFor('team-3v3', 12) });
    const form = {
      ...createDefaultSetup({
        gameFormat: 'team-3v3',
        scheduleLogic: 'double-elimination-shared-final',
        poolingPhase: 'group-stage',
        oddCountStrategy: 'flex',
        finalOverride: '3',
      }),
      lbQualifiers: '2',
    };
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds[0].isGroupStage).toBe(true);
    expect(result.state.rounds.some((r) => r.bracket === 'winners')).toBe(true);
    expect(result.state.rounds.some((r) => r.bracket === 'losers')).toBe(true);
    expect(result.state.rounds[result.state.rounds.length - 1]).toMatchObject({ isFinal: true, rooms: [3] });
  });

  it('generates successfully: team-3v3, Swiss + double-elimination-shared-final', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: rosterFor('team-3v3', 8) });
    const form = {
      ...createDefaultSetup({
        gameFormat: 'team-3v3',
        scheduleLogic: 'double-elimination-shared-final',
        poolingPhase: 'swiss',
        oddCountStrategy: 'flex',
        finalOverride: '3',
      }),
      lbQualifiers: '2',
    };
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds[0].isSwiss).toBe(true);
    expect(result.state.rounds.some((r) => r.bracket === 'winners')).toBe(true);
    expect(result.state.rounds.some((r) => r.bracket === 'losers')).toBe(true);
    expect(result.state.rounds[result.state.rounds.length - 1]).toMatchObject({ isFinal: true, rooms: [3] });
  });
});

describe('generateTournament -- elimination round-target override', () => {
  it('replaces the automatic curve for single-elimination with the exact supplied targets', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '32,24',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    // 2 no-elim warmup rounds (poolingPhase 'none') + 2 explicit elimination
    // rounds + the Semis the list ends at (24) + Final (8), not the automatic
    // curve's usual 4 elimination rounds.
    expect(result.state.rounds.slice(2, 4).map((round) => round.advTotal)).toEqual([32, 24]);
    expect(result.state.rounds[4]).toMatchObject({ isSemis: true, players: 24, rooms: [8, 8, 8] });
    expect(result.state.rounds[5]).toMatchObject({ isFinal: true, players: 8 });
  });

  it('replaces the automatic curve for double-elimination-shared-final, respecting the winners-bracket-qualifiers floor', () => {
    const state = createDefaultTournamentState({ confirmedCount: 19, players: names(19) });
    const form = {
      ...createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'double-elimination-shared-final',
        finalOverride: '8',
        eliminationRoundTargets: '16,10,6',
      }),
      lbQualifiers: '2',
    };
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const winnersRounds = result.state.rounds.filter((round) => round.bracket === 'winners');
    expect(winnersRounds.map((round) => round.advTotal)).toEqual([16, 10, 6]);
  });

  describe('a shared Final: the last target must be exactly the winners-bracket share', () => {
    const generateShared = (targets: string, finalOverride: string, lbQualifiers: string, count = 37) =>
      generateTournament(
        createDefaultTournamentState({ confirmedCount: count, players: names(count) }),
        {
          ...createDefaultSetup({
            gameFormat: 'ffa-individual',
            scheduleLogic: 'double-elimination-shared-final',
            finalOverride,
            eliminationRoundTargets: targets,
          }),
          lbQualifiers,
        },
        createTournamentRuntime(),
      );

    it('refuses 24,24,16,16 for a Final of 8 with 2 LB qualifiers, naming the share 6', () => {
      const result = generateShared('24,24,16,16', '8', '2');
      expect(result.status).toBe('invalid');
      if (result.status !== 'invalid') return;
      expect(result.message).toContain('(16) must be exactly 6');
      expect(result.message).toContain('8-seat Final takes 6 from the winners bracket and 2 from the losers');
    });

    it('refuses a list ending one above the share (16,10,7)', () => {
      const result = generateShared('16,10,7', '8', '2', 19);
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') expect(result.message).toContain('(7) must be exactly 6');
    });

    it('still refuses a list ending below the share', () => {
      const result = generateShared('16,10,5', '8', '2', 19);
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') expect(result.message).toContain('(5) must be exactly 6');
    });

    it('follows a different share: Final 6 with 3 LB qualifiers ends at 3', () => {
      expect(generateShared('16,8,3', '6', '3').status).toBe('generated');
      const refused = generateShared('16,8,4', '6', '3');
      expect(refused.status).toBe('invalid');
      if (refused.status === 'invalid') expect(refused.message).toContain('must be exactly 3');
    });

    it('leaves single elimination alone: a last target above the Semis size still generates', () => {
      const result = generateTournament(
        createDefaultTournamentState({ confirmedCount: 37, players: names(37) }),
        createDefaultSetup({
          gameFormat: 'ffa-individual',
          scheduleLogic: 'single-elimination',
          eliminationRoundTargets: '24,20',
        }),
        createTournamentRuntime(),
      );
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      expect(result.state.rounds.find((round) => round.isSemis)).toMatchObject({
        players: 20,
        rooms: [7, 7, 6],
      });
    });
  });

  it('leaves the automatic curve untouched when the field is blank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({ gameFormat: 'ffa-individual', scheduleLogic: 'single-elimination' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.slice(2, 6).map((round) => round.advTotal)).toEqual([30, 24, 20, 16]);
  });

  it('rejects a non-numeric entry', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '24,abc,10',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('positive whole numbers');
  });

  it('rejects an increasing sequence', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '10,24',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('must not increase');
  });

  it('accepts a plateau (a round that eliminates no one)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '32,32,24,20',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.rounds.slice(2, 6).map((round) => round.advTotal)).toEqual([32, 32, 24, 20]);
  });

  it('rejects a first target exceeding the number of units entering the bracket phase', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '999,10',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain("can't exceed");
  });

  it('rejects a last target no larger than the Final', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '30,8',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('must be larger than the Final');
    }
  });

  it('is ignored for a schedule logic it does not apply to (layered bracket)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'layered',
      eliminationRoundTargets: '999,1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });
});

describe('generateTournament -- elimination seeding-weight override', () => {
  it('stamps the parsed mode onto each WB elimination round, index-aligned with the targets list', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '32,24,20',
      eliminationSeedingOverrides: 'diversity,,balance',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    // 2 no-elim warmup rounds precede the 3 explicit elimination rounds.
    expect(result.state.rounds.slice(2, 5).map((round) => round.seedingOverride)).toEqual([
      'diversity',
      undefined,
      'balance',
    ]);
  });

  it('rejects being set without elimination round targets also being set', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationSeedingOverrides: 'diversity',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('require elimination round targets');
    }
  });

  it('ignores stale seeding overrides when the schedule logic does not show the field (layered, blank targets)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 23, players: names(23) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'layered',
      eliminationSeedingOverrides: ',diversity',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
  });

  it('rejects a length mismatch against elimination round targets', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '32,24',
      eliminationSeedingOverrides: 'diversity,balance,random',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('exactly as many entries');
    }
  });

  it('rejects an invalid mode keyword', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      eliminationRoundTargets: '32,24',
      eliminationSeedingOverrides: 'diversity,chaos',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('must be blank (automatic), "diversity", "balance", or "random"');
    }
  });

  it('works for double-elimination-shared-final too, stamping only the WB rounds', () => {
    const state = createDefaultTournamentState({ confirmedCount: 19, players: names(19) });
    const form = {
      ...createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'double-elimination-shared-final',
        finalOverride: '8',
        eliminationRoundTargets: '16,10,6',
        eliminationSeedingOverrides: 'random,,',
      }),
      lbQualifiers: '2',
    };
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const winnersRounds = result.state.rounds.filter((round) => round.bracket === 'winners');
    expect(winnersRounds.map((round) => round.seedingOverride)).toEqual(['random', undefined, undefined]);
    expect(result.state.rounds.some((round) => round.bracket === 'losers' && round.seedingOverride)).toBe(
      false,
    );
  });
});

describe('generateTournament -- positional-points scoring', () => {
  it('ignores a stale positional-points selection when poolingPhase is "none" (its Setup field is hidden)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      poolingPhase: 'none',
      scoring: 'positional-points',
      positionalPointsTable: 'abc',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.scoring).toBe('fairpoints');
    expect(result.state.gamemodeConfig.positionalPointsTable).toBeUndefined();
  });

  it('rejects a blank points table', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', scoring: 'positional-points' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('rank-to-points table');
  });

  it('rejects a non-numeric entry', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      poolingPhase: 'qual-table',
      scoring: 'positional-points',
      positionalPointsTable: '10,8,abc,5,4,3,2,1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('non-negative whole numbers');
  });

  it('rejects a table that increases from rank to rank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      poolingPhase: 'qual-table',
      scoring: 'positional-points',
      positionalPointsTable: '10,8,9,5,4,3,2,1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('must not increase');
  });

  it("rejects a table shorter than the format's largest possible room size", () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      poolingPhase: 'qual-table',
      scoring: 'positional-points',
      positionalPointsTable: '10,8,6,5,4',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('needs at least 8 entries');
  });

  it('accepts a valid table and wires it into gamemodeConfig alongside the scoring system', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      poolingPhase: 'qual-table',
      scoring: 'positional-points',
      positionalPointsTable: '10,8,6,5,4,3,2,1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.scoring).toBe('positional-points');
    expect(result.state.gamemodeConfig.positionalPointsTable).toEqual([10, 8, 6, 5, 4, 3, 2, 1]);
  });

  it('writes the current rules version and none of the old stamps, with or without pooling', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    for (const poolingPhase of ['qual-table', 'none'] as const) {
      const result = generateTournament(
        state,
        createDefaultSetup({ poolingPhase }),
        createTournamentRuntime(),
      );
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') continue;
      const { gamemodeConfig } = result.state;
      expect(gamemodeConfig.rulesVersion).toBe(CURRENT_RULES_VERSION);
      for (const stamp of OLD_RULE_STAMPS) expect(gamemodeConfig).not.toHaveProperty(stamp);
    }
  });

  it('defaults to fairpoints scoring with no positionalPointsTable when the field is left blank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.scoring).toBe('fairpoints');
    expect(result.state.gamemodeConfig.positionalPointsTable).toBeUndefined();
  });
});

describe('generateTournament -- fixed draw publication', () => {
  it('ignores a stale fixed draw publication when poolingPhase is "none", storing "adaptive" so reserves are not blocked by it', () => {
    const state = createDefaultTournamentState({ confirmedCount: 23, players: names(23) });
    const form = createDefaultSetup({ poolingPhase: 'none', drawPublication: 'fixed' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.drawPublication).toBe('adaptive');
    // reserveOpen forced on so addReserveUnit reaches the draw: with no fixed draw stored it joins like any reserve.
    expect(addReserveUnit({ ...result.state, reserveOpen: true, started: true }, 'Reserve 1')).toMatchObject({
      status: 'added',
    });
  });

  it('ignores a stale fixed draw publication when poolingPhase is "group-stage" (its Setup field is hidden)', () => {
    const state = createDefaultTournamentState({ confirmedCount: 30, players: names(30) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      drawPublication: 'fixed',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.drawPublication).toBe('adaptive');
  });

  it('qual-table: assigns round 0 from the fixed schedule, leaves round 1 unassigned in state.assignments but pre-computed on the round itself, and folds roomHistory/poolingByeCounts upfront', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table', drawPublication: 'fixed' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const { state: generated } = result;

    expect(generated.gamemodeConfig.drawPublication).toBe('fixed');
    expect(generated.rounds[0].fixedRoomAssignments).toBeDefined();
    expect(generated.assignments[0]).toEqual(generated.rounds[0].fixedRoomAssignments);

    // Round 1 has NOT been "reached" (state.assignments) even though its
    // draw is already fully decided (round.fixedRoomAssignments).
    expect(generated.assignments[1]).toBeUndefined();
    expect(generated.rounds[1].fixedRoomAssignments).toBeDefined();
    expect(generated.rounds[1].fixedRoomAssignments?.length).toBeGreaterThan(0);

    // roomHistory already reflects rounds beyond 0 -- more pairs recorded
    // than round 0 alone could ever produce.
    const round0Rooms = new Map<number, string[]>();
    for (const entry of generated.rounds[0].fixedRoomAssignments ?? []) {
      if (entry.room === null) continue;
      round0Rooms.set(entry.room, [...(round0Rooms.get(entry.room) ?? []), entry.name]);
    }
    let round0PairCount = 0;
    for (const members of round0Rooms.values()) {
      round0PairCount += (members.length * (members.length - 1)) / 2;
    }
    expect(Object.keys(generated.roomHistory).length).toBeGreaterThan(round0PairCount);
  });

  it('swiss: same round-0-only-assignment behavior, and pairingTBD is cleared since pairings are no longer live-determined', () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      drawPublication: 'fixed',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const { state: generated } = result;

    expect(generated.assignments[0]).toEqual(generated.rounds[0].fixedRoomAssignments);
    expect(generated.assignments[1]).toBeUndefined();
    expect(generated.rounds[1].fixedRoomAssignments).toBeDefined();
    expect(generated.rounds.filter((round) => round.isSwiss).every((round) => !round.pairingTBD)).toBe(true);
  });

  it('defaults to adaptive draw publication when the field is left blank', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({ poolingPhase: 'qual-table' });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.gamemodeConfig.drawPublication).toBe('adaptive');
    expect(result.state.rounds[0].fixedRoomAssignments).toBeUndefined();
  });
});

describe('generateTournament -- Stage B numeric-input robustness', () => {
  it('refuses a negative Semis size override', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      semisOverride: '-5',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Semis size override');
      expect(result.message).toContain('positive');
    }
  });

  it('refuses a negative Final size override', () => {
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      finalOverride: '-3',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Final size override');
      expect(result.message).toContain('positive');
    }
  });

  it('refuses a Final size override exceeding the derived default Semis size when no Semis override is set', () => {
    // ffa-individual's default Semis size is 2 * roomSize.ideal = 16.
    const state = createDefaultTournamentState({ confirmedCount: 20, players: names(20) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      finalOverride: '20',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Final size override');
      expect(result.message).toContain('default Semis size');
    }
  });

  it('refuses a Group size exceeding the upper bound', () => {
    const state = createDefaultTournamentState({ confirmedCount: 10, players: names(10) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      groupSize: '10',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Group size');
      expect(result.message).toContain("can't exceed");
    }
  });

  it('refuses a negative Qualifiers per group', () => {
    const state = createDefaultTournamentState({ confirmedCount: 10, players: names(10) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      qualifiersPerGroup: '-1',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Qualifiers per group');
      expect(result.message).toContain('positive');
    }
  });

  it('refuses a negative Grand Final win target', () => {
    const state = createDefaultTournamentState({ confirmedCount: 16, players: names(16) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'double-elimination',
      grandFinalWbTarget: '-2',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Grand Final win targets');
      expect(result.message).toContain('positive');
    }
  });
});

describe('generateTournament -- the tournament id', () => {
  const form = createDefaultSetup({
    gameFormat: 'ffa-individual',
    scheduleLogic: 'single-elimination',
    poolingPhase: 'none',
  });

  it('keeps the id a tournament was created with, so regenerating never makes a second tournament', () => {
    const state = createDefaultTournamentState({
      tournamentId: 'created-earlier',
      confirmedCount: 37,
      players: names(37),
    });
    const runtime = createTournamentRuntime({ ids: fixedIdSource() });
    const result = generateTournament(state, form, runtime);
    expect(result.status).toBe('generated');
    if (result.status === 'generated') expect(result.state.tournamentId).toBe('created-earlier');
  });

  it('still mints an id for a state that has none', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status === 'generated' && result.state.tournamentId).toBe('test-tournament-id');
  });
});

describe('generateTournament -- round-0 seeding', () => {
  it('seeds round 0 via randomSeed with the injected RandomSource, exact assignment', () => {
    const state = createDefaultTournamentState({ confirmedCount: 4, players: names(4) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
      oddCountStrategy: 'none',
    });
    const runtime = createTournamentRuntime({
      random: sequenceRandom([0, 0, 0]),
      ids: fixedIdSource(),
    });
    const result = generateTournament(state, form, runtime);
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    // Fisher-Yates on [P1,P2,P3,P4] with next() always 0: swap(3,0)->[P4,P2,P3,P1],
    // swap(2,0)->[P3,P2,P4,P1], swap(1,0)->[P2,P3,P4,P1]. Rooms [2,2] fill
    // sequentially: room1=[P2,P3], room2=[P4,P1].
    expect(result.state.assignments[0]).toEqual([
      { name: 'P2', room: 1, isLucky: false },
      { name: 'P3', room: 1, isLucky: false },
      { name: 'P4', room: 2, isLucky: false },
      { name: 'P1', room: 2, isLucky: false },
    ]);
    expect(result.state.tournamentId).toBe('test-tournament-id');
    // Round 0's assignment must be recorded into roomHistory at generation
    // time -- otherwise the first live transition runs tieredSeed against an
    // empty history and fails to diversify rooms (see qual-table bug fix).
    expect(result.state.roomHistory).toEqual({
      [roomPairKey('P2', 'P3')]: 0,
      [roomPairKey('P4', 'P1')]: 0,
    });
  });

  it('gives the Bye odd-count strategy its bye by the random source, not by the roster order', () => {
    const state = createDefaultTournamentState({ confirmedCount: 5, players: names(5) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
      oddCountStrategy: 'bye',
    });
    for (const [value, bye] of [
      [0, 'P2'],
      [0.999, 'P1'],
    ] as const) {
      const runtime = createTournamentRuntime({ random: sequenceRandom([value]) });
      const result = generateTournament(state, form, runtime);
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      expect(result.state.byes[0]).toEqual([bye]);
      expect(result.state.poolingByeCounts).toEqual({ [bye]: 1 });
      const byeEntry = result.state.assignments[0].find((a) => a.name === bye);
      expect(byeEntry).toEqual({ name: bye, room: null, isLucky: false });
      const seatedNames = result.state.assignments[0]
        .filter((a) => a.room !== null)
        .map((a) => a.name)
        .sort();
      expect(seatedNames).toEqual(names(5).filter((name) => name !== bye));
    }
  });
});

describe('generateTournament -- end-to-end anchors', () => {
  it('FFA 37 players, single-elimination, default pooling: reproduces the known sweep-table shape', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({ gameFormat: 'ffa-individual', scheduleLogic: 'single-elimination' });
    const runtime = createTournamentRuntime({ random: sequenceRandom([0.37]), ids: fixedIdSource() });
    const result = generateTournament(state, form, runtime);
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const rounds = result.state.rounds;
    // 2 no-elim warmup rounds (poolingPhase 'none') + 4 elimination rounds
    // (the [30,24,20,16] anchor, confirmed in Stage 1's single-elimination.test.ts)
    // + 1 Semis + 1 Final = 8.
    expect(rounds).toHaveLength(8);
    expect(rounds[0]).toMatchObject({ roundNum: 1, isNoElim: true, players: 37, advTotal: 37 });
    expect(rounds[1]).toMatchObject({ roundNum: 2, isNoElim: true, players: 37, advTotal: 37 });
    expect(rounds.slice(2, 6).map((r) => r.advTotal)).toEqual([30, 24, 20, 16]);
    expect(rounds.slice(2, 6).every((r) => !r.isNoElim && !r.isQual && !r.isFinal)).toBe(true);
    expect(rounds[6].isSemis).toBe(true);
    expect(rounds[7]).toMatchObject({ isFinal: true, rooms: [8] });
    // Every roster name seeded into round 0 exactly once.
    expect(result.state.assignments[0].map((a) => a.name).sort()).toEqual(names(37).sort());
    expect(result.state.qualTable).toHaveLength(37);
    expect(result.state.groupStandings).toEqual({});
  });

  it('individual-1v1, 16 players, double-elimination: WB/LB/grand-final shape composes correctly', () => {
    const state = createDefaultTournamentState({ confirmedCount: 16, players: names(16) });
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      scheduleLogic: 'double-elimination',
      poolingPhase: 'none',
      oddCountStrategy: 'none',
    });
    const runtime = createTournamentRuntime({ random: sequenceRandom([0.16]), ids: fixedIdSource() });
    const result = generateTournament(state, form, runtime);
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const rounds = result.state.rounds;
    expect(rounds[0].isNoElim).toBe(true);
    expect(rounds[1].isNoElim).toBe(true);
    const winnersRounds = rounds.filter((r) => r.bracket === 'winners');
    const losersRounds = rounds.filter((r) => r.bracket === 'losers');
    const grandFinal = rounds[rounds.length - 1];
    // nextPowerOf2AndRounds(16) -> 4 WB rounds; losers = 2*4-2 = 6 (both
    // confirmed directly in Stage 2's double-elimination.test.ts).
    expect(winnersRounds).toHaveLength(4);
    expect(losersRounds).toHaveLength(6);
    expect(grandFinal).toMatchObject({ bracket: 'grand-final', numGames: 1, isFinal: true });
    expect(rounds).toHaveLength(2 + 4 + 6 + 1);
    // 16 is an exact power of 2 at roomSize.ideal=2 -- no byes needed anywhere.
    expect(winnersRounds[0].byeCount).toBe(0);
    expect(result.state.gamemodeConfig.lbQualifiers).toBeUndefined();
    expect(result.state.assignments[0].map((a) => a.name).sort()).toEqual(names(16).sort());
  });
});

describe('generateTournament -- waterfall-bracket', () => {
  // The exact structure traced cell-by-cell from the real organiser
  // spreadsheet ("Matches 40p" tab) that this whole feature was built
  // against -- see waterfall-bracket.test.ts for the parser/validator/builder
  // unit coverage of this same graph; this describe block only checks that
  // generateTournament threads form.waterfallGraph through correctly.
  const SPREADSHEET_GRAPH = `
ROUNDS:
5 = 4x8
6B = 8
6C = 8
7A = 8
SemiA = 8
SemiB = 8
Final = 8 FINAL

ROUTES:
5.A: 1-4->SemiA, 5,8->6B, 6,7->6C
5.B: 1-4->SemiA, 6,7->6B, 5,8->6C
5.C: 1,4->6C, 2,3->6B, 5-8->eliminated
5.D: 1,4->6B, 2,3->6C, 5-8->eliminated
SemiA: 1-4->Final, 5-8->SemiB
6B: 1-4->7A, 5-8->eliminated
6C: 1-4->7A, 5-8->eliminated
7A: 1-4->SemiB, 5-8->eliminated
SemiB: 1-4->Final, 5-8->eliminated
`;

  it('generates the worked spreadsheet example end-to-end', () => {
    const state = createDefaultTournamentState({ confirmedCount: 32, players: names(32) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      waterfallGraph: SPREADSHEET_GRAPH,
    });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const rounds = result.state.rounds;
    // Default poolingPhase is 'none' -- a fixed 2-round no-elim warmup
    // precedes the waterfall phase, matching every other schedule logic.
    expect(rounds[0].isNoElim).toBe(true);
    expect(rounds[1].isNoElim).toBe(true);
    expect(rounds.slice(2).map((round) => round.customLabel)).toEqual([
      '5',
      'SemiA',
      '6B',
      '6C',
      '7A',
      'SemiB',
      'Final',
    ]);
    expect(rounds.slice(2).every((round) => round.isWaterfall)).toBe(true);
    expect(rounds[2].rooms).toEqual([8, 8, 8, 8]);
    expect(rounds[rounds.length - 1]).toMatchObject({ isFinal: true, customLabel: 'Final' });
    // Round 5's rooms route absolutely: 5.A ranks 1-4 skip straight to
    // SemiA (array index 3, several rounds before 6B/6C/7A finish feeding
    // SemiB) -- the genuine skip-ahead case this whole feature exists for.
    expect(rounds[2].waterfallRoutes?.[0]).toEqual([3, 3, 3, 3, 4, 5, 5, 4]);
    expect(result.state.assignments[0].map((a) => a.name).sort()).toEqual(names(32).sort());
  });

  it("rejects a malformed graph with the parser's own specific error", () => {
    const state = createDefaultTournamentState({ confirmedCount: 8, players: names(8) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      waterfallGraph: 'ROUNDS:\n5 = 8 FINAL\nROUTES:\n5 1-8->eliminated',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain('missing ":"');
  });

  it('rejects a graph whose entry total does not match the real entrant count', () => {
    const state = createDefaultTournamentState({ confirmedCount: 30, players: names(30) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      waterfallGraph: SPREADSHEET_GRAPH, // declares 32, but only 30 are confirmed
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    // With no pooling phase the entry round is the source: its ranks are what the graph's first round takes.
    if (result.status === 'invalid') expect(result.message).toContain('only 30 players are registered');
  });

  it('tells the organiser where to write the graph when the box is empty or whitespace-only', () => {
    const state = createDefaultTournamentState({ confirmedCount: 32, players: names(32) });
    for (const emptyGraph of ['', '  \n  ']) {
      const form = createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'waterfall-bracket',
        waterfallGraph: emptyGraph,
      });
      const result = generateTournament(state, form, createTournamentRuntime());
      expect(result.status).toBe('invalid');
      if (result.status === 'invalid') {
        expect(result.message).toContain('Custom bracket graph');
        expect(result.message).toContain('example');
        expect(result.message).not.toContain('No ROUNDS: section found');
      }
    }
  });

  it('names the round that sends nobody on when its routes are missing', () => {
    const state = createDefaultTournamentState({ confirmedCount: 12, players: names(12) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      waterfallGraph:
        'ROUNDS:\nR1 = 2x6\nR2 = 6\nFinal = 6 FINAL\n\nROUTES:\nR1.A: 1-3->R2, 4-6->Final\nR1.B: 1-3->R2, 4-6->Final',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('Round "R2" sends nobody on');
      expect(result.message).not.toContain('No ROUTES: section found');
    }
  });

  // The exact configuration an organiser reported failing: 24 FFA players,
  // fixed-draw qualification table with 1 non-counting round, 16 advancing,
  // a 3-game Final -- with a 16-entrant repechage graph written for it.
  const REPECHAGE_GRAPH = `
ROUNDS:
R1 = 2x8
SemiB = 8
Final = 8 FINAL

ROUTES:
R1.A: 1-3->Final, 4-7->SemiB, 8->eliminated
R1.B: 1-3->Final, 4-7->SemiB, 8->eliminated
SemiB: 1-2->Final, 3-8->eliminated
`;

  it("applies the Finals format to the waterfall Final, in the organiser's reported configuration", () => {
    const state = createDefaultTournamentState({ confirmedCount: 24, players: names(24) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      poolingPhase: 'qual-table',
      drawPublication: 'fixed',
      qualAdv: '16',
      nonCountingRounds: '1',
      finalsGames: '3',
      waterfallGraph: REPECHAGE_GRAPH,
    });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const finalRound = result.state.rounds[result.state.rounds.length - 1];
    expect(finalRound).toMatchObject({ isFinal: true, customLabel: 'Final', numGames: 3 });
  });

  it('a generated waterfall Final needs all of its games scored before it counts as complete', () => {
    const state = createDefaultTournamentState({ confirmedCount: 16, players: names(16) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      finalsGames: '2',
      waterfallGraph: `
ROUNDS:
R1 = 2x8
Final = 8 FINAL

ROUTES:
R1.A: 1-4->Final, 5-8->eliminated
R1.B: 1-4->Final, 5-8->eliminated
`,
    });
    const generated = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(generated.status).toBe('generated');
    if (generated.status !== 'generated') return;
    const finalIndex = generated.state.rounds.length - 1;
    const finalists = names(16).slice(0, 8);
    let live = {
      ...generated.state,
      curRound: finalIndex,
      // state.assignments only has entries for rounds already reached, so pad
      // it out to the Final's own index rather than mapping over what exists.
      assignments: Array.from({ length: finalIndex + 1 }, (_, index) =>
        index === finalIndex
          ? finalists.map((name) => ({ name, room: 1, isLucky: false }))
          : (generated.state.assignments[index] ?? []),
      ),
    };
    expect(finalsProgressState(live, finalIndex, live.rounds[finalIndex]).complete).toBe(false);
    expect(computeRankings(live)?.finalComplete).toBe(false);

    for (const name of finalists) live = setFinalScore(live, `game1-${name}`, 10);
    expect(finalsProgressState(live, finalIndex, live.rounds[finalIndex]).complete).toBe(false);
    expect(computeRankings(live)?.finalComplete).toBe(false);

    for (const name of finalists) live = setFinalScore(live, `game2-${name}`, 5);
    expect(finalsProgressState(live, finalIndex, live.rounds[finalIndex]).complete).toBe(true);
    expect(computeRankings(live)?.finalComplete).toBe(true);
  });

  it.each([
    ['a valid graph', SPREADSHEET_GRAPH],
    ['a graph that does not parse', 'ROUNDS:\nnonsense'],
  ])(
    'ignores leftover waterfall-graph text (%s) when a different schedule logic is selected',
    (_label, graph) => {
      const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
      const form = createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'single-elimination',
        waterfallGraph: graph,
      });
      const result = generateTournament(state, form, createTournamentRuntime());
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      expect(result.state.gamemodeConfig.graph).toBeUndefined();
      expect(result.state.gamemodeConfig).not.toHaveProperty('waterfallGraph');
    },
  );
});

describe('generateTournament -- Swiss round shape for an odd field', () => {
  function teams(count: number) {
    return Array.from({ length: count }, (_, index) => ({
      teamId: `t${index + 1}`,
      teamName: `Team ${index + 1}`,
      members: [{ name: `a${index}` }, { name: `b${index}` }, { name: `c${index}` }],
    }));
  }

  function generateSwiss(
    gameFormat: 'individual-1v1' | 'team-3v3',
    count: number,
    overrides: Parameters<typeof createDefaultSetup>[0] = {},
  ) {
    const players = gameFormat === 'individual-1v1' ? names(count) : teams(count);
    return generatedState(
      generateTournament(
        createDefaultTournamentState({ confirmedCount: count, players }),
        createDefaultSetup({ gameFormat, poolingPhase: 'swiss', qualAdv: '4', ...overrides }),
        createTournamentRuntime(),
      ),
    );
  }

  function roomSizesOf(entries: Array<{ room: number | null }>): number[] {
    const sizes = new Map<number, number>();
    for (const entry of entries) {
      if (entry.room !== null) sizes.set(entry.room, (sizes.get(entry.room) ?? 0) + 1);
    }
    return [...sizes.values()];
  }

  it.each([
    ['individual-1v1', 11, { oddCountStrategy: 'bye' as const }],
    ['individual-1v1', 13, { oddCountStrategy: 'bye' as const }],
    ['team-3v3', 11, { oddCountStrategy: 'bye' as const }],
    ['team-3v3', 13, { oddCountStrategy: 'flex' as const }],
  ] as const)(
    '%s, %i units, strategy %j: every Swiss round declares floor(n/2) rooms of 2 plus one bye, and round 0 seats exactly that',
    (gameFormat, count, overrides) => {
      const state = generateSwiss(gameFormat, count, overrides);
      const swissRounds = state.rounds.filter((round) => round.isSwiss);
      expect(swissRounds.length).toBeGreaterThan(0);
      for (const round of swissRounds) {
        expect(round.rooms).toEqual(Array(Math.floor(count / 2)).fill(2));
        expect(round.byeCount).toBe(1);
      }
      expect(state.assignments[0].filter((entry) => entry.room === null)).toHaveLength(1);
      expect(roomSizesOf(state.assignments[0])).toEqual(Array(Math.floor(count / 2)).fill(2));
    },
  );

  it('fixed draws: every Swiss round declares exactly the rooms and byes its published draw holds', () => {
    const state = generateSwiss('individual-1v1', 11, { oddCountStrategy: 'bye', drawPublication: 'fixed' });
    for (const round of state.rounds.filter((entry) => entry.isSwiss)) {
      const entries = round.fixedRoomAssignments ?? [];
      expect(round.rooms).toEqual(roomSizesOf(entries));
      expect(round.byeCount).toBe(entries.filter((entry) => entry.room === null).length);
    }
  });

  it('an even field is unchanged: 12 units, no bye', () => {
    const state = generateSwiss('individual-1v1', 12, { oddCountStrategy: 'bye' });
    for (const round of state.rounds.filter((entry) => entry.isSwiss)) {
      expect(round.rooms).toEqual(Array(6).fill(2));
      expect(round.byeCount).toBe(0);
    }
    expect(state.assignments[0].some((entry) => entry.room === null)).toBe(false);
  });

  it('"None" is still refused for an odd Swiss field (so its phantom room can only come from a Flex strategy)', () => {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 11, players: names(11) }),
      createDefaultSetup({
        gameFormat: 'individual-1v1',
        poolingPhase: 'swiss',
        qualAdv: '4',
        oddCountStrategy: 'none',
      }),
      createTournamentRuntime(),
    );
    expect(result.status).toBe('invalid');
  });
});

describe('generateTournament -- settings snapshot', () => {
  it('carries the form minus roster keys as `settings`', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '32',
      semisOverride: '24',
      eliminationRoundTargets: '24',
      roster: 'ignored roster text',
      reserves: 'ignored reserves text',
      reserveIndividuals: 'ignored reserve individuals text',
    });
    const result = generateTournament(state, form, createTournamentRuntime());
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const { roster: _roster, reserves: _reserves, reserveIndividuals: _reserveIndividuals, ...rest } = form;
    expect(result.state.settings).toEqual({ ...rest, lbQualifiers: '2' });
    expect(result.state.settings).not.toHaveProperty('roster');
  });

  it('keeps the waterfall graph text verbatim, with a qualification phase feeding a smaller bracket than the confirmed count', () => {
    const graph = `
ROUNDS:
R1 = 2x8
SemiB = 8
Final = 8 FINAL

ROUTES:
R1.A: 1-3->Final, 4-7->SemiB, 8->eliminated
R1.B: 1-3->Final, 4-7->SemiB, 8->eliminated
SemiB: 1-2->Final, 3-8->eliminated
`;
    const state = createDefaultTournamentState({ confirmedCount: 43, players: names(43) });
    const form = createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      poolingPhase: 'qual-table',
      drawPublication: 'fixed',
      qualAdv: '16',
      nonCountingRounds: '1',
      waterfallGraph: graph,
    });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.settings?.waterfallGraph).toBe(graph);
  });

  // Single-elimination FFA's default Semis/Final sizes (2*ideal, ideal) are
  // constant regardless of headcount, so they can't tell a genuinely
  // re-derived number apart from one that was copied as a stale override.
  // Swiss's round count (computeSwissRoundCount, pooling.ts) does depend on
  // the headcount, so it can.
  function reuseSwissSettingsAt(sourceCount: number, targetCount: number) {
    const form = createDefaultSetup({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      qualAdv: '4',
      oddCountStrategy: 'bye',
    });
    const source = generateTournament(
      createDefaultTournamentState({ confirmedCount: sourceCount, players: names(sourceCount) }),
      form,
      createTournamentRuntime(),
    );
    expect(source.status).toBe('generated');
    if (source.status !== 'generated') throw new Error('unreachable');
    expect(source.state.gamemodeConfig.swissRounds).toBe(computeSwissRoundCount(sourceCount));

    const copied = applyTournamentSettings(createDefaultSetup(), source.state.settings!);
    // The automatic fields the organiser left blank must still be blank --
    // reusing settings must not have baked the source count's materialized
    // numbers into them.
    expect(copied.swissRoundsOverride).toBe('');
    expect(copied.semisOverride).toBe('');
    expect(copied.finalOverride).toBe('');
    expect(copied.qualRoundsOverride).toBe('');

    const target = generateTournament(
      createDefaultTournamentState({ confirmedCount: targetCount, players: names(targetCount) }),
      copied,
      createTournamentRuntime(),
    );
    expect(target.status).toBe('generated');
    if (target.status !== 'generated') throw new Error('unreachable');
    expect(target.state.gamemodeConfig.swissRounds).toBe(computeSwissRoundCount(targetCount));
    expect(target.state.gamemodeConfig.swissRounds).not.toBe(source.state.gamemodeConfig.swissRounds);
  }

  it("reuses a 43-unit tournament's settings at 31: Swiss round count is re-derived for 31, not copied from 43", () => {
    reuseSwissSettingsAt(43, 31);
  });

  it("reuses a 65-unit tournament's settings at 53 the same way", () => {
    reuseSwissSettingsAt(65, 53);
  });
});

describe('generateTournament -- team scoring rule', () => {
  it('carries One score per team into gamemodeConfig for a team format', () => {
    const state = createDefaultTournamentState({
      confirmedCount: 37,
      players: rosterFor('team-2v2v2v2', 37),
    });
    const form = createDefaultSetup({ gameFormat: 'team-2v2v2v2', teamScoringRule: ONE_SCORE_PER_TEAM });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status === 'generated')
      expect(result.state.gamemodeConfig.teamScoringRule).toBe(ONE_SCORE_PER_TEAM);
  });

  it('keeps sum-members for an individual format even if a stale rule is selected', () => {
    const state = createDefaultTournamentState({ confirmedCount: 37, players: names(37) });
    const form = createDefaultSetup({ gameFormat: 'ffa-individual', teamScoringRule: ONE_SCORE_PER_TEAM });
    const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
    expect(result.status).toBe('generated');
    if (result.status === 'generated')
      expect(result.state.gamemodeConfig.teamScoringRule).toBe('sum-members');
  });
});

describe('generateTournament -- waterfall bracket fed by the qualification table (Qual line)', () => {
  const QUAL_GRAPH = `
ROUNDS:
R1 = 2x8
R1C = 8
R2 = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->R1, 17-24->R1C
R1.A: 1-4->R2, 5-8->eliminated
R1.B: 1-4->R2, 5-8->eliminated
R1C: 1-4->Final, 5-8->eliminated
R2: 1-4->Final, 5-8->eliminated
`;

  function generateQual(registered: number, waterfallGraph: string, overrides = {}) {
    return generateTournament(
      createDefaultTournamentState({ confirmedCount: registered, players: names(registered) }),
      createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'waterfall-bracket',
        poolingPhase: 'qual-table',
        // Deliberately not the graph's 24: the form's "Advance to bracket" is ignored here.
        qualAdv: '99',
        waterfallGraph,
        ...overrides,
      }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
  }

  it.each([31, 37, 43, 53])(
    'at %i registered: derives qualAdv 24 and puts ranks 1-16 / 17-24 on the last qualification round',
    (registered) => {
      const result = generateQual(registered, QUAL_GRAPH);
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      const { rounds, cfg } = result.state;
      expect(cfg.qualAdv).toBe(24);
      const r1 = rounds.findIndex((round) => round.customLabel === 'R1');
      const r1c = rounds.findIndex((round) => round.customLabel === 'R1C');
      const lastQual = rounds.filter((round) => round.isQual).at(-1);
      expect(lastQual?.standingsRoutes).toEqual([...Array(16).fill(r1), ...Array(8).fill(r1c)]);
      // Only the last qualification round carries the routing.
      expect(rounds.filter((round) => round.standingsRoutes)).toHaveLength(1);
    },
  );

  // Ranks 5-8 of every room are simply not written: they are eliminated, like the Qual line's unrouted ranks.
  const UNWRITTEN_OUT_GRAPH = QUAL_GRAPH.replace(/, 5-8->eliminated/g, '');

  it.each([31, 37, 43])(
    'at %i registered: ranks left unrouted in a room are eliminated, and each round advances only its routed ranks',
    (registered) => {
      const result = generateQual(registered, UNWRITTEN_OUT_GRAPH);
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      const byLabel = (label: string) => result.state.rounds.find((round) => round.customLabel === label);
      // R1 has 2 rooms x ranks 1-4 -> R2; R1C and R2 route ranks 1-4 -> Final; the other 4 ranks of each room are out.
      expect(byLabel('R1')?.advTotal).toBe(8);
      expect(byLabel('R1C')?.advTotal).toBe(4);
      expect(byLabel('R2')?.advTotal).toBe(4);
      expect(byLabel('R1')?.waterfallRoutes?.[0].slice(4)).toEqual(Array(4).fill('eliminated'));
      expect(byLabel('R2')?.players).toBe(8);
    },
  );

  it('refuses the graph at 20 registered: it routes qualification rank 24', () => {
    const result = generateQual(20, QUAL_GRAPH);
    expect(result).toEqual({
      status: 'invalid',
      message:
        'The graph sends qualification rank 24 on, but only 20 players are registered -- route fewer ranks or wait for more registrations.',
    });
  });

  it('accepts a gap graph at 31: ranks 17-19 are eliminated and qualAdv is the highest routed rank', () => {
    const gapGraph = QUAL_GRAPH.replace(
      'Qual: 1-16->R1, 17-24->R1C',
      'Qual: 1-16->R1, 17-19->eliminated, 20-27->R1C',
    );
    const result = generateQual(31, gapGraph);
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.cfg.qualAdv).toBe(27);
    const routes = result.state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes ?? [];
    expect(routes).toHaveLength(27);
    expect(routes.slice(16, 19)).toEqual(['eliminated', 'eliminated', 'eliminated']);
    expect(routes.slice(19).every((destination) => typeof destination === 'number')).toBe(true);
  });

  it('reads a qualification-table graph without a Qual line as Qual: 1-<entry total> -> <entry round>', () => {
    const graph = `
ROUNDS:
R1 = 2x8
SemiB = 8
Final = 8 FINAL

ROUTES:
R1.A: 1-3->Final, 4-7->SemiB, 8->eliminated
R1.B: 1-3->Final, 4-7->SemiB, 8->eliminated
SemiB: 1-2->Final, 3-8->eliminated
`;
    const result = generateQual(43, graph);
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.cfg.qualAdv).toBe(16);
    const r1 = result.state.rounds.findIndex((round) => round.customLabel === 'R1');
    expect(result.state.rounds.find((round) => round.standingsRoutes)?.standingsRoutes).toEqual(
      Array(16).fill(r1),
    );
  });

  // A Swiss feeds a graph with a Qual line like a qualification table does (`waterfall-swiss-source.test.ts`).
  it('takes a Qual line with no pooling phase: the warm-up and the entry round are its table', () => {
    const result = generateQual(32, QUAL_GRAPH, { poolingPhase: 'none' });
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    expect(result.state.cfg.poolingPhase).toBe('qual-table');
    expect(result.state.gamemodeConfig.entryRoundVersion).toBe(1);
    expect(result.state.rounds[1].standingsRoutes).toHaveLength(24);
  });

  it.each([
    ['a round declared Qual', QUAL_GRAPH.replace('R1C = 8', 'Qual = 8'), 'reserved'],
    ['a room letter on Qual', QUAL_GRAPH.replace('Qual:', 'Qual.A:'), 'no rooms'],
    [
      'overlapping Qual ranks',
      QUAL_GRAPH.replace('17-24->R1C', '16-23->R1C, 24->R1C'),
      'routed more than once',
    ],
    [
      'a round nothing feeds',
      QUAL_GRAPH.replace('R1C = 8', 'R1C = 8\nSide = 8').replace(
        'R2: 1-4->Final, 5-8->eliminated',
        'R2: 1-4->Final, 5-8->eliminated\nSide: 1-8->eliminated',
      ),
      'has nothing routing into it',
    ],
    [
      'R1C declared 8 but Qual sending it 7',
      QUAL_GRAPH.replace('17-24->R1C', '17-23->R1C'),
      'send it only 7',
    ],
  ])('refuses %s', (_label, graph, fragment) => {
    const result = generateQual(37, graph);
    expect(result.status).toBe('invalid');
    if (result.status !== 'invalid') return;
    expect(result.message).toContain(fragment);
  });
});

describe('Advance to bracket below the bracket floor is refused, not raised', () => {
  type Setup = Parameters<typeof createDefaultSetup>[0];

  function refusal(count: number, setup: Setup) {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: names(count) }),
      createDefaultSetup(setup),
      createTournamentRuntime(),
    );
    return result.status === 'invalid' ? result.message : null;
  }

  it('double elimination 1v1 with 3 advancing names the floor of 4', () => {
    const message = refusal(12, {
      gameFormat: 'individual-1v1',
      oddCountStrategy: 'bye',
      scheduleLogic: 'double-elimination',
      poolingPhase: 'qual-table',
      qualAdv: '3',
    });
    expect(message).toContain('(3)');
    expect(message).toContain('minimum of 4');
  });

  it('shared-Final double elimination FFA with 12 advancing names the floor of 16', () => {
    const message = refusal(24, {
      gameFormat: 'ffa-individual',
      scheduleLogic: 'double-elimination-shared-final',
      poolingPhase: 'qual-table',
      qualAdv: '12',
    });
    expect(message).toContain('minimum of 16');
  });

  it('a request above the registered count still clamps down to everyone', () => {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 20, players: names(20) }),
      createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'qual-table',
        qualAdv: '40',
      }),
      createTournamentRuntime(),
    );
    expect(result.status).toBe('generated');
    if (result.status === 'generated') expect(result.state.cfg.qualAdv).toBe(20);
  });
});

describe('single elimination: Semis shrinks to who advances', () => {
  type Setup = Parameters<typeof createDefaultSetup>[0];

  function generate(count: number, setup: Setup) {
    return generateTournament(
      createDefaultTournamentState({
        confirmedCount: count,
        players: rosterFor(setup?.gameFormat ?? 'ffa-individual', count),
      }),
      createDefaultSetup({ scheduleLogic: 'single-elimination', ...setup }),
      createTournamentRuntime(),
    );
  }

  function bracketRounds(count: number, setup: Setup) {
    const result = generate(count, setup);
    if (result.status !== 'generated') throw new Error(`not generated: ${JSON.stringify(result)}`);
    const rounds = result.state.rounds.filter((round) => !round.isQual && !round.isNoElim);
    return {
      eliminations: rounds.filter((round) => !round.isSemis && !round.isFinal),
      semis: rounds.find((round) => round.isSemis),
      final: rounds.find((round) => round.isFinal),
    };
  }

  const ffaQual = (qualAdv: number): Setup => ({
    gameFormat: 'ffa-individual',
    poolingPhase: 'qual-table',
    qualAdv: String(qualAdv),
  });

  it.each([
    [14, [7, 7]],
    [13, [7, 6]],
    [12, [6, 6]],
    [16, [8, 8]],
  ])('FFA, 16 registered, %i advancing: Semis %j, no elimination round, Final of 8', (qualAdv, rooms) => {
    const { eliminations, semis, final } = bracketRounds(16, ffaQual(qualAdv));
    expect(eliminations).toEqual([]);
    expect(semis?.rooms).toEqual(rooms);
    expect(final?.players).toBe(8);
  });

  it('refuses 11 advancing and names the floor of 12', () => {
    const result = generate(16, ffaQual(11));
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('(11)');
      expect(result.message).toContain('minimum of 12');
    }
  });

  it('37 registered, 14 advancing: Semis [7, 7] straight after qualification', () => {
    const { eliminations, semis } = bracketRounds(37, ffaQual(14));
    expect(eliminations).toEqual([]);
    expect(semis?.rooms).toEqual([7, 7]);
  });

  it.each([43, 53])('%i registered, 31 advancing: elimination rounds as before, Semis [8, 8]', (count) => {
    const { eliminations, semis } = bracketRounds(count, ffaQual(31));
    expect(eliminations.length).toBeGreaterThan(0);
    expect(eliminations[0].players).toBe(31);
    expect(semis?.rooms).toEqual([8, 8]);
  });

  it('a request above the registered count still clamps down to everyone', () => {
    const { semis } = bracketRounds(14, ffaQual(40));
    expect(semis?.rooms).toEqual([7, 7]);
  });

  it('with no pooling, 14 confirmed go straight to Semis [7, 7]; 31 are cut to 16 as before', () => {
    const small = bracketRounds(14, { gameFormat: 'ffa-individual', poolingPhase: 'none' });
    expect(small.eliminations).toEqual([]);
    expect(small.semis?.rooms).toEqual([7, 7]);
    const large = bracketRounds(31, { gameFormat: 'ffa-individual', poolingPhase: 'none' });
    expect(large.eliminations.length).toBeGreaterThan(0);
    expect(large.semis?.rooms).toEqual([8, 8]);
  });

  it('with no pooling, 11 confirmed are refused', () => {
    expect(generate(11, { gameFormat: 'ffa-individual', poolingPhase: 'none' }).status).toBe('invalid');
  });

  it('2v2v2v2: 7 teams advancing give Semis [4, 3]; 5 are refused', () => {
    const setup = (qualAdv: number): Setup => ({
      gameFormat: 'team-2v2v2v2',
      poolingPhase: 'qual-table',
      qualAdv: String(qualAdv),
    });
    const { eliminations, semis } = bracketRounds(13, setup(7));
    expect(eliminations).toEqual([]);
    expect(semis?.rooms).toEqual([4, 3]);
    expect(generate(13, setup(5)).status).toBe('invalid');
  });

  it('Group Stage sending fewer units than the floor is refused, naming both numbers', () => {
    const result = generate(9, {
      gameFormat: 'individual-1v1',
      oddCountStrategy: 'bye',
      poolingPhase: 'group-stage',
      groupSize: '3',
      qualifiersPerGroup: '1',
    });
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') {
      expect(result.message).toContain('sends 3 players to the bracket');
      expect(result.message).toContain('at least 4');
    }
    expect(
      generate(9, {
        gameFormat: 'individual-1v1',
        oddCountStrategy: 'bye',
        poolingPhase: 'group-stage',
        groupSize: '3',
        qualifiersPerGroup: '2',
      }).status,
    ).toBe('generated');
  });

  it('Group Stage ignores a leftover hidden Advance to bracket below the floor', () => {
    const result = generate(9, {
      gameFormat: 'individual-1v1',
      oddCountStrategy: 'bye',
      poolingPhase: 'group-stage',
      groupSize: '3',
      qualifiersPerGroup: '2',
      qualAdv: '3',
    });
    expect(result.status).toBe('generated');
  });

  it('a Semis size override still wins over the shrunken default', () => {
    const { semis } = bracketRounds(16, { ...ffaQual(14), semisOverride: '12' });
    expect(semis?.players).toBe(12);
  });
});

describe('single elimination: one Semis size', () => {
  type Setup = Parameters<typeof createDefaultSetup>[0];

  const generate = (count: number, setup: Setup) =>
    generateTournament(
      createDefaultTournamentState({
        confirmedCount: count,
        players: rosterFor(setup?.gameFormat ?? 'ffa-individual', count),
      }),
      createDefaultSetup(setup),
      createTournamentRuntime(),
    );

  function generated(count: number, setup: Setup) {
    const result = generate(count, setup);
    if (result.status !== 'generated') throw new Error(`not generated: ${JSON.stringify(result)}`);
    return result.state;
  }

  const refusal = (count: number, setup: Setup) => {
    const result = generate(count, setup);
    return result.status === 'invalid' ? result.message : null;
  };

  const semisOf = (count: number, setup: Setup) =>
    generated(count, setup).rounds.find((round) => round.isSemis);

  /** 37 registered, 24 of them in the bracket after a qualification table. */
  const ffa = (setup: Setup): Setup => ({ poolingPhase: 'qual-table', qualAdv: '24', ...setup });

  it('builds the Semis the list ends at', () => {
    expect(semisOf(37, ffa({ eliminationRoundTargets: '20' }))).toMatchObject({
      players: 20,
      rooms: [7, 7, 6],
      advPerRoom: 2,
      luckyCount: 2,
    });
    const twelve = { players: 12, rooms: [6, 6], advPerRoom: 4, luckyCount: 0 };
    expect(semisOf(37, ffa({ eliminationRoundTargets: '20,12' }))).toMatchObject(twelve);
    expect(semisOf(37, ffa({ eliminationRoundTargets: '20,12', semisOverride: '12' }))).toMatchObject(twelve);
    expect(generated(37, ffa({ eliminationRoundTargets: '20,12' })).gamemodeConfig.semisSize).toBe(12);
  });

  it('refuses a typed Semis size that differs from the end of the list, naming both', () => {
    expect(refusal(37, ffa({ eliminationRoundTargets: '20', semisOverride: '16' }))).toBe(
      'The last elimination round target (20) and the Semis size override (16) must be the same number: both say how many play the Semis. Change one, or leave the Semis size empty.',
    );
  });

  it.each(['20,8', '20,6'])('refuses the list %s: its Semis is no larger than the Final', (targets) => {
    expect(refusal(37, ffa({ eliminationRoundTargets: targets }))).toContain(
      'must be larger than the Final (8 players): at least 9.',
    );
  });

  it.each(['6', '8'])('refuses a typed Semis of %s', (semisOverride) => {
    expect(refusal(37, ffa({ semisOverride }))).toContain('at least 9.');
  });

  it.each([
    ['9', [9]],
    ['10', [5, 5]],
    ['12', [6, 6]],
    ['20', [7, 7, 6]],
    ['24', [8, 8, 8]],
  ])('a typed Semis of %s plays in rooms %j', (semisOverride, rooms) => {
    expect(semisOf(37, ffa({ semisOverride }))?.rooms).toEqual(rooms);
  });

  it('2v2 at 37: refuses a Semis that leaves a team alone, or no larger than the Final', () => {
    const teams = (semisOverride: string): Setup => ({ gameFormat: 'team-2v2', semisOverride });
    expect(refusal(37, teams('3'))).toBe('A Semis of 3 teams would leave a team alone in a room.');
    expect(refusal(37, teams('5'))).toBe('A Semis of 5 teams would leave a team alone in a room.');
    expect(refusal(37, teams('2'))).toBe(
      'The Semis (2 teams) must be larger than the Final (2 teams): at least 4.',
    );
    expect(semisOf(37, teams('6'))?.rooms).toEqual([2, 2, 2]);
  });

  it('refuses a Final of one, and judges the Semis against a typed Final size', () => {
    expect(refusal(37, ffa({ finalOverride: '1' }))).toBe('Final size override must be at least 2 — got 1.');
    expect(semisOf(37, ffa({ finalOverride: '6', semisOverride: '8' }))?.advTotal).toBe(6);
    expect(refusal(37, ffa({ finalOverride: '6', semisOverride: '6' }))).toContain(
      'The Semis (6 players) must be larger than the Final (6 players): at least 7.',
    );
  });

  /** 1v1 with 13 in the bracket and a Final of 6, above the default Semis of 4. */
  const duel = (setup: Setup): Setup => ({
    gameFormat: 'individual-1v1',
    poolingPhase: 'qual-table',
    qualAdv: '13',
    finalOverride: '6',
    ...setup,
  });

  it.each([31, 37, 43, 53])(
    'takes a Final above the default Semis under a list, at %i registered',
    (count) => {
      const state = generated(count, duel({ eliminationRoundTargets: '8' }));
      expect(state.rounds.find((round) => round.isSemis)).toMatchObject({ players: 8, advTotal: 6 });
      expect(state.gamemodeConfig).toMatchObject({ semisSize: 8, finalSize: 6 });
    },
  );

  it('refuses that Final against the default Semis where neither a list nor a size is typed', () => {
    expect(refusal(37, duel({}))).toBe(
      "Final size override (6) can't exceed the default Semis size (4) — there'd be nothing left to eliminate down to it. Set a Semis size override too if you want a larger Semis.",
    );
  });

  it.each(['6', '4'])('refuses the list %s under that Final, by its Semis', (eliminationRoundTargets) => {
    expect(refusal(37, duel({ eliminationRoundTargets }))).toBe(
      `The Semis (${eliminationRoundTargets} players) must be larger than the Final (6 players): at least 8.`,
    );
  });

  it.each([
    ['ffa-individual', 'qual-table', 31, '7+7+7>18, 6+6+6>16, Semis 8+8>8, Final 8>1'],
    ['ffa-individual', 'qual-table', 37, '7+7+7+7>23, 8+8+7>19, 7+6+6>16, Semis 8+8>8, Final 8>1'],
    [
      'ffa-individual',
      'qual-table',
      43,
      '8+8+8+8>27, 7+7+7+6>23, 8+8+7>19, 7+6+6>16, Semis 8+8>8, Final 8>1',
    ],
    [
      'ffa-individual',
      'qual-table',
      53,
      '8+8+8+8+8>33, 7+7+7+6+6>28, 7+7+7+7>23, 8+8+7>19, 7+6+6>16, Semis 8+8>8, Final 8>1',
    ],
    ['ffa-individual', 'none', 31, '8+8+8+7>25, 7+6+6+6>20, 7+7+6>16, Semis 8+8>8, Final 8>1'],
    ['ffa-individual', 'none', 37, '8+8+7+7+7>30, 8+8+7+7>24, 8+8+8>20, 7+7+6>16, Semis 8+8>8, Final 8>1'],
    [
      'ffa-individual',
      'none',
      43,
      '8+7+7+7+7+7>35, 7+7+7+7+7>29, 8+7+7+7>24, 8+8+8>19, 7+6+6>16, Semis 8+8>8, Final 8>1',
    ],
    [
      'ffa-individual',
      'none',
      53,
      '8+8+8+8+7+7+7>43, 8+7+7+7+7+7>36, 8+7+7+7+7>29, 8+7+7+7>24, 8+8+8>20, 7+7+6>16, Semis 8+8>8, Final 8>1',
    ],
    [
      'team-2v2',
      'qual-table',
      31,
      '2+2+2+2+2+2+2+2+2+2+2>12, 2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'qual-table',
      37,
      '2+2+2+2+2+2+2+2+2+2+2+2+2>14, 2+2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'qual-table',
      43,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>16, 2+2+2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'qual-table',
      53,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>22, 2+2+2+2+2+2+2+2+2+2+2>12, 2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'none',
      31,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>16, 2+2+2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'none',
      37,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>22, 2+2+2+2+2+2+2+2+2+2+2>12, 2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'none',
      43,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>24, 2+2+2+2+2+2+2+2+2+2+2+2>14, 2+2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2',
      'none',
      53,
      '2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2+2>28, 2+2+2+2+2+2+2+2+2+2+2+2+2+2>16, 2+2+2+2+2+2+2+2>8, 2+2+2+2>4, Semis 2+2>2, Final 2>1',
    ],
    [
      'team-2v2v2',
      'qual-table',
      31,
      '3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'qual-table',
      37,
      '3+3+3+3+3+3+3+3+3>21, 3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'qual-table',
      43,
      '3+3+3+3+3+3+3+3+3+3>24, 3+3+3+3+3+3+3+3>21, 3+3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'qual-table',
      53,
      '3+3+3+3+3+3+3+3+3+3+3+3+3>30, 3+3+3+3+3+3+3+3+3+3>24, 3+3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'none',
      31,
      '3+3+3+3+3+3+3+3+3+2+2>24, 3+3+3+3+3+3+3+3>21, 3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'none',
      37,
      '3+3+3+3+3+3+3+3+3+3+3+2+2>30, 3+3+3+3+3+3+3+3+3+3>24, 3+3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'none',
      43,
      '3+3+3+3+3+3+3+3+3+3+3+3+3+2+2>33, 3+3+3+3+3+3+3+3+3+3+3>27, 3+3+3+3+3+3+3+3+3>21, 3+3+3+3+3+3+3>15, 3+3+3+3+3>12, 3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2',
      'none',
      53,
      '3+3+3+3+3+3+3+3+3+3+3+3+3+3+3+3+3+2>39, 3+3+3+3+3+3+3+3+3+3+3+3+3>30, 3+3+3+3+3+3+3+3+3+3>24, 3+3+3+3+3+3+3+3>18, 3+3+3+3+3+3>15, 3+3+3+3+3>9, 3+3+3>6, Semis 3+3>3, Final 3>1',
    ],
    [
      'team-2v2v2v2',
      'qual-table',
      31,
      '4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'qual-table',
      37,
      '4+4+4+4+4+4+4>24, 4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'qual-table',
      43,
      '4+4+4+4+4+4+4+4>28, 4+4+4+4+4+4+4>24, 4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'qual-table',
      53,
      '4+4+4+4+4+4+4+4+4+4>32, 4+4+4+4+4+4+4+4>28, 4+4+4+4+4+4+4>24, 4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'none',
      31,
      '4+4+4+4+4+4+4+3>28, 4+4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'none',
      37,
      '4+4+4+4+4+4+4+3+3+3>32, 4+4+4+4+4+4+4+4>24, 4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'none',
      43,
      '4+4+4+4+4+4+4+4+4+4+3>36, 4+4+4+4+4+4+4+4+4>28, 4+4+4+4+4+4+4>24, 4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    [
      'team-2v2v2v2',
      'none',
      53,
      '4+4+4+4+4+4+4+4+4+4+4+3+3+3>44, 4+4+4+4+4+4+4+4+4+4+4>32, 4+4+4+4+4+4+4+4>28, 4+4+4+4+4+4+4>20, 4+4+4+4+4>16, 4+4+4+4>12, 4+4+4>8, Semis 4+4>4, Final 4>1',
    ],
    ['team-2v2v2v2v2', 'qual-table', 31, '5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1'],
    ['team-2v2v2v2v2', 'qual-table', 37, '5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1'],
    [
      'team-2v2v2v2v2',
      'qual-table',
      43,
      '5+5+5+5+5+5>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
    [
      'team-2v2v2v2v2',
      'qual-table',
      53,
      '5+5+5+5+5+5+5+5>35, 5+5+5+5+5+5+5>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
    [
      'team-2v2v2v2v2',
      'none',
      31,
      '5+5+5+4+4+4+4>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
    [
      'team-2v2v2v2v2',
      'none',
      37,
      '5+5+5+5+5+4+4+4>30, 5+5+5+5+5+5>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
    [
      'team-2v2v2v2v2',
      'none',
      43,
      '5+5+5+5+5+5+5+4+4>35, 5+5+5+5+5+5+5>30, 5+5+5+5+5+5>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
    [
      'team-2v2v2v2v2',
      'none',
      53,
      '5+5+5+5+5+5+5+5+5+4+4>45, 5+5+5+5+5+5+5+5+5>35, 5+5+5+5+5+5+5>30, 5+5+5+5+5+5>25, 5+5+5+5+5>20, 5+5+5+5>15, 5+5+5>10, Semis 5+5>5, Final 5>1',
    ],
  ] as const)(
    '%s, pooling %s, %i registered: the default bracket',
    (gameFormat, poolingPhase, count, expected) => {
      const state = generated(count, { gameFormat, poolingPhase, qualAdv: '' });
      const bracket = state.rounds
        .filter((round) => !round.isQual && !round.isNoElim)
        .map((round) => {
          const stage = round.isSemis ? 'Semis ' : round.isFinal ? 'Final ' : '';
          return `${stage}${round.rooms.join('+')}>${round.advTotal}`;
        })
        .join(', ');
      expect(bracket).toBe(expected);
    },
  );
});

describe('generateTournament -- the roster must fit the game format', () => {
  const REFUSAL = 'The roster was loaded for a different game format';

  function generateFor(
    rosterFormat: Parameters<typeof rosterFor>[0],
    count: number,
    gameFormat: typeof rosterFormat,
  ) {
    return generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(rosterFormat, count) }),
      createDefaultSetup({ gameFormat }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
  }

  it('generates 37 teams of 2 under team-2v2v2v2 and stores that format', () => {
    const result = generateFor('team-2v2v2v2', 37, 'team-2v2v2v2');
    expect(result.status).toBe('generated');
    if (result.status === 'generated') expect(result.state.gameFormat).toBe('team-2v2v2v2');
  });

  it.each([
    ['team-2v2v2v2', 37, 'ffa-individual'],
    ['team-2v2v2v2', 31, 'team-3v3v3'],
    ['ffa-individual', 43, 'team-3v3'],
  ] as const)('refuses a roster of %s units (%i) generated under %s', (rosterFormat, count, gameFormat) => {
    const result = generateFor(rosterFormat, count, gameFormat);
    expect(result.status).toBe('invalid');
    if (result.status === 'invalid') expect(result.message).toContain(REFUSAL);
  });

  it('still generates 53 players under ffa-individual', () => {
    expect(generateFor('ffa-individual', 53, 'ffa-individual').status).toBe('generated');
  });
});

describe('generateTournament -- the roster is the count of record', () => {
  it.each([31, 37, 43, 53])(
    'a roster of %i units generates for %i even when confirmedCount still says one fewer',
    (count) => {
      const state = createDefaultTournamentState({ confirmedCount: count - 1, players: names(count) });
      const form = createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '16' });
      const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      expect(result.state.cfg.n).toBe(count);
      expect(result.state.assignments[0]).toHaveLength(count);
      expect(result.state.rounds[0].rooms.reduce((sum, size) => sum + size, 0)).toBe(count);
    },
  );

  it('still asks for a roster first while confirmedCount is unset', () => {
    const state = createDefaultTournamentState({ confirmedCount: null, players: names(31) });
    const result = generateTournament(state, createDefaultSetup(), createTournamentRuntime());
    expect(result).toMatchObject({ status: 'invalid' });
  });
});
