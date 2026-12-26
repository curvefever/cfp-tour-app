// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import {
  corrected,
  placesOf,
  seatOf,
  swapPlaces,
} from '../../domain/tournament/__tests__/past-room-fixtures';
import { withSeededRandom } from '../../domain/tournament/__tests__/seeded-random';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { pointsByHandOf } from '../../domain/tournament/hand-points';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { unitDisplay } from '../../domain/tournament/roster';
import { goBack } from '../../domain/tournament/go-back';
import { swapTeamMember } from '../../domain/tournament/member-swaps';
import { setPointsByHand } from '../../domain/tournament/points-by-hand';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { resolveTournamentTie } from '../../domain/tournament/score-edits';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { redrawAfterCorrection, wentOnBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import { swapSeats } from '../../domain/tournament/seat-swap';
import { swapIndividual } from '../../domain/tournament/unit-swaps';
import { withoutRoundsAsSent } from '../../domain/tournament/round-as-sent';
import { scoreKey, seatKeyPrefix, SHARED_TIE_MARK, TIED_UNITS_MARK } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { unfoldEverything } from '../../test-support/bracket-rows';
import { authOf, renderApp, testAppContext } from '../../test-support/test-app';
import { AuthProvider } from '../auth/AuthProvider';
import { AppShell } from '../shell/AppShell';
import { TournamentContext } from '../tournament/TournamentProvider';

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

afterEach(cleanup);

function bracketOf(
  shown: TournamentState,
  role: 'admin' | 'viewer',
  updates: TournamentState[] = [],
  handed: ((current: TournamentState) => TournamentState)[] = [],
) {
  const view = renderApp(
    {
      id: 'room-correction',
      state: { ...shown, tournamentId: 'room-correction' },
      status: 'published',
      tabs: ['Bracket'],
    },
    {
      role,
      tab: 'bracket',
      context: {
        updateState: (value) => {
          if (typeof value === 'function') handed.push(value);
          updates.push(typeof value === 'function' ? value(shown) : value);
        },
      },
    },
  );
  unfoldEverything(view.container);
  return view;
}

/** FFA of 37 through a qualification table, its Round 1 played and Round 2 in play. */
function afterFirstRound(): TournamentState {
  const built = buildState({
    label: 'FFA 37',
    count: 37,
    teams: false,
    setup: { poolingPhase: 'qual-table', qualRoundsOverride: '4', nonCountingRounds: '0', qualAdv: '24' },
  }) as TournamentState;
  return pressNextRound(scoreCurrentRound(built, 0));
}

function typeScore(view: ReturnType<typeof bracketOf>, key: string, value: string) {
  const input = view.container.querySelector<HTMLInputElement>(
    `input[data-key="${key}"]`,
  ) as HTMLInputElement;
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value } });
  fireEvent.blur(input);
}

describe('the ✎ button on a past room', () => {
  const state = afterFirstRound();

  it('is there for an admin on every room of a round that was played, and not on the round in play', () => {
    const view = bracketOf(state, 'admin');
    const buttons = view.getAllByRole('button', { name: /^Correct Room [A-Z] of / });
    expect(buttons).toHaveLength(state.rounds[0].rooms.length);
    expect(buttons[0].getAttribute('aria-label')).toBe('Correct Room A of Round 1');
  });

  it('is not shown to a viewer', () => {
    const view = bracketOf(state, 'viewer');
    expect(view.queryAllByRole('button', { name: /^Correct / })).toHaveLength(0);
  });
});

describe('the correction box', () => {
  const state = afterFirstRound();
  const open = (updates: TournamentState[]) => {
    const view = bracketOf(state, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    return view;
  };

  it('changes nothing until Save: a typed score is a draft, and Cancel drops it', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    expect(view.getByRole('button', { name: 'Save' })).toBeTruthy();
    typeScore(view, 'r0-rm1-p0', '77777');
    expect(view.container.querySelector<HTMLInputElement>('input[data-key="r0-rm1-p0"]')?.value).toBe(
      '77777',
    );
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(view.container.querySelector('input[data-key="r0-rm1-p0"]')).toBeNull();
    expect(updates).toHaveLength(0);
  });

  it('keeps the rows where they were while a score is corrected, and their places follow it', () => {
    const view = open([]);
    const rowsOf = () =>
      [...view.container.querySelectorAll<HTMLInputElement>('input[data-key^="r0-rm1-"]')].map((input) => {
        const row = input.closest('div.min-h-8') as HTMLElement;
        return { key: input.dataset.key, place: row.querySelector('span.font-bold')?.textContent };
      });
    const before = rowsOf();
    expect(before.map((row) => row.place)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
    typeScore(view, before[0].key as string, '1');
    const after = rowsOf();
    expect(after.map((row) => row.key)).toEqual(before.map((row) => row.key));
    expect(after[0].place).toBe('8');
    expect(after[1].place).toBe('1');
  });

  it('Save writes the corrected score and one record of it', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', '77777');
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(updates[0].scores['r0-rm1-p0']).toBe(77777);
    expect(updates[0].scoreCorrections).toHaveLength(1);
    expect(updates[0].scoreCorrections?.[0]).toMatchObject({ round: 0, room: 1 });
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('Save hands over a correction that can be run again on a newer tournament', () => {
    const updates: TournamentState[] = [];
    const handed: ((current: TournamentState) => TournamentState)[] = [];
    const shown = afterFirstRound();
    const view = bracketOf(shown, 'admin', updates, handed);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    typeScore(view, 'r0-rm1-p0', '77777');
    fireEvent.click(view.getByRole('button', { name: 'Save' }));

    const again = handed[0]({ ...shown, scores: { ...shown.scores, 'r1-rm1-p0': 9 } });

    expect(again.scores['r1-rm1-p0']).toBe(9);
    expect(again.scores['r0-rm1-p0']).toBe(77777);
  });

  it('a score typed level with another leaves a tie, which Save will not keep until it is decided', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    const second = state.scores['r0-rm1-p1'];
    typeScore(view, 'r0-rm1-p0', String(second));
    expect(view.getByText(/^Tied on /)).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Share points' }));
    expect(view.queryByText(/^Tied on /)).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    const shared = (Object.values(updates[0].tieResolutions) as string[][]).find((names) =>
      names.includes(SHARED_TIE_MARK),
    );
    expect(new Set(shared?.filter((name) => !name.startsWith('#'))).size).toBe(2);
  });

  it('a room with two ties asks for both, and Save keeps both decisions', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', String(state.scores['r0-rm1-p1']));
    typeScore(view, 'r0-rm1-p2', String(state.scores['r0-rm1-p3']));
    expect(view.getAllByText(/^Tied on /)).toHaveLength(2);
    fireEvent.click(view.getAllByRole('button', { name: 'Share points' })[0]);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Share points' }));
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(Object.keys(updates[0].tieResolutions)).toHaveLength(2);
  });

  it('a tie can be settled by picking who ranks next', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    typeScore(view, 'r0-rm1-p0', String(state.scores['r0-rm1-p1']));
    fireEvent.click(view.getAllByRole('button', { name: / ranks next$/ })[0]);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    // The pick is stored as in play: the ranked unit, then the record of the units that were tied.
    expect(Object.values(updates[0].tieResolutions).some((names) => names[1] === TIED_UNITS_MARK)).toBe(true);
  });
});

