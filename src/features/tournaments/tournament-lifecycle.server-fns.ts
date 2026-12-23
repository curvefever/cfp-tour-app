import { createServerFn } from '@tanstack/react-start';
import { tournamentWinners } from '../../domain/tournament/rankings';
import { requireTourAdminPermission } from '../auth/server/tour-permissions.server';
import { claimFirebaseFlag, readFirebaseOnce } from '../sync/firebase-admin.server';
import type { TournamentPaths } from '../sync/firebase-paths';
import { kindsOf, newWriteId, writtenStamps } from '../sync/write-kinds';
import { startDrawRefusal } from './start-guard';
import {
  loadImportedState,
  type StartTournamentInput,
  validateCreateInput,
  validateImportInput,
  validateStartInput,
  validateTransitionInput,
} from './tournament-lifecycle.shared';
import { inTournamentOrder } from './tournament-queue.server';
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
  withStamps,
  type UpdatePlan,
} from './tournament-updates';

/**
 * Marks the draw and the scores as changed, and the notes when the call's patch writes any, so that a patch built
 * before this call is not stored. The caller's write id, when it gives one, lets its tab know the change as its own.
 */
function withNewDrawStamps(
  plan: UpdatePlan,
  paths: TournamentPaths,
  patch: Record<string, unknown> = {},
  writeId = newWriteId(),
): UpdatePlan {
  return withStamps(plan, paths, writtenStamps(['draw', ...kindsOf(patch)]), writeId);
}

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
    await inTournamentOrder(paths.tournament, async () => {
      // The winners are worked out here from the stored tournament, never taken from the client.
      const winners = tournamentWinners(await readStoredState(paths, data.tournamentId));
      await applyPlan(planFinish(paths, await readStoredFacts(paths), serverNow(), winners));
    });
  });

export const reopenTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await inTournamentOrder(paths.tournament, async () => {
      await applyPlan(planReopen(paths, await readStoredFacts(paths)));
    });
  });

export const returnTournamentToDraft = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await inTournamentOrder(paths.tournament, async () => {
      const plan = planReturnToDraft(paths, await readStoredFacts(paths), data.patch);
      await applyPlan(withNewDrawStamps(plan, paths, data.patch, data.writeId));
    });
  });

export const deleteTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateTransitionInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await applyPlan(planDelete(paths, await readStoredFacts(paths)));
  });

async function start(paths: TournamentPaths, { tournamentId, patch, writeId }: StartTournamentInput) {
  const plan = planStart(paths, await readStoredFacts(paths), patch, serverNow());
  if (!plan.ok) throw new Error(plan.message);
  // Before the claim: a refusal after it would leave `started` set on a tournament that never started.
  const refusal = startDrawRefusal(await readFirebaseOnce(paths.tournament), patch, tournamentId);
  if (refusal) throw new Error(refusal);
  if (!(await claimFirebaseFlag(`${paths.tournament}/started`))) {
    throw new Error('This tournament has already started.');
  }
  await applyPlan(withNewDrawStamps(plan, paths, patch, writeId));
}

/** Starts a tournament exactly once: the second of two simultaneous calls is refused. */
export const startTournament = createServerFn({ method: 'POST' })
  .inputValidator(validateStartInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    await inTournamentOrder(paths.tournament, () => start(paths, data));
  });
