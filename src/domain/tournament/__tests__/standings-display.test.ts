import { describe, expect, it } from 'vitest';
import {
  cutTieMarks,
  describeStandings,
  hasStandingsPhase,
  standingsKind,
  standingFor,
  type StandingsDisplay,
  type StandingsDisplayTable,
  tableRoundIndexes,
} from '../standings-display';
import { resolveTournamentTie } from '../score-edits';
import { createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { twoExitTies } from './group-exit-tie-fixtures';
import { buildState, scoreCurrentRound } from './play-through';
import { QUAL_GRAPH, buildQualWaterfall, playToQualificationExit, tiedQualExit } from './qual-waterfall';

const POINTS = '10,8,6,5,4,3,2,1';
const H2H = { gameFormat: 'individual-1v1' as const, oddCountStrategy: 'bye' as const };

function started(state: TournamentState): TournamentState {
  return { ...state, started: true };
}

function scenarioA(): TournamentState {
  return started(
    buildState({
      label: 'A',
      count: 43,
      teams: false,
      setup: { gameFormat: 'ffa-individual', poolingPhase: 'qual-table', qualAdv: '24' },
    }) as TournamentState,
  );
}

function scenarioB(): TournamentState {
  return started(
    buildState({
      label: 'B',
      count: 53,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        poolingPhase: 'qual-table',
        qualAdv: '31',
        scoring: 'positional-points',
        positionalPointsTable: POINTS,
        nonCountingRounds: '1',
        qualRoundsOverride: '3',
      },
    }) as TournamentState,
  );
}

function scenarioC(): TournamentState {
  return started(
    buildState({
      label: 'C',
      count: 37,
      teams: false,
      setup: {
        ...H2H,
        poolingPhase: 'swiss',
        qualAdv: '16',
        scoring: 'positional-points',
        positionalPointsTable: '3,1',
        swissRoundsOverride: '5',
      },
    }) as TournamentState,
  );
}

function scenarioD(): TournamentState {
  return started(
    buildState({
      label: 'D',
      count: 31,
      teams: false,
      setup: { ...H2H, poolingPhase: 'group-stage', groupSize: '4', qualifiersPerGroup: '2', qualAdv: '4' },
    }) as TournamentState,
  );
}

function scoreAndAdvance(state: TournamentState): TournamentState {
  const result = advanceTournamentRound(scoreCurrentRound(state, 0));
  if (result.status === 'blocked' || result.status === 'noop') throw new Error(JSON.stringify(result));
  return result.state;
}

/** Scores every room of the current round except the last score of one room. */
function scoreAllButOne(state: TournamentState): { state: TournamentState; lastKey: string } {
  const full = scoreCurrentRound(state, 0);
  const room1 = (state.assignments[state.curRound] ?? []).filter((entry) => entry.room === 1);
  const lastKey = `r${state.curRound}-rm1-p${room1.length - 1}`;
  const { [lastKey]: lastScore, ...rest } = full.scores;
  return { state: { ...full, scores: rest }, lastKey: `${lastKey}=${lastScore}` };
}

function restore(state: TournamentState, packed: string): TournamentState {
  const [key, value] = packed.split('=');
  return { ...state, scores: { ...state.scores, [key]: Number(value) } };
}

describe('current-round rooms count only once fully scored', () => {
  it('excludes a partly scored room of the current round and includes it once its last score lands', () => {
    const { state, lastKey } = scoreAllButOne(scenarioA());
    const room1 = (state.assignments[0] ?? []).filter((entry) => entry.room === 1).map((e) => e.name);
    const before = describeStandings(state)?.tables[0].entries ?? [];
    expect(before.filter((entry) => entry.played === 0).map((entry) => entry.name)).toEqual(
      expect.arrayContaining(room1),
    );
    const after = describeStandings(restore(state, lastKey))?.tables[0].entries ?? [];
    expect(after.filter((entry) => room1.includes(entry.name)).every((entry) => entry.played === 1)).toBe(
      true,
    );
  });

  it('still counts a partly scored room of a past round', () => {
    const { state } = scoreAllButOne(scenarioA());
    const advanced = { ...state, curRound: 1 };
    const room1 = (state.assignments[0] ?? []).filter((entry) => entry.room === 1).map((e) => e.name);
    const entries = describeStandings(advanced)?.tables[0].entries ?? [];
    const played = entries.filter((entry) => room1.includes(entry.name) && entry.played === 1);
    expect(played.length).toBe(room1.length - 1);
  });
});

