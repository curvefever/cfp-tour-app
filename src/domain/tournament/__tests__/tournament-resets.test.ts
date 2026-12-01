import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { rosterKeys } from '../roster';
import { createTournamentRuntime } from '../runtime';
import { scoredTeamSize } from '../scoring';
import { createDefaultSetup } from '../state-defaults';
import { resetRoster, resetTournamentState, withoutDrawnSchedule } from '../tournament-resets';
import type { TournamentState } from '../types';
import { expectConsistent, removeChecked } from './consistency';
import { buildState, firstSeatedUnit, scoreThenPress } from './play-through';

/**
 * One rule for starting over: what Generate writes (the schedule parts, `cfg`, `settings`, `reserveOpen: true`) is
 * cleared by every path that clears the rounds. The roster and the withdrawals belong to the roster, not to the
 * schedule: only Clear roster clears them.
 */

const FFA_37 = {
  /** The round the unit is removed in, counted from 0: the second. */
  removeInRound: 1,
  label: 'FFA 37',
  count: 37,
  teams: false,
  setup: {
    gameFormat: 'ffa-individual',
    poolingPhase: 'qual-table',
    qualAdv: '24',
    scheduleLogic: 'single-elimination',
  },
} as const;

const TEAMS_31 = {
  removeInRound: 0,
  label: '2v2 31 with groups',
  count: 31,
  teams: true,
  setup: {
    gameFormat: 'team-2v2',
    poolingPhase: 'group-stage',
    groupSize: '4',
    qualifiersPerGroup: '2',
    qualAdv: '8',
    oddCountStrategy: 'bye',
    scheduleLogic: 'single-elimination',
  },
} as const;

/** A started tournament that was played a round, with a unit removed and another marked back from an absence. */
function playedWithARemoval(config: typeof FFA_37 | typeof TEAMS_31): {
  state: TournamentState;
  victim: string;
} {
  const start = buildState(config);
  if (!start) throw new Error('the fixture was refused');
  const teamSize = scoredTeamSize(start) ?? 0;
  let before = start;
  for (let round = 0; round < config.removeInRound; round += 1) before = scoreThenPress(before, teamSize);
  const victim = firstSeatedUnit(before) as string;
  const removed = removeChecked(before, victim);
  const played = scoreThenPress(removed, teamSize);
  return { state: { ...played, backFromAbsence: { [rosterKeys(played.players)[0]]: 0 } }, victim };
}

const NAMED_PATHS: Array<[string, (state: TournamentState) => TournamentState]> = [
  ['Back to draft', resetTournamentState],
  ['Clear roster', resetRoster],
  ['a refused redraw (withoutDrawnSchedule)', withoutDrawnSchedule],
  [
    'Generate',
    (state) => {
      const form = createDefaultSetup(FFA_37.setup);
      const result = generateTournament(state, form, createTournamentRuntime());
      if (result.status !== 'generated') throw new Error(result.message);
      return result.state;
    },
  ],
];

describe.each(NAMED_PATHS)('after %s', (_name, path) => {
  const { state } = playedWithARemoval(FFA_37);
  const after = path(state);

  it('has a list of lucky losers and of byes for every round, none where there are no rounds', () => {
    expect(after.luckyLosers).toHaveLength(after.rounds.length);
    expect(after.byes).toHaveLength(after.rounds.length);
  });

  it('has the reserve window open and no back marks', () => {
    expect(after.reserveOpen).toBe(true);
    expect(after.backFromAbsence).toEqual({});
  });
});

describe('Back to draft', () => {
  const { state, victim } = playedWithARemoval(FFA_37);
  const back = resetTournamentState(state);

  it('clears the drawn schedule entirely: it looks as before the first Generate', () => {
    expect(back.rounds).toEqual([]);
    expect(back.groups).toEqual([]);
    expect(back.roomHistory).toEqual({});
    expect(back.assignments).toEqual([]);
    expect(back.gamemodeConfig).toEqual({});
    expect(back.cfg).toEqual({});
    expect(back.settings).toBeUndefined();
    expect(back.started).toBe(false);
    expect(back.curRound).toBe(0);
  });

  it('keeps the roster, the Setup choices and the withdrawals, the removed unit among them', () => {
    expect(back.players).toEqual(state.players);
    expect(back.gameFormat).toBe(state.gameFormat);
    expect(back.scheduleLogic).toBe(state.scheduleLogic);
    expect(back.confirmedCount).toBe(rosterKeys(state.players).length);
    expect(back.withdrawnUnits.map((unit) => unit.name)).toContain(victim);
    expect(rosterKeys(back.players)).not.toContain(victim);
  });

  it('is consistent with itself', () => {
    expectConsistent(back);
  });
});

describe('Clear roster', () => {
  it('also clears the withdrawals, the confirmations and the settings, and the Setup as generated', () => {
    const { state } = playedWithARemoval(FFA_37);
    expect(state.withdrawnUnits.length).toBeGreaterThan(0);
    const cleared = resetRoster(state);
    expect(cleared.withdrawnUnits).toEqual([]);
    expect(cleared.players).toEqual([]);
    expect(cleared.confirmedCount).toBeNull();
    expect(cleared.settings).toBeUndefined();
    expect(cleared.cfg).toEqual({});
  });
});

/** Back to draft, Generate again, start and play to the Final: the removed unit stays out and in ABSENT throughout. */
function playsOnAfterBackToDraft(config: typeof FFA_37 | typeof TEAMS_31) {
  const { state, victim } = playedWithARemoval(config);
  const back = resetTournamentState(state);
  expectConsistent(back);
  const generated = generateTournament(back, createDefaultSetup(config.setup), createTournamentRuntime());
  if (generated.status !== 'generated') throw new Error(generated.message);
  let current: TournamentState = { ...generated.state, started: true };
  const teamSize = scoredTeamSize(current) ?? 0;
  const seen: string[] = [];
  for (let guard = 0; guard < 30; guard += 1) {
    expectConsistent(current);
    expect(
      current.withdrawnUnits.map((unit) => unit.name),
      `round ${current.curRound + 1}`,
    ).toContain(victim);
    expect(rosterKeys(current.players)).not.toContain(victim);
    expect(current.assignments[current.curRound].map((entry) => entry.name)).not.toContain(victim);
    seen.push(current.rounds[current.curRound].isFinal ? 'Final' : `R${current.curRound + 1}`);
    if (current.rounds[current.curRound].isFinal) break;
    current = scoreThenPress(current, teamSize);
  }
  return { seen, current, victim };
}

describe('starting over in the middle of a tournament, at awkward counts', () => {
  it('FFA 37, a qualification table then single elimination: a unit removed in Round 2 stays out through the whole replay', () => {
    const { seen, current } = playsOnAfterBackToDraft(FFA_37);
    expect(seen.at(-1)).toBe('Final');
    expect(current.rounds[current.curRound].isFinal).toBe(true);
  });

  it('2v2 at 31 teams with a group stage: a team removed during the groups stays out through the whole replay', () => {
    const { seen, current } = playsOnAfterBackToDraft(TEAMS_31);
    expect(seen.at(-1)).toBe('Final');
    expect(current.rounds[current.curRound].isFinal).toBe(true);
  });
});
