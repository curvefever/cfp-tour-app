// @vitest-environment jsdom
import { cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { answerAbsence, clearAbsenceAnswer } from '../../domain/tournament/absence-answers';
import { getAllColumnTies, hasPendingColumnTies } from '../../domain/tournament/advancement';
import { afterRound1 } from '../../domain/tournament/__tests__/absentee-bracket-fixture';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { decisionsInPlay } from '../../domain/tournament/decisions-in-play';
import { pendingAbsenceQuestions } from '../../domain/tournament/absences';
import { resolveTournamentTie, shareTiedPoints } from '../../domain/tournament/score-edits';
import type { TournamentState } from '../../domain/tournament/types';
import { renderApp } from '../../test-support/test-app';
import { decidedChips } from './decided-chips';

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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const fixtureOf = (state: TournamentState) => ({
  id: 'decided-strip',
  state: { ...state, tournamentId: 'decided-strip' },
  status: 'published' as const,
  tabs: ['Bracket'],
});

function bracketOf(
  shown: TournamentState,
  role: 'admin' | 'viewer',
  onUpdate?: (next: TournamentState) => void,
) {
  return renderApp(fixtureOf(shown), {
    role,
    tab: 'bracket',
    context: {
      updateState: (value) => onUpdate?.(typeof value === 'function' ? value(shown) : value),
    },
  });
}

const roomOf = (key: string) => Number(/-rm(\d+)-/u.exec(key)?.[1]);

/** FFA of 37 (rooms 8, 8, 7, 7, 7), round 1 in play: a picked room tie, a shared one, a 0 answered absent and a 0 answered played. */
function ffa37Decided(): TournamentState {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { poolingPhase: 'qual-table', qualRoundsOverride: '1', nonCountingRounds: '0', qualAdv: '24' },
  }) as TournamentState;
  const scored = scoreCurrentRound(built, 0);
  const scores: TournamentState['scores'] = {
    ...scored.scores,
    'r0-rm1-p2': scored.scores['r0-rm1-p1'],
    'r0-rm2-p2': scored.scores['r0-rm2-p1'],
    'r0-rm3-p5': 0,
    'r0-rm3-p6': 0,
  };
  const state = { ...scored, scores };
  const ties = getAllColumnTies(state);
  const keyOf = (room: number) =>
    Object.keys(ties).find((key) => key.startsWith('r0-rm') && roomOf(key) === room) as string;
  const picked = resolveTournamentTie(state, keyOf(1), ties[keyOf(1)].players[0].name);
  const shared = shareTiedPoints(
    picked,
    keyOf(2),
    ties[keyOf(2)].players.map((player) => player.name),
  );
  return answerAbsence(answerAbsence(shared, ['r0-rm3-p5'], 'absent'), ['r0-rm3-p6'], 'played');
}