describe('rounds done and phase', () => {
  it('skips non-counting rounds (scenario B: 0 of 2, then 1 of 2)', () => {
    let state = scenarioB();
    expect(describeStandings(state)).toMatchObject({
      roundsDone: 0,
      roundsTotal: 2,
      firstCountedRoundNum: 2,
    });
    state = scoreAndAdvance(state);
    expect(describeStandings(state)).toMatchObject({ roundsDone: 0, roundsTotal: 2, phase: 'upcoming' });
    const { state: partly, lastKey } = scoreAllButOne(state);
    expect(describeStandings(partly)?.roundsDone).toBe(0);
    expect(describeStandings(restore(partly, lastKey))).toMatchObject({ roundsDone: 1 });
  });

  it('goes upcoming, live, final across scenario A', () => {
    let state = scenarioA();
    expect(describeStandings(state)?.phase).toBe('upcoming');
    state = scoreCurrentRound(state, 0);
    expect(describeStandings(state)?.phase).toBe('live');
    state = scoreAndAdvance(state);
    state = scoreAndAdvance(scoreAndAdvance(state));
    expect(state.rounds[state.curRound].isQual).toBe(false);
    expect(describeStandings(state)?.phase).toBe('final');
  });

  it('puts the column after the last pooling round in A, C and D', () => {
    for (const [state, expected] of [
      [scenarioA(), 2],
      [scenarioC(), 4],
    ] as const) {
      expect(describeStandings(state)?.lastStandingsRoundIndex).toBe(expected);
    }
    const d = scenarioD();
    const lastGroup = d.rounds.map((round) => Boolean(round.isGroupStage)).lastIndexOf(true);
    expect(describeStandings(d)?.lastStandingsRoundIndex).toBe(lastGroup);
  });
});

describe('group stage (scenario D)', () => {
  it('leaves a partly scored current-round room out of its group table until its last score lands', () => {
    const { state, lastKey } = scoreAllButOne(scenarioD());
    const group = state.rounds[0].roomGroups?.[0] as string;
    const room1 = (state.assignments[0] ?? []).filter((entry) => entry.room === 1).map((e) => e.name);
    const table = (display: ReturnType<typeof describeStandings>) =>
      display?.tables.find((entry) => entry.groupLabel === group)?.entries ?? [];
    expect(table(describeStandings(state)).filter((e) => room1.includes(e.name) && e.played > 0)).toEqual([]);
    const after = table(describeStandings(restore(state, lastKey)));
    expect(after.filter((e) => room1.includes(e.name)).every((e) => e.played === 1)).toBe(true);
  });

  describe('cut-off tie', () => {
    function tiedGroup() {
      const base = buildState({
        label: 'D tie',
        count: 31,
        teams: false,
        setup: {
          ...H2H,
          poolingPhase: 'group-stage',
          groupSize: '4',
          qualifiersPerGroup: '1',
          qualAdv: '4',
          scoring: 'positional-points',
          positionalPointsTable: '3,1',
        },
      }) as TournamentState;
      const scores: Record<string, number> = {};
      for (const entry of base.assignments[0] ?? []) {
        if (entry.room === null) continue;
        const position = (base.assignments[0] ?? [])
          .filter((other) => other.room === entry.room)
          .findIndex((other) => other.name === entry.name);
        scores[`r0-rm${entry.room}-p${position}`] = position === 0 ? 300 : 100;
      }
      const state = { ...base, started: true, scores };
      const group = state.rounds[0].roomGroups?.[0] as string;
      return { state, group };
    }

    function groupEntries(state: TournamentState, group: string) {
      return describeStandings(state)?.tables.find((table) => table.groupLabel === group)?.entries ?? [];
    }

    it('shares a rank while unresolved', () => {
      const { state, group } = tiedGroup();
      const top = groupEntries(state, group).filter((entry) => entry.totalFP === 3);
      expect(top.length).toBeGreaterThan(1);
      expect(top.map((entry) => entry.rank)).toEqual(top.map(() => 1));
    });

    it('gets distinct ranks in the picked order once resolved', () => {
      const { state, group } = tiedGroup();
      const [first, second] = groupEntries(state, group).filter((entry) => entry.totalFP === 3);
      const resolved = { ...state, tieResolutions: { [`group-cutoff-${group}`]: [second.name, first.name] } };
      const entries = groupEntries(resolved, group);
      expect(entries.slice(0, 2).map((entry) => [entry.name, entry.rank])).toEqual([
        [second.name, 1],
        [first.name, 2],
      ]);
    });
  });
});

