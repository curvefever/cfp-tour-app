import { storedBeforeRulesVersion } from '../rule-versions';
import { describe, expect, it } from 'vitest';
import { groupSizesOf } from '../group-settings';
import { computeRankings } from '../rankings';
import { compareStandings } from '../standing-compare';
import { describeStandings } from '../standings-display';
import { createDefaultTournamentState } from '../state-defaults';
import type { GroupExitMode, TournamentStanding, TournamentState } from '../types';
import { unmarked } from './custom-fair-cut-fixtures';
import { loadStored } from './old-tournaments-pins';
import { buildState, pressNextRound, scoreCurrentRound } from './play-through';
import { buildRound } from './test-fixtures';
import stored1793555835749 from './old-tournaments/1793555835749.json';

/** Rankings of the units out at a group stage whose groups differ in size (`groupOutOrder`), in a marked tournament. */

function marked(state: TournamentState): TournamentState {
  return {
    ...state,
    gamemodeConfig: { ...storedBeforeRulesVersion(state.gamemodeConfig), roomSizeCutVersion: 1 },
  };
}

/** The units out at the group cut, best first, with their ranks. */
function outAtGroupCut(state: TournamentState): Array<[string, number | null]> {
  const rankings = computeRankings(state);
  const cutRound = Math.min(
    ...(rankings?.eliminatedList ?? []).filter((entry) => entry.atCut).map((entry) => entry.ri),
  );
  return (rankings?.eliminatedList ?? [])
    .filter((entry) => entry.atCut && entry.ri === cutRound)
    .map((entry) => [entry.name, entry.rank]);
}

describe('Rankings by group size: the Curveblast shape (1 Nov 2026, groups 4, 4, 3)', () => {
  // Out at the group stage: the 4ths of Group A (0 per match, share 0.78) and Group B (0.33 per match), and the 3rd
  // of Group C, the group of 3 (0 per match, share 0.62: the worst results).
  const stored = loadStored(stored1793555835749);
  const groupC3rd = 'team_1793558922805_8';
  const groupA4th = 'team_1793558922805_0';
  const groupB4th = 'team_1793558922805_1';

  it('unmarked (as stored): place first, so the 3rd of the group of 3 ranks first of the three', () => {
    expect(outAtGroupCut(stored)).toEqual([
      [groupC3rd, 9],
      [groupB4th, 10],
      [groupA4th, 11],
    ]);
  });

  it('marked: across sizes by points per match, then relative score, so it ranks last of the three', () => {
    expect(outAtGroupCut(marked(stored))).toEqual([
      [groupB4th, 9],
      [groupA4th, 10],
      [groupC3rd, 11],
    ]);
  });
});

/**
 * Groups A (4) and B (5) of a 1v1 group stage of one round, one unit per group through: A's two winners are level
 * (unless `strongA1`), B's b1 beats b3 on relative score, and b5 has a bye (no counted match).
 */