describe('a corrected room', () => {
  const entry = atEntry(43, UPPER_LOWER_GRAPH);
  const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
  const sent = pressNextRound(scoreRound(scoreRound(entry, r4u), r4l));
  const result = corrected(sent, swapPlaces(sent, r4u, 1, 4, 5));
  const order = placesOf(sent, r4u, 1);

  it('shows everyone the mark with its details, and the line of where its units were sent', () => {
    for (const role of ['viewer', 'admin'] as const) {
      const view = bracketOf(result, role);
      const mark = view.getAllByText('✎ corrected');
      expect(mark.length).toBeGreaterThan(0);
      expect(view.container.textContent).toContain('As sent before this correction:');
      expect(view.container.textContent).toMatch(
        new RegExp(`As sent before this correction: .*${order[3]} (to|out)`),
      );
      expect(view.container.textContent).toMatch(
        new RegExp(`As sent before this correction: .*${order[4]} (to|out)`),
      );
    }
    expect(within(bracketOf(sent, 'admin').container).queryByText('✎ corrected')).toBeNull();
  });

  describe('the colours of its rows', () => {
    // FFA 37 through a table into single elimination: its first elimination round is sent on, the next is in play.
    // Built with a seeded draw: the room the tests look at is the same on every run.
    const elimination = withSeededRandom(1, () => {
      let played = buildState({
        label: 'FFA 37',
        count: 37,
        teams: false,
        setup: { poolingPhase: 'qual-table', qualRoundsOverride: '4', nonCountingRounds: '0', qualAdv: '24' },
      }) as TournamentState;
      for (let round = 0; round < 5; round += 1) played = pressNextRound(scoreCurrentRound(played, 0));
      return played;
    });
    const eliminationRound = elimination.curRound - 1;
    // A room whose 6th place was sent on and whose 7th (a lucky chance that did not come off) was not: they trade scores.
    const found = [1, 2, 3]
      .map((room) => ({
        room,
        state: corrected(elimination, swapPlaces(elimination, eliminationRound, room, 6, 7)),
      }))
      .find(({ room, state }) => {
        const wentOn = wentOnBeforeCorrection(state, eliminationRound, room);
        return wentOn.some((one) => one.sentTo !== null) && wentOn.some((one) => one.sentTo === null);
      });
    if (!found)
      throw new Error(
        'No room of the fixture has a unit sent on and one that was not at its 6th and 7th place',
      );
    const cut = found;
    const atTheCut = cut.state;
    const [through, out] = [true, false].map(
      (isThrough) =>
        wentOnBeforeCorrection(atTheCut, eliminationRound, cut.room).find(
          (sentOn) => (sentOn.sentTo !== null) === isThrough,
        )?.unit as string,
    );
    // The room card of the elimination round that holds both units (a table room shows PTS): the smallest such card.
    const roomOf = (view: ReturnType<typeof bracketOf>) =>
      [...view.container.querySelectorAll<HTMLElement>('.rounded-xs')]
        .filter(
          (card) =>
            card.querySelector('[aria-label^="Where players go from Room"]') &&
            card.textContent?.includes(through) &&
            card.textContent.includes(out) &&
            !card.textContent.includes('PTS'),
        )
        .sort((a, b) => (a.textContent?.length ?? 0) - (b.textContent?.length ?? 0))[0];
    const toneOf = (card: HTMLElement, name: string) => {
      const row = within(card).getAllByText(name)[0].closest('.min-h-8') as HTMLElement;
      return row.querySelector('[aria-hidden="true"]')?.className ?? '';
    };

    it('follow where the units really went: the unit sent on is green, the one it passed is red', () => {
      expect(through).toBeTruthy();
      expect(out).toBeTruthy();
      for (const role of ['viewer', 'admin'] as const) {
        const card = roomOf(bracketOf(atTheCut, role));
        expect(toneOf(card, through)).toContain('bg-cfp-green');
        expect(toneOf(card, out)).toContain('bg-cfp-red');
      }
    });

    it('follow the scores again once the snapshot ends', () => {
      const view = bracketOf(withoutRoundsAsSent(atTheCut, [eliminationRound]), 'viewer');
      const card = roomOf(view);
      expect(toneOf(card, through)).toContain('bg-cfp-red');
      expect(toneOf(card, out)).toContain('bg-cfp-green');
    });

    it('inside the box follow the typed scores', () => {
      const view = bracketOf(atTheCut, 'admin');
      fireEvent.click(within(roomOf(view)).getByRole('button', { name: /^Correct / }));
      const box = view.getByText(/^Correct /, { selector: 'div' }).parentElement as HTMLElement;
      expect(toneOf(box, through)).toContain('bg-cfp-red');
      expect(toneOf(box, out)).toContain('bg-cfp-green');
    });
  });

  it('shows the details in a pop-up from the mark', () => {
    const view = bracketOf(result, 'viewer');
    fireEvent.focus(view.getByRole('button', { name: 'Details of the corrections made to this room' }));
    expect(view.getByRole('tooltip').textContent).toMatch(/^Corrected \d+ \w+, \d\d:\d\d: .+ → /);
  });

  it('on a phone the pop-up opens on tap and keeps its text clear of the close button', () => {
    const real = window.matchMedia;
    window.matchMedia = (query) => ({ ...real(query), matches: query === '(hover: none)' });
    try {
      const view = bracketOf(result, 'viewer');
      fireEvent.click(view.getByRole('button', { name: 'Details of the corrections made to this room' }));
      const text = view.getByRole('tooltip').querySelector('p');
      expect(text?.className).toContain('pr-8');
      expect(view.getByRole('button', { name: 'Close' })).toBeTruthy();
    } finally {
      window.matchMedia = real;
    }
  });

  it('gives the admin the re-draw note, and not the viewer', () => {
    expect(bracketOf(result, 'viewer').queryByText(/was drawn before/)).toBeNull();
    const view = bracketOf(result, 'admin');
    expect(view.getByText(/ (was|were) drawn before .+ was corrected\.$/)).toBeTruthy();
    expect(view.getByRole('button', { name: /^Re-draw / })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Keep the draw' })).toBeTruthy();
  });

  it('Re-draw hands over a change that is run on a newer tournament', () => {
    const handed: ((current: TournamentState) => TournamentState)[] = [];
    fireEvent.click(bracketOf(result, 'admin', [], handed).getByRole('button', { name: /^Re-draw / }));

    expect(handed[0]({ ...result, title: 'Theirs' }).title).toBe('Theirs');
  });

  it('Re-draw presses Previous and Next Round, and Keep the draw only drops the offer', () => {
    const updates: TournamentState[] = [];
    const redrawn = redrawAfterCorrection(result);
    expect(redrawn.status).toBe('redrawn');
    fireEvent.click(bracketOf(result, 'admin', updates).getByRole('button', { name: /^Re-draw / }));
    expect(updates).toHaveLength(1);
    expect(updates[0].curRound).toBe(redrawn.state.curRound);
    expect(updates[0].roundsAsSent?.[`r${r4u}`]).toBeUndefined();
    expect(updates[0].redrawOffer).toBeUndefined();
    expect(updates[0].assignments).toEqual(redrawn.state.assignments);

    cleanup();
    const kept: TournamentState[] = [];
    fireEvent.click(bracketOf(result, 'admin', kept).getByRole('button', { name: 'Keep the draw' }));
    expect(kept).toHaveLength(1);
    expect(kept[0].redrawOffer).toBeUndefined();
    expect(kept[0].scores).toEqual(result.scores);
  });
});

describe('a score of 0 typed in the box', () => {
  const state = afterFirstRound();
  const open = (updates: TournamentState[]) => {
    const view = bracketOf(state, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    typeScore(view, 'r0-rm1-p0', '0');
    return view;
  };

  it('asks absent or played in a card, and Save is refused until it is answered', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    expect(view.getByText(/scored 0: absent or played\?$/)).toBeTruthy();
    expect(view.getByRole('button', { name: /absent$/ })).toBeTruthy();
    expect(view.getByRole('button', { name: /played$/ })).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(view.getByText('Answer every score of 0 first.')).toBeTruthy();
    expect(updates).toHaveLength(0);
  });

  it('an answer turns the card into a chip, whose ↺ asks again', () => {
    const view = open([]);
    fireEvent.click(view.getByRole('button', { name: /absent$/ }));
    expect(view.queryByText(/scored 0: absent or played\?$/)).toBeNull();
    const again = view.getByRole('button', { name: /^Change .* absent$/ });
    expect(again.closest('span')?.textContent).toMatch(/ absent↺$/);
    fireEvent.click(again);
    expect(view.getByText(/scored 0: absent or played\?$/)).toBeTruthy();
  });

  it('Save keeps the answer, and everyone reads it in the pop-up of the mark', () => {
    const updates: TournamentState[] = [];
    const view = open(updates);
    fireEvent.click(view.getByRole('button', { name: /absent$/ }));
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    const key = 'r0-rm1-p0';
    expect(updates[0].absences[key]).toBe('absent');
    expect(updates[0].scoreCorrections?.[0].answers).toEqual([{ key, after: 'absent' }]);
    const viewer = bracketOf(updates[0], 'viewer');
    fireEvent.focus(viewer.getByRole('button', { name: 'Details of the corrections made to this room' }));
    expect(viewer.getByRole('tooltip').textContent).toMatch(/, \S+ absent$/);
  });
});

describe('an answer changed in the box with no score changed', () => {
  it('says "played → absent" in the pop-up', () => {
    const base = afterFirstRound();
    const key = 'r0-rm1-p0';
    const zeroed = {
      ...base,
      scores: { ...base.scores, [key]: 0 },
      absences: { ...base.absences, [key]: 'played' as const },
    };
    const updates: TournamentState[] = [];
    const view = bracketOf(zeroed, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    fireEvent.click(view.getByRole('button', { name: /^Change .* played$/ }));
    fireEvent.click(view.getByRole('button', { name: /absent$/ }));
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates[0].scoreCorrections?.[0].changes).toBeUndefined();
    const viewer = bracketOf(updates[0], 'viewer');
    fireEvent.focus(viewer.getByRole('button', { name: 'Details of the corrections made to this room' }));
    expect(viewer.getByRole('tooltip').textContent).toMatch(/: \S+ played → absent$/);
  });
});

describe('a tie at 0 whose units change when a 0 is answered', () => {
  it('never stores a pick of a unit that was then answered absent', () => {
    const updates: TournamentState[] = [];
    const view = bracketOf(afterFirstRound(), 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    for (const seat of [0, 1, 2]) typeScore(view, `r0-rm1-p${seat}`, '0');
    fireEvent.click(view.getByRole('button', { name: 'All 3 played' }));
    // The three units tie at 0: pick the one that ranks next.
    const pick = view.getAllByRole('button', { name: / ranks next$/ })[0];
    const picked = (pick.textContent ?? '').replace(' ranks next', '');
    fireEvent.click(pick);
    // The picked unit is asked again and answered absent: the tie is now between the other two, and asks again.
    fireEvent.click(view.getByRole('button', { name: `Change ${picked} played` }));
    fireEvent.click(view.getByRole('button', { name: `${picked} absent` }));
    expect(view.getAllByRole('button', { name: / ranks next$/ })).toHaveLength(2);
    fireEvent.click(view.getAllByRole('button', { name: / ranks next$/ })[0]);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    const names = Object.values(updates[0].tieResolutions).flat().map(String);
    expect(names.join(',')).not.toContain(picked + ',');
    expect(names).not.toContain(picked);
  });
});

describe('a tie of three in the box', () => {
  it('two picks decide it: the card empties, and Save goes through with the order picked', () => {
    const updates: TournamentState[] = [];
    const view = bracketOf(afterFirstRound(), 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));
    const level = String(afterFirstRound().scores['r0-rm1-p1']);
    typeScore(view, 'r0-rm1-p0', level);
    typeScore(view, 'r0-rm1-p2', level);
    expect(view.getAllByRole('button', { name: / ranks next$/ })).toHaveLength(3);
    const first = view.getAllByRole('button', { name: / ranks next$/ })[2];
    const second = (view.getAllByRole('button', { name: / ranks next$/ })[0].textContent ?? '').replace(
      ' ranks next',
      '',
    );
    const firstName = (first.textContent ?? '').replace(' ranks next', '');
    fireEvent.click(first);
    expect(view.getAllByRole('button', { name: / ranks next$/ })).toHaveLength(2);
    fireEvent.click(view.getByRole('button', { name: `${second} ranks next` }));
    expect(view.queryByText(/^Tied on /)).toBeNull();
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    const stored = Object.values(updates[0].tieResolutions).find((names) => names.includes(firstName));
    expect(stored?.slice(0, 2)).toEqual([firstName, second]);
  });
});

describe('the box of a past Best-of-3 room', () => {
  /** 37 teams (One score per team) played to the Final with the Semis a Best of 3: the Semis are past, their rooms can be corrected. */
  function afterBestOfSemis(): TournamentState {
    let state = buildState({
      label: 'Teams 37 Best of 3',
      count: 37,
      teams: true,
      setup: {
        gameFormat: 'team-4v4',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'none',
        teamScoringRule: 'survival-teams',
        semisBestOf: '3',
      },
    }) as TournamentState;
    while (!state.rounds[state.curRound].isFinal) state = pressNextRound(scoreCurrentRound(state, 0));
    return state;
  }

  it('stacks the boxes under the name at every width, and types and saves as before', () => {
    const state = afterBestOfSemis();
    const semis = state.rounds.findIndex((round) => round.isSemis);
    expect(state.rounds[semis]).toMatchObject({ bestOf: 3, numGames: 3 });
    const updates: TournamentState[] = [];
    const view = bracketOf(state, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: /^Correct Semi A of / }));
    const key = `r${semis}-rm1-p0-g1`;
    const box = view.container.querySelector<HTMLInputElement>(`input[data-key="${key}"]`);
    expect(box).not.toBeNull();
    // The grid under the name is the phone's, whatever the width: no pinned lead, no card scroller.
    const cells = box?.parentElement as HTMLElement;
    expect(cells.className).toContain('grid-cols-5');
    expect(cells.className).not.toContain('min-[700px]');
    expect(box?.closest('div.relative.rounded-xs')?.querySelector('[class*="overflow-x-auto"]')).toBeNull();
    expect(box?.getAttribute('aria-label')).toMatch(/, G1$/);
    typeScore(view, key, '4321');
    expect(updates).toHaveLength(0);
    fireEvent.click(view.getByRole('button', { name: 'Save' }));
    expect(updates).toHaveLength(1);
    expect(updates[0].scores[key]).toBe(4321);
    expect(updates[0].scoreCorrections).toHaveLength(1);
  });
});

