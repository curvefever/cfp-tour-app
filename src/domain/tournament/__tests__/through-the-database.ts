import { marshalForFirebase, unmarshalFromFirebase } from '../../../features/sync/firebase-marshal';
import { simulateFirebaseStorage } from '../../../features/sync/firebase-storage-simulation';
import { normalizeLiveTournamentState } from '../../../lib/persistence/live-state';
import type { TournamentState } from '../types';
import { testRuntime } from './test-fixtures';

/** Object keys in the order the database gives them back. */
function withSortedKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withSortedKeys);
  if (!value || typeof value !== 'object') return value;
  const entries = Object.entries(value).sort(([first], [second]) => first.localeCompare(second));
  return Object.fromEntries(entries.map(([key, child]) => [key, withSortedKeys(child)]));
}

/** The state as a tab reads it back once it has been through the database. */
export const throughTheDatabase = (state: TournamentState): TournamentState =>
  normalizeLiveTournamentState(
    unmarshalFromFirebase(withSortedKeys(simulateFirebaseStorage(marshalForFirebase(state)))),
    testRuntime().ids,
  );
