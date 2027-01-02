// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeQualificationStandings } from '../../../domain/tournament/advancement';
import {
  indexOf,
  playColumns,
  playToBracketEntry,
} from '../../../domain/tournament/__tests__/dependency-play-fixtures';
import { loadStored } from '../../../domain/tournament/__tests__/old-tournaments-pins';
import { pressNextRound } from '../../../domain/tournament/__tests__/play-through';
import {
  ALL_ROUTED_GRAPHS,
  buildQualWaterfall,
  withoutDependencyPlay,
} from '../../../domain/tournament/__tests__/qual-waterfall';
import {
  generatedState,
  rosterFor,
  startedState,
  testRuntime,
} from '../../../domain/tournament/__tests__/test-fixtures';
import { generateTournament } from '../../../domain/tournament/generation';
import { scoreKeysForPosition } from '../../../domain/tournament/scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import type { TournamentState } from '../../../domain/tournament/types';
import { removeRosterUnit } from '../../../domain/tournament/unit-removal';
import { RunningWaterfallPanel } from './RunningWaterfallPanel';

const app = vi.hoisted((): { state: unknown; updateState: ReturnType<typeof vi.fn> } => ({
  state: null,
  updateState: vi.fn(),
}));

// jsdom has no matchMedia: the editor asks it for the screen's width when a listed mistake is clicked.
window.matchMedia ??= () => ({ matches: false }) as MediaQueryList;

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => app,
}));

afterEach(() => {
  cleanup();
  app.updateState.mockReset();
});

/** X is declared first, so it is drawn when the bracket is entered and Y waits. */
function graph(line: string): string {
  return `
ROUNDS:
X = 8
Y = 8
Final = 8 FINAL

ROUTES:
Qual: ${line}
X: 1-4->Final, 5-8->eliminated
Y: 1-4->Final, 5-8->eliminated
`;
}

/** 31 units with the winners of the three rooms of 8 level, so places 1, 2 and 3 are, and the bracket entered. */
function entered(line: string): TournamentState {
  const start = buildQualWaterfall(31, graph(line), { qualRoundsOverride: '1', nonCountingRounds: '0' });
  const scores = { ...start.scores };
  start.rounds[0].rooms.forEach((seats, index) => {
    const room = index + 1;
    const values =
      seats === 8
        ? [100, 70 + room, 60 - room, 50 + 3 * room, 40 - 3 * room, 22 + 2 * room, 20 - 2 * room, 10]
        : [90, 65, 55, 45, 35, 25, 15];
    values.forEach((value, position) => {
      const [key] = scoreKeysForPosition({
        roundIndex: 0,
        room,
        position,
        numGames: 1,
        teamSize: undefined,
      });
      scores[key] = value;
    });
  });
  return pressNextRound({ ...start, scores });
}

