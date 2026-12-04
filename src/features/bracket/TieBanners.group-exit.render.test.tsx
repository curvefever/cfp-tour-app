// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { twoExitTies } from '../../domain/tournament/__tests__/group-exit-tie-fixtures';
import { TieBanners } from './TieBanners';

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: null, updateState: () => {} }),
}));

afterEach(cleanup);

describe('the tie banners of the group exit (groups 4, 4, 4, 4, 3, 3, a fair cut of 13)', () => {
  it('marked: one card per level, each reading "a spot" with its points', () => {
    // Both levels are a loss (the same points per match) and differ on relative score only, so the headings match;
    // the tied names under them tell the cards apart.
    render(<TieBanners state={twoExitTies()} />);
    expect(screen.getAllByText(/^⚖ Groups: tie for a spot \(/)).toHaveLength(2);
    expect(screen.queryByText(/tie for the last spot/)).toBeNull();
  });

  it('unmarked: the one merged card keeps its wording', () => {
    render(<TieBanners state={twoExitTies({ marked: false })} />);
    expect(screen.getAllByText(/^⚖ Groups: tie for the last spot \(/)).toHaveLength(1);
    expect(screen.queryByText(/tie for a spot/)).toBeNull();
  });
});
