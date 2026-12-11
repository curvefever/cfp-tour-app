// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  KESTREL_SWEEPS,
  playedRounds,
  swissOf,
} from '../../domain/tournament/__tests__/qual-head-to-head-fixtures';
import type { TournamentState } from '../../domain/tournament/types';
import { loadedState, type FixtureTournament } from '../../../e2e/screens/fixtures';
import { testAppContext } from '../../test-support/test-app';
import { TournamentContext } from '../tournament/TournamentProvider';
import { StandingsView } from './StandingsView';

window.matchMedia ??= (query) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;

afterEach(cleanup);

function show(state: TournamentState) {
  const fixture: FixtureTournament = { id: 'swiss-cup', state, status: 'published', tabs: ['Standings'] };
  const loaded = loadedState(fixture);
  const base = testAppContext(fixture, 'admin', 'standings');
  return render(
    <TournamentContext.Provider value={{ ...base, state: loaded, readOnly: false, updateState: () => {} }}>
      <StandingsView />
    </TournamentContext.Provider>,
  );
}

describe.each([17, 23])('the Tie-break column of a Swiss of %i on the Standings tab', (count) => {
  it('heads the column "Tie-break" with the order as its hover, and names what placed each unit', () => {
    const view = show(playedRounds(swissOf(count, 5), KESTREL_SWEEPS));
    const head = view.getAllByRole('columnheader', { name: 'Tie-break' })[0];
    expect(head.getAttribute('title')).toContain('2. A player that beat every other goes first');
    const cell = (text: string) => view.getAllByText(text)[0];
    expect(cell('Beat all').getAttribute('title')).toContain('beat all three, so it goes first');
    expect(cell('Lost to all').getAttribute('title')).toContain('lost to all three, so it goes last');
    expect(cell('Rel. score').getAttribute('title')).toContain('relative score decides');
    expect(view.queryAllByText('Rel. score', { selector: 'th' })).toEqual([]);
  });
});