function open(state: TournamentState): TournamentState {
  app.state = state;
  render(<RunningWaterfallPanel state={state} />);
  return state;
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

function sendRank(rank: number, destination: string): void {
  press(new RegExp(`^Qualification table, rank ${rank}, `));
  fireEvent.change(screen.getByLabelText('Send selected ranks to'), { target: { value: destination } });
}

const placesOf = (state: TournamentState) => computeQualificationStandings(state).map((entry) => entry.name);

describe('saving a running graph that splits level units', () => {
  it('asks first: Cancel saves nothing and keeps the draft, Continue saves', () => {
    const [first, second, third] = placesOf(open(entered('1-8->Y, 9-16->X')));
    press('Edit graph');
    sendRank(3, 'eliminated');
    sendRank(17, 'Y');
    press('Save');

    const asked = `${first}, ${second} and ${third} finished level, and nobody has decided between them. This save sends ${first} (1st) to Y, ${second} (2nd) to Y and ${third} (3rd) out. To choose otherwise, cancel and swap their places in the graph.`;
    expect(screen.getByText(asked)).toBeTruthy();
    expect(screen.queryByText(/This re-draws/)).toBeNull();

    // The box's own Cancel: the editor stays open.
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    expect(screen.queryByText(asked)).toBeNull();
    expect(app.updateState).not.toHaveBeenCalled();
    press('Save');
    expect(screen.getByText(asked)).toBeTruthy();

    press('Continue');
    expect(app.updateState).toHaveBeenCalledTimes(1);
    const saved = app.updateState.mock.calls[0][0] as TournamentState;
    expect(saved.settings?.waterfallGraph).toContain('Qual: 1-2,4-8,17->Y');
  });

  it('asks about a re-draw and a split in one box', () => {
    const [first, second, third] = placesOf(open(entered('1-8->X, 9-16->Y')));
    press('Edit graph');
    sendRank(3, 'Y');
    sendRank(9, 'X');
    press('Save');

    const split = screen.getByText(
      `${first}, ${second} and ${third} finished level, and nobody has decided between them. This save sends ${first} (1st) to X, ${second} (2nd) to X and ${third} (3rd) to Y. To choose otherwise, cancel and swap their places in the graph.`,
    );
    expect(screen.getByText(/This re-draws "X"'s rooms/).parentElement).toBe(split.parentElement);
    expect(screen.getAllByRole('button', { name: 'Continue' })).toHaveLength(1);
  });
});

describe('the status box of a running graph', () => {
  it('shows no box for a valid graph until it is edited, and never "Ready to generate."', () => {
    open(entered('1-8->X, 9-16->Y'));
    // The box sits above this heading: with no box, not even an empty one, nothing does.
    const aboveTheRoutes = () => screen.getByText('Where everyone goes').previousElementSibling;
    expect(aboveTheRoutes()).toBeNull();
    expect(screen.queryByText('Ready to generate.')).toBeNull();
    expect(screen.queryByText('The graph adds up.')).toBeNull();
    expect(screen.queryByText(/ to fix$/)).toBeNull();

    press('Edit graph');
    expect(aboveTheRoutes()?.textContent).toBe('The graph adds up.');
    expect(screen.queryByText('Ready to generate.')).toBeNull();
  });

  it('shows the error of a graph that routes more places than are left, before any edit', () => {
    const start = buildQualWaterfall(37, ALL_ROUTED_GRAPHS[37]);
    open(removeRosterUnit(start, 'P37'));
    expect(screen.getByText(/ to fix$/)).toBeTruthy();
  });

  it('opens the round of a listed mistake before any edit', () => {
    // A 4th place that goes nowhere leaves the Final 2 short, as a graph generated before that was refused can.
    const state = entered('1-8->X, 9-16->Y');
    const rounds = state.rounds.map((round) => ({
      ...round,
      waterfallRoutes: round.waterfallRoutes?.map((room) =>
        room.map((to, rank) => (rank === 3 ? 'eliminated' : to)),
      ),
    }));
    open({ ...state, rounds });
    const final = screen.getByRole('button', { name: /^Final/ });
    expect(final.getAttribute('aria-pressed')).toBe('false');
    press(/^Round "Final" declares 8 places/);
    expect(final.getAttribute('aria-pressed')).toBe('true');
  });
});

/** A started bracket of 31 that the app wrote, its first bracket rounds drawn and not scored. */
function appWritten(scheduleLogic: 'layered' | 'ladder'): TournamentState {
  const form = createDefaultSetup({ scheduleLogic, poolingPhase: 'qual-table' });
  const current = createDefaultTournamentState({
    confirmedCount: 31,
    players: rosterFor(form.gameFormat, 31),
  });
  const state = generatedState(generateTournament(current, form, testRuntime()));
  return playToBracketEntry({ ...state, started: true });
}

/** A stored upper and lower bracket, frozen before its code went. */
function storedUpperLower(): TournamentState {
  const path = 'src/domain/tournament/__tests__/retired-brackets/upper-lower-31-table.json';
  return loadStored(JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8')));
}

/** The line-ups of two drawn rounds swapped: saving the same graph then re-draws them. */
function withStaleLineUps(state: TournamentState): TournamentState {
  const first = indexOf(state, 'Semi-Final A');
  const second = indexOf(state, 'Round 4 - Lower');
  const assignments = [...state.assignments];
  [assignments[first], assignments[second]] = [assignments[second], assignments[first]];
  return { ...state, assignments };
}

function expectSavedAsCustomBracket(): void {
  expect(app.updateState).toHaveBeenCalledTimes(1);
  const saved = app.updateState.mock.calls[0][0] as TournamentState;
  expect(saved.gamemodeConfig.layeredVersion).toBeUndefined();
  expect(saved.settings?.scheduleLogic).toBe('waterfall-bracket');
  expect(saved.rounds.some((round) => round.graphMatchStage !== undefined)).toBe(false);
}

describe('both saves of Edit graph make a layered bracket a Custom bracket', () => {
  it('a plain save hands over a state without the mark', () => {
    expect(open(appWritten('layered')).gamemodeConfig.layeredVersion).toBe(1);
    press('Edit graph');
    press('Save');
    expectSavedAsCustomBracket();
  });

  it('a save that re-draws asks first, and the confirmed one hands over a state without the mark', () => {
    expect(open(withStaleLineUps(appWritten('layered'))).gamemodeConfig.layeredVersion).toBe(1);
    press('Edit graph');
    press('Save');
    expect(app.updateState).not.toHaveBeenCalled();
    expect(screen.getByText(/This re-draws "Semi-Final A \+ Round 4 - Lower"/)).toBeTruthy();
    press('Continue');
    expectSavedAsCustomBracket();
  });
});

describe('what Edit graph says a save does to the bracket', () => {
  it.each(['layered', 'ladder'] as const)(
    'a %s bracket: it becomes a Custom bracket, and the app stops working the rooms out',
    (scheduleLogic) => {
      expect(open(appWritten(scheduleLogic)).settings?.scheduleLogic).toBe(scheduleLogic);
      press('Edit graph');
      expect(
        screen.getByText(
          'Saving here makes this a Custom bracket: the app stops working the rooms out when the head count changes.',
        ),
      ).toBeTruthy();
    },
  );

  it('a stored upper and lower bracket: it becomes a Custom bracket, with no word about the rooms', () => {
    open(storedUpperLower());
    press('Edit graph');
    expect(screen.getByText('Saving here makes this a Custom bracket.')).toBeTruthy();
  });

  it('a Custom bracket: nothing', () => {
    open(entered('1-8->X, 9-16->Y'));
    press('Edit graph');
    expect(screen.queryByText(/Saving here makes this a Custom bracket/)).toBeNull();
  });
});

/** A bracket the app writes, 31 players, uneven wins in the Final, played until the Final is drawn. */
function finalDrawn(scheduleLogic: 'layered' | 'ladder'): TournamentState {
  const form = createDefaultSetup({
    scheduleLogic,
    gameFormat: 'individual-1v1',
    poolingPhase: 'qual-table',
    finalsUnevenWins: 'yes',
  });
  const generated = generateTournament(
    createDefaultTournamentState({ confirmedCount: 31, players: rosterFor(form.gameFormat, 31) }),
    form,
    testRuntime(),
  );
  return playColumns(playToBracketEntry(withoutDependencyPlay(startedState(generated))));
}

describe('the uneven wins of a drawn Final', () => {
  it.each(['layered', 'ladder'] as const)('are changed in the graph panel of a %s bracket', (kind) => {
    const state = open(finalDrawn(kind));
    expect(screen.getByText('Custom bracket graph')).toBeTruthy();

    press('Edit graph');
    press(/^Semi-Final B/);
    fireEvent.change(screen.getByLabelText('Wins needed in Final, from Semi-Final B'), {
      target: { value: '3' },
    });
    press('Save');

    expect(screen.getByText('Graph saved.')).toBeTruthy();
    const saved = app.updateState.mock.calls[0][0] as TournamentState;
    const final = saved.rounds.findIndex((round) => round.isFinal);
    expect(saved.rounds[final].winTargets?.map((target) => target.wins)).toEqual([1, 3]);
    expect(saved.assignments[final].map((seat) => seat.winsNeeded).sort()).toEqual([1, 3]);
    expect(state.assignments[final].map((seat) => seat.winsNeeded).sort()).toEqual([1, 2]);
  });
});
