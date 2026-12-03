// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SE_FFA,
  firstEliminationIndex,
  generate,
  scoreRooms,
} from '../../domain/tournament/__tests__/fair-cut-fixtures';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { unitDisplay } from '../../domain/tournament/roster';
import { TieBanners } from './TieBanners';

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: null, updateState: () => {} }),
}));

afterEach(cleanup);

describe('the tie banner of the fair cut', () => {
  // FFA 23's first elimination round: rooms of 8, 8 and 7. Rooms A and B score alike, so their 7ths are level for
  // the one spot the rooms of 8 have left at that place.
  let played = generate('FFA 23', 23, SE_FFA);
  const index = firstEliminationIndex(played);
  while (played.curRound < index) played = pressNextRound(scoreCurrentRound(played, 0));
  const eight = [100, 90, 80, 70, 60, 50, 2, 1];
  const state = scoreRooms(played, index, [eight, eight, [100, 90, 80, 70, 60, 50, 40]]);
  const seventhOf = (room: number) =>
    unitDisplay(state, state.assignments[index].filter((entry) => entry.room === room)[6].name).label;

  it('names the round and the spots, and the tied units with their rooms', () => {
    render(<TieBanners state={state} />);
    const round = bracketRoundLabels(state)[index].label;
    expect(screen.getByText(`⚠ Tie-break required — ${round} · lucky losers (1 spot)`)).toBeTruthy();
    expect(
      screen.getByText(`tied: ${seventhOf(1)} (Room A), ${seventhOf(2)} (Room B) — pick who goes through`, {
        exact: false,
      }),
    ).toBeTruthy();
  });

  it('offers one button per tied unit, "goes through", and no way to share points', () => {
    render(<TieBanners state={state} />);
    expect(screen.getByRole('button', { name: `${seventhOf(1)} (Room A) goes through` })).toBeTruthy();
    expect(screen.getByRole('button', { name: `${seventhOf(2)} (Room B) goes through` })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Share points' })).toBeNull();
  });
});
