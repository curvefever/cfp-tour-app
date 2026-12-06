// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pressNextRound, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { buildQualWaterfall, scoredAlike, TIE_GRAPH } from '../../domain/tournament/__tests__/qual-waterfall';
import { TieBanners } from './TieBanners';

vi.mock('../tournament/TournamentProvider', () => ({
  useTournamentApp: () => ({ state: null, updateState: () => {} }),
}));

afterEach(cleanup);

describe('the tie banners after an entry round', () => {
  it('read "Entry round tie", not "Qualification tie"', () => {
    const warmedUp = pressNextRound(
      scoreCurrentRound(buildQualWaterfall(32, TIE_GRAPH, { poolingPhase: 'none' }), 0),
    );
    render(<TieBanners state={scoredAlike(warmedUp)} />);
    expect(screen.getAllByText(/Entry round tie/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Qualification tie/)).toBeNull();
  });

  it('keep "Qualification tie" for a plain qualification table', () => {
    const table = buildQualWaterfall(32, TIE_GRAPH, {
      poolingPhase: 'qual-table',
      qualRoundsOverride: '1',
      nonCountingRounds: '0',
    });
    render(<TieBanners state={scoredAlike(table)} />);
    expect(screen.getAllByText(/Qualification tie/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Entry round tie/)).toBeNull();
  });
});
