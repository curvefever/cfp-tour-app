// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SE_2V2V2V2,
  SE_FFA,
  firstEliminationIndex,
  generate,
  randomScores,
  seatedAndScored,
} from '../../domain/tournament/__tests__/fair-cut-fixtures';
import { withEarlierCutRule } from '../../domain/tournament/__tests__/play-through';
import { LuckyLoserStandingsPanel, showsLuckyRace } from './RoundNotes';

afterEach(cleanup);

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
