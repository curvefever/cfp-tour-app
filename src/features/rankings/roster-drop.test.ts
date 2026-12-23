import { describe, expect, it } from 'vitest';
import { withoutDrawnSchedule } from '../../domain/tournament/tournament-resets';
import { swapWindowOpen } from '../../domain/tournament/unit-swaps';
import { buildState, scoreThenPress } from '../../domain/tournament/__tests__/play-through';
import { fixedIdSource, generated } from '../../domain/tournament/__tests__/test-fixtures';
import type { TournamentState, TournamentTeam } from '../../domain/tournament/types';
import { dropAction, type DragSource, type DropTarget } from './roster-drop';

const ids = fixedIdSource();

const reserveTeam: TournamentTeam = {
  teamId: 'rt1',
  teamName: 'Reserve 1',
  members: [{ name: 'r1a' }, { name: 'r1b' }],
};

/** An FFA of 37 with two reserves, before the start. */
const ffa = (): TournamentState => ({
  ...generated(37, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
  reserves: ['Res1', 'Res2'],
});

/** A 2v2 of 23 teams with a reserve team, three individual reserves and a vacant slot in Team 2, before the start. */
const teams = (): TournamentState => {
  const base = generated(23, {
    gameFormat: 'team-2v2',
    scheduleLogic: 'single-elimination',
    poolingPhase: 'none',
  });
  const players = (base.players as TournamentTeam[]).map((team, index) =>
    index === 1 ? { ...team, members: [team.members[0] ?? null, null] } : team,
  );
  return {
    ...base,
    players,
    reserves: [reserveTeam],
    reserveIndividuals: [{ name: 'Zoe' }, { name: 'Yan' }, { name: 'Xia' }],
  };
};

const teamAt = (state: TournamentState, index: number) => (state.players as TournamentTeam[])[index];
const kinds = (action: ReturnType<typeof dropAction>) => (action ? action.hint : null);

describe('dropAction: the pairs that go together', () => {
  it('a waiting reserve player on a player', () => {
    const state = ffa();
    const action = dropAction(
      state,
      { kind: 'reserve-player', name: 'Res1' },
      { kind: 'player', name: 'P3' },
      ids,
    );
    expect(action?.hint).toBe("Res1 takes P3's place");
    const result = action?.attempt();
    expect(result && 'update' in result ? result.update(state).players : null).toContain('Res1');
  });

  it('a reserve team on a team', () => {
    const state = teams();
    const target = teamAt(state, 4);
    const action = dropAction(
      state,
      { kind: 'reserve-team', teamId: 'rt1' },
      { kind: 'team', teamId: target?.teamId ?? '' },
      ids,
    );
    expect(action?.hint).toBe(`Reserve 1 takes ${target?.teamName}'s place`);
    const result = action?.attempt();
    const next = result && 'update' in result ? result.update(state) : state;
    expect((next.players as TournamentTeam[]).map((team) => team.teamId)).toContain('rt1');
  });

  it('an individual reserve on a member, and on a vacant slot', () => {
    const state = teams();
    const team = teamAt(state, 3);
    const member = dropAction(
      state,
      { kind: 'reserve-individual', index: 1 },
      { kind: 'member', teamId: team?.teamId ?? '', memberIndex: 0 },
      ids,
    );
    expect(member?.hint).toBe(`Yan takes ${team?.members[0]?.name}'s place`);
    const vacant = dropAction(
      state,
      { kind: 'reserve-individual', index: 0 },
      { kind: 'vacant', teamId: teamAt(state, 1)?.teamId ?? '', memberIndex: 1 },
      ids,
    );
    expect(vacant?.hint).toBe('Zoe fills the empty slot');
    const result = vacant?.attempt();
    const next = result && 'update' in result ? result.update(state) : state;
    expect(teamAt(next, 1)?.members[1]?.name).toBe('Zoe');
    expect(next.reserveIndividuals.map((reserve) => reserve.name)).toEqual(['Yan', 'Xia']);
  });
});

describe('dropAction: every other pair returns null', () => {
  const sources = (): Array<[string, DragSource]> => [
    ['reserve player', { kind: 'reserve-player', name: 'Res1' }],
    ['reserve team', { kind: 'reserve-team', teamId: 'rt1' }],
    ['individual reserve', { kind: 'reserve-individual', index: 0 }],
  ];
  const targets = (state: TournamentState): Array<[string, DropTarget]> => {
    const team = teamAt(state, 3)?.teamId ?? '';
    return [
      ['player', { kind: 'player', name: 'P3' }],
      ['team', { kind: 'team', teamId: team }],
      ['member', { kind: 'member', teamId: team, memberIndex: 0 }],
      ['vacant', { kind: 'vacant', teamId: teamAt(state, 1)?.teamId ?? '', memberIndex: 1 }],
    ];
  };
  const valid = new Set([
    'reserve player>player',
    'reserve team>team',
    'individual reserve>member',
    'individual reserve>vacant',
  ]);

  it('in a team format, only the reserve team and the individual reserve have a place to go', () => {
    const state = teams();
    for (const [sourceName, source] of sources()) {
      for (const [targetName, target] of targets(state)) {
        const wanted = valid.has(`${sourceName}>${targetName}`);
        const action = dropAction(state, source, target, ids);
        // A reserve player is not on this state's bench, and a player target is not in it: those never match.
        if (sourceName === 'reserve player' || targetName === 'player') expect(action).toBeNull();
        else expect(kinds(action) !== null).toBe(wanted);
      }
    }
  });

  it('a member target needs a member, a vacant target a vacant slot', () => {
    const state = teams();
    const vacantTeam = teamAt(state, 1)?.teamId ?? '';
    const individual: DragSource = { kind: 'reserve-individual', index: 0 };
    expect(
      dropAction(state, individual, { kind: 'member', teamId: vacantTeam, memberIndex: 1 }, ids),
    ).toBeNull();
    expect(
      dropAction(state, individual, { kind: 'vacant', teamId: vacantTeam, memberIndex: 0 }, ids),
    ).toBeNull();
  });

  it('a reserve or unit that is no longer there gives nothing', () => {
    const state = ffa();
    expect(
      dropAction(state, { kind: 'reserve-player', name: 'Gone' }, { kind: 'player', name: 'P3' }, ids),
    ).toBeNull();
    expect(
      dropAction(state, { kind: 'reserve-player', name: 'Res1' }, { kind: 'player', name: 'Gone' }, ids),
    ).toBeNull();
    const team = teams();
    expect(
      dropAction(
        team,
        { kind: 'reserve-individual', index: 9 },
        { kind: 'member', teamId: 'x', memberIndex: 0 },
        ids,
      ),
    ).toBeNull();
  });
});

describe('dropAction: the swap window', () => {
  /** A 13-team 4v4 group stage played into its bracket: eliminations have started. */
  function closedTeams(): TournamentState {
    const built = buildState({
      label: 'closed',
      count: 13,
      teams: true,
      setup: {
        gameFormat: 'team-4v4',
        poolingPhase: 'group-stage',
        groupSize: '4',
        qualifiersPerGroup: '2',
        oddCountStrategy: 'bye',
        scheduleLogic: 'single-elimination',
      },
    });
    if (!built) throw new Error('generation failed');
    let state = built;
    while (state.rounds[state.curRound].isGroupStage) state = scoreThenPress(state, 4);
    state = scoreThenPress(state, 4);
    return { ...state, reserves: [reserveTeam], reserveIndividuals: [{ name: 'Zoe' }] };
  }

  it('closes the player and team swaps once eliminations started, and leaves the member swaps open', () => {
    const state = closedTeams();
    expect(swapWindowOpen(state)).toBe(false);
    const team = teamAt(state, 0);
    expect(
      dropAction(
        state,
        { kind: 'reserve-team', teamId: 'rt1' },
        { kind: 'team', teamId: team?.teamId ?? '' },
        ids,
      ),
    ).toBeNull();
    const member = dropAction(
      state,
      { kind: 'reserve-individual', index: 0 },
      { kind: 'member', teamId: team?.teamId ?? '', memberIndex: 0 },
      ids,
    );
    expect(member).not.toBeNull();
  });

  it('closes the player swap once eliminations started', () => {
    let state: TournamentState = {
      ...generated(24, { scheduleLogic: 'single-elimination', poolingPhase: 'none' }),
      started: true,
    };
    for (let round = 0; round < 6 && swapWindowOpen(state); round += 1) state = scoreThenPress(state, 0);
    state = { ...state, reserves: ['Res1'] };
    expect(swapWindowOpen(state)).toBe(false);
    const player = (state.players as string[])[0] ?? '';
    expect(
      dropAction(state, { kind: 'reserve-player', name: 'Res1' }, { kind: 'player', name: player }, ids),
    ).toBeNull();
  });
});

describe('dropAction: names that differ only in capitals', () => {
  const onFirstMember = (state: TournamentState, source: DragSource) => {
    const teamId = teamAt(state, 0)?.teamId ?? '';
    const attempt = dropAction(state, source, { kind: 'member', teamId, memberIndex: 0 }, ids)?.attempt();
    if (!attempt || !('update' in attempt)) throw new Error('refused');
    return attempt.update(state);
  };

  it('brings in the individual reserve that was dropped', () => {
    const state = { ...teams(), reserveIndividuals: [{ name: 'Ann' }, { name: 'ann' }] };
    const swapped = onFirstMember(state, { kind: 'reserve-individual', index: 1 });
    expect(teamAt(swapped, 0)?.members[0]?.name).toBe('ann');
    expect(swapped.reserveIndividuals[0]).toEqual({ name: 'Ann' });
  });

  it('brings in the reserve team that was dropped', () => {
    const other = { teamId: 'rt2', teamName: 'reserve 1', members: [{ name: 's1' }, { name: 's2' }] };
    const state = { ...teams(), reserves: [reserveTeam, other] };
    const target = teamAt(state, 4)?.teamId ?? '';
    const attempt = dropAction(
      state,
      { kind: 'reserve-team', teamId: 'rt2' },
      { kind: 'team', teamId: target },
      ids,
    )?.attempt();
    const players = attempt && 'update' in attempt ? attempt.update(state).players : [];
    expect((players as TournamentTeam[])[4]?.teamId).toBe('rt2');
  });
});

describe('dropAction: a refusal is known only at the drop', () => {
  it('a member swap refused by the engine says why through attempt()', () => {
    const state = { ...teams(), reserveIndividuals: [{ name: 'Zoe' }] };
    const team = teamAt(state, 3);
    const action = dropAction(
      state,
      { kind: 'reserve-individual', index: 0 },
      { kind: 'member', teamId: team?.teamId ?? '', memberIndex: 0 },
      ids,
    );
    // The reserve took a name another player has meanwhile: the drop is offered, the attempt refuses.
    const taken = { ...state, players: [...state.players] as TournamentTeam[] };
    taken.players[0] = { ...taken.players[0], members: [{ name: 'Zoe' }, { name: 'q' }] };
    const refused = dropAction(
      taken,
      { kind: 'reserve-individual', index: 0 },
      { kind: 'member', teamId: team?.teamId ?? '', memberIndex: 0 },
      ids,
    )?.attempt();
    expect(action).not.toBeNull();
    expect(refused && 'refusal' in refused ? refused.refusal : null).toContain('already registered');
  });
});

describe('dropAction: before Generate there is no schedule, and a reserve still takes a place', () => {
  it('a waiting reserve player on a player', () => {
    const state = withoutDrawnSchedule(ffa());
    expect(state.rounds).toEqual([]);
    const action = dropAction(
      state,
      { kind: 'reserve-player', name: 'Res1' },
      { kind: 'player', name: 'P3' },
      ids,
    );
    expect(action).not.toBeNull();
    const result = action?.attempt();
    expect(result && 'update' in result).toBe(true);
    const next = result && 'update' in result ? result.update(state) : state;
    expect(next.players.indexOf('Res1' as never)).toBe(2);
    expect(next.players).not.toContain('P3');
  });

  it('a reserve team on a team', () => {
    const state = withoutDrawnSchedule(teams());
    const target = teamAt(state, 4);
    const action = dropAction(
      state,
      { kind: 'reserve-team', teamId: 'rt1' },
      { kind: 'team', teamId: target?.teamId ?? '' },
      ids,
    );
    expect(action).not.toBeNull();
    const result = action?.attempt();
    expect(result && 'update' in result).toBe(true);
    const next = result && 'update' in result ? result.update(state) : state;
    expect(teamAt(next, 4)?.teamId).toBe('rt1');
    expect((next.players as TournamentTeam[]).map((team) => team.teamId)).not.toContain(target?.teamId);
  });
});
