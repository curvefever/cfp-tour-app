// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { generateTournament } from '../../domain/tournament/generation';
import { swapTeamMember } from '../../domain/tournament/member-swaps';
import { createTournamentRuntime } from '../../domain/tournament/runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TeamScoringRuleKey, TournamentState, TournamentTeam } from '../../domain/tournament/types';
import type { FixtureTournament } from '../../../e2e/screens/fixtures';
import { renderApp } from '../../test-support/test-app';

vi.mock('../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/firebase-client')>()),
  subscribePresence: () => () => {},
  subscribeServerClockOffset: () => () => {},
}));
vi.mock('../presence/presence.server-fns', () => ({ setSetupPresence: () => Promise.resolve(null) }));
vi.mock('../auth/server/session-check.server-fns', () => ({ checkSession: () => Promise.resolve('valid') }));
vi.mock('../version/build-id.server-fns', async () => {
  const { TOUR_BUILD_ID } = await import('../version/build-id');
  return { getLiveBuild: () => Promise.resolve(TOUR_BUILD_ID) };
});

window.matchMedia ??= (query) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
});

function teams(count: number): TournamentTeam[] {
  return Array.from({ length: count }, (_, index) => ({
    teamId: `t${index + 1}`,
    teamName: `Team ${index + 1}`,
    members: ['a', 'b', 'c'].map((member) => ({ name: `T${index + 1}${member}` })),
  }));
}

/** Six 3v3 teams in round 1 (three rooms of two teams), scored by `rule`, round 1 in play. */
function sixTeams(rule: TeamScoringRuleKey): TournamentState {
  const result = generateTournament(
    createDefaultTournamentState({ confirmedCount: 6, players: teams(6), title: 'History Cup' }),
    createDefaultSetup({
      gameFormat: 'team-3v3',
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
      teamScoringRule: rule,
    }),
    createTournamentRuntime(),
  );
  if (result.status !== 'generated') throw new Error(`generation failed: ${result.message}`);
  return { ...result.state, started: true, tournamentId: 'member-history' };
}

const fixtureOf = (state: TournamentState): FixtureTournament => ({
  id: 'member-history',
  state,
  status: 'published',
  tabs: ['Bracket'],
});

/** The row of a team in round 1's rooms, found by the key of its first member's score box or, failing that, by its name. */
function rowOfTeam(container: HTMLElement, teamName: string): Element {
  const label = Array.from(container.querySelectorAll('strong, span, b')).find(
    (element) => element.children.length === 0 && element.textContent?.trim() === teamName,
  );
  const row = label?.closest('[class*="min-h-8"]');
  if (!row) throw new Error(`no row for ${teamName}`);
  return row;
}

/** Team 1's key in the draw: its seat in round 1 is `r0-rm{room}-p{position}`. */
function seatOf(state: TournamentState, teamId: string): { room: number; position: number } {
  const seated = state.assignments[0] ?? [];
  const entry = seated.find((candidate) => candidate.name === teamId);
  if (!entry?.room) throw new Error(`${teamId} is not seated`);
  return { room: entry.room, position: seated.filter((other) => other.room === entry.room).indexOf(entry) };
}

function rowTextOf(state: TournamentState, teamName: string): string {
  const view = renderApp(fixtureOf(state), { role: 'admin', tab: 'bracket' });
  expect(consoleError).not.toHaveBeenCalled();
  // The member line keeps a name's words together with no-break spaces.
  return (rowOfTeam(view.container, teamName).textContent ?? '').replaceAll('\u00a0', ' ');
}