/** The bracket on a tournament that can be replaced under an open box, as another admin's change replaces it. */
function liveBracket(start: TournamentState) {
  let stored = start;
  let replace: (next: TournamentState) => void = () => {};
  let spectate: () => void = () => {};
  const fixture = {
    id: 'room-correction',
    state: { ...start, tournamentId: 'room-correction' },
    status: 'published' as const,
    tabs: ['Bracket'],
  };
  function Live() {
    const [state, setState] = useState(start);
    const [spectating, setSpectating] = useState(false);
    stored = state;
    replace = setState;
    spectate = () => setSpectating(true);
    return (
      <AuthProvider initialAuth={authOf('admin')}>
        <TournamentContext.Provider
          value={{
            ...testAppContext(fixture, 'admin', 'bracket', spectating),
            state,
            readOnly: state.lifecycle?.status === 'finished',
            updateState: (value) =>
              setState((current) => (typeof value === 'function' ? value(current) : value)),
          }}
        >
          <AppShell />
        </TournamentContext.Provider>
      </AuthProvider>
    );
  }
  const view = render(<Live />);
  unfoldEverything(view.container);
  return {
    view,
    stored: () => stored,
    replace: (next: TournamentState) => act(() => replace(next)),
    spectate: () => act(() => spectate()),
  };
}

