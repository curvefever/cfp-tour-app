// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SE_2V2V2V2,
  SE_FFA,
  firstEliminationIndex,
  generate,
  randomScores,
  scoreRooms,
  seatRound,
  seatedAndScored,
} from '../../domain/tournament/__tests__/fair-cut-fixtures';
import { withEarlierCutRule } from '../../domain/tournament/__tests__/play-through';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { fairCutResultOf } from '../../domain/tournament/fair-cut';
import type { TournamentState } from '../../domain/tournament/types';
import { stripeTones } from './race-box-pins';
import { RoundBody } from './RoundBody';
import { LuckyLoserStandingsPanel, showsLuckyRace } from './RoundNotes';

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

const WORKED = [
  [40, 30, 20, 10],
  [35, 30, 25, 10],
  [32, 28, 22, 18],
  [45, 25, 18, 12],
  [38, 27, 21, 14],
  [33, 29, 22, 16],
  [60, 20, 12, 8],
  [50, 30, 20],
];

describe('the lucky-loser race under the fair cut', () => {
  const base = generate('2v2v2v2 31', 31, SE_2V2V2V2);
  const index = firstEliminationIndex(base);

  it('shows a list per room size, the spare-cut tag and the spare-cut line', () => {
    const state = seatedAndScored(base, index, WORKED);
    const view = render(<LuckyLoserStandingsPanel roundIndex={index} state={state} />);
    const text = view.container.textContent ?? '';
    expect(text).toContain('★ ROOMS OF 4 · 2–3 SPOTS');
    expect(text).toContain('★ ROOM OF 3 · 0–1 SPOT');
    expect(view.getAllByText('spare cut?')).toHaveLength(2);
    expect(text).toContain('Spare cut: ');
    expect(text).toMatch(/in the bottom 17% of rooms of 3/);
    expect(text).toMatch(/goes out\./);
  });

  it('shows the same race for a tournament without cutVersion', () => {
    const state = seatedAndScored(base, index, WORKED);
    const stamped = render(<LuckyLoserStandingsPanel roundIndex={index} state={state} />);
    const shown = stamped.container.textContent;
    stamped.unmount();
    const stored = render(<LuckyLoserStandingsPanel roundIndex={index} state={withEarlierCutRule(state)} />);
    expect(stored.container.textContent).toBe(shown);
  });

  it('shows a room that scored all zeros last of its size, with a dash for its share', () => {
    const scores = WORKED.map((room, roomIndex) => (roomIndex === 2 ? room.map(() => 0) : room));
    const view = render(
      <LuckyLoserStandingsPanel roundIndex={index} state={seatedAndScored(base, index, scores)} />,
    );
    const rows = view.getAllByText(/^Room [A-Z]$/).map((cell) => cell.parentElement?.textContent ?? '');
    const fours = rows.slice(0, 7);
    expect(fours.at(-1)).toMatch(/Room C—$/);
    expect(fours.slice(0, -1).every((row) => !row.endsWith('—'))).toBe(true);
  });
});

describe('the lucky-loser race of one room size', () => {
  it('shows a room that scored all zeros after the scored candidates, with a dash for its share', () => {
    const base = generate('FFA 32', 32, SE_FFA);
    const index = firstEliminationIndex(base);
    const rooms = base.rounds[index].rooms;
    const scores = randomScores(rooms, 5).map((room, roomIndex) =>
      roomIndex === 0 ? room.map(() => 0) : room,
    );
    const view = render(
      <LuckyLoserStandingsPanel roundIndex={index} state={seatedAndScored(base, index, scores)} />,
    );
    expect(view.container.textContent).toContain('★ LUCKY LOSER RACE');
    const rows = view.getAllByText(/^Room [A-Z]$/).map((cell) => cell.parentElement?.textContent ?? '');
    expect(rows.at(-1)).toMatch(/Room A—$/);
    expect(rows.slice(0, -1).every((row) => !row.endsWith('—'))).toBe(true);
  });
});

describe('showsLuckyRace', () => {
  // 2v2v2v2 37: the first elimination round is stored as 3 per room + 0 lucky losers, yet its rooms of 4 and 3 share spots.
  const state = generate('2v2v2v2 37', 37, SE_2V2V2V2);
  const index = firstEliminationIndex(state);
  const atRound = { ...state, curRound: index };

  it('shows for a fair-cut round whose stored lucky-loser count is 0', () => {
    expect(state.rounds[index].luckyCount).toBe(0);
    expect(showsLuckyRace(atRound, index)).toBe(true);
  });

  it('shows for the same round without cutVersion', () => {
    expect(showsLuckyRace(withEarlierCutRule(atRound), index)).toBe(true);
  });

  it('does not show for a warm-up round or a round not in play', () => {
    expect(showsLuckyRace({ ...atRound, curRound: 0 }, 0)).toBe(false);
    expect(showsLuckyRace({ ...atRound, curRound: 0 }, index)).toBe(false);
  });
});