describe('a room names who sat in it', () => {
  it('shows the leaver in a round the newcomer starts after, and the newcomer in the round they start in (Save your Buddy)', () => {
    const state = sixTeams('designated-player');
    const kept = { ...state, memberChanges: { t1: [{ round: 1, slot: 0, before: { name: 'T1a' } }] } };
    const keptWith = {
      ...kept,
      players: (state.players as TournamentTeam[]).map((team) =>
        team.teamId === 't1' ? { ...team, members: [{ name: 'Walk Up' }, ...team.members.slice(1)] } : team,
      ),
    };
    const past = rowTextOf(keptWith, 'Team 1');
    expect(past).toContain('T1a');
    expect(past).not.toContain('Walk Up');
    const current = rowTextOf(
      { ...keptWith, memberChanges: { t1: [{ round: 0, slot: 0, before: { name: 'T1a' } }] } },
      'Team 1',
    );
    expect(current).toContain('Walk Up');
    expect(current).not.toContain('T1a');
  });

  it('keeps the leaver in a room their own score is in, and labels the boxes with them (Sum of members)', () => {
    const state = sixTeams('sum-members');
    const { room, position } = seatOf(state, 't1');
    const scored = { ...state, scores: { [`r0-rm${room}-p${position}-m0`]: 31 } };
    const swapped = swapTeamMember(scored, 't1', 0, { name: 'Walk Up' });
    expect(swapped.memberChanges.t1).toEqual([{ round: 1, slot: 0, before: { name: 'T1a' } }]);
    const view = renderApp(fixtureOf(swapped), { role: 'admin', tab: 'bracket' });
    const labels = ['m0', 'm1', 'm2'].map(
      (member) =>
        view.container
          .querySelector(`input[data-key="r0-rm${room}-p${position}-${member}"]`)
          ?.closest('label')?.textContent,
    );
    expect(labels).toEqual(['T1a', 'T1b', 'T1c']);
  });

  it('shows the newcomer in the box labels when the slot had no score in the round (Sum of members)', () => {
    const state = sixTeams('sum-members');
    const { room, position } = seatOf(state, 't1');
    const swapped = swapTeamMember(state, 't1', 0, { name: 'Walk Up' });
    expect(swapped.memberChanges.t1).toEqual([{ round: 0, slot: 0, before: { name: 'T1a' } }]);
    const view = renderApp(fixtureOf(swapped), { role: 'admin', tab: 'bracket' });
    const label = view.container
      .querySelector(`input[data-key="r0-rm${room}-p${position}-m0"]`)
      ?.closest('label')?.textContent;
    expect(label).toBe('Walk Up');
  });

  it('reads the line-up of the Final from the round of the Final', () => {
    const four = generateTournament(
      createDefaultTournamentState({ confirmedCount: 4, players: teams(4), title: 'Final Cup' }),
      createDefaultSetup({
        gameFormat: 'team-3v3',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'none',
        teamScoringRule: 'sum-members',
      }),
      createTournamentRuntime(),
    );
    if (four.status !== 'generated') throw new Error(four.message);
    const finalIndex = four.state.rounds.findIndex((round) => round.isFinal);
    const assignments = [...four.state.assignments];
    assignments[finalIndex] = ['t1', 't2'].map((name) => ({ name, room: null, isLucky: false }));
    const inFinal = { ...four.state, assignments, curRound: finalIndex, started: true };
    const withNewcomer = (round: number): TournamentState => ({
      ...inFinal,
      players: (inFinal.players as TournamentTeam[]).map((team) =>
        team.teamId === 't1' ? { ...team, members: [{ name: 'Walk Up' }, ...team.members.slice(1)] } : team,
      ),
      memberChanges: { t1: [{ round, slot: 0, before: { name: 'T1a' } }] },
    });
    const labelsOf = (state: TournamentState) => {
      const view = renderApp(fixtureOf(state), { role: 'admin', tab: 'bracket' });
      const text = Array.from(view.container.querySelectorAll('input[type="number"]'))
        .map((box) => box.closest('label')?.textContent ?? '')
        .join(' ');
      cleanup();
      return text;
    };
    expect(labelsOf(withNewcomer(finalIndex + 1))).toContain('T1a');
    expect(labelsOf(withNewcomer(finalIndex + 1))).not.toContain('Walk Up');
    expect(labelsOf(withNewcomer(finalIndex))).toContain('Walk Up');
    expect(labelsOf(withNewcomer(finalIndex))).not.toContain('T1a');
  });
});
