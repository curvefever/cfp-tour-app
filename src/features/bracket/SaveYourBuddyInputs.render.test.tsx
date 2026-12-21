// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { generateTournament } from '../../domain/tournament/generation';
import { createTournamentRuntime } from '../../domain/tournament/runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import { finalScoreKey } from '../../domain/tournament/scoring';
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

function teams(count: number, members = 3): TournamentTeam[] {
  return Array.from({ length: count }, (_, index) => ({
    teamId: `t${index + 1}`,
    teamName: `Team ${index + 1}`,
    members: ['a', 'b', 'c', 'd', 'e']
      .slice(0, members)
      .map((member) => ({ name: `T${index + 1}${member}` })),
  }));
}

/** Six 3v3 teams in round 1 (three rooms of two teams), scored by `rule`; `games` games in round 1. */
function threeVThree(
  rule: TeamScoringRuleKey,
  games = 1,
  count = 6,
  gameFormat: 'team-3v3' | 'team-3v3v3' | 'team-5v5' = 'team-3v3',
): FixtureTournament {
  const result = generateTournament(
    createDefaultTournamentState({
      confirmedCount: count,
      players: teams(count, gameFormat === 'team-5v5' ? 5 : 3),
      title: 'Buddy Cup',
    }),
    createDefaultSetup({
      gameFormat,
      scheduleLogic: 'single-elimination',
      poolingPhase: 'none',
      teamScoringRule: rule,
    }),
    createTournamentRuntime(),
  );
  if (result.status !== 'generated') throw new Error(`generation failed: ${result.message}`);
  const rounds = result.state.rounds.map((round, index) =>
    index === 0 && games > 1 ? { ...round, numGames: games } : round,
  );
  const state = { ...result.state, rounds, started: true, tournamentId: 'buddy-inputs' };
  return { id: 'buddy-inputs', state, status: 'published', tabs: ['Bracket'] };
}

/** Four 3v3 teams, the Final in play with two of them: the Final's score boxes show for game 1. */
function inTheFinal(rule: TeamScoringRuleKey): FixtureTournament {
  const { state } = threeVThree(rule, 1, 4);
  const finalIndex = state.rounds.findIndex((round) => round.isFinal);
  const assignments = [...state.assignments];
  assignments[finalIndex] = ['t1', 't2'].map((name) => ({ name, room: 1, isLucky: false }));
  return {
    id: 'buddy-inputs',
    state: { ...state, assignments, curRound: finalIndex },
    status: 'published',
    tabs: ['Bracket'],
  };
}

/** The fixture with the team seated first in Room 1 left with its first `keep` members: the slots after them are vacant. */
function withFirstTeamMembers(fixture: FixtureTournament, keep: number): FixtureTournament {
  const { state } = fixture;
  const first = (state.assignments[state.curRound] ?? []).find((entry) => entry.room === 1)?.name;
  const players = (state.players as unknown as TournamentTeam[]).map((team) =>
    team.teamId === first || team.teamName === first
      ? { ...team, members: team.members?.slice(0, keep) }
      : team,
  );
  return { ...fixture, state: { ...state, players } };
}

function boxesOfSeat(container: HTMLElement, seat: string): string[] {
  return Array.from(container.querySelectorAll<HTMLInputElement>(`input[data-key^="${seat}-"]`)).map(
    (input) => input.dataset.key ?? '',
  );
}

/** The row a score box sits in: the box's wrapper (or a game's label, then its wrapper), then the row. */
function rowOf(element: Element | null | undefined): Element {
  const row = element?.closest('[class*="min-h-8"]');
  if (!row) throw new Error('no row');
  return row;
}

/** Types into a box and leaves it, as the organiser does; the state the app then holds is `committed()`. */
function renderAdmin(fixture: FixtureTournament) {
  let committed: TournamentState | null = null;
  const view = renderApp(fixture, {
    role: 'admin',
    tab: 'bracket',
    context: {
      updateState: (updater) => {
        committed = typeof updater === 'function' ? updater(fixture.state) : updater;
      },
    },
  });
  const type = (input: Element, value: string) => {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
  };
  return { view, type, committed: () => committed };
}

