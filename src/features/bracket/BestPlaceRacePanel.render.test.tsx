// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { bestPlaceChoice, bestPlaceTieKey } from '../../domain/tournament/best-place';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { goBack } from '../../domain/tournament/go-back';
import { resolveTournamentTie } from '../../domain/tournament/score-edits';
import { unitDisplay } from '../../domain/tournament/roster';
import type { TournamentState } from '../../domain/tournament/types';
import {
  A,
  B,
  C,
  BY_POOLING_PLACE,
  EXAMPLE,
  WITH_LOWER,
  ZEROS,
  scoreRooms,
  scoreRoomsOfTwo,
  seatOf,
  seeded,
} from '../../domain/tournament/__tests__/best-place-fixtures';
import { atEntry, indexOf, pressed } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import { stripeTones } from './race-box-pins';
import { RoundBody } from './RoundBody';
import { BestPlaceRacePanel, showsBestPlaceRace } from './RoundNotes';

afterEach(cleanup);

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

/** The best-of-a-place race under a round's rooms (`plans/2026-11-13-best-of-a-place.md`, stage 6). */

const entry = withDependencyPlay(atEntry(37, EXAMPLE));
const r4 = indexOf(entry, 'R4');
const scored = (rooms: number[][]) => scoreRooms(entry, r4, rooms);
const labelOf = (state: TournamentState, room: number) => unitDisplay(state, seatOf(state, room, 5)).label;
const panel = (state: TournamentState) => render(<BestPlaceRacePanel roundIndex={r4} state={state} />);
const textOf = (state: TournamentState) => panel(state).container.textContent ?? '';

describe('the best-of-a-place race', () => {
  it('names the place, the spots and the round they go to', () => {
    expect(textOf(scored([A, B, C]))).toContain('★ BEST 6TH · 1 SPOT → R5');
  });

  it('says spots in the plural', () => {
    const state = scored([A, B, C]);
    const two = {
      ...state,
      rounds: state.rounds.map((round, index) =>
        index === r4 && round.waterfallBest
          ? { ...round, waterfallBest: { ...round.waterfallBest, count: 2 } }
          : round,
      ),
    };
    expect(textOf(two)).toContain('★ BEST 6TH · 2 SPOTS → R5');
  });

  it('lists the candidates best first with their rank, room and share of their room', () => {
    const state = scored([A, B, C]);
    const text = textOf(state);
    // C 36 of an average of 45.5, B 35 of 46.25, A 30 of 45.
    const order = [3, 2, 1].map((room) => text.indexOf(`Room ${'ABC'[room - 1]}`));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((first, second) => first - second)).toEqual(order);
    expect(text).toMatch(/1.*Room C79%.*2.*Room B76%.*3.*Room A67%/u);
  });

  it('shows a dash for a room with no points, ranked after the others', () => {
    const state = scored([A, B, ZEROS]);
    const text = textOf(state);
    expect(text).toMatch(/Room B76%.*Room A67%.*Room C—/u);
    expect(text).not.toContain('100%');
  });

  it('says which rooms are still being played, and shows a dash for a room not scored yet', () => {
    const state = scored([A, B]);
    const text = textOf(state);
    expect(text).toContain('Room C still playing.');
    expect(text).toMatch(/Room C—/u);
  });

  it('lists the organiser’s pick first when two shares are level', () => {
    const tied = scored([A, B, B]);
    const picked = resolveTournamentTie(tied, bestPlaceTieKey(r4), seatOf(tied, 3, 5));
    const text = textOf(picked);
    expect(text.indexOf('Room C')).toBeLessThan(text.indexOf('Room B'));
    // Level shares read alike, so each carries the dotted underline and its precise title.
    const rows = panel(picked).container.querySelectorAll('[title]');
    expect([...rows].filter((row) => row.className.includes('underline'))).toHaveLength(2);
  });
});

describe('when the race is shown', () => {
  it('shows while the round is in play', () => {
    expect(showsBestPlaceRace(scored([A, B, C]), r4)).toBe(true);
  });

  it('is hidden on a round with no best of a place', () => {
    const state = scored([A, B, C]);
    const plain = {
      ...state,
      rounds: state.rounds.map((round, index) => {
        if (index !== r4) return round;
        const { waterfallBest: _best, ...rest } = round;
        return rest;
      }),
    };
    expect(showsBestPlaceRace(plain, r4)).toBe(false);
  });

  it('is hidden on a round that is not drawn yet', () => {
    const state = scored([A, B, C]);
    expect(showsBestPlaceRace(state, indexOf(state, 'R5'))).toBe(false);
  });

  it('stays once the round is sent on, and is in play again after Previous', () => {
    const sent = pressed(scored([A, B, C]));
    expect(showsBestPlaceRace(sent, r4)).toBe(true);
    expect(showsBestPlaceRace(goBack(sent), r4)).toBe(true);
    expect(textOf(goBack(sent))).not.toContain('✓');
  });
});

