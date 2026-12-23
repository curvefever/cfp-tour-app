// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { roundsInPlay } from '../../domain/tournament/round-columns';
import { roomKeyPrefix, roundKeyPrefix } from '../../domain/tournament/scoring';
import { pressed, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { built } from '../../domain/tournament/__tests__/layered-test-support';
import {
  buildState,
  scoreCurrentRound,
  scoreThenPress,
} from '../../domain/tournament/__tests__/play-through';
import { newTournamentSetup } from '../../domain/tournament/state-defaults';
import type { TournamentState } from '../../domain/tournament/types';
import { loadedState, type FixtureTournament } from '../../../e2e/screens/fixtures';
import { testAppContext, type AppRole } from '../../test-support/test-app';
import { getAnonymousAuthSnapshot } from '../auth/auth.shared';
import { AuthProvider } from '../auth/AuthProvider';
import { TournamentContext } from '../tournament/TournamentProvider';
import { BracketView } from './BracketView';

vi.mock('../sync/firebase-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../sync/firebase-client')>()),
  subscribePresence: () => () => {},
  subscribeServerClockOffset: () => () => {},
}));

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

const fixtureOf = (state: TournamentState): FixtureTournament => ({
  id: 'swap-cup',
  state: { ...state, tournamentId: 'swap-cup' },
  status: 'published',
  tabs: ['Bracket'],
});

let latest: TournamentState;
/** The last change the screen handed over. */
let handed: unknown;

function Harness({ initial, role }: { initial: TournamentState; role: AppRole }) {
  const [state, setState] = useState(initial);
  latest = state;
  const base = testAppContext(fixtureOf(initial), role, 'bracket');
  return (
    <AuthProvider initialAuth={getAnonymousAuthSnapshot()}>
      <TournamentContext.Provider
        value={{
          ...base,
          state,
          updateState: (updater) => {
            handed = updater;
            setState((current) => (typeof updater === 'function' ? updater(current) : updater));
          },
        }}
      >
        <BracketView />
      </TournamentContext.Provider>
    </AuthProvider>
  );
}

function show(state: TournamentState, role: AppRole = 'admin') {
  const initial = loadedState(fixtureOf(state));
  latest = initial;
  return render(<Harness initial={initial} role={role} />);
}

let confirm: MockInstance<typeof window.confirm>;
beforeEach(() => {
  confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const toggles = () => screen.queryAllByRole('button', { name: '⇄ Swap' });
const unitsIn = (state: TournamentState, roundIndex: number, room: number) =>
  state.assignments[roundIndex].filter((entry) => entry.room === room).map((entry) => entry.name);
const roomOf = (state: TournamentState, roundIndex: number, name: string) =>
  state.assignments[roundIndex].find((entry) => entry.name === name)?.room;

/** FFA of 37 in a qualification table, Round 2 in play (rooms 8, 8, 7, 7, 7), the rooms listed scored. */
function ffa37(scoredRooms: number[] = []): TournamentState {
  const state = scoreThenPress(
    buildState({
      label: 'FFA 37',
      count: 37,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        poolingPhase: 'qual-table',
        qualAdv: '24',
        scheduleLogic: 'single-elimination',
      },
    }) as TournamentState,
  );
  const scored = scoreCurrentRound(state, 0);
  const prefixes = scoredRooms.map((room) => roomKeyPrefix(1, room));
  const scores = Object.fromEntries(
    Object.entries(scored.scores).filter(
      ([key]) => !key.startsWith(roundKeyPrefix(1)) || prefixes.some((prefix) => key.startsWith(prefix)),
    ),
  );
  return { ...scored, scores };
}

/** The layered bracket of 53 with its Round 4 Upper and Lower in play together (dependency play). */
function twoRoundsInPlay(): TournamentState {
  let state = built(53);
  while (roundsInPlay(state).length < 2) {
    for (const index of roundsInPlay(state)) state = scoreRound(state, index);
    state = pressed(state);
  }
  return state;
}

describe('the ⇄ Swap toggle', () => {
  it('is on the line at the top of the round in play, for an admin', () => {
    show(ffa37());
    expect(toggles()).toHaveLength(1);
    expect(toggles()[0].getAttribute('aria-pressed')).toBe('false');
    expect(toggles()[0].getAttribute('title')).toBe('Swap two units');
  });

  it('is not shown to a viewer', () => {
    show(ffa37(), 'viewer');
    expect(toggles()).toHaveLength(0);
  });

  it('is not shown for Kings Valley, the upper and lower bracket or a group stage round', () => {
    const state = ffa37();
    show({ ...state, scheduleLogic: 'kings-valley' });
    expect(toggles()).toHaveLength(0);
    cleanup();
    show({ ...state, gamemodeConfig: { ...state.gamemodeConfig, upperLowerVersion: 2 } });
    expect(toggles()).toHaveLength(0);
    cleanup();
    const groups = buildState({
      label: 'groups',
      count: 8,
      teams: false,
      setup: {
        gameFormat: 'individual-1v1',
        poolingPhase: 'group-stage',
        groupSize: '4',
        qualifiersPerGroup: '2',
        scheduleLogic: 'single-elimination',
      },
    }) as TournamentState;
    show(groups);
    expect(toggles()).toHaveLength(0);
  });

  it('is not shown on the Final, a past round or a round not drawn', () => {
    let state = buildState({
      label: 'FFA 43',
      count: 43,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        poolingPhase: 'qual-table',
        qualAdv: '20',
        scheduleLogic: 'single-elimination',
      },
    }) as TournamentState;
    while (!state.rounds[state.curRound].isFinal) {
      state = scoreThenPress(state);
      if (state.curRound === 1) {
        show(state);
        expect(toggles()).toHaveLength(1);
        cleanup();
      }
    }
    show(state);
    expect(toggles()).toHaveLength(0);
  });

  it('shows on each round in play when dependency play has two', () => {
    show(twoRoundsInPlay());
    expect(toggles()).toHaveLength(2);
  });
});