describe('cut', () => {
  it('is qualAdv, or null when qualAdv is at least the entrants', () => {
    expect(describeStandings(scenarioA())?.tables[0].cut).toBe(24);
    const everyone = buildState({
      label: 'all',
      count: 16,
      teams: false,
      setup: { gameFormat: 'ffa-individual', poolingPhase: 'qual-table', qualAdv: '16' },
    }) as TournamentState;
    expect(
      describeStandings({ ...everyone, started: true, cfg: { ...everyone.cfg, qualAdv: 16 } })?.tables[0].cut,
    ).toBeNull();
  });

  it('uses qualifiersPerGroup per group (scenario D)', () => {
    const display = describeStandings(scenarioD());
    expect(display?.perGroup).toBe(true);
    expect(display?.tables.length).toBeGreaterThan(1);
    expect(display?.tables.every((table) => table.cut === 2)).toBe(true);
    expect(display?.tables.map((table) => table.groupLabel)).toEqual(
      scenarioD().groups.map((group) => group.label),
    );
  });
});

describe('a cut-off tie', () => {
  function tiedAtCut() {
    const state = createDefaultTournamentState({
      gameFormat: 'ffa-individual',
      started: true,
      players: ['A', 'B', 'C', 'D'],
      cfg: { poolingPhase: 'qual-table', qualAdv: 1 },
      gamemodeConfig: { scoring: 'positional-points', positionalPointsTable: [10, 8] },
      rounds: [
        {
          roundNum: 1,
          players: 4,
          rooms: [2, 2],
          byeCount: 0,
          isQual: true,
          isNoElim: true,
          isSemis: false,
          isFinal: false,
          advPerRoom: null,
          advTotal: 4,
          luckyCount: 0,
        },
        {
          roundNum: 2,
          players: 1,
          rooms: [2],
          byeCount: 0,
          isQual: false,
          isNoElim: false,
          isSemis: false,
          isFinal: false,
          advPerRoom: null,
          advTotal: 1,
          luckyCount: 0,
        },
      ],
      assignments: [
        [
          { name: 'A', room: 1, isLucky: false },
          { name: 'B', room: 1, isLucky: false },
          { name: 'C', room: 2, isLucky: false },
          { name: 'D', room: 2, isLucky: false },
        ],
      ],
      scores: { 'r0-rm1-p0': 300, 'r0-rm1-p1': 100, 'r0-rm2-p0': 300, 'r0-rm2-p1': 100 },
    });
    return state;
  }

  it('shares a rank while unresolved', () => {
    const entries = describeStandings(tiedAtCut())?.tables[0].entries ?? [];
    expect(entries.slice(0, 2).map((entry) => entry.rank)).toEqual([1, 1]);
  });

  it('marks a resolved cut tie as placed for both units, also once play has moved past pooling', () => {
    const resolved = { ...tiedAtCut(), tieResolutions: { 'qual-cutoff': ['C'] } };
    for (const state of [resolved, { ...resolved, curRound: 1 }]) {
      const display = describeStandings(state) as StandingsDisplay;
      expect(cutTieMarks(state, display)['qual-cutoff']).toEqual({ placed: ['C', 'A'], pending: [] });
    }
  });

  it('marks every member of a three-way cut tie as pending, none as placed, after one pick', () => {
    const base = tiedAtCut();
    const state = {
      ...base,
      players: ['A', 'B', 'C', 'D', 'E', 'F'],
      cfg: { ...base.cfg, qualAdv: 2 },
      rounds: [{ ...base.rounds[0], rooms: [2, 2, 2], players: 6 }, base.rounds[1]],
      assignments: [
        ['A', 'B', 'C', 'D', 'E', 'F'].map((name, index) => ({
          name,
          room: Math.floor(index / 2) + 1,
          isLucky: false,
        })),
      ],
      scores: {
        'r0-rm1-p0': 300,
        'r0-rm1-p1': 100,
        'r0-rm2-p0': 300,
        'r0-rm2-p1': 100,
        'r0-rm3-p0': 300,
        'r0-rm3-p1': 100,
      },
      tieResolutions: { 'qual-cutoff': ['C'] },
    };
    const display = describeStandings(state) as StandingsDisplay;
    const marks = cutTieMarks(state, display)['qual-cutoff'];
    expect(marks.placed).toEqual([]);
    expect([...marks.pending].sort()).toEqual(['A', 'C', 'E']);
  });

  it('marks an unresolved cut tie as pending for both units and none as placed', () => {
    const state = tiedAtCut();
    const display = describeStandings(state) as StandingsDisplay;
    expect(cutTieMarks(state, display)['qual-cutoff']).toEqual({ placed: [], pending: ['A', 'C'] });
  });

  it('gets distinct ranks in the resolved order', () => {
    const state = { ...tiedAtCut(), tieResolutions: { 'qual-cutoff': ['C', 'A'] } };
    const entries = describeStandings(state)?.tables[0].entries ?? [];
    expect(entries.slice(0, 2).map((entry) => [entry.name, entry.rank])).toEqual([
      ['C', 1],
      ['A', 2],
    ]);
  });
});