describe('the record of the race once the round is sent on', () => {
  const sent = pressed(scored([A, B, C]));
  const picked = seatOf(sent, 3, 5);
  const text = textOf(sent);

  it('keeps the heading and marks the unit that went on with its destination', () => {
    expect(text).toContain('★ BEST 6TH · 1 SPOT → R5');
    expect(text).toContain(`${labelOf(sent, 3)}✓ → R5`);
    expect(picked).toBeDefined();
  });

  it('says out for the others, and no longer says which rooms are still playing', () => {
    expect(text).toContain(`${labelOf(sent, 2)}out`);
    expect(text).toContain(`${labelOf(sent, 1)}out`);
    expect(text).not.toContain('still playing');
  });

  it('is not changed by a score correction that would pick another unit now', () => {
    // Room C's 6th place now scores 5: the live race would send room B's 6th on, the record keeps who went.
    const corrected = scoreRooms(sent, r4, [A, B, [85, 70, 60, 50, 40, 5, 15, 8]]);
    expect(bestPlaceChoice(corrected, r4)?.chosen).not.toEqual([picked]);
    const after = textOf(corrected);
    expect(after).toContain(`${labelOf(sent, 3)}✓ → R5`);
    expect(after).toContain(`${labelOf(sent, 2)}out`);
  });

  it('still names a unit the round sent on that the candidates no longer list', () => {
    const fifth = seatOf(sent, 1, 6);
    const listed = sent.assignments[indexOf(sent, 'R5')];
    const unknown = {
      ...sent,
      assignments: sent.assignments.map((round, index) =>
        index === indexOf(sent, 'R5') ? [...round, { name: fifth, room: 1, pick: 2 }] : round,
      ),
    };
    expect(listed.some((unit) => unit.name === fifth)).toBe(false);
    expect(textOf(unknown)).toContain(`${unitDisplay(unknown, fifth).label}✓ → R5`);
  });
});

describe('the race of a line ranked by pooling place', () => {
  const state = scoreRoomsOfTwo(
    withDependencyPlay(atEntry(31, BY_POOLING_PLACE, { gameFormat: 'individual-1v1' })),
  );
  const text = render(<BestPlaceRacePanel roundIndex={indexOf(state, 'R4')} state={state} />).container
    .textContent;

  it('says what goes on in words', () => {
    expect(text).toContain('The best-placed loser goes on (by pooling place).');
  });

  it('lists each candidate with its pooling place instead of a share', () => {
    const label = (seed: number) => unitDisplay(state, seeded(state, seed)).label;
    expect(text).toMatch(
      new RegExp(`1.*${label(4)}.*Room .#4.*2.*${label(5)}.*Room .#5.*3.*${label(6)}.*Room .#6`, 'u'),
    );
    expect(text).not.toContain('%');
  });
});

describe('the race box and the rooms say the same thing about each candidate', () => {
  const show = (state: TournamentState) =>
    render(
      <RoundBody
        editable={false}
        followKey={null}
        labels={bracketRoundLabels(state)}
        projected={null}
        roundIndex={r4}
        state={state}
      />,
    );

  it.each([
    ['one room still playing', [A, B, []]],
    ['every room in', [A, B, C]],
    ['a tie at the spot', [A, B, B]],
  ])('%s: the box stripe of every candidate is the stripe of its row', (_label, rooms) => {
    const state = scored(rooms);
    const { rows, box } = stripeTones(show(state).container);
    expect(box.size).toBe(3);
    for (const [name, tone] of box) expect(rows.get(name)).toBe(tone);
  });

  it('draws through green, out red and undecided dashed, with the word after the name', () => {
    const state = scored([A, B, C]);
    const text = textOf(state);
    expect(text).toMatch(/Through.*Room C/u);
    expect((text.match(/Out/gu) ?? []).length).toBe(2);
    const { box } = stripeTones(show(state).container);
    expect([...box.values()].sort()).toEqual(['bg-cfp-green', 'bg-cfp-red', 'bg-cfp-red']);
    const open = stripeTones(show(scored([A])).container).box;
    expect([...open.values()]).toEqual(['border-dashed', 'border-dashed', 'border-dashed']);
    expect(textOf(scored([A]))).toContain('Undecided');
  });

  it('says where a beaten unit plays on instead of Out', () => {
    const lower = withDependencyPlay(atEntry(37, WITH_LOWER));
    const state = scoreRooms(lower, indexOf(lower, 'R4'), [A, B, C]);
    expect(textOf(state)).toContain('→ R5L');
    expect(textOf(state)).not.toContain('Out');
  });
});