const box = (view: ReturnType<typeof bracketOf>, key: string) =>
  view.container.querySelector<HTMLInputElement>(`input[data-key="${key}"]`) as HTMLInputElement;

/** The name shown in the row of a score box: a member's beside their box, else the unit's. */
function nameBeside(view: ReturnType<typeof bracketOf>, key: string): string {
  const named = 'label, .font-semibold';
  let around = box(view, key).parentElement;
  while (around && !around.matches(named) && !around.querySelector(named)) around = around.parentElement;
  const name = (around?.matches(named) ? around : around?.querySelector(named))?.textContent;
  if (!name) throw new Error(`No name beside the box ${key}.`);
  return name;
}

const openRoomA = (view: ReturnType<typeof bracketOf>) =>
  fireEvent.click(view.getByRole('button', { name: 'Correct Room A of Round 1' }));

const saveBox = (view: ReturnType<typeof bracketOf>) =>
  fireEvent.click(view.getByRole('button', { name: 'Save' }));

/** Another admin's Save of the first room of Round 1. */
const theirCorrection = (
  state: TournamentState,
  scores: Record<string, number | null>,
  answers?: Record<string, 'absent' | 'played'>,
) => corrected(state, { roundIndex: 0, room: 1, scores, ...(answers ? { answers } : {}) });

/** Teams of 31 with a score per member, their Round 1 played and Round 2 in play. */
function teamsAfterFirstRound(): TournamentState {
  const built = buildState({
    label: 'Teams 31',
    count: 31,
    teams: true,
    setup: { gameFormat: 'team-3v3v3', scheduleLogic: 'single-elimination', poolingPhase: 'qual-table' },
  }) as TournamentState;
  return pressNextRound(scoreCurrentRound(built, 3));
}

const finishedState = (state: TournamentState): TournamentState => ({
  ...state,
  lifecycle: { ...state.lifecycle, status: 'finished' } as TournamentState['lifecycle'],
});

/** The first score key of two different seats of Room A. */
function twoSeats(state: TournamentState): [string, string] {
  const keys = Object.keys(state.scores).filter((key) => key.startsWith('r0-rm1-'));
  const first = keys[0];
  const second = keys.find((key) => !key.startsWith(first.slice(0, 'r0-rm1-p0'.length))) as string;
  return [first, second];
}

const unitOfSeat = (state: TournamentState, position: number) =>
  state.assignments[0].filter((entry) => entry.room === 1)[position].name;

/** The score keys of a seat of Room A: one, or one per member. */
const keysOfSeat = (state: TournamentState, position: number) =>
  Object.keys(state.scores).filter(
    (key) => key === scoreKey(0, 1, position) || key.startsWith(seatKeyPrefix(0, 1, position)),
  );

describe.each([
  ['FFA 37', afterFirstRound],
  ['teams of 31', teamsAfterFirstRound],
])('another admin correcting the room while its box is open (%s)', (_label, build) => {
  const open = () => {
    const start = build();
    const [mine, theirs] = twoSeats(start);
    const live = liveBracket(start);
    openRoomA(live.view);
    return { ...live, start, mine, theirs };
  };

  it('shows their score on a seat not touched here, and Save keeps both', () => {
    const { view, stored, replace, start, mine, theirs } = open();

    replace(theirCorrection(start, { [theirs]: 90001 }));
    expect(box(view, theirs).value).toBe('90001');
    typeScore(view, mine, '90002');
    saveBox(view);

    expect(stored().scores[theirs]).toBe(90001);
    expect(stored().scores[mine]).toBe(90002);
    expect(stored().scoreCorrections).toHaveLength(2);
    expect(stored().scoreCorrections?.[1].changes?.map((change) => change.key)).toEqual([mine]);
  });

  it('keeps my score in a box we both changed, names both values, and Save stores mine', () => {
    const { view, stored, replace, start, mine } = open();
    typeScore(view, mine, '90002');

    replace(theirCorrection(start, { [mine]: 90001 }));

    expect(box(view, mine).value).toBe('90002');
    expect(view.getByText('Another admin corrected this room meanwhile.')).toBeTruthy();
    expect(view.getByText(/ is now 90001: Save replaces it with your 90002\.$/)).toBeTruthy();
    saveBox(view);
    expect(stored().scores[mine]).toBe(90002);
  });

  it('does not disturb a score being typed when their change arrives', () => {
    const { view, stored, replace, start, mine, theirs } = open();
    fireEvent.focus(box(view, mine));
    fireEvent.change(box(view, mine), { target: { value: '90002' } });

    replace(theirCorrection(start, { [theirs]: 90001 }));

    expect(box(view, mine).value).toBe('90002');
    fireEvent.blur(box(view, mine));
    saveBox(view);
    expect(stored().scores[theirs]).toBe(90001);
    expect(stored().scores[mine]).toBe(90002);
  });
});