describe('picking two units', () => {
  it('shows the hint, highlights the pick and refuses the room mates as targets', () => {
    const state = ffa37();
    show(state);
    expect(screen.queryByText('Pick a unit, then one in another room or on a bye.')).toBeNull();
    fireEvent.click(toggles()[0]);
    expect(toggles()[0].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText('Pick a unit, then one in another room or on a bye.')).not.toBeNull();

    const [first, mate] = unitsIn(state, 1, 1);
    const other = unitsIn(state, 1, 2)[0];
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    expect(
      screen.getByRole('button', { name: `Pick ${first} for a swap` }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(screen.getByRole('button', { name: mate }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('button', { name: `Swap ${first} with ${other}` }).hasAttribute('disabled')).toBe(
      false,
    );
  });

  it('drops the pick when the picked unit is clicked again', () => {
    const state = ffa37();
    show(state);
    fireEvent.click(toggles()[0]);
    const [first] = unitsIn(state, 1, 1);
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    expect(
      screen.getByRole('button', { name: `Pick ${first} for a swap` }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('swaps the two rows with no confirm when nothing is scored, marks both ✋ and stays in swap mode', () => {
    const state = ffa37();
    show(state);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 3)[0]];
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));

    expect(confirm).not.toHaveBeenCalled();
    expect(roomOf(latest, 1, first)).toBe(3);
    expect(roomOf(latest, 1, second)).toBe(1);
    expect(screen.getAllByTitle('Set by organiser')).toHaveLength(2);
    expect(toggles()[0].getAttribute('aria-pressed')).toBe('true');
    // The pick is cleared: every unit of the round is a first pick again.
    expect(
      screen.getByRole('button', { name: `Pick ${first} for a swap` }).getAttribute('aria-pressed'),
    ).toBe('false');
  });

  it('hands over a swap that can be run again once another admin has typed a score', () => {
    const state = ffa37();
    show(state);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 3)[0]];
    const before = latest;
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
    const key = `${roomKeyPrefix(1, 2)}p0`;

    const again = (handed as (current: TournamentState) => TournamentState)({
      ...before,
      scores: { ...before.scores, [key]: 9 },
    });

    expect(again.scores[key]).toBe(9);
    expect(roomOf(again, 1, first)).toBe(3);
  });

  it.each([31, 37, 43, 53])(
    'does not clear a score stored since the press that the admin was not asked about (%i players)',
    (count) => {
      const setup = { ...newTournamentSetup(), qualAdv: '16' };
      const built = buildState({ label: `FFA ${count}`, count, setup, teams: false }) as TournamentState;
      const state = { ...built, started: true };
      show(state);
      fireEvent.click(toggles()[0]);
      const [first, second] = [unitsIn(state, 0, 1)[0], unitsIn(state, 0, 2)[0]];
      const before = latest;
      fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
      fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
      const theirs = { ...before, scores: { ...before.scores, [`${roomKeyPrefix(0, 1)}p1`]: 120 } };

      expect((handed as (current: TournamentState) => TournamentState)(theirs)).toBe(theirs);
    },
  );

  it('clears only the scores the admin was asked about when the swap is run again', () => {
    const state = ffa37([1]);
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    show(state);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 3)[0]];
    const before = latest;
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
    const again = handed as (current: TournamentState) => TournamentState;
    const [asked] = Object.keys(before.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 1)));
    const changed = { ...before, scores: { ...before.scores, [asked]: 999 } };

    expect(again(before).scores[asked]).toBeUndefined();
    expect(again(changed)).toBe(changed);
  });

  it('puts each swapped unit in the other unit room card', () => {
    const state = ffa37();
    show(state);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 3)[0]];
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
    const cardTextOf = (name: string) =>
      screen
        .getByRole('button', { name: `Pick ${name} for a swap` })
        .closest('[class*="outline-cfp-game-frame"]')?.textContent ?? '';
    expect(cardTextOf(first)).toContain('Room C');
    expect(cardTextOf(second)).toContain('Room A');
  });
});