describe('the score boxes of a team row, as admin', () => {
  it("gives each team one unlabelled box in Save your Buddy, on the defender's key, with the defender's name once", () => {
    const { view } = renderAdmin(threeVThree('designated-player'));
    expect(consoleError).not.toHaveBeenCalled();
    expect(boxesOfSeat(view.container, 'r0-rm1-p0')).toEqual(['r0-rm1-p0-m0']);
    expect(boxesOfSeat(view.container, 'r0-rm1-p1')).toEqual(['r0-rm1-p1-m0']);
    const box = view.container.querySelector('input[data-key="r0-rm1-p0-m0"]');
    expect(box?.closest('label')).toBeNull();
    // The row shows each member once: the defender is on the member line, with the shield, and not again by the box.
    const row = rowOf(box);
    expect(row.textContent?.match(/T\d[a-c]/g)).toHaveLength(3);
    expect(row.textContent?.match(/T\d[a-c]\sDefender/g)).toHaveLength(1);
    expect(row.querySelectorAll('[role="img"][aria-label="Defender"]')).toHaveLength(1);
    expect(box?.parentElement?.textContent).toBe('');
    // The box is on the name's line, in the score's place: the name shares its parent.
    expect(box?.parentElement?.parentElement?.textContent).toMatch(/^Team \d+/);
  });

  it("writes the typed score on the defender's member key", () => {
    const { view, type, committed } = renderAdmin(threeVThree('designated-player'));
    const box = view.container.querySelector('input[data-key="r0-rm1-p0-m0"]');
    if (!box) throw new Error('no box');
    type(box, '37');
    expect(committed()?.scores['r0-rm1-p0-m0']).toBe(37);
  });

  it("gives a two-game room one box under G1 and G2 each, on the defender's keys, with no label of a member's name", () => {
    const { view } = renderAdmin(threeVThree('designated-player', 2));
    expect(boxesOfSeat(view.container, 'r0-rm1-p0')).toEqual(['r0-rm1-p0-g1-m0', 'r0-rm1-p0-g2-m0']);
    const first = view.container.querySelector('input[data-key="r0-rm1-p0-g1-m0"]');
    expect(first?.closest('label')).toBeNull();
    expect(view.queryAllByText('G1').length).toBeGreaterThan(0);
    expect(view.queryAllByText('G2').length).toBeGreaterThan(0);
    // A box is named by its team and game, never by a member.
    const names = ['g1', 'g2'].map((game) =>
      view.container.querySelector(`input[data-key="r0-rm1-p0-${game}-m0"]`)?.getAttribute('aria-label'),
    );
    expect(names).toEqual([expect.stringMatching(/^Team \d+, G1$/), expect.stringMatching(/^Team \d+, G2$/)]);
    const row = rowOf(first);
    expect(row.textContent?.match(/T\d[a-c]\sDefender/g)).toHaveLength(1);
    expect(row.textContent?.match(/T\d[a-c]/g)).toHaveLength(3);
  });

  it('still gives each team three labelled boxes in Sum of members, and no member line', () => {
    const { view } = renderAdmin(threeVThree('sum-members'));
    expect(boxesOfSeat(view.container, 'r0-rm1-p0')).toEqual([
      'r0-rm1-p0-m0',
      'r0-rm1-p0-m1',
      'r0-rm1-p0-m2',
    ]);
    const labels = ['m0', 'm1', 'm2'].map(
      (member) =>
        view.container.querySelector(`input[data-key="r0-rm1-p0-${member}"]`)?.closest('label')?.textContent,
    );
    expect(labels.every((label) => /^T\d[a-c]$/.test(label ?? ''))).toBe(true);
    expect(view.queryAllByText(/T\d[a-c] · T\d[a-c] · T\d[a-c]/)).toHaveLength(0);
    // The three cells stand in a grid of two equal columns.
    const cell = view.container.querySelector('input[data-key="r0-rm1-p0-m0"]')?.closest('label');
    expect(cell?.parentElement?.className).toContain('grid-cols-2');
  });
});