describe('describeStandings availability', () => {
  it('is null without a pooling phase', () => {
    const none = buildState({
      label: 'se',
      count: 16,
      teams: false,
      setup: { ...H2H, poolingPhase: 'none', scheduleLogic: 'single-elimination' },
    }) as TournamentState;
    expect(hasStandingsPhase({ ...none, started: true })).toBe(false);
    expect(describeStandings({ ...none, started: true })).toBeNull();
    const kings = buildState({
      label: 'kv',
      count: 24,
      teams: false,
      setup: { gameFormat: 'ffa-individual', poolingPhase: 'none', scheduleLogic: 'kings-valley' },
    });
    expect(kings).not.toBeNull();
    expect(describeStandings({ ...(kings as TournamentState), started: true })).toBeNull();
  });

  it('names the kind of standings after the pooling phase, at awkward counts', () => {
    const kindOf = (count: number, setup: Parameters<typeof buildState>[0]['setup']) => {
      const state = buildState({ label: 'kind', count, teams: false, setup }) as TournamentState;
      return { kind: standingsKind(state), display: describeStandings(state)?.kind ?? null };
    };
    const ffa = { gameFormat: 'ffa-individual', scheduleLogic: 'single-elimination' } as const;
    expect(kindOf(37, { ...ffa, poolingPhase: 'qual-table', qualAdv: '16' })).toEqual({
      kind: 'qualification',
      display: 'qualification',
    });
    expect(kindOf(43, { ...H2H, poolingPhase: 'swiss', scheduleLogic: 'single-elimination' })).toEqual({
      kind: 'swiss',
      display: 'swiss',
    });
    expect(kindOf(31, { ...H2H, poolingPhase: 'group-stage', scheduleLogic: 'single-elimination' })).toEqual({
      kind: 'groups',
      display: 'groups',
    });
    expect(kindOf(53, { ...ffa, poolingPhase: 'none' })).toEqual({ kind: null, display: null });
  });

  it('exists from schedule generation: before start every entry is unranked and the phase is upcoming', () => {
    const generated = { ...scenarioA(), started: false };
    expect(hasStandingsPhase(generated)).toBe(true);
    const display = describeStandings(generated);
    expect(display?.phase).toBe('upcoming');
    expect(display?.roundsDone).toBe(0);
    expect(display?.tables[0].entries).toHaveLength(43);
    expect(display?.tables[0].entries.every((entry) => entry.rank === null && entry.totalFP === null)).toBe(
      true,
    );
  });

  it('before start a bye earns no points and a group-stage schedule has upcoming tables too', () => {
    const swiss = buildState({
      label: 'swiss',
      count: 37,
      teams: false,
      setup: { ...H2H, poolingPhase: 'swiss', qualAdv: '16' },
    }) as TournamentState;
    const swissDisplay = describeStandings({ ...swiss, started: false });
    expect(swissDisplay?.phase).toBe('upcoming');
    expect(swissDisplay?.tables[0].entries.every((entry) => entry.totalFP === null)).toBe(true);
    const groups = buildState({
      label: 'groups',
      count: 31,
      teams: false,
      setup: { ...H2H, poolingPhase: 'group-stage', groupSize: '4', qualifiersPerGroup: '2', qualAdv: '8' },
    }) as TournamentState;
    const groupDisplay = describeStandings({ ...groups, started: false });
    expect(groupDisplay?.phase).toBe('upcoming');
    expect(groupDisplay?.tables.length).toBeGreaterThan(1);
    expect(groupDisplay?.tables.every((table) => table.entries.every((entry) => entry.rank === null))).toBe(
      true,
    );
  });
});

