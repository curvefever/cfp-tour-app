import type { PersistedSetup } from './types';

/**
 * The entry round: with no pooling phase, an app-written or Custom bracket plays one warm-up and then one entry round,
 * whose results place everyone who plays in the bracket (`docs/rules.md`, "Pooling phases"). At runtime that is a
 * qualification table of two rounds, the first not counted; only the Setup form and the settings snapshot hold "None".
 */

/** The rounds of the table an entry round is: a warm-up that does not count, then the entry round. */
export const ENTRY_ROUND_TABLE = { rounds: 2, nonCounting: 1 } as const;

/** What Setup says under the pooling select when "None" gets an entry round. */
export const ENTRY_ROUND_SETUP_NOTE =
  'Round 1 is a warm-up and Round 2 the entry round: its results place everyone in the bracket.';

/** The "None" choice of the pooling select where it plays a warm-up and an entry round. */
export const ENTRY_ROUND_NONE_LABEL = 'None — a warm-up and an entry round, then the bracket';

/** What the running Admin's recap says for the pooling phase of a tournament with an entry round. */
export const ENTRY_ROUND_RECAP = 'No pooling phase: a warm-up, then the entry round';

/** The bracket styles that follow a pooling phase through the table's standings (all but the built-in eliminations and upper and lower). */
const ENTRY_ROUND_LOGICS: ReadonlySet<PersistedSetup['scheduleLogic']> = new Set([
  'waterfall-bracket',
  'layered',
  'ladder',
]);

/** Whether a Setup form with no pooling phase gets a warm-up and an entry round: a Custom bracket, a layered bracket or a ladder. */
export function formHasEntryRound(form: Pick<PersistedSetup, 'poolingPhase' | 'scheduleLogic'>): boolean {
  return form.poolingPhase === 'none' && ENTRY_ROUND_LOGICS.has(form.scheduleLogic);
}

/**
 * The form as generation reads it: a form with an entry round is the qualification table it plays as (its own rounds,
 * the first not counted, drawn from the results), any other form is unchanged. The one translation of "None".
 */
export function entryRoundForm(form: PersistedSetup): PersistedSetup {
  if (!formHasEntryRound(form)) return form;
  return {
    ...form,
    poolingPhase: 'qual-table',
    qualRoundsOverride: String(ENTRY_ROUND_TABLE.rounds),
    nonCountingRounds: String(ENTRY_ROUND_TABLE.nonCounting),
    drawPublication: 'adaptive',
  };
}