describe('one box on the row of a team, and a box for every member', () => {
  it.each([31, 37])(
    'gives each of %i teams of One score per team (3v3v3) one box on its own line, the score there once',
    (count) => {
      const unscored = threeVThree('survival-teams', 1, count, 'team-3v3v3');
      const round = unscored.state.curRound;
      // Every seat scored, so every room is complete and would show each team's score as text too.
      const seats = new Map<number, number>();
      const scores = Object.fromEntries(
        (unscored.state.assignments[round] ?? [])
          .filter((entry) => entry.room !== null)
          .map((entry) => {
            const position = seats.get(entry.room as number) ?? 0;
            seats.set(entry.room as number, position + 1);
            return [`r${round}-rm${entry.room}-p${position}`, 100 - position];
          }),
      );
      const fixture = { ...unscored, state: { ...unscored.state, scores } };
      const { view } = renderAdmin(fixture);
      const boxes = Array.from(view.container.querySelectorAll<HTMLInputElement>('input[data-key]'));
      expect(boxes).toHaveLength(Object.keys(scores).length);
      for (const box of boxes) {
        // One box a row, with no label, standing in the score's place: no score as text beside it.
        const row = rowOf(box);
        expect(row.querySelectorAll('input')).toHaveLength(1);
        expect(box.closest('label')).toBeNull();
        expect(box.value).toBe(String(scores[box.dataset.key as string]));
        expect(row.querySelector('.font-extrabold')).toBeNull();
        expect(row.textContent).not.toContain(box.value);
      }
    },
  );

  it('lines the five members of a 5v5 team up in two columns, with the vacant slot a disabled box in its cell', () => {
    const { view } = renderAdmin(withFirstTeamMembers(threeVThree('sum-members', 1, 4, 'team-5v5'), 4));
    const grid = view.container
      .querySelector('input[data-key="r0-rm1-p0-m0"]')
      ?.closest('label')?.parentElement;
    expect(grid?.className).toContain('grid-cols-2');
    expect(grid?.children).toHaveLength(5);
    const fifth = grid?.children[4]?.querySelector('input');
    expect(fifth?.disabled).toBe(true);
    expect(fifth?.dataset.key).toBeUndefined();
    expect(grid?.querySelectorAll('input:not([disabled])')).toHaveLength(4);
  });

  it.each([1, 2])(
    'keeps a vacant defender slot as disabled boxes without a key, in a room of %i game(s)',
    (games) => {
      const { view } = renderAdmin(withFirstTeamMembers(threeVThree('designated-player', games), 0));
      // The defender's key is never offered for the empty slot; the other team of the room still has its box.
      expect(boxesOfSeat(view.container, 'r0-rm1-p0')).toEqual([]);
      expect(boxesOfSeat(view.container, 'r0-rm1-p1')).toHaveLength(games);
      const row = rowOf(view.container.querySelector('input[data-key^="r0-rm1-p1-"]'));
      const vacant = row.parentElement?.querySelector('input[disabled]');
      expect(vacant).not.toBeNull();
      const boxes = Array.from(rowOf(vacant).querySelectorAll<HTMLInputElement>('input'));
      expect(boxes).toHaveLength(games);
      for (const box of boxes) {
        expect(box.disabled).toBe(true);
        expect(box.dataset.key).toBeUndefined();
      }
    },
  );

  it('keeps a vacant member of a two-game Sum of members room as disabled boxes without a key', () => {
    const { view } = renderAdmin(withFirstTeamMembers(threeVThree('sum-members', 2), 2));
    for (const game of ['g1', 'g2']) {
      expect(view.container.querySelector(`input[data-key="r0-rm1-p0-${game}-m2"]`)).toBeNull();
      expect(view.container.querySelector(`input[data-key="r0-rm1-p0-${game}-m1"]`)).not.toBeNull();
    }
    const team = rowOf(view.container.querySelector('input[data-key="r0-rm1-p0-g1-m0"]'));
    const disabled = Array.from(team.querySelectorAll<HTMLInputElement>('input[disabled]'));
    expect(disabled).toHaveLength(2);
    expect(disabled.every((box) => box.dataset.key === undefined)).toBe(true);
    expect(disabled.map((box) => box.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/, member 3, G1$/),
      expect.stringMatching(/, member 3, G2$/),
    ]);
  });

  it('gives a two-game Sum of members room a line per member in the game columns, under the team line', () => {
    const { view } = renderAdmin(threeVThree('sum-members', 2));
    for (const game of ['g1', 'g2']) {
      for (const member of ['m0', 'm1', 'm2']) {
        expect(view.container.querySelector(`input[data-key="r0-rm1-p0-${game}-${member}"]`)).not.toBeNull();
      }
    }
    // Each member's two boxes share a line with their name; the team's own line has no box.
    const first = view.container.querySelector<HTMLInputElement>('input[data-key="r0-rm1-p0-g1-m0"]');
    const second = view.container.querySelector<HTMLInputElement>('input[data-key="r0-rm1-p0-g2-m0"]');
    expect(first?.parentElement).toBe(second?.parentElement);
    const line = first?.parentElement?.parentElement;
    expect(line?.textContent).toMatch(/^T\d[a-c]$/);
    expect(first?.getAttribute('aria-label')).toMatch(/^T\d[a-c], G1$/);
    expect(view.container.querySelector('input[data-key="r0-rm1-p0-g1"]')).toBeNull();
    // One header of games over the card.
    expect(view.queryAllByText('G1').length).toBeGreaterThan(0);
  });
});

describe('the Final of a team format, as admin', () => {
  it('gives each team one unlabelled box in Save your Buddy, with the members once on the line', () => {
    const { view } = renderAdmin(inTheFinal('designated-player'));
    const boxes = Array.from(view.container.querySelectorAll('input[type="number"]'));
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => box.closest('label'))).toEqual([null, null]);
    const row = rowOf(boxes[0]);
    expect(row.textContent?.match(/T\d[a-c]/g)).toHaveLength(3);
    expect(row.textContent?.match(/T\d[a-c]\sDefender/g)).toHaveLength(1);
  });

  it("writes the typed score on the defender's Final key", () => {
    const { view, type, committed } = renderAdmin(inTheFinal('designated-player'));
    // The Final lists the better seed first, and the fixture's draw is random: find Team 1's row by its players.
    const boxes = Array.from(view.container.querySelectorAll('input[type="number"]'));
    const box = boxes.find((input) => rowOf(input).textContent?.includes('T1a'));
    if (!box) throw new Error('no box for Team 1');
    type(box, '12');
    expect(committed()?.finalScores[finalScoreKey(1, 't1', 0)]).toBe(12);
  });

  it('still gives each team three labelled boxes in Sum of members', () => {
    const { view } = renderAdmin(inTheFinal('sum-members'));
    const boxes = Array.from(view.container.querySelectorAll('input[type="number"]'));
    expect(boxes).toHaveLength(6);
    expect(boxes.every((box) => /^T\d[a-c]$/.test(box.closest('label')?.textContent ?? ''))).toBe(true);
  });
});