function oneRoundGroups({ strongA1, pickA }: { strongA1: boolean; pickA: boolean }): TournamentState {
  const roomOf = (names: string[], room: number) => names.map((name) => ({ name, room, isLucky: false }));
  return createDefaultTournamentState({
    gameFormat: 'individual-1v1',
    players: ['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'b3', 'b4', 'b5'],
    started: true,
    curRound: 1,
    cfg: { poolingPhase: 'group-stage', qualifiersPerGroup: 1 },
    gamemodeConfig: { roomSize: { min: 2, max: 2, ideal: 2 }, roomSizeCutVersion: 1 },
    groups: [
      { label: 'A', members: ['a1', 'a2', 'a3', 'a4'] },
      { label: 'B', members: ['b1', 'b2', 'b3', 'b4', 'b5'] },
    ],
    rounds: [
      buildRound({
        roundNum: 1,
        isGroupStage: true,
        rooms: [2, 2, 2, 2],
        players: 9,
        byeCount: 1,
        roomGroups: ['A', 'A', 'B', 'B'],
      }),
      buildRound({ roundNum: 2, rooms: [2], players: 2 }),
    ],
    assignments: [
      [
        ...roomOf(['a1', 'a2'], 1),
        ...roomOf(['a3', 'a4'], 2),
        ...roomOf(['b1', 'b2'], 3),
        ...roomOf(['b3', 'b4'], 4),
        { name: 'b5', room: null, isLucky: false },
      ],
      roomOf(['a1', 'b1'], 1),
    ],
    scores: {
      'r0-rm1-p0': strongA1 ? 400 : 300,
      'r0-rm1-p1': 100,
      'r0-rm2-p0': 300,
      'r0-rm2-p1': 100,
      'r0-rm3-p0': 400,
      'r0-rm3-p1': 100,
      'r0-rm4-p0': 300,
      'r0-rm4-p1': 100,
    },
    tieResolutions: pickA ? { 'group-cutoff-A': ['a1', 'a3'] } : {},
  });
}

describe('Rankings by group size: levels', () => {
  it('a 2nd of 4 and a 2nd of 5 level on points per match and relative score share a rank, and so on down', () => {
    expect(outAtGroupCut(oneRoundGroups({ strongA1: true, pickA: false }))).toEqual([
      ['a3', 3],
      ['b3', 3],
      ['a4', 5],
      ['b4', 5],
      ['a2', 7],
      ['b2', 7],
      ['b5', 9],
    ]);
  });

  it('a unit the organiser picked in a group cut-off tie never shares a rank; equal standings at different places of one size do not', () => {
    // a2 and a4 are level losers of Group A at places 3 and 4; b4 (3rd of 5) is level with both and shares a4's rank.
    expect(outAtGroupCut(oneRoundGroups({ strongA1: false, pickA: true }))).toEqual([
      ['a3', 3],
      ['b3', 4],
      ['a2', 5],
      ['b4', 6],
      ['a4', 6],
      ['b2', 8],
      ['b5', 9],
    ]);
  });
});

/** A 1v1 group stage of `count` players in groups of 4 with a fair-cut exit of `qualAdv`, played to the bracket. */
function playedGroupStage(
  count: number,
  qualAdv: string,
  groupExit: GroupExitMode = 'fair-cut',
): TournamentState {
  let state = buildState({
    label: `groups ${count}`,
    count,
    teams: false,
    setup: {
      gameFormat: 'individual-1v1',
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit,
      qualAdv,
      oddCountStrategy: 'bye',
    },
  }) as TournamentState;
  for (let guard = 0; guard < 10 && state.rounds[state.curRound]?.isGroupStage; guard += 1) {
    state = pressNextRound(scoreCurrentRound(state, 0));
  }
  return state;
}

/** Each out unit's group size, place in its group's table and standing. */
function placements(state: TournamentState) {
  const sizes = new Map(state.groups.map((group) => [`Group ${group.label}`, group.members.length]));
  const placed = new Map<string, { size: number; place: number; standing: TournamentStanding }>();
  for (const table of describeStandings(state)?.tables ?? []) {
    for (const [place, standing] of table.entries.entries()) {
      placed.set(standing.name, { size: sizes.get(table.label) ?? 0, place, standing });
    }
  }
  return placed;
}

describe('Rankings by group size: awkward counts, fair-cut exit', () => {
  it.each([
    [31, '16'],
    [37, '20'],
  ])('%i players: place order within a size, points per match across sizes', (count, qualAdv) => {
    expect(new Set(groupSizesOf(count, 4)).size).toBeGreaterThan(1);
    const state = playedGroupStage(count, qualAdv);
    const placed = placements(state);
    const out = outAtGroupCut(state);
    expect(out.length).toBeGreaterThan(0);
    for (const [index, [name]] of out.entries()) {
      const next = out[index + 1];
      if (!next) continue;
      const here = placed.get(name);
      const there = placed.get(next[0]);
      if (!here || !there) throw new Error('an out unit has no table row');
      if (here.size === there.size) {
        expect(here.place).toBeLessThanOrEqual(there.place);
        if (here.place === there.place)
          expect(compareStandings(here.standing, there.standing)).toBeLessThanOrEqual(0);
      } else {
        expect(compareStandings(here.standing, there.standing)).toBeLessThanOrEqual(0);
      }
    }
  });

  it('a unit with no counted match ranks after every unit with one, whatever its group size', () => {
    const out = outAtGroupCut(oneRoundGroups({ strongA1: true, pickA: false }));
    expect(out[out.length - 1]).toEqual(['b5', 9]);
  });

  it('groups all of one size (16 in groups of 4): marked and unmarked rank alike', () => {
    const state = playedGroupStage(16, '8');
    expect(new Set(state.groups.map((group) => group.members.length))).toEqual(new Set([4]));
    expect(computeRankings(state)?.eliminatedList).toEqual(computeRankings(unmarked(state))?.eliminatedList);
  });
});