describe('a bye', () => {
  it('can be picked and swapped with a unit of a room', () => {
    const state = scoreThenPress(
      scoreThenPress(
        buildState({
          label: '1v1 43',
          count: 43,
          teams: false,
          setup: {
            gameFormat: 'individual-1v1',
            poolingPhase: 'none',
            qualAdv: '16',
            scheduleLogic: 'single-elimination',
          },
        }) as TournamentState,
      ),
    );
    const round = state.curRound;
    const holder = state.byes[round][0];
    const roomUnit = unitsIn(state, round, 3)[0];
    show(state);
    fireEvent.click(toggles()[0]);
    fireEvent.click(screen.getByRole('button', { name: `Pick ${holder} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${holder} with ${roomUnit}` }));
    expect(latest.byes[round]).toEqual([roomUnit]);
    expect(roomOf(latest, round, holder)).toBe(3);
    // Both units show the ✋ mark: the one now in the room and the one now on the bye.
    expect(screen.getAllByTitle('Set by organiser')).toHaveLength(2);
  });
});

describe('a swap that clears a scored room', () => {
  it('asks first, and Cancel changes nothing', () => {
    const state = ffa37([1]);
    show(state);
    confirm.mockReturnValue(false);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0]];
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
    expect(confirm).toHaveBeenCalledWith(
      `Swapping ${first} and ${second} clears the Round 2 scores of Room A. Swap?`,
    );
    expect(latest.assignments[1]).toEqual(state.assignments[1]);
    expect(latest.scores).toEqual(state.scores);
  });

  it('OK clears the scored room and swaps', () => {
    const state = ffa37([1]);
    show(state);
    fireEvent.click(toggles()[0]);
    const [first, second] = [unitsIn(state, 1, 1)[0], unitsIn(state, 1, 2)[0]];
    fireEvent.click(screen.getByRole('button', { name: `Pick ${first} for a swap` }));
    fireEvent.click(screen.getByRole('button', { name: `Swap ${first} with ${second}` }));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(roomOf(latest, 1, first)).toBe(2);
    expect(Object.keys(latest.scores).filter((key) => key.startsWith(roomKeyPrefix(1, 1)))).toEqual([]);
  });
});

describe('one swap mode at a time', () => {
  it("turning on another round's toggle ends the first", () => {
    show(twoRoundsInPlay());
    const [upper, lower] = toggles();
    fireEvent.click(upper);
    expect(toggles()[0].getAttribute('aria-pressed')).toBe('true');
    expect(toggles()[1].getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(lower);
    expect(toggles()[0].getAttribute('aria-pressed')).toBe('false');
    expect(toggles()[1].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByText('Pick a unit, then one in another room or on a bye.')).toHaveLength(1);
  });

  it('turns the mode off with the same toggle', () => {
    show(ffa37());
    fireEvent.click(toggles()[0]);
    fireEvent.click(toggles()[0]);
    expect(screen.queryByText('Pick a unit, then one in another room or on a bye.')).toBeNull();
    expect(screen.queryAllByRole('button', { name: /for a swap$/ })).toHaveLength(0);
  });
});
