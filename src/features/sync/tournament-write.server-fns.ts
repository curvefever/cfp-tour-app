import { createServerFn } from '@tanstack/react-start';
import type { TournamentRevision } from '../../domain/tournament/types';
import { requireTourAdminPermission } from '../auth/server/tour-permissions.server';
import { inTournamentOrder } from '../tournaments/tournament-queue.server';
import { applyPlan, readDecoded, requestPaths } from '../tournaments/tournament-store.server';
import {
  parseLifecycle,
  planPatchWrite,
  planSetupWrite,
  withStamps,
} from '../tournaments/tournament-updates';
import type { TournamentPaths } from './firebase-paths';
import {
  validatePatchInput,
  validateSetupPatchInput,
  type PatchOutcome,
  type TournamentPatchInput,
} from './tournament-write.shared';
import { isStale, kindsOf, neededStamps, writtenStamps } from './write-kinds';

/** Stores the patch and its stamps, unless something it was built on changed meanwhile. */
async function storePatch(paths: TournamentPaths, data: TournamentPatchInput): Promise<PatchOutcome> {
  const [lifecycle, revision] = await Promise.all([
    readDecoded(`${paths.tournament}/lifecycle`),
    readDecoded(`${paths.tournament}/revision`),
  ]);
  const status = parseLifecycle(lifecycle)?.status ?? null;
  const plan = planPatchWrite(paths, status, data.patch, data.summary);
  // Refused before the stamps are compared: a newer snapshot would not make such a patch storable.
  if (!plan.ok) throw new Error(plan.message);
  const kinds = kindsOf(data.patch);
  const stored = (revision ?? {}) as TournamentRevision;
  const needed = neededStamps(kinds, data.afterFailed);
  if (isStale(needed, data.builtOn, stored)) return { status: 'stale' };
  await applyPlan(withStamps(plan, paths, writtenStamps(kinds), data.writeId));
  return { status: 'saved' };
}

export const writeTournamentPatch = createServerFn({ method: 'POST' })
  .inputValidator(validatePatchInput)
  .handler(async ({ data }): Promise<PatchOutcome> => {
    await requireTourAdminPermission();
    const paths = requestPaths(data.tournamentId);
    return inTournamentOrder(paths.tournament, () => storePatch(paths, data));
  });

export const writeSetupPatch = createServerFn({ method: 'POST' })
  .inputValidator(validateSetupPatchInput)
  .handler(async ({ data }): Promise<void> => {
    await requireTourAdminPermission();
    await applyPlan(planSetupWrite(requestPaths(data.tournamentId), data.patch, data.summary));
  });
