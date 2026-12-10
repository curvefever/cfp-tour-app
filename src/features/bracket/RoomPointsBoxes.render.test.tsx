// @vitest-environment jsdom
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { answerAbsence } from '../../domain/tournament/absence-answers';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { scoreKeysForPosition } from '../../domain/tournament/scoring';
import type { PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import type { FixtureTournament } from '../../../e2e/screens/fixtures';
import { renderApp, type AppRole } from '../../test-support/test-app';
import { pointsColumnClass, resultColumnClass } from './game-columns';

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

/** The points of the bye, the walkover and the lone unit in the Bracket (match results, a Swiss of 15 with a bye each round). */

const SWISS: Partial<PersistedSetup> = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'swiss',
  oddCountStrategy: 'bye',
  scoring: 'match-results',
  tieMargin: '5',
};

function swissRoundOne(setup: Partial<PersistedSetup> = {}): TournamentState {
  const state = buildState({
    label: 'room-points-boxes',
    count: 15,
    teams: false,
    setup: { ...SWISS, ...setup },
  });
  if (!state) throw new Error('generation failed');
  return { ...scoreCurrentRound(state, 0), tournamentId: 'room-points-boxes' };
}

const keysOf = (state: TournamentState, room: number, position: number) =>
  scoreKeysForPosition({
    roundIndex: 0,
    room,
    position,
    numGames: state.rounds[0].numGames ?? 1,
  });

/** Room 1 made a walkover: its second unit typed 0 and answered absent, nothing typed for the first. */
function withWalkover(state: TournamentState): TournamentState {
  const scores = { ...state.scores };
  for (const key of keysOf(state, 1, 0)) delete scores[key];
  const absent = keysOf(state, 1, 1);
  for (const key of absent) scores[key] = 0;
  return answerAbsence({ ...state, scores }, absent, 'absent');
}

const fixtureOf = (state: TournamentState): FixtureTournament => ({
  id: 'room-points-boxes',
  state,
  status: 'published',
  tabs: ['Bracket'],
});

const unitsOfRoomOne = (state: TournamentState) =>
  state.assignments[0].filter((entry) => entry.room === 1).map((entry) => entry.name);

let consoleError: MockInstance<typeof console.error>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
});

function bracketOf(state: TournamentState, role: AppRole) {
  const view = renderApp(fixtureOf(state), { role, tab: 'bracket' });
  expect(consoleError).not.toHaveBeenCalled();
  return view;
}

/**
 * The row or card of the unit that holds a points cell ("+2"): the smallest element with one around each place the name
 * is written, the shortest of them (the name is also in banners and in the expected next round, which have none).
 */
function boxOf(places: HTMLElement[]): HTMLElement {
  const boxes = places.flatMap((place) => {
    let box: HTMLElement | null = place;
    while (box && !/\+\d/.test(box.textContent ?? '')) box = box.parentElement;
    return box ? [box] : [];
  });
  const [shortest] = boxes.sort(
    (first, second) => (first.textContent?.length ?? 0) - (second.textContent?.length ?? 0),
  );
  if (!shortest) throw new Error('no points cell around the unit');
  return shortest;
}

describe.each<AppRole>(['viewer', 'admin'])('the bye card, as %s', (role) => {
  it('shows the Tie Win and its +2 once the round has begun', () => {
    const state = swissRoundOne();
    const [bye] = state.byes[0];
    const view = bracketOf(state, role);
    const box = boxOf(view.getAllByText(bye));
    expect(box.textContent).toContain('BYE');
    expect(box.textContent).toMatch(/TW\s*\+2/);
  });
});

describe.each<AppRole>(['viewer', 'admin'])(
  'a walkover room with nothing typed for the unit that showed up, as %s',
  (role) => {
    it('gives that unit TW +2 and the absent one +0', () => {
      const state = withWalkover(swissRoundOne());
      const [present, absent] = unitsOfRoomOne(state);
      const view = bracketOf(state, role);
      expect(boxOf(view.getAllByText(present)).textContent).toMatch(/TW\s*\+2/);
      const absentBox = boxOf(view.getAllByText(absent));
      expect(absentBox.textContent).toContain('+0');
      expect(absentBox.textContent).not.toMatch(/TW/);
    });
  },
);

describe('the lone unit of a room (its opponent was removed)', () => {
  it('shows TW +2 beside "No opponent"', () => {
    const scored = swissRoundOne();
    const [stays, leaves] = unitsOfRoomOne(scored);
    const view = bracketOf(removeRosterUnit(scored, leaves), 'viewer');
    const box = boxOf(view.getAllByText(stays));
    expect(box.textContent).toContain('No opponent');
    expect(box.textContent).toMatch(/TW\s*\+2/);
  });
});

describe('the header and the rows of a room with two games', () => {
  it('use the same width classes for the result and the points columns', () => {
    const view = bracketOf(swissRoundOne({ poolingGames: '2' }), 'viewer');
    const header = view.getAllByText('PTS')[0];
    expect(header.className).toContain(pointsColumnClass(true));
    const cell = view.getAllByText(/^\+\d/)[0];
    expect(cell.className).toContain(pointsColumnClass(true));
    expect(view.getAllByText('SCORE')[0].className).toContain(resultColumnClass(true));
  });

  it('keep the header and the cells in the same order: games, result, points', () => {
    const view = bracketOf(swissRoundOne({ poolingGames: '2' }), 'viewer');
    const labels = ['G1', 'G2', 'SCORE', 'PTS'];
    const header = view.getAllByText('PTS')[0].parentElement?.parentElement;
    expect(
      Array.from(header?.querySelectorAll('span') ?? [])
        .map((cell) => cell.textContent)
        .filter((text) => labels.includes(text ?? '')),
    ).toEqual(labels);
  });
});
