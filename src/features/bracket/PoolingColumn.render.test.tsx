// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureTournaments, scoreCurrentRound } from '../../../e2e/screens/fixtures';
import { built } from '../../domain/tournament/__tests__/layered-test-support';
import { generated } from '../../domain/tournament/__tests__/test-fixtures';
import type { Setup } from '../../domain/tournament/__tests__/test-fixtures';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { describeStandings } from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import { authOf, testAppContext, type AppRole } from '../../test-support/test-app';
import { AuthProvider } from '../auth/AuthProvider';
import { poolingBlockOf } from '../info/schedule-picture-pooling';
import { modelOf } from '../info/schedule-picture-test-support';
import { TournamentContext } from '../tournament/TournamentProvider';
import { BracketView } from './BracketView';
import { retiredKingsValley } from '../../domain/tournament/__tests__/retired-brackets/retired-kings-valley';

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

afterEach(cleanup);

const HIDDEN = 'max-[700px]:hidden';
const GROUPS: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'group-stage',
  oddCountStrategy: 'bye',
  scheduleLogic: 'single-elimination',
  groupSize: '4',
  qualAdv: '6',
  groupExit: 'fair-cut',
};
/** A stored 12-team Kings Valley with no pooling phase. */
const storedKings = () => retiredKingsValley(12, { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' });

/** The state of a fixture the organiser published and has not started (the screens' published fixtures). */
function publishedState(id: string): TournamentState {
  const fixture = fixtureTournaments().find((candidate) => candidate.id === id);
  if (!fixture) throw new Error(`no fixture ${id}`);
  return fixture.state;
}

const notStarted = (state: TournamentState): TournamentState => ({ ...state, started: false });
const startedAt = (state: TournamentState): TournamentState => ({ ...state, started: true });

/** The Bracket page of a tournament, as a viewer or as a Tour Host. */
function renderBracket(state: TournamentState, role: AppRole, roundNotes?: Record<string, string>) {
  const fixture = {
    id: 'pooling-column',
    state: { ...state, tournamentId: 'pooling-column' },
    status: 'published' as const,
    tabs: ['Bracket'],
    ...(roundNotes ? { roundNotes } : {}),
  };
  return render(
    <AuthProvider initialAuth={authOf(role)}>
      <TournamentContext.Provider value={testAppContext(fixture, role, 'bracket')}>
        <BracketView />
      </TournamentContext.Provider>
    </AuthProvider>,
  );
}

type View = ReturnType<typeof renderBracket>;

const columnOf = (view: View) => view.container.querySelector<HTMLElement>('[data-standings-column]');
const textsOf = (parent: Element, selector: string) =>
  Array.from(parent.querySelectorAll(selector)).map((element) => element.textContent);
const roundsRow = (view: View) => view.container.querySelector('#br-rounds') as HTMLElement;

/** The titles of the row's boxes, left to right. */
function titlesOf(view: View): string[] {
  return Array.from(roundsRow(view).children).flatMap((box) => {
    const title = box.querySelector('h2')?.textContent;
    return title ? [title] : [];
  });
}

/** The block as the column writes it: its lines, then one entry per place block with the tones of its stripe. */
function blockOf(column: HTMLElement) {
  return {
    lines: textsOf(column, 'p').filter((text) => text !== 'After the last round'),
    places: textsOf(column, 'li'),
  };
}

/** The block as the schedule picture's model writes it. */
function modelBlockOf(state: TournamentState) {
  const pooling = modelOf(state).pooling;
  return { lines: pooling?.lines, places: pooling?.afterLast.map((block) => block.lines.join('')) };
}

describe('the qualification block before the start, as a viewer', () => {
  it('stands between the last pooling round and the first bracket round of a Custom bracket, with no name', () => {
    const state = publishedState('published-upper-lower-37');
    const view = renderBracket(state, 'viewer');
    const column = columnOf(view) as HTMLElement;
    const labels = bracketRoundLabels(state);
    const last = poolingBlockOf(state)?.lastRoundIndex ?? -1;

    const titles = titlesOf(view);
    const at = titles.indexOf('Qualification');
    expect(at).toBeGreaterThan(0);
    expect(titles[at - 1]).toBe(labels[last].label);
    expect(titles[at + 1]).toBe(labels[last + 1].label);
    expect(blockOf(column)).toEqual(modelBlockOf(state));
    expect(blockOf(column).places.length).toBeGreaterThan(1);
    expect(column.textContent).toContain('After the last round');
    expect(view.container.textContent).not.toMatch(/Player \d\d/);
    expect(column.textContent).not.toContain('Standings start after');
  });

  it('says "3 groups" for a group stage and shows no name, though the groups exist', () => {
    const state = publishedState('published-groups-1v1-13');
    const view = renderBracket(state, 'viewer');
    const column = columnOf(view) as HTMLElement;

    expect(column.querySelector('h2')?.textContent).toBe('Groups');
    expect(blockOf(column).lines).toContain('3 groups');
    expect(blockOf(column)).toEqual(modelBlockOf(state));
    expect(view.container.textContent).not.toMatch(/Player \d\d/);
  });

  it('shows the two tones of a place that only some of its units reach, the green one on top', () => {
    const view = renderBracket(notStarted(generated(13, GROUPS)), 'viewer');
    const rows = Array.from((columnOf(view) as HTMLElement).querySelectorAll('li'));
    const tonesOf = (row: Element) =>
      Array.from(row.firstElementChild?.children ?? []).map((stripe) => stripe.className);

    const twoTone = rows.filter((row) => tonesOf(row).length === 2);
    expect(twoTone.length).toBeGreaterThan(0);
    expect(tonesOf(twoTone[0])[0]).toContain('bg-cfp-green');
    expect(tonesOf(twoTone[0])[1]).toContain('bg-cfp-red');
    expect(rows.filter((row) => tonesOf(row).length === 1).length).toBeGreaterThan(0);
  });

  it.each([31, 43, 53])('writes the lines and places of the picture for a layered bracket of %i', (count) => {
    const state = notStarted(built(count));
    const view = renderBracket(state, 'viewer');

    expect(blockOf(columnOf(view) as HTMLElement)).toEqual(modelBlockOf(state));
    expect(view.container.textContent).not.toMatch(/Player \d\d/);
  });

  it('shows a Warm-up block of a tournament with warm-ups only: everyone goes on', () => {
    const state = notStarted(storedKings());
    const view = renderBracket(state, 'viewer');
    const column = columnOf(view) as HTMLElement;
    const labels = bracketRoundLabels(state);
    const last = poolingBlockOf(state)?.lastRoundIndex ?? -1;

    const titles = titlesOf(view);
    const at = titles.indexOf('Warm-up');
    expect(at).toBeGreaterThan(0);
    expect(titles[at - 1]).toBe(labels[last].label);
    expect(blockOf(column)).toEqual(modelBlockOf(state));
    expect(column.textContent).toContain('Everyone → ');
    expect(column.textContent).toContain('Not counted');
  });
});

describe('the qualification block as an admin and once the tournament has started', () => {
  it('shows an admin the same block and the names in Round 1', () => {
    const state = publishedState('published-upper-lower-37');
    const view = renderBracket(state, 'admin');

    expect(blockOf(columnOf(view) as HTMLElement)).toEqual(modelBlockOf(state));
    expect(view.container.textContent).toMatch(/Player \d\d/);
  });

  it('shows an admin a group stage the same way', () => {
    const state = publishedState('published-groups-1v1-13');
    const view = renderBracket(state, 'admin');

    expect(blockOf(columnOf(view) as HTMLElement).lines).toContain('3 groups');
    expect(view.container.textContent).toMatch(/Player \d\d/);
  });

  it('keeps the block after the start while nothing is scored, for a viewer and an admin', () => {
    const state = startedAt(publishedState('published-upper-lower-37'));
    for (const role of ['viewer', 'admin'] as const) {
      const view = renderBracket(state, role);
      const column = columnOf(view) as HTMLElement;
      expect(column.textContent).toContain('After the last round');
      expect(blockOf(column)).toEqual(modelBlockOf(state));
      view.unmount();
    }
  });

  it('shows the standings rows, and no block, once the first score is in', () => {
    const state = scoreCurrentRound(startedAt(publishedState('published-upper-lower-37')), {
      seed: 1,
      rooms: [1],
    });
    for (const role of ['viewer', 'admin'] as const) {
      const view = renderBracket(state, role);
      const column = columnOf(view) as HTMLElement;
      expect(column.textContent).not.toContain('After the last round');
      expect(column.textContent).toMatch(/Player \d\d/);
      expect(column.querySelector('li')).toBeNull();
      view.unmount();
    }
  });

  it('shows the standings of a group stage once its first score is in', () => {
    const state = scoreCurrentRound(startedAt(publishedState('published-groups-1v1-13')), {
      seed: 1,
      rooms: [1],
    });
    const column = columnOf(renderBracket(state, 'admin')) as HTMLElement;

    expect(column.textContent).not.toContain('After the last round');
    expect(column.textContent).toMatch(/Group A/);
  });

  it('leaves out the Warm-up block once the tournament has started', () => {
    for (const role of ['viewer', 'admin'] as const) {
      const view = renderBracket(startedAt(storedKings()), role);
      expect(columnOf(view)).toBeNull();
      expect(titlesOf(view)).not.toContain('Warm-up');
      view.unmount();
    }
  });

  it('shows an admin the Warm-up block before the start', () => {
    const view = renderBracket(notStarted(storedKings()), 'admin');
    expect(columnOf(view)?.querySelector('h2')?.textContent).toBe('Warm-up');
  });

  it('shows nothing for a tournament with no pooling rounds', () => {
    // The warm-ups of a knock-out are dropped: its first round is then a room round, not a pooling one.
    const knockOut = generated(16, {
      gameFormat: 'ffa-individual',
      poolingPhase: 'none',
      scheduleLogic: 'single-elimination',
    });
    const noPooling = { ...knockOut, rounds: knockOut.rounds.slice(2), curRound: 0 };

    expect(poolingBlockOf(knockOut)).not.toBeNull();
    expect(poolingBlockOf(noPooling)).toBeNull();
    expect(columnOf(renderBracket(notStarted(noPooling), 'viewer'))).toBeNull();
  });
});

describe('the qualification block when a bye already earns points', () => {
  // An odd head-to-head table or Swiss gives Round 1's bye its points at the start: the table reads "live" with no score.
  const SETUPS: Array<[string, number, Setup]> = [
    [
      'a 1v1 Swiss of 37',
      37,
      {
        gameFormat: 'individual-1v1',
        poolingPhase: 'swiss',
        scheduleLogic: 'single-elimination',
        oddCountStrategy: 'bye',
      },
    ],
    [
      'a 1v1 table of 31',
      31,
      {
        gameFormat: 'individual-1v1',
        poolingPhase: 'qual-table',
        qualAdv: '16',
        scheduleLogic: 'single-elimination',
        oddCountStrategy: 'bye',
      },
    ],
    [
      'a 3v3 table of 13 teams',
      13,
      {
        gameFormat: 'team-3v3',
        poolingPhase: 'qual-table',
        qualAdv: '8',
        scheduleLogic: 'single-elimination',
        oddCountStrategy: 'bye',
      },
    ],
  ];

  it.each(SETUPS)(
    'keeps the block for %s, started with no score, and the standings after the first score',
    (_name, count, setup) => {
      const state = startedAt(generated(count, setup));
      const display = describeStandings(state);
      // The scenario is the one that fooled the table's own phase: nothing scored, yet the table is live.
      expect(display?.phase).toBe('live');

      for (const role of ['viewer', 'admin'] as const) {
        const view = renderBracket(state, role);
        const column = columnOf(view) as HTMLElement;
        expect(column.textContent).toContain('After the last round');
        expect(column.querySelector('li')).not.toBeNull();
        expect(view.getAllByRole('tab').map((tab) => tab.textContent)).toContain(
          column.querySelector('h2')?.textContent,
        );
        view.unmount();
      }

      const scored = scoreCurrentRound(state, { seed: 1, rooms: [1] });
      const view = renderBracket(scored, 'viewer');
      expect(columnOf(view)?.textContent).not.toContain('After the last round');
      expect(columnOf(view)?.querySelector('li')).toBeNull();
    },
  );

  it('gives the phone strip the same answer: the item taps open the block, then the standings', () => {
    const state = startedAt(generated(37, SETUPS[0][2]));
    const view = renderBracket(state, 'viewer');
    fireEvent.click(view.getByRole('tab', { name: /^(Swiss|Qualification|Groups)$/ }));
    expect(columnOf(view)?.className).not.toContain(HIDDEN);
    expect(columnOf(view)?.textContent).toContain('After the last round');
    view.unmount();

    const scored = renderBracket(scoreCurrentRound(state, { seed: 1, rooms: [1] }), 'viewer');
    fireEvent.click(scored.getByRole('tab', { name: /^(Swiss|Qualification|Groups)$/ }));
    expect(columnOf(scored)?.textContent).not.toContain('After the last round');
  });
});

describe('the qualification block with an entry round', () => {
  // Round 1 of an entry round does not count. Once it is scored and Round 2 is drawn, the 37th player's bye makes the
  // table `live`, yet no counted score is in.
  const entryRound = () => ({
    ...generated(37, { gameFormat: 'individual-1v1', poolingPhase: 'none', scheduleLogic: 'layered' }),
    started: true,
  });
  const roundTwo = () => {
    const advanced = advanceTournamentRound(scoreCurrentRound(entryRound(), { seed: 1 }));
    if (advanced.status !== 'advanced') throw new Error('Round 2 was not drawn');
    return advanced.state;
  };

  it('keeps the block while only Round 1, which does not count, is scored, and after Round 2 is drawn', () => {
    const scoredRoundOne = scoreCurrentRound(entryRound(), { seed: 1 });
    expect(columnOf(renderBracket(scoredRoundOne, 'viewer'))?.textContent).toContain('After the last round');
    cleanup();

    const drawn = roundTwo();
    expect(describeStandings(drawn)?.phase).toBe('live');
    const column = columnOf(renderBracket(drawn, 'viewer')) as HTMLElement;
    expect(column.querySelector('h2')?.textContent).toBe('Entry round');
    expect(column.textContent).toContain('After the last round');
    expect(column.querySelector('li')).not.toBeNull();
  });

  it('shows the standings once the first room of Round 2 is complete', () => {
    const scored = scoreCurrentRound(roundTwo(), { seed: 2, rooms: [1] });
    const column = columnOf(renderBracket(scored, 'viewer')) as HTMLElement;

    expect(column.textContent).not.toContain('After the last round');
    expect(column.querySelector('li')).toBeNull();
  });
});

describe("the qualification block and the rounds' settings band", () => {
  const state = publishedState('published-upper-lower-37');
  const NOTES = { 'Round 1': 'Map: **Large**' };

  it('has an empty settings band when the rounds have settings, so its box starts level with their rooms', () => {
    const column = columnOf(renderBracket(state, 'viewer', NOTES)) as HTMLElement;

    expect(column.children).toHaveLength(3);
    expect(column.children[0].className).toContain('rounded-b-none');
    expect(column.children[1].className).toContain('min-h-14.75');
    expect(column.children[2].textContent).toContain('After the last round');
  });

  it('has none when no round has settings', () => {
    const column = columnOf(renderBracket(state, 'viewer')) as HTMLElement;

    expect(column.children).toHaveLength(2);
    expect(column.children[0].className).not.toContain('rounded-b-none');
  });
});

describe('the qualification block on the phone strip', () => {
  const tabsOf = (view: View) => view.getAllByRole('tab');
  const selected = (view: View) => tabsOf(view).filter((tab) => tab.getAttribute('aria-selected') === 'true');

  it('gives a viewer before the start a Qualification item after the last pooling round, the strip opening on Round 1', () => {
    const state = publishedState('published-upper-lower-37');
    const view = renderBracket(state, 'viewer');
    const names = tabsOf(view).map((tab) => tab.textContent);
    const labels = bracketRoundLabels(state);
    const last = poolingBlockOf(state)?.lastRoundIndex ?? -1;

    expect(names.indexOf('Qualification')).toBe(names.indexOf(labels[last].label) + 1);
    expect(names[names.indexOf('Qualification') + 1]).toBe(labels[last + 1].label);
    expect(selected(view).map((tab) => tab.textContent)).toEqual(['Round 1']);
    expect(columnOf(view)?.className).toContain(HIDDEN);
  });

  it('shows the block when the item is tapped, and hides it again for another', () => {
    const view = renderBracket(publishedState('published-upper-lower-37'), 'viewer');

    fireEvent.click(view.getByRole('tab', { name: 'Qualification' }));
    expect(selected(view).map((tab) => tab.textContent)).toEqual(['Qualification']);
    expect(columnOf(view)?.className).not.toContain(HIDDEN);
    expect(columnOf(view)?.textContent).toContain('After the last round');

    fireEvent.click(view.getByRole('tab', { name: 'Round 1' }));
    expect(columnOf(view)?.className).toContain(HIDDEN);
  });

  it('has a Warm-up item for a viewer before the start, and none once started', () => {
    const before = renderBracket(notStarted(storedKings()), 'viewer');
    expect(tabsOf(before).map((tab) => tab.textContent)).toContain('Warm-up');
    before.unmount();

    const after = renderBracket(startedAt(storedKings()), 'viewer');
    expect(tabsOf(after).map((tab) => tab.textContent)).not.toContain('Warm-up');
  });
});
