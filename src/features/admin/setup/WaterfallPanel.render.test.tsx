// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import { WaterfallGraphEditor } from '../waterfall/WaterfallGraphEditor';
import { WaterfallPanel } from './WaterfallPanel';

const form = vi.hoisted((): { graph: string; registered: number; pooling: 'none' | 'qual-table' } => ({
  graph: '',
  registered: 0,
  pooling: 'none',
}));

// jsdom has neither: the width the editor asks about, and the scroll it then does.
const viewport = vi.hoisted(() => ({ phone: false }));
window.matchMedia = (query) => ({ matches: viewport.phone && query === '(width < 700px)' }) as MediaQueryList;
const scrollIntoView = vi.fn();
Element.prototype.scrollIntoView = scrollIntoView;

vi.mock('../../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({
    state: createDefaultTournamentState({ confirmedCount: form.registered }),
    setup: createDefaultSetup({
      gameFormat: 'ffa-individual',
      scheduleLogic: 'waterfall-bracket',
      poolingPhase: form.pooling,
      waterfallGraph: form.graph,
    }),
  }),
}));
vi.mock('./useWaterfallNumbering', () => ({
  useSetupNumbering: () => ({ firstRoundNumber: 3, changeGraph: () => {}, pictureError: '' }),
}));

afterEach(() => {
  cleanup();
  form.registered = 0;
  form.pooling = 'none';
  viewport.phone = false;
  scrollIntoView.mockClear();
});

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

/** The panel of a graph fed by a qualification table, with `registered` players. */
function qualPanel(graph: string, registered: number) {
  form.pooling = 'qual-table';
  form.registered = registered;
  return panel(graph);
}

/** A graph the organiser is half way through: nothing is routed into Semi B, and Lower is half filled. */
const halfEdited = (lower: number, lowerRanks: string) => `ROUNDS:
R1 = 2x8
Lower = ${lower === 12 ? '2x6' : lower}
Semi A = 8
Semi B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->R1, 17-24->Lower
R1.A: 1-4->Semi A
R1.B: 1-4->Semi A
${lowerRanks}
Semi A: 1-3->Final`;

const HALF_EDITED = halfEdited(12, 'Lower.A: 1-2->Final\nLower.B: 1-2->Final');

const problemLines = () => screen.getAllByRole('listitem').map((line) => line.textContent);
const openRound = () => screen.getByLabelText<HTMLInputElement>('Name').value;

describe('the Custom bracket panel and a graph with mistakes', () => {
  it('lists every mistake in order, and a line opens its round', () => {
    qualPanel(HALF_EDITED, 37);
    expect(screen.getByText('4 things to fix')).toBeTruthy();
    expect(problemLines()).toEqual([
      expect.stringMatching(/^Round "Semi B" has nothing routing into it/),
      expect.stringMatching(/^Round "Semi B" sends nobody on/),
      expect.stringMatching(/^Round "Lower" declares 12 places .* only 8/),
      expect.stringMatching(/^Round "Final" declares 8 places .* only 7/),
    ]);
    fireEvent.click(screen.getByRole('button', { name: /^Round "Lower" declares/ }));
    expect(openRound()).toBe('Lower');
  });

  it('drops the line of a mistake that is put right', () => {
    qualPanel(halfEdited(8, 'Lower: 1-4->Final'), 37);
    expect(screen.getByText('3 things to fix')).toBeTruthy();
    expect(problemLines()).toEqual([
      expect.stringMatching(/^Round "Semi B" has nothing routing into it/),
      expect.stringMatching(/^Round "Semi B" sends nobody on/),
      expect.stringMatching(/^Round "Final" declares 8 places .* only 7/),
    ]);
  });

  it('opens the standings entry from a line about the Qual line', () => {
    qualPanel(HALF_EDITED, 20);
    const table = screen.getByRole('button', { name: /^Qualification table.*sent on$/ });
    fireEvent.click(screen.getByRole('button', { name: /^Round "Lower" declares/ }));
    expect(table.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: /only 20 players are registered/ }));
    expect(table.getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a mistake about no one round as plain text', () => {
    panel('ROUNDS:\nA = 8\nB = 8\nFinal = 8 FINAL\n\nROUTES:\nA: 1-4->Final\nB: 1-4->Final');
    expect(screen.getByText('1 thing to fix')).toBeTruthy();
    expect(problemLines()).toEqual([expect.stringMatching(/^More than one round has no incoming routes/)]);
    expect(screen.queryByRole('button', { name: /^More than one round/ })).toBeNull();
  });

  it('shows a mistake about a Qual line the draft has no entry for as plain text', () => {
    editor({
      entrantCount: 8,
      text: 'ROUNDS:\nR1 = 8\nFinal = 8 FINAL\n\nROUTES:\nQual: 1-8->R1\nR1: 1-8->Final',
    });
    expect(problemLines()).toEqual([expect.stringMatching(/remove the Qual line/)]);
    expect(screen.queryByRole('button', { name: /remove the Qual line\.?$/ })).toBeNull();
  });
});

/** What the last scroll brought into view. */
const scrolledTo = () => scrollIntoView.mock.contexts.at(-1) as HTMLElement;
const lowerProblem = () => fireEvent.click(screen.getByRole('button', { name: /^Round "Lower" declares/ }));