describe('the race record once the round is sent on', () => {
  /** The round seated, scored and sent on: Next Round stored the lucky losers on the winners round. */
  function sentOn(base: TournamentState, scores: number[][]) {
    const index = firstEliminationIndex(base);
    const played = seatedAndScored(base, index, scores);
    const lucky = fairCutResultOf(played, index)?.luckyNames ?? [];
    const destination = played.rounds[index].winnersTo ?? index + 1;
    const luckyLosers = played.luckyLosers.map((names, round) => (round === destination ? lucky : names));
    return { index, lucky, played, sent: { ...played, curRound: index + 1, luckyLosers } };
  }

  describe('one room size (FFA, 32 units)', () => {
    const ffa = generate('FFA 32', 32, SE_FFA);
    const index = firstEliminationIndex(ffa);
    const { lucky, played, sent } = sentOn(ffa, randomScores(ffa.rounds[index].rooms, 7));
    const textOf = (state: TournamentState) =>
      render(<LuckyLoserStandingsPanel roundIndex={index} state={state} />).container.textContent ?? '';

    it('shows after the round is sent on, with the lucky losers marked and the others out', () => {
      expect(showsLuckyRace(sent, index)).toBe(true);
      expect(lucky.length).toBeGreaterThan(0);
      expect(textOf(sent)).toContain('★ LUCKY LOSER RACE');
      expect(textOf(sent).match(/✓ →/gu)).toHaveLength(lucky.length);
      expect(textOf(sent)).toContain('out');
    });

    it('keeps who went on when a score correction would pick other units now', () => {
      const flipped = scoreRooms(sent, index, randomScores(sent.rounds[index].rooms, 99));
      expect(fairCutResultOf(flipped, index)?.luckyNames).not.toEqual(lucky);
      // Every unit sent on is still marked: as a candidate, or by name when the new scores do not list it.
      expect(textOf(flipped).match(/✓ →/gu)).toHaveLength(lucky.length);
      for (const name of lucky) expect(textOf(flipped)).toContain(name);
    });

    it('is the live race again while the round is in play', () => {
      expect(textOf(played)).not.toContain('✓');
    });
  });

  describe('two room sizes (2v2v2v2, 31 teams)', () => {
    const base = generate('2v2v2v2 31', 31, SE_2V2V2V2);
    const { index, lucky, sent } = sentOn(base, WORKED);

    it('keeps a list per room size with the units that went on marked, and drops the live spare-cut line', () => {
      const text = render(<LuckyLoserStandingsPanel roundIndex={index} state={sent} />).container.textContent;
      expect(text).toContain('★ ROOMS OF 4 · 2–3 SPOTS');
      expect(text?.match(/✓ →/gu)).toHaveLength(lucky.length);
      expect(text).not.toContain('Spare cut: ');
    });
  });
});

describe('the race box says who makes it, and agrees with the rooms', () => {
  const base = generate('2v2v2v2 31', 31, SE_2V2V2V2);
  const index = firstEliminationIndex(base);
  // The round in play: its rooms seated, the rooms of `scoredRooms` in.
  const inPlay = (scoredRooms: number): TournamentState => ({
    ...scoreRooms(seatRound(base, index), index, [
      ...WORKED.slice(0, scoredRooms),
      ...WORKED.slice(scoredRooms).map(() => []),
    ]),
    curRound: index,
  });
  const show = (state: TournamentState) =>
    render(
      <RoundBody
        editable={false}
        followKey={null}
        labels={bracketRoundLabels(state)}
        projected={null}
        roundIndex={index}
        state={state}
      />,
    );

  it.each([1, 4, 6, 7, 8])(
    'with %i rooms in, every candidate’s stripe is its row’s stripe',
    (scoredRooms) => {
      const { rows, box } = stripeTones(show(inPlay(scoredRooms)).container);
      expect(box.size).toBeGreaterThan(0);
      for (const [name, tone] of box) expect(rows.get(name)).toBe(tone);
    },
  );

  it('says Through, Undecided or Out after each name, and "spare cut?" only on an undecided unit', () => {
    const view = show(inPlay(7));
    const boxRows = [...view.container.querySelectorAll('div.text-\\[15px\\]')].filter((row) =>
      row.querySelector('span[aria-hidden="true"].w-1'),
    );
    expect(boxRows.length).toBeGreaterThan(0);
    const words = boxRows.map((row) => /Through|Undecided|Out/u.exec(row.textContent ?? '')?.[0]);
    expect(words.every((word) => word !== undefined)).toBe(true);
    expect(words).toContain('Through');
    for (const row of boxRows) {
      if ((row.textContent ?? '').includes('spare cut?')) expect(row.textContent).toContain('Undecided');
    }
  });

  it('shows no spare-cut tag once every room is in: nobody is undecided', () => {
    const view = show(inPlay(8));
    expect(view.queryAllByText('spare cut?')).toHaveLength(0);
    expect(view.container.textContent).not.toContain('Undecided');
  });
});