describe('standingFor', () => {
  it('reports rank, group and the side of the cut (scenario C: 16th and 17th)', () => {
    let state = scenarioC();
    for (let index = 0; index < 5; index += 1) state = scoreAndAdvance(state);
    const display = describeStandings(state);
    const entries = display?.tables[0].entries ?? [];
    const sixteenth = standingFor(display!, entries[15].name);
    const seventeenth = standingFor(display!, entries[16].name);
    expect(sixteenth?.insideCut).toBe(true);
    expect(seventeenth?.insideCut).toBe(false);
    expect(sixteenth?.groupLabel).toBeUndefined();
  });

  it('reports the group label in group stage and null for an unknown name', () => {
    let state = scenarioD();
    state = scoreCurrentRound(state, 0);
    const display = describeStandings(state)!;
    const first = display.tables[0].entries[0];
    expect(standingFor(display, first.name)?.groupLabel).toBe(display.tables[0].groupLabel);
    expect(standingFor(display, 'nobody')).toBeNull();
  });
});

describe('tableRoundIndexes', () => {
  it('lists the counted rounds of a qualification table, leaving out a non-counting round', () => {
    const state = scenarioA();
    const counted = state.rounds.flatMap((round, index) => (round.isQual ? [index] : []));
    const table = describeStandings(state)?.tables[0];
    expect(tableRoundIndexes(state, table as NonNullable<typeof table>)).toEqual(counted);
    const withSkipped = {
      ...state,
      rounds: state.rounds.map((round, index) =>
        index === 0 ? { ...round, excludeFromStandings: true } : round,
      ),
    };
    const skippedTable = describeStandings(withSkipped)?.tables[0];
    expect(tableRoundIndexes(withSkipped, skippedTable as NonNullable<typeof skippedTable>)).toEqual(
      counted.slice(1),
    );
  });

  it("shows a group's own rounds only: a group whose round robin ran out has fewer", () => {
    const state = {
      ...scenarioA(),
      groups: [
        { label: 'A', members: ['A1', 'A2', 'A3'] },
        { label: 'B', members: ['B1', 'B2'] },
      ],
      rounds: [
        {
          ...scenarioA().rounds[0],
          isQual: false,
          isGroupStage: true,
          matches: [
            { group: 'A', pair: ['A1', 'A2'] as [string, string] },
            { group: 'B', pair: ['B1', 'B2'] as [string, string] },
          ],
        },
        {
          ...scenarioA().rounds[0],
          isQual: false,
          isGroupStage: true,
          matches: [{ group: 'A', pair: ['A1', 'A3'] as [string, string] }],
        },
      ],
    } as TournamentState;
    const table = (groupLabel: string): StandingsDisplayTable => ({
      key: `group-cutoff-${groupLabel}`,
      label: groupLabel,
      groupLabel,
      entries: [],
      cut: null,
    });
    expect(tableRoundIndexes(state, table('A'))).toEqual([0, 1]);
    expect(tableRoundIndexes(state, table('B'))).toEqual([0]);
  });
});