describe('tapping a listed mistake on a phone', () => {
  it('brings the editor of its round into view, also when that round is already open', () => {
    viewport.phone = true;
    qualPanel(HALF_EDITED, 37);
    lowerProblem();
    expect(openRound()).toBe('Lower');
    expect(scrolledTo().contains(screen.getByLabelText('Name'))).toBe(true);
    expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: 'smooth', block: 'start' });
    lowerProblem();
    expect(scrollIntoView).toHaveBeenCalledTimes(2);
  });

  it('brings the standings entry into view from a line about the Qual line', () => {
    viewport.phone = true;
    qualPanel(HALF_EDITED, 20);
    fireEvent.click(screen.getByRole('button', { name: /only 20 players are registered/ }));
    expect(scrolledTo().textContent).toMatch(/^Qualification table/);
  });

  it('leaves room above for the sticky header', () => {
    viewport.phone = true;
    const header = document.body.appendChild(document.createElement('div'));
    header.setAttribute('data-sticky-top', '');
    Object.defineProperty(header, 'offsetHeight', { value: 104 });
    qualPanel(HALF_EDITED, 37);
    lowerProblem();
    expect(scrolledTo().style.scrollMarginTop).toBe('104px');
    header.remove();
  });

  it('does not scroll for a round picked in the round list', () => {
    viewport.phone = true;
    qualPanel(HALF_EDITED, 37);
    openFromList('Lower');
    expect(openRound()).toBe('Lower');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });

  it('does not scroll on a wide screen', () => {
    qualPanel(HALF_EDITED, 37);
    lowerProblem();
    expect(openRound()).toBe('Lower');
    expect(scrollIntoView).not.toHaveBeenCalled();
  });
});

/** Five rooms of 8 whose last four send their 8th to X: with fewer than 40 players the rooms are drawn short. */
const fiveRooms = (players: number, finalSize = 8) => `ROUNDS:
R1 = 5x8
X = 4 RANKING
Semi = 7+7+6
Final = ${finalSize} FINAL

ROUTES:
Qual: 1-${players}->R1
R1.A: 1-4->Semi
R1.B: 1-4->Semi, 8->X
R1.C: 1-4->Semi, 8->X
R1.D: 1-4->Semi, 8->X
R1.E: 1-4->Semi, 8->X
Semi.A: 1-3->Final
Semi.B: 1-3->Final
Semi.C: 1-2->Final`;

const emptySeats = () => screen.queryByText(/^Some rooms will have empty seats/)?.textContent ?? null;

describe('the Custom bracket panel and a short entry round', () => {
  it('names the rounds drawn smaller than declared, with their badge grey', () => {
    qualPanel(fiveRooms(37), 37);
    expect(screen.getByText('Ready to generate.')).toBeTruthy();
    expect(emptySeats()).toBe(
      'Some rooms will have empty seats: R1 8 + 8 + 7 + 7 + 7 instead of 5 × 8, X 1 instead of 4.',
    );
    expect(screen.getByText('37 / 40').className).toContain('bg-surface-hover');
  });

  it('counts the players who arrive in the badge of a later short round, as the note does', () => {
    qualPanel(fiveRooms(37), 37);
    expect(emptySeats()).toContain('X 1 instead of 4');
    expect(screen.getByText('1 / 4').className).toContain('bg-surface-hover');
  });

  it('shows the badge red while the graph does not add up', () => {
    qualPanel(fiveRooms(37, 10), 37);
    expect(screen.getByText('1 thing to fix')).toBeTruthy();
    expect(screen.getByText('37 / 40').className).toContain('bg-danger-soft');
    expect(emptySeats()).toBeNull();
  });

  it('counts the routed places while the graph does not add up', () => {
    qualPanel(fiveRooms(37, 10), 37);
    expect(screen.getByText('4 / 4').className).toContain('bg-success-soft');
    expect(screen.queryByText('1 / 4')).toBeNull();
  });

  it('shows no note when every room is full', () => {
    qualPanel(fiveRooms(40), 40);
    expect(screen.getByText('Ready to generate.')).toBeTruthy();
    expect(emptySeats()).toBeNull();
    expect(screen.getByText('4 / 4').className).toContain('bg-success-soft');
  });
});

const seatingHelp = () => screen.queryByText(/^Players who arrive here are spread evenly over the rooms\./);

/** The editor of a graph with a round of two rooms, a round of one and a Final of two. */
function editor(props: Partial<Parameters<typeof WaterfallGraphEditor>[0]> = {}) {
  render(
    <WaterfallGraphEditor
      entrantCount={16}
      firstRoundNumber={1}
      onChange={() => {}}
      roomSize={{ min: 6, max: 8, ideal: 8 }}
      text={'ROUNDS:\nR1 = 2x8\nSemi = 8\nFinal = 2x8 FINAL\n\nROUTES:\nR1.A: 1-4->Semi'}
      {...props}
    />,
  );
}

const openFromList = (label: string) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${label}`) }));

describe('the help line on seating', () => {
  it('shows for a round of several rooms, not for one room or the Final', () => {
    editor();
    expect(seatingHelp()).toBeTruthy();
    openFromList('Semi');
    expect(seatingHelp()).toBeNull();
    openFromList('Final');
    expect(seatingHelp()).toBeNull();
  });

  it.each([
    ['a round that has started', { lockedRounds: new Set(['R1']) }],
    ['a read-only editor', { readOnly: true }],
    ['rounds not played in columns', { showColumns: false }],
  ])('does not show for %s', (_case, props) => {
    editor(props);
    expect(seatingHelp()).toBeNull();
  });
});
