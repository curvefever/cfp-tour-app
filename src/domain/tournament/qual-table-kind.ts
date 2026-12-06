import { swissRoutesItsStandings } from './pooling';
import { formHasEntryRound } from './entry-round';
import { hasEntryRound } from './rule-versions';
import type { PersistedSetup, TournamentState } from './types';

/**
 * What the table behind a Custom bracket's Qual line is, when it is not the qualification table itself: a Swiss
 * ("Swiss standings", "Swiss tie") or the warm-up and entry round of a tournament with no pooling phase ("Entry
 * round", "Entry round tie"). Only the words differ.
 */
export type QualTableKind = 'swiss' | 'entry-round';

/** The table a tournament's Qual line routes, or undefined for a plain qualification table. */
export function qualTableKindOf(
  state: Pick<TournamentState, 'cfg' | 'rounds' | 'gamemodeConfig'>,
): QualTableKind | undefined {
  if (hasEntryRound(state)) return 'entry-round';
  return swissRoutesItsStandings(state) ? 'swiss' : undefined;
}

/** The same for the Setup form: the pooling phase chosen, or none before a bracket that gets an entry round. */
export function qualTableKindOfSetup(
  setup: Pick<PersistedSetup, 'poolingPhase' | 'scheduleLogic'>,
): QualTableKind | undefined {
  if (formHasEntryRound(setup)) return 'entry-round';
  return setup.poolingPhase === 'swiss' ? 'swiss' : undefined;
}