describe('a qualification table feeding a waterfall graph (Qual source)', () => {
  const GAP_QUAL = 'Qual: 1-16->R1, 17-19->eliminated, 20-27->R1C';

  it('splits the table into bands by destination, with the last routed rank as the cut', () => {
    const exit = playToQualificationExit(buildQualWaterfall(37));
    const table = describeStandings(exit)?.tables[0];
    expect(table?.bands).toEqual([
      { start: 0, destination: 'R1' },
      { start: 16, destination: 'R1C', group: 1 },
      { start: 24, destination: 'out' },
    ]);
    expect(table?.cut).toBe(24);
  });

  it.each([31, 53])('shows every unrouted standing as out at %i registered', (registered) => {
    const table = describeStandings(playToQualificationExit(buildQualWaterfall(registered)))?.tables[0];
    expect(table?.bands?.at(-1)).toEqual({ start: 24, destination: 'out' });
    expect(table?.entries).toHaveLength(registered);
  });

  it('marks a gap inside the routing as its own run', () => {
    const graph = QUAL_GRAPH.replace('Qual: 1-16->R1, 17-24->R1C', GAP_QUAL);
    const table = describeStandings(playToQualificationExit(buildQualWaterfall(31, graph)))?.tables[0];
    expect(table?.bands).toEqual([
      { start: 0, destination: 'R1' },
      { start: 16, destination: 'out' },
      { start: 19, destination: 'R1C', group: 1 },
      { start: 27, destination: 'out' },
    ]);
  });

  it('keeps the single cut line for a table without standings routing', () => {
    const exit = playToQualificationExit(buildQualWaterfall(37));
    const plain = {
      ...exit,
      rounds: exit.rounds.map(({ standingsRoutes: _routes, ...round }) => round),
    };
    const table = describeStandings(plain)?.tables[0];
    expect(table?.bands).toBeUndefined();
    expect(table?.cut).toBe(24);
  });

  it('marks the members of every unresolved band tie as pending, and places a resolved cluster', () => {
    const exit = tiedQualExit();
    const display = describeStandings(exit) as StandingsDisplay;
    expect(cutTieMarks(exit, display)['qual-cutoff'].pending).toHaveLength(8);

    // Resolve the 13-16 cluster (3 picks fully order 4 units).
    let state = exit;
    const bandMembers = display.tables[0].entries.slice(12, 16).map((entry) => entry.name);
    for (const name of bandMembers.slice(0, 3)) state = resolveTournamentTie(state, 'qual-band-13', name);
    const after = describeStandings(state) as StandingsDisplay;
    const marks = cutTieMarks(state, after)['qual-cutoff'];
    expect([...marks.placed].sort()).toEqual([...bandMembers].sort());
    // Only the 21-24 cluster is still waiting for a pick.
    expect(marks.pending).toHaveLength(4);
    // The four picked units now hold four different ranks (13-16), not one shared rank.
    const ranks = after.tables[0].entries.slice(12, 16).map((entry) => entry.rank);
    expect(new Set(ranks).size).toBe(4);
  });
});

describe('cutTieMarks: the group exit ties between groups, one card per level (C2)', () => {
  /** Each group's marks, by group label. */
  const marksOf = (state: TournamentState) => {
    const display = describeStandings(state);
    if (!display) throw new Error('no standings');
    const marks = cutTieMarks(state, display);
    return Object.fromEntries(display.tables.map((table) => [table.groupLabel, marks[table.key]]));
  };

  it('both ties pending: every level unit of either tie is pending', () => {
    const marks = marksOf(twoExitTies());
    expect([...marks.A.pending].sort()).toEqual(['a4', 'b4', 'c4', 'd4', 'e2', 'f2']);
    expect(marks.E.placed).toEqual([]);
  });

  it('one tie decided: its units are placed, the other tie stays pending', () => {
    let state = twoExitTies();
    state = resolveTournamentTie(state, 'group-exit-cutoff-2', 'f2');
    const marks = marksOf(state);
    // Like the one merged tie before, a pending exit tie's names are listed on every group's table.
    expect(marks.E.placed).toEqual(['e2']);
    expect(marks.F.placed).toEqual(['f2']);
    expect(marks.E.pending).toEqual(['a4', 'b4', 'c4', 'd4']);
    expect(marks.A).toEqual({ placed: [], pending: ['a4', 'b4', 'c4', 'd4'] });
  });
});