describe('what the open box makes of another admin’s change (FFA 37)', () => {
  const key = 'r0-rm1-p0';
  const other = 'r0-rm1-p1';
  const open = (start = afterFirstRound()) => {
    const live = liveBracket(start);
    openRoomA(live.view);
    return { ...live, start };
  };

  it('asks a tie the two corrections make together, and refuses Save until it is decided', () => {
    const { view, stored, replace, start } = open();
    typeScore(view, key, '90005');

    replace(theirCorrection(start, { [other]: 90005 }));

    expect(view.getByText(/^Tied on 90005/)).toBeTruthy();
    saveBox(view);
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    fireEvent.click(view.getByRole('button', { name: 'Share points' }));
    saveBox(view);
    expect(stored().scores[key]).toBe(90005);
    expect(stored().scores[other]).toBe(90005);
  });

  it('keeps their points by hand and answered 0 when I save', () => {
    const { view, stored, replace, start } = open();
    const unit = unitOfSeat(start, 2);
    const withHand = setPointsByHand(start, 0, unit, { points: 2, reason: 'late' });

    replace(theirCorrection(withHand, { [other]: 0 }, { [other]: 'absent' }));
    typeScore(view, key, '90002');
    saveBox(view);

    expect(stored().scores[other]).toBe(0);
    expect(stored().absences[other]).toBe('absent');
    expect(pointsByHandOf(stored(), 0, unit)?.points).toBe(2);
    expect(stored().scores[key]).toBe(90002);
  });

  it('keeps a score being typed when its player is renamed, and shows the new name', () => {
    const { view, stored, replace, start } = open();
    fireEvent.focus(box(view, key));
    fireEvent.change(box(view, key), { target: { value: '90002' } });

    replace(renameIndividual(start, unitOfSeat(start, 0), 'Renamed Elsewhere'));

    expect(box(view, key).value).toBe('90002');
    expect(view.getAllByText('Renamed Elsewhere').length).toBeGreaterThan(0);
    expect(view.queryByText(/can't be corrected/)).toBeNull();
    fireEvent.blur(box(view, key));
    saveBox(view);
    expect(stored().scores[key]).toBe(90002);
  });

  it.each([
    ['Round 1 is in play again', goBack],
    ['the tournament is finished', finishedState],
  ])('stays with what was typed, says %s and switches Save off', (why, change) => {
    const { view, replace, start } = open();
    typeScore(view, key, '90002');

    replace(change(start));

    expect(
      view.getByText(`This room can't be corrected any more: ${why}. Your scores were not saved.`),
    ).toBeTruthy();
    expect(box(view, key).value).toBe('90002');
    expect((view.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(view.queryByText(/can't be corrected/)).toBeNull();
  });

  it('stays while a score is still being typed', () => {
    const { view, replace, start } = open();
    fireEvent.focus(box(view, key));
    fireEvent.change(box(view, key), { target: { value: '90002' } });

    replace(finishedState(start));

    expect(box(view, key).value).toBe('90002');
    expect(view.getByText(/can't be corrected any more/)).toBeTruthy();
  });

  it.each([goBack, finishedState])('closes when nothing was typed in it', (change) => {
    const { view, replace, start } = open();

    replace(change(start));

    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(view.queryByText(/can't be corrected/)).toBeNull();
  });

  it('does not speak of their correction while the box is blocked', () => {
    const { view, replace, start } = open();
    typeScore(view, key, '90002');
    const theirs = theirCorrection(start, { [other]: 90001 });
    replace(theirs);
    expect(view.getByText('Another admin corrected this room meanwhile.')).toBeTruthy();

    replace(finishedState(theirs));

    expect(view.getByText(/can't be corrected any more/)).toBeTruthy();
    expect(view.queryByText('Another admin corrected this room meanwhile.')).toBeNull();
  });

  it('closes after a box that was left with nothing changed in it', () => {
    const { view, replace, start } = open();
    const stored = String(start.scores[key]);
    fireEvent.focus(box(view, key));
    fireEvent.change(box(view, key), { target: { value: '9' } });
    fireEvent.change(box(view, key), { target: { value: stored } });
    fireEvent.blur(box(view, key));

    replace(goBack(start));

    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('is not shown in the spectator view', () => {
    const { view, spectate } = open();
    typeScore(view, key, '90002');

    spectate();

    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });
});

const HANDED_OVER =
  "This room can't be corrected any more: another admin changed who plays in it. Your scores were not saved.";

const saveButton = (view: ReturnType<typeof bracketOf>) =>
  view.queryByRole('button', { name: 'Save' }) as HTMLButtonElement | null;

describe.each([
  ['FFA 37', afterFirstRound, 0],
  ['teams of 31', teamsAfterFirstRound, 3],
])('a seat of the room that changes hands under the open box (%s)', (_label, build, members) => {
  const open = () => {
    const start = build();
    const [mine] = twoSeats(start);
    const live = liveBracket(start);
    openRoomA(live.view);
    return { ...live, start, mine, name: nameBeside(live.view, mine) };
  };
  const unitOfRoom = (state: TournamentState, room: number) =>
    state.assignments[0].find((entry) => entry.room === room)!.name;
  /** Previous, two units trading seats, the round scored and Next Round. */
  const traded = (start: TournamentState, first: string, second: string) => {
    const back = goBack(start);
    const result = swapSeats(back, 0, first, second);
    if (!result.ok) throw new Error(result.error);
    return { back, traded: result.state, next: pressNextRound(scoreCurrentRound(result.state, members)) };
  };
  /** A unit of Room A, by default the first, traded with one of Room B. */
  const swapped = (start: TournamentState, position = 0) =>
    traded(start, unitOfSeat(start, position), unitOfRoom(start, 2));

  it('keeps what was typed for its unit and switches Save off, step by step, also after a swap back', () => {
    const { view, stored, replace, start, mine, name } = open();
    typeScore(view, mine, '90002');
    const { back, traded: between, next } = swapped(start);

    [back, between, next].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
    expect(nameBeside(view, mine)).toBe(name);
    replace(start);
    expect(saveButton(view)?.disabled).toBe(true);
    expect(stored().scores[mine]).toBe(start.scores[mine]);
  });

  it('does the same when the swap arrives in one snapshot', () => {
    const { view, replace, start, mine, name } = open();
    typeScore(view, mine, '90002');

    replace(swapped(start).next);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
    expect(nameBeside(view, mine)).toBe(name);
  });

  it('does the same for a seat that is not the first of the room', () => {
    const { view, replace, start } = open();
    const theirs = twoSeats(start)[1];
    typeScore(view, theirs, '90002');

    replace(swapped(start, 1).next);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
  });

  it('still saves after a swap between two other rooms', () => {
    const { view, stored, replace, start, mine } = open();
    typeScore(view, mine, '90002');

    replace(traded(start, unitOfRoom(start, 2), unitOfRoom(start, 3)).next);

    expect(saveButton(view)?.disabled).toBe(false);
    saveBox(view);
    expect(stored().scores[mine]).toBe(90002);
  });

  it('keeps the name when a swap and Finish arrive in one snapshot', () => {
    const { view, replace, start, mine, name } = open();
    typeScore(view, mine, '90002');

    replace(finishedState(swapped(start).next));

    expect(saveButton(view)?.disabled).toBe(true);
    expect(nameBeside(view, mine)).toBe(name);
  });

  it('sees a swap that arrives with Next Round after Previous was shown', () => {
    const { view, replace, start, mine, name } = open();
    typeScore(view, mine, '90002');
    const { back, next } = swapped(start);

    [back, next].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(nameBeside(view, mine)).toBe(name);
  });

  it('sees a swap that arrives with the reopening after Finish was shown', () => {
    const { view, replace, start, mine } = open();
    typeScore(view, mine, '90002');

    [finishedState(start), swapped(start).next].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
  });

  it('closes when nothing was typed in it', () => {
    const { view, replace, start } = open();

    replace(swapped(start).next);

    expect(saveButton(view)).toBeNull();
    expect(view.queryByText(/can't be corrected/)).toBeNull();
  });

  it('still saves after Previous and Next Round with the same seats', () => {
    const { view, stored, replace, start, mine } = open();
    typeScore(view, mine, '90002');

    replace(goBack(start));
    replace(start);

    expect(saveButton(view)?.disabled).toBe(false);
    saveBox(view);
    expect(stored().scores[mine]).toBe(90002);
  });
});

describe('a player or member of the room replaced under the open box', () => {
  const open = (start: TournamentState) => {
    const [mine] = twoSeats(start);
    const live = liveBracket(start);
    openRoomA(live.view);
    return { ...live, mine, name: nameBeside(live.view, mine) };
  };

  it('a reserve takes a player’s seat: the typed score stays with the player, Save off (FFA 37)', () => {
    const start: TournamentState = { ...afterFirstRound(), reserves: ['Reserve One'] };
    const { view, replace, mine, name } = open(start);
    typeScore(view, mine, '90002');
    const back = goBack(start);
    const replaced = swapIndividual(back, unitOfSeat(start, 0), 'Reserve One');
    expect(replaced).not.toBe(back);

    [back, replaced, pressNextRound(scoreCurrentRound(replaced, 0))].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
    expect(nameBeside(view, mine)).toBe(name);
  });

  it('two players renamed and then swapped with each other, step by step (FFA 37)', () => {
    const start = afterFirstRound();
    const { view, replace, mine } = open(start);
    typeScore(view, mine, '90002');
    const other = start.assignments[0].find((entry) => entry.room === 2)!.name;
    const first = renameIndividual(start, unitOfSeat(start, 0), 'First New');
    const both = renameIndividual(first, other, 'Other New');
    const back = goBack(both);
    const result = swapSeats(back, 0, 'First New', 'Other New');
    if (!result.ok) throw new Error(result.error);

    [first, both, back, result.state, pressNextRound(scoreCurrentRound(result.state, 0))].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
  });

  it('a player renamed and then replaced by a new name, step by step (FFA 37)', () => {
    const start = afterFirstRound();
    const { view, replace, mine } = open(start);
    typeScore(view, mine, '90002');
    const renamed = renameIndividual(start, unitOfSeat(start, 0), 'First New');
    const back = goBack(renamed);
    const replaced = swapIndividual(back, 'First New', 'Walk In');
    expect(replaced).not.toBe(back);

    [renamed, back, replaced, pressNextRound(scoreCurrentRound(replaced, 0))].forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
  });

  it('a player renamed twice is still the same player, and Save stores the score (FFA 37)', () => {
    const start = afterFirstRound();
    const live = liveBracket(start);
    openRoomA(live.view);
    const [mine] = twoSeats(start);
    typeScore(live.view, mine, '90002');
    const first = renameIndividual(start, unitOfSeat(start, 0), 'First New');

    [first, renameIndividual(first, 'First New', 'Second New')].forEach(live.replace);

    expect(saveButton(live.view)?.disabled).toBe(false);
    saveBox(live.view);
    expect(live.stored().scores[mine]).toBe(90002);
  });

  /** Previous, the room's scores cleared, its first team's first member replaced, the round scored and Next Round. */
  const memberReplaced = (start: TournamentState) => {
    const went = goBack(start);
    const outside = Object.entries(went.scores).filter(([key]) => !key.startsWith('r0-rm1-'));
    const back = { ...went, scores: Object.fromEntries(outside), absences: {} };
    const replaced = swapTeamMember(back, unitOfSeat(start, 0), 0, { name: 'Newcomer' });
    expect(replaced).not.toBe(back);
    return [back, replaced, pressNextRound(scoreCurrentRound(replaced, 3))];
  };

  it('a member is replaced: the typed score stays with the member, Save off (teams of 31)', () => {
    const start = teamsAfterFirstRound();
    const { view, replace, mine, name } = open(start);
    typeScore(view, mine, '90002');

    memberReplaced(start).forEach(replace);

    expect(view.getByText(HANDED_OVER)).toBeTruthy();
    expect(saveButton(view)?.disabled).toBe(true);
    expect(box(view, mine).value).toBe('90002');
    expect(nameBeside(view, mine)).toBe(name);
  });

  it('a member is replaced with the cursor in the box: what was typed stays visible', () => {
    const start = teamsAfterFirstRound();
    const { view, replace, mine, name } = open(start);
    fireEvent.focus(box(view, mine));
    fireEvent.change(box(view, mine), { target: { value: '90002' } });

    memberReplaced(start).forEach(replace);

    expect(nameBeside(view, mine)).toBe(name);
    expect(box(view, mine).value).toBe('90002');
    fireEvent.blur(box(view, mine));
    expect(box(view, mine).value).toBe('90002');
    expect(saveButton(view)?.disabled).toBe(true);
  });
});

describe.each([
  ['FFA 37', afterFirstRound],
  ['teams of 31', teamsAfterFirstRound],
])('a tie whose units change after a pick in the box (%s)', (_label, build) => {
  /** The scores that give the seat `of` what `like` has. */
  const level = (state: TournamentState, of: number, like: number) =>
    Object.fromEntries(
      keysOfSeat(state, of).map((key, index) => [
        key,
        state.scores[keysOfSeat(state, like)[index]] as number,
      ]),
    );
  /** The open box, the first seat typed level with the second: a tie of the two. */
  const open = () => {
    const start = build();
    const live = liveBracket(start);
    openRoomA(live.view);
    const type = (scores: Record<string, number>) =>
      Object.entries(scores).forEach(([key, value]) => typeScore(live.view, key, String(value)));
    type(level(start, 0, 1));
    const units = [0, 1, 2].map((position) => unitOfSeat(start, position));
    const ranksNext = (position: number) =>
      live.view.queryByRole('button', { name: `${unitDisplay(start, units[position]).label} ranks next` });
    const pick = (position: number) => fireEvent.click(ranksNext(position)!);
    return { ...live, start, units, type, ranksNext, pick };
  };
  /** The stored ranking of the room's one tie decision. */
  const rankedIn = (state: TournamentState) => {
    const [list] = Object.entries(state.tieResolutions)
      .filter(([key]) => key.startsWith('r0-rm1-'))
      .map(([, names]) => names as string[]);
    return list.slice(0, list.indexOf(TIED_UNITS_MARK));
  };

  it('asks again when their correction puts another unit in the place of one', () => {
    const { view, stored, replace, start, units, ranksNext, pick } = open();
    pick(0);
    const out = Object.fromEntries(keysOfSeat(start, 1).map((key) => [key, 1]));

    replace(theirCorrection(start, { ...out, ...level(start, 2, 1) }));

    expect(ranksNext(0)).toBeTruthy();
    expect(ranksNext(2)).toBeTruthy();
    const theirs = stored();
    saveBox(view);
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    expect(stored()).toBe(theirs);
    pick(2);
    saveBox(view);
    expect(rankedIn(stored())).toEqual([units[2]]);
  });

  it('asks about all three when their correction brings a third unit into the tie', () => {
    const { view, stored, replace, start, units, ranksNext, pick } = open();
    pick(0);
    const scores = level(start, 2, 1);
    const tied = { ...start, scores: { ...start.scores, ...scores } };
    const [key] = Object.keys(detectTieBreaks(0, tied.rounds[0], tied)).filter((name) =>
      name.startsWith('r0-rm1-'),
    );
    const tieDecisions = [{ key, picks: [units[1]] }];

    replace(corrected(start, { roundIndex: 0, room: 1, scores, tieDecisions }));

    [0, 1, 2].forEach((position) => expect(ranksNext(position)).toBeTruthy());
    saveBox(view);
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    pick(2);
    pick(1);
    saveBox(view);
    expect(rankedIn(stored())).toEqual([units[2], units[1]]);
  });

  it.each(['pick', 'share'])(
    'asks again when their correction takes a unit out of a tie of three, after a %s',
    (decision) => {
      const { view, stored, replace, start, type, ranksNext, pick } = open();
      type(level(start, 2, 1));
      if (decision === 'pick') pick(0);
      else fireEvent.click(view.getByRole('button', { name: 'Share points' }));
      const out = Object.fromEntries(keysOfSeat(start, 1).map((key) => [key, 1]));

      replace(theirCorrection(start, out));

      expect(ranksNext(0)).toBeTruthy();
      expect(ranksNext(2)).toBeTruthy();
      const theirs = stored();
      saveBox(view);
      expect(view.getByText('Decide the tie first.')).toBeTruthy();
      expect(stored()).toBe(theirs);
    },
  );

  it('asks again, one admin alone, when a typed score brings a third unit into the tie', () => {
    const { view, stored, start, units, type, ranksNext, pick } = open();
    pick(0);

    type(level(start, 2, 1));

    [0, 1, 2].forEach((position) => expect(ranksNext(position)).toBeTruthy());
    pick(2);
    pick(0);
    saveBox(view);
    expect(rankedIn(stored())).toEqual([units[2], units[0]]);
  });
});

describe.each([
  ['FFA 37', afterFirstRound],
  ['teams of 31', teamsAfterFirstRound],
])('a tie already stored in the box of a past room (%s)', (_label, build) => {
  /** The open box of Room A, its first `count` seats level and stored as decided by the seats `picks`. */
  const open = (count: number, picks: number[]) => {
    const before = build();
    const scores = Object.fromEntries(
      [...Array(count).keys()].flatMap((seat) => keysOfSeat(before, seat).map((key) => [key, 90000])),
    );
    const typed = { ...before, scores: { ...before.scores, ...scores } };
    const [key, tie] = Object.entries(detectTieBreaks(0, typed.rounds[0], typed)).find(([name]) =>
      name.startsWith('r0-rm1-'),
    )!;
    const units = [...Array(count).keys()].map((seat) => unitOfSeat(before, seat));
    const decision = { key, picks: picks.map((seat) => units[seat]) };
    const start = corrected(before, { roundIndex: 0, room: 1, scores, tieDecisions: [decision] });
    const live = liveBracket(start);
    openRoomA(live.view);
    const label = (seat: number) => unitDisplay(start, units[seat]).label;
    const order = (...seats: number[]) => seats.map(label).join(' > ');
    const press = (name: string | RegExp) => fireEvent.click(live.view.getByRole('button', { name }));
    const chip = (text: string) =>
      live.view.queryByRole('button', { name: `Change Tie on ${tie.score}: ${text}` });
    const takeBack = () => press(/^Change Tie on /);
    const pick = (seat: number) => press(`${label(seat)} ranks next`);
    const type = (seat: number, value: string) => typeScore(live.view, keysOfSeat(start, seat)[0], value);
    /** Another admin's Save of the tie alone. */
    const theirs = (...seats: number[]) =>
      corrected(start, {
        roundIndex: 0,
        room: 1,
        scores: {},
        tieDecisions: [{ key, picks: seats.map((seat) => units[seat]) }],
      });
    /** The units the stored decision of the tie lists, before those that were tied. */
    const stored = () => {
      const list = live.stored().tieResolutions[key] as string[];
      return list.slice(0, list.indexOf(TIED_UNITS_MARK));
    };
    return {
      ...live,
      start,
      state: live.stored,
      score: tie.score,
      units,
      label,
      order,
      press,
      chip,
      takeBack,
      pick,
      type,
      theirs,
      stored,
    };
  };

  it('stores the order the box shows after a tied score was changed and changed back', () => {
    const { view, state, units, order, chip, pick, type, stored } = open(2, [0]);
    expect(chip(order(0, 1))).toBeTruthy();
    type(0, '1');
    type(0, '90000');
    expect(view.getByText(/^Tied on /)).toBeTruthy();
    pick(1);
    type(2, '7');
    expect(chip(order(1, 0))).toBeTruthy();
    saveBox(view);
    expect(stored()).toEqual([units[1]]);
    expect(state().scoreCorrections?.[1].changes).toMatchObject([{ after: 7 }]);
  });

  it('asks a tie again with ↺, refuses Save while it is open, and marks the new order', () => {
    const { view, state, start, score, units, chip, order, takeBack, pick, stored } = open(2, [0]);
    takeBack();
    expect(view.getByText(/^Tied on /)).toBeTruthy();
    expect(chip(order(0, 1))).toBeNull();
    saveBox(view);
    expect(view.getByText('Decide the tie first.')).toBeTruthy();
    expect(state()).toBe(start);
    pick(1);
    saveBox(view);
    expect(stored()).toEqual([units[1]]);
    expect(state().scoreCorrections?.[1]).toMatchObject({ ties: [score] });
    expect(state().scoreCorrections?.[1].changes).toBeUndefined();
    fireEvent.focus(view.getByRole('button', { name: 'Details of the corrections made to this room' }));
    expect(view.getByRole('tooltip').textContent).toContain(`tie on ${score} decided again`);
  });

  it('stores nothing for a tie asked again and decided the same way', () => {
    const { view, state, start, takeBack, pick } = open(2, [0]);
    takeBack();
    pick(0);
    saveBox(view);
    expect(state()).toBe(start);
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('takes a first pick of a tie of three back, then keeps a pick and a share', () => {
    const { view, units, label, press, chip, takeBack, pick, stored } = open(3, [0, 1]);
    takeBack();
    pick(2);
    expect(chip(`${label(2)} …`)).toBeTruthy();
    takeBack();
    expect(view.getAllByRole('button', { name: / ranks next$/ })).toHaveLength(3);
    pick(1);
    press('Share points');
    saveBox(view);
    expect(stored().slice(0, 2)).toEqual([units[1], SHARED_TIE_MARK]);
  });

  it('keeps my order over another admin’s of the same tie, and names both', () => {
    const { view, replace, score, units, order, takeBack, pick, theirs, stored } = open(3, [0, 1]);
    takeBack();
    pick(1);
    pick(0);
    replace(theirs(2, 1));
    expect(
      view.getByText(
        `The tie on ${score} is now ${order(2, 1, 0)}: Save replaces it with your ${order(1, 0, 2)}.`,
      ),
    ).toBeTruthy();
    saveBox(view);
    expect(stored()).toEqual([units[1], units[0]]);
  });

  it('shows another admin’s order of a tie left untouched here, and Save keeps it', () => {
    const { view, state, replace, order, chip, theirs } = open(2, [0]);
    const newer = theirs(1);
    replace(newer);
    expect(view.getByText('Another admin corrected this room meanwhile.')).toBeTruthy();
    expect(chip(order(1, 0))).toBeTruthy();
    expect(view.queryByText(/Save replaces it/)).toBeNull();
    saveBox(view);
    expect(state()).toBe(newer);
  });

  it('stays, with Save off, when the tournament finishes under a box with only the tie changed', () => {
    const { view, replace, start, takeBack, pick } = open(2, [0]);
    takeBack();
    pick(1);
    replace(finishedState(start));
    expect(saveButton(view)?.disabled).toBe(true);
  });

  it('closes when the tournament finishes under an untouched box', () => {
    const { view, replace, start } = open(2, [0]);
    replace(finishedState(start));
    expect(view.queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('shows neither the card nor the chip while a 0 of the room waits for its answer', () => {
    const { view, order, chip, press, type } = open(2, [0]);
    type(2, '0');
    expect(chip(order(0, 1))).toBeNull();
    expect(view.queryByText(/^Tied on /)).toBeNull();
    press(/ played$/);
    expect(chip(order(0, 1))).toBeTruthy();
  });

  // A team is keyed by its id, so only a player's rename changes the name of a unit.
  const itRenames = it.runIf(build === afterFirstRound);

  itRenames('keeps my pick for a player renamed meanwhile, and Save stores it', () => {
    const { view, replace, start, units, label, chip, takeBack, pick, stored } = open(2, [0]);
    takeBack();
    pick(1);

    replace(renameIndividual(start, units[1], 'Renamed Elsewhere'));

    expect(chip(`Renamed Elsewhere > ${label(0)}`)).toBeTruthy();
    expect(view.queryByText('Another admin corrected this room meanwhile.')).toBeNull();
    saveBox(view);
    expect(stored()).toEqual(['Renamed Elsewhere']);
  });

  itRenames('keeps my share of a tie asked again by a typed score, when a player of it is renamed', () => {
    const { view, replace, start, units, label, chip, press, type, stored } = open(2, [0]);
    type(0, '1');
    type(0, '90000');
    press('Share points');

    replace(renameIndividual(start, units[1], 'Renamed Elsewhere'));

    expect(chip(`${label(0)} = Renamed Elsewhere shared`)).toBeTruthy();
    saveBox(view);
    expect(stored().slice(0, 3)).toEqual([SHARED_TIE_MARK, units[0], 'Renamed Elsewhere']);
  });

  it('gives a tie that is only shared its chip, with ↺', () => {
    const { view, label, chip, press, takeBack } = open(2, [0]);
    takeBack();
    press('Share points');
    expect(chip(`${label(0)} = ${label(1)} shared`)).toBeTruthy();
    takeBack();
    expect(view.getByText(/^Tied on /)).toBeTruthy();
  });

  it('says nothing about a tie only I changed, when they changed a score of the room', () => {
    const { view, replace, start, takeBack, pick } = open(2, [0]);
    takeBack();
    pick(1);

    replace(theirCorrection(start, { [keysOfSeat(start, 2)[0]]: 4 }));

    expect(view.getByText('Another admin corrected this room meanwhile.')).toBeTruthy();
    expect(view.queryByText(/^The tie on /)).toBeNull();
  });
});

describe('a stored tie under the open box, and in a bracket room', () => {
  it('shows a renamed unit’s new name in the chip, and calls it no correction', () => {
    const before = afterFirstRound();
    const [first, second] = [0, 1].map((seat) => unitOfSeat(before, seat));
    const scores = { 'r0-rm1-p0': 90000, 'r0-rm1-p1': 90000 };
    const tieDecisions = [{ key: 'r0-rm1-s90000', picks: [first] }];
    const start = corrected(before, { roundIndex: 0, room: 1, scores, tieDecisions });
    const { view, replace } = liveBracket(start);
    openRoomA(view);

    replace(renameIndividual(start, first, 'Renamed Elsewhere'));

    const chip = `Change Tie on 90000: Renamed Elsewhere > ${unitDisplay(start, second).label}`;
    expect(view.getByRole('button', { name: chip })).toBeTruthy();
    expect(view.queryByText('Another admin corrected this room meanwhile.')).toBeNull();
  });

  it('shows no card and no chip in a bracket room, and records no tie there', () => {
    const entry = atEntry(43, UPPER_LOWER_GRAPH);
    const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
    const scored = scoreRound(scoreRound(entry, r4u), r4l);
    const order = placesOf(scored, r4u, 1);
    const [fourth, fifth] = [seatOf(scored, r4u, order[3]), seatOf(scored, r4u, order[4])];
    const level = { ...scored, scores: { ...scored.scores, [fifth]: scored.scores[fourth] } };
    const [key] = Object.keys(detectTieBreaks(r4u, level.rounds[r4u], level)).filter((name) =>
      name.startsWith(`r${r4u}-rm1-`),
    );
    const sent = pressNextRound(resolveTournamentTie(level, key, order[4]));
    expect(sent.tieResolutions[key]).toBeDefined();
    const updates: TournamentState[] = [];
    const view = bracketOf(sent, 'admin', updates);
    fireEvent.click(view.getByRole('button', { name: 'Correct Room A of R4U' }));

    expect(view.queryByRole('button', { name: /^Change Tie on / })).toBeNull();
    expect(view.queryByText(/^Tied on /)).toBeNull();
    typeScore(view, seatOf(sent, r4u, order[0]), '99999');
    saveBox(view);
    expect(updates[0].scoreCorrections?.[0]).not.toHaveProperty('ties');
    expect(updates[0].tieResolutions[key]).toEqual(sent.tieResolutions[key]);
  });
});

describe('points by hand in the box, their player renamed by another admin before Save (FFA 37)', () => {
  const hand = { points: 2, reason: 'late' };

  function open(prepare: (state: TournamentState) => TournamentState = (state) => state) {
    const start = prepare(afterFirstRound());
    const live = liveBracket(start);
    const unit = unitOfSeat(start, 1);
    const press = (name: string) => fireEvent.click(live.view.getByRole('button', { name }));
    openRoomA(live.view);
    fireEvent.click(live.view.getAllByRole('button', { name: `Points by hand for ${unit}` })[0]);
    const fill = () => {
      fireEvent.change(live.view.getByLabelText('Points'), { target: { value: String(hand.points) } });
      fireEvent.change(live.view.getByLabelText('Reason'), { target: { value: hand.reason } });
    };
    return { ...live, start, unit, press, fill };
  }

  it('stores what was Set under the new name, also after a second rename', () => {
    const { view, stored, replace, start, unit, press, fill } = open();
    fill();
    press('Set');

    const once = renameIndividual(start, unit, 'First New');
    [once, renameIndividual(once, 'First New', 'Second New')].forEach(replace);

    expect(view.getAllByRole('button', { name: 'Points by hand: Second New' }).length).toBeGreaterThan(0);
    expect(view.queryByText('Another admin corrected this room meanwhile.')).toBeNull();
    saveBox(view);
    expect(stored().pointsByHand).toEqual({ r0: { 'Second New': hand } });
  });

  it('keeps a Clear', () => {
    const { view, stored, replace, start, unit, press } = open((state) =>
      setPointsByHand(state, 0, unitOfSeat(state, 1), hand),
    );
    press('Clear');

    replace(renameIndividual(start, unit, 'First New'));

    saveBox(view);
    expect(stored().pointsByHand ?? {}).toEqual({});
  });

  it('keeps the panel open with what was typed, and Set then takes the new name', () => {
    const { view, stored, replace, start, unit, press, fill } = open();
    fill();

    replace(renameIndividual(start, unit, 'First New'));

    expect((view.getByLabelText('Points') as HTMLInputElement).value).toBe('2');
    press('Set');
    saveBox(view);
    expect(stored().pointsByHand).toEqual({ r0: { 'First New': hand } });
  });
});
