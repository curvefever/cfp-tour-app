import type { StandingsDisplay } from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import { poolingBlockOf } from '../info/schedule-picture-pooling';
import type { PicturePooling } from '../info/schedule-picture-types';
import { standingsNames } from '../tournament/components/standings-names';

/** The title of the pooling column of a tournament with warm-ups only. */
const WARM_UP_TITLE = 'Warm-up';

/** The column that follows the last pooling round of the Bracket: its title, the round it follows, and what it shows. */
export type SideColumn =
  | { kind: 'standings'; title: string; afterRound: number; display: StandingsDisplay }
  | { kind: 'pooling'; title: string; afterRound: number; block: PicturePooling };

/**
 * Which column follows the last pooling round, if any (`display` is the tournament's standings, null without a
 * standings phase). Before the first scores the standings have nothing to show: the qualification block of the
 * schedule picture stands in their place. A tournament with warm-ups only has a "Warm-up" block until it starts.
 */
export function sideColumnOf(state: TournamentState, display: StandingsDisplay | null): SideColumn | null {
  if (display === null) return warmUpColumn(state);
  if (display.phase !== 'upcoming') {
    return {
      kind: 'standings',
      title: standingsNames(display.kind).title,
      afterRound: display.lastStandingsRoundIndex,
      display,
    };
  }
  const pooling = poolingBlockOf(state);
  if (pooling === null) return null;
  return {
    kind: 'pooling',
    title: standingsNames(display.kind).title,
    afterRound: display.lastStandingsRoundIndex,
    block: pooling.block,
  };
}

function warmUpColumn(state: TournamentState): SideColumn | null {
  if (state.started) return null;
  const pooling = poolingBlockOf(state);
  if (pooling === null) return null;
  return { kind: 'pooling', title: WARM_UP_TITLE, afterRound: pooling.lastRoundIndex, block: pooling.block };
}