describe('the Decided strip on the Bracket', () => {
  const state = ffa37Decided();
  const chips = decidedChips(state);

  it('shows a chip for each of the four kinds of decision', () => {
    expect(chips.map((chip) => chip.decisions[0].kind)).toEqual(['tie', 'tie', 'absence', 'absence']);
    expect(chips[0].text).toMatch(/^Room A: .+ > .+$/);
    expect(chips[1].text).toMatch(/^Room B: .+ = .+ shared$/);
    expect(chips[2].text).toMatch(/^Room C: .+ absent$/);
    expect(chips[3].text).toMatch(/^Room C: .+ played$/);
    const view = bracketOf(state, 'admin');
    expect(view.getByText('Decided')).toBeTruthy();
    for (const chip of chips) {
      expect(view.getByText(chip.text)).toBeTruthy();
      expect(view.getByRole('button', { name: `Change ${chip.text}` })).toBeTruthy();
    }
    // The unit answered absent counts as likely absent, so the chips share that strip.
    expect(document.getElementById('likely-absent-line')?.textContent).toContain('Decided');
  });

  it('has a one-line strip of its own when nobody is likely absent', () => {
    const tiesOnly = clearAbsenceAnswer(state, 'r0-rm3-p5');
    const view = bracketOf(tiesOnly, 'admin');
    expect(document.getElementById('likely-absent-line')).toBeNull();
    expect(view.getAllByText('Decided')).toHaveLength(1);
    expect(view.getByText(chips[0].text)).toBeTruthy();
  });

  it('a click on ↺ of a tie brings its card back, and the chip goes', () => {
    let changed: TournamentState = state;
    const view = bracketOf(state, 'admin', (next) => {
      changed = next;
    });
    expect(view.queryByText(/Tie-break required/)).toBeNull();
    fireEvent.click(view.getByRole('button', { name: `Change ${chips[0].text}` }));
    expect(decisionsInPlay(changed).map((entry) => entry.key)).not.toContain(chips[0].key);
    expect(hasPendingColumnTies(changed)).toBe(true);
    cleanup();

    const after = bracketOf(changed, 'admin');
    expect(after.getByText(/Tie-break required — Room A/)).toBeTruthy();
    expect(after.queryByText(chips[0].text)).toBeNull();
    expect(after.getByText(chips[1].text)).toBeTruthy();
  });

  it('a click on ↺ of an answer brings the bar back, and the chip goes', () => {
    let changed: TournamentState = state;
    const view = bracketOf(state, 'admin', (next) => {
      changed = next;
    });
    fireEvent.click(view.getByRole('button', { name: `Change ${chips[2].text}` }));
    expect(pendingAbsenceQuestions(changed).flatMap((room) => room.questions.map((q) => q.key))).toEqual([
      chips[2].key,
    ]);
    cleanup();

    const after = bracketOf(changed, 'admin');
    expect(after.getByText(/Score of 0 — .*Room C/)).toBeTruthy();
    expect(after.queryByText(chips[2].text)).toBeNull();
  });

  it('has a toggle for phones that shows the count, starts folded and opens on a click', () => {
    const view = bracketOf(state, 'admin');
    const toggle = view.getByRole('button', { name: `Decided · ${chips.length} ▾` });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const opened = view.getByRole('button', { name: `Decided · ${chips.length} ▴` });
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    for (const chip of chips) {
      expect(view.getByRole('button', { name: `Change ${chip.text}` })).toBeTruthy();
    }
    fireEvent.click(opened);
    expect(
      view.getByRole('button', { name: `Decided · ${chips.length} ▾` }).getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('shows a viewer nothing', () => {
    const view = bracketOf(state, 'viewer');
    expect(view.queryByText('Decided')).toBeNull();
    expect(view.queryByText(chips[0].text)).toBeNull();
  });

  it('shows nothing without a decision', () => {
    const view = bracketOf(afterRound1([], 3), 'admin');
    expect(view.queryByText('Decided')).toBeNull();
  });
});

describe('the Decided strip with the Likely absent line', () => {
  // 31 players, rooms 8, 8, 8, 7 in round 2; six units absent from round 1.
  const round2 = afterRound1(
    [1, 2].flatMap((room) => [0, 1, 2].map((position) => [room, position] as [number, number])),
    3,
  );
  const scored = scoreCurrentRound(round2, 1);
  const withZero = { ...scored, scores: { ...scored.scores, 'r1-rm3-p7': 0 } };
  const state = answerAbsence(withZero, ['r1-rm3-p7'], 'absent');

  it('puts the chips on the Likely absent strip, after its names', () => {
    const chips = decidedChips(state);
    expect(chips).toHaveLength(1);
    const view = bracketOf(state, 'admin');
    const line = document.getElementById('likely-absent-line') as HTMLElement;
    expect(line).toBeTruthy();
    expect(line.textContent).toContain('Likely absent (');
    expect(line.textContent).toContain('Decided');
    expect(line.textContent).toContain(chips[0].text);
    expect(view.getAllByText('Decided')).toHaveLength(1);
    expect(line.textContent).toContain('Decided · 1');
    expect(line.querySelector('button[aria-expanded]')).toBeTruthy();
  });
});

describe('a unit absent from every game of its room', () => {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: {
      poolingPhase: 'qual-table',
      qualRoundsOverride: '1',
      nonCountingRounds: '0',
      qualAdv: '24',
      poolingGames: '2',
    },
  }) as TournamentState;
  const scored = scoreCurrentRound(built, 0);
  const keys = ['r0-rm3-p5-g1', 'r0-rm3-p5-g2'];
  const state = answerAbsence(
    { ...scored, scores: { ...scored.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) } },
    keys,
    'absent',
  );

  it('reads as one chip, whose ↺ asks both questions again', () => {
    let changed: TournamentState = state;
    const [chip] = decidedChips(state);
    const view = bracketOf(state, 'admin', (next) => {
      changed = next;
    });
    expect(chip.text).toMatch(/^Room C: .+ absent$/);
    expect(view.getAllByRole('button', { name: /^Change / })).toHaveLength(1);
    fireEvent.click(view.getByRole('button', { name: `Change ${chip.text}` }));
    expect(pendingAbsenceQuestions(changed).flatMap((room) => room.questions.map((q) => q.key))).toEqual(
      keys,
    );
  });
});
