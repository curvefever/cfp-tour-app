import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { swapTeamMember } from '../member-swaps';
import { reloadRosterBeforeStart } from '../pre-start-edits';
import { parseTypedRoster, rosterBoxTexts } from '../roster-box';
import { rosterKeys } from '../roster';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { TournamentRuntime } from '../runtime';
import type { TournamentState, TournamentTeam } from '../types';
import { removeRosterUnit } from '../unit-removal';
import { swapIndividual, swapTeamResult } from '../unit-swaps';
import { generated, generatedState, testRuntime } from './test-fixtures';

const FFA_QUAL = { poolingPhase: 'qual-table', qualAdv: '16' } as const;

const seated = (state: TournamentState) =>
  (state.assignments[0] ?? []).filter((entry) => entry.room !== null).map((entry) => entry.name);

const names = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`);

/** The lines of a team roster typed in the box: "Team 1, a1, b1". */
const teamLines = (count: number, from = 1) =>
  Array.from({ length: count }, (_, index) => `Team ${from + index}, a${from + index}, b${from + index}`);

/** A 2v2v2v2 tournament of `count` teams loaded the way Setup loads it, then generated. */
function generatedTeams(count: number, runtime: TournamentRuntime = testRuntime()): TournamentState {
  const loaded = parseTypedRoster(
    { roster: teamLines(count).join('\n'), reserves: '', reserveIndividuals: '' },
    2,
    runtime.ids,
  );
  return generatedState(
    generateTournament(
      createDefaultTournamentState({ gameFormat: 'team-2v2v2v2', confirmedCount: count, ...loaded }),
      createDefaultSetup({ gameFormat: 'team-2v2v2v2', poolingPhase: 'qual-table', qualAdv: '16' }),
      runtime,
    ),
  );
}

/** What Setup's Load does with the texts in the boxes. */
function load(
  state: TournamentState,
  texts: { roster: string; reserves?: string; reserveIndividuals?: string },
) {
  const runtime = testRuntime();
  const teamSize = state.gameFormat === 'ffa-individual' ? undefined : 2;
  const typed = parseTypedRoster({ reserves: '', reserveIndividuals: '', ...texts }, teamSize, runtime.ids);
  return reloadRosterBeforeStart(state, state.gameFormat, typed, runtime);
}

describe('Load compares the typed roster with the roster in use: FFA', () => {
  it.each([31, 43])(
    '37 loaded and drawn, then %i typed: units dropped or added, redrawn, kept ones unchanged',
    (count) => {
      const start = generated(37, FFA_QUAL);
      const { state, redrawRefusal, skipped } = load(start, { roster: names('P', count).join('\n') });
      expect(redrawRefusal).toBeUndefined();
      expect(skipped).toEqual([]);
      expect(state.players).toEqual(names('P', count));
      expect(state.confirmedCount).toBe(count);
      expect(seated(state).sort()).toEqual(names('P', count).sort());
      expect(state).not.toBe(start);
    },
  );

  it('typing exactly the roster in use changes nothing: the same state object, no redraw', () => {
    const start = generated(37, FFA_QUAL);
    const result = load(start, rosterBoxTexts(start));
    expect(result.state).toBe(start);
    expect(result.skipped).toEqual([]);
  });

  it('a changed order alone is a change', () => {
    const start = generated(37, FFA_QUAL);
    const reversed = [...(start.players as string[])].reverse().join('\n');
    const { state } = load(start, { roster: reversed });
    expect(state).not.toBe(start);
    expect(state.players).toEqual([...(start.players as string[])].reverse());
  });

  it('pasting the original 37 again skips a unit swapped out and one removed, and keeps the replacement in its place', () => {
    const original = generated(37, FFA_QUAL);
    const swapped = swapIndividual(original, 'P3', 'Zed');
    const removed = removeRosterUnit(swapped, 'P5');
    const { state, skipped } = load(removed, { roster: names('P', 37).join('\n') });
    expect(skipped).toEqual(['P3', 'P5']);
    expect(state.players).toHaveLength(36);
    expect(state.players).not.toContain('P3');
    expect(state.players).not.toContain('P5');
    expect((state.players as string[]).indexOf('Zed')).toBe(2);
    // A registration correction, not a withdrawal: only the two earlier ones are on record.
    expect(state.withdrawnUnits.map((unit) => unit.name)).toEqual(
      removed.withdrawnUnits.map((unit) => unit.name),
    );
  });

  it('a replacement stays once, along a chain of swaps, when the old list is pasted again', () => {
    const first = swapIndividual(generated(37, FFA_QUAL), 'P3', 'Zed');
    const chained = swapIndividual(first, 'Zed', 'Yan');
    const { state, skipped } = load(chained, { roster: names('P', 37).join('\n') });
    expect(skipped).toEqual(['P3']);
    expect((state.players as string[]).filter((name) => name === 'Yan')).toHaveLength(1);
    expect(state.players).toHaveLength(37);
  });

  it('the first load of an empty roster behaves as before: stored with its count', () => {
    const empty = createDefaultTournamentState();
    const { state } = load(empty, { roster: names('P', 9).join('\n'), reserves: 'R1' });
    expect(state.players).toHaveLength(9);
    expect(state.reserves).toEqual(['R1']);
    expect(state.confirmedCount).toBe(9);
  });
});

describe('Load compares the typed roster with the roster in use: 2v2v2v2', () => {
  const teams = (state: TournamentState) => state.players as TournamentTeam[];

  it.each([37, 43])(
    '31 teams drawn, then %i typed: the 31 keep their ids, the new ones get ids no one uses',
    (count) => {
      const start = generatedTeams(31);
      const typed = [...teamLines(count)].join('\n');
      const { state, redrawRefusal } = load(start, { roster: typed });
      expect(redrawRefusal).toBeUndefined();
      const ids = rosterKeys(state.players);
      expect(ids.slice(0, 31)).toEqual(rosterKeys(start.players));
      expect(new Set(ids).size).toBe(count);
      expect(seated(state).sort()).toEqual([...ids].sort());
    },
  );

  it('a new team typed first, whose typed id is the id of a team in use, gets an id of its own', () => {
    const start = generatedTeams(31);
    const { state } = load(start, { roster: ['Newcomers, n1, n2', ...teamLines(31)].join('\n') });
    const ids = rosterKeys(state.players);
    expect(ids.slice(1)).toEqual(rosterKeys(start.players));
    expect(new Set(ids).size).toBe(32);
    expect(rosterKeys(start.players)).not.toContain(ids[0]);
  });

  it('31 teams typed down to 25: the first 25 keep their ids and the others go', () => {
    const start = generatedTeams(31);
    const { state } = load(start, { roster: teamLines(25).join('\n') });
    expect(rosterKeys(state.players)).toEqual(rosterKeys(start.players).slice(0, 25));
    expect(seated(state)).toHaveLength(25);
  });

  it('23 teams with a pre-start member swap mirrored into the box, then loaded again: no change', () => {
    const start = generatedTeams(23);
    const swapped = swapTeamMember(start, rosterKeys(start.players)[4] ?? '', 1, { name: 'Walk-up' });
    expect(swapped).not.toBe(start);
    const result = load(swapped, rosterBoxTexts(swapped));
    expect(result.state).toBe(swapped);
    expect(rosterBoxTexts(swapped).roster).toContain('Walk-up');
  });

  it('a team typed with a corrected member keeps its id and takes the typed members', () => {
    const start = generatedTeams(23);
    const lines = teamLines(23);
    lines[2] = 'Team 3, a3, fixed';
    const { state } = load(start, { roster: lines.join('\n') });
    const [before, after] = [teams(start)[2], teams(state)[2]];
    expect(after?.teamId).toBe(before?.teamId);
    expect(after?.members.map((member) => member?.name)).toEqual(['a3', 'fixed']);
    expect(state.players.slice(0, 2)).toEqual(start.players.slice(0, 2));
  });

  it('a team swapped out earlier is skipped when its line is typed again, and its replacement stays in its place', () => {
    const start = generatedTeams(23);
    const outgoing = teams(start)[6];
    const replacement = {
      teamId: 'walkup',
      teamName: 'Walk-up team',
      members: [{ name: 'w1' }, { name: 'w2' }],
    };
    const result = swapTeamResult(start, outgoing?.teamId ?? '', replacement);
    if (result.status !== 'done') throw new Error(`swap refused: ${result.status}`);
    const { state, skipped } = load(result.state, { roster: teamLines(23).join('\n') });
    expect(skipped).toEqual([outgoing?.teamName]);
    expect(teams(state).map((team) => team.teamName)).not.toContain(outgoing?.teamName);
    expect(teams(state)[6]).toBe(teams(result.state).find((team) => team.teamId === 'walkup'));
    expect(teams(state)).toHaveLength(23);
  });

  it('individual reserves are taken as typed, with their user ids', () => {
    const start = generatedTeams(23);
    const { state } = load(start, {
      roster: teamLines(23).join('\n'),
      reserveIndividuals: 'Zoe (u-1)\nYan',
    });
    expect(state.reserveIndividuals).toEqual([{ name: 'Zoe', userId: 'u-1' }, { name: 'Yan' }]);
    expect(state.rounds.length).toBeGreaterThan(0);
  });
});
