// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import { WaterfallPanel } from './WaterfallPanel';

const form = vi.hoisted(() => ({ graph: '' }));

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: createDefaultTournamentState(),
    setup: createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      poolingPhase: 'none',
      waterfallGraph: form.graph,
    }),
  }),
}));
vi.mock('./useWaterfallNumbering', () => ({
  useSetupNumbering: () => ({ firstRoundNumber: 3, changeGraph: () => {}, pictureError: '' }),
}));

afterEach(cleanup);

/** One entry room of `size`, its top 8 to the Final. */
const oneRoomOf = (size: number) =>
  `ROUNDS:\nSemi B = ${size}\nFinal = 8 FINAL\n\nROUTES:\nSemi B: 1-8->Final`;

function panel(graph: string) {
  form.graph = graph;
  return render(<WaterfallPanel />);
}

const note = (container: HTMLElement) => container.querySelector('#waterfall-room-note')?.textContent ?? null;

describe('the Custom bracket panel and rooms of a last-resort size', () => {
  it('accepts a room of 9 and says so in a note under the graph', () => {
    const { container } = panel(oneRoomOf(9));
    expect(screen.getByText('Ready to generate.')).toBeTruthy();
    expect(note(container)).toBe('Rooms of 9 in Semi B: rooms outside 6 to 8 are a last resort.');
  });

  it('refuses a room of 11, with the sizes it takes and no note', () => {
    const { container } = panel(oneRoomOf(11));
    expect(
      screen.getByText(
        'Round "Semi B" declares a room of size 11; this format\'s rooms hold 6 to 8 players, or 4, 5, 9 or 10 as a last resort.',
      ),
    ).toBeTruthy();
    expect(note(container)).toBeNull();
  });

  it('shows no note for a graph of normal rooms', () => {
    expect(note(panel(oneRoomOf(8)).container)).toBeNull();
  });
});

const cutNote = (container: HTMLElement) =>
  container.querySelector('#waterfall-fair-cut-note')?.textContent ?? null;

describe('the Custom bracket panel and the fair cut', () => {
  it('lists the rounds whose rooms share one boundary', () => {
    const graph = `ROUNDS:\nR1 = 2x8\nFinal = 8 FINAL\n\nROUTES:\nR1.A: 1-4->Final, 5-8->eliminated\nR1.B: 1-4->Final, 5-8->eliminated`;
    expect(cutNote(panel(graph).container)).toBe(
      'If the rooms of R1 play with different numbers, the fair cut shares their seats (★).',
    );
  });

  it('shows no note for a graph of one-room rounds', () => {
    expect(cutNote(panel(oneRoomOf(8)).container)).toBeNull();
  });
});
