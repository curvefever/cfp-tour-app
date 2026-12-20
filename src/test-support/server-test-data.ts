import { getTournamentPaths } from '../features/sync/firebase-paths';

/** The host the server-function tests pretend a request came to: the test site, so paths go under `environments/test`. */
export const TEST_HOST = 'tournaments-test.curvefever.pro';

export const testPaths = (tournamentId: string) => getTournamentPaths(tournamentId, TEST_HOST);

/** The stored lifecycle of a tournament in `status`, as the database holds it. */
export const lifecycleOf = (status: 'draft' | 'published' | 'finished') => ({
  status,
  testRun: true,
  createdAt: 1,
  finishedAt: status === 'finished' ? 2 : null,
});

/** A valid upload: a one-pixel PNG as a data URL. */
export const IMAGE_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
