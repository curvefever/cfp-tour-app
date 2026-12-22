import { createServerFn } from '@tanstack/react-start';
import { tournamentWinners } from '../../domain/tournament/rankings';
import { requireTourAdminPermission } from '../auth/server/tour-permissions.server';
import { claimFirebaseFlag, readFirebaseOnce } from '../sync/firebase-admin.server';
import { startDrawRefusal } from './start-guard';
import {
  loadImportedState,
  validateCreateInput,
  validateImportInput,
  validateStartInput,
  validateTransitionInput,
} from './tournament-lifecycle.shared';
import {
  applyPlan,
  isTestEnvironment,
  readStoredFacts,
  readStoredState,
  requestPaths,
  requireUnusedId,
  serverNow,
} from './tournament-store.server';
import {
  planCreate,
  planDelete,
  planFinish,
  planPublish,
  planReopen,
  planReturnToDraft,
  planStart,
  planUnpublish,
} from './tournament-updates';

export const createTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateCreateInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireUnusedId(paths);
    // The test site only ever holds rehearsals.
    const testRun = isTestEnvironment() || data.testRun;
    await applyPlan(planCreate({ ...data, paths, started: false, testRun, now: serverNow() }));
  });

/**
 * A new tournament from an exported file: a draft holding everything the file's tournament held, its played rounds
 * included. The pictures are uploaded afterwards, one by one.
 */
export const importTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateImportInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await requireUnusedId(paths);
    const state = loadImportedState(data.state, data.tournamentId);
    const started = state.started === true;
    const testRun = isTestEnvironment() || data.testRun;
    await applyPlan(planCreate({ ...data, state, paths, started, testRun, now: serverNow() }));
  });

export const publishTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planPublish(paths, await readStoredFacts(paths)));
  });

export const unpublishTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planUnpublish(paths, await readStoredFacts(paths)));
  });

export const finishTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    // The winners are worked out here from the stored tournament, never taken from the client.
    const winners = tournamentWinners(await readStoredState(paths, data.tournamentId));
    await applyPlan(planFinish(paths, await readStoredFacts(paths), serverNow(), winners));
  });

export const reopenTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planReopen(paths, await readStoredFacts(paths)));
  });

export const returnTournamentToDraft = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planReturnToDraft(paths, await readStoredFacts(paths), data.patch));
  });

export const deleteTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planDelete(paths, await readStoredFacts(paths)));
  });

/** Starts a tournament exactly once: the second of two simultaneous calls is refused. */
export const startTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateStartInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    const plan = planStart(paths, await readStoredFacts(paths), data.patch, serverNow());
    if (!plan.ok) throw new Error(plan.message);
    // Before the claim: a refusal after it would leave `started` set on a tournament that never started.
    const refusal = startDrawRefusal(await readFirebaseOnce(paths.tournament), data.patch, data.tournamentId);
    if (refusal) throw new Error(refusal);
    if (!(await claimFirebaseFlag(`${paths.tournament}/started`))) {
      throw new Error('This tournament has already started.');
    }
    await applyPlan(plan);
  });
