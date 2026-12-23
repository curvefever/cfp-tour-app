import { getRequest } from '@tanstack/react-start/server';
import { ServerValue } from 'firebase-admin/database';
import { readFirebaseOnce, updateFirebase } from '../sync/firebase-admin.server';
import { normalizeLiveTournamentState } from '../../lib/persistence/live-state';
import type { TournamentState } from '../../domain/tournament/types';
import { unmarshalFromFirebase } from '../sync/firebase-marshal';
import { getTourEnvironment, getTournamentPaths, type TournamentPaths } from '../sync/firebase-paths';
import { parseLifecycle, type StoredFacts, type UpdatePlan } from './tournament-updates';

/** The host the request came to, which decides test or production. */
function requestHostname(): string {
  return new URL(getRequest().url).hostname;
}

export function requestPaths(tournamentId: string): TournamentPaths {
  return getTournamentPaths(tournamentId, requestHostname());
}

export function isTestEnvironment(): boolean {
  return getTourEnvironment(requestHostname()) === 'test';
}

/** The database's own clock, resolved when the update is applied. */
export function serverNow(): number {
  return ServerValue.TIMESTAMP as unknown as number;
}

/** The value at `path` with the database's markers decoded. */
export async function readDecoded(path: string): Promise<unknown> {
  return unmarshalFromFirebase(await readFirebaseOnce(path));
}

/** The few small fields a status change depends on, read without the rest of the tournament. */
export async function readStoredFacts(paths: TournamentPaths): Promise<StoredFacts> {
  const [lifecycle, started, title, scheduledAt] = await Promise.all([
    readDecoded(`${paths.tournament}/lifecycle`),
    readDecoded(`${paths.tournament}/started`),
    readDecoded(`${paths.tournament}/title`),
    readDecoded(`${paths.tournament}/info/scheduledAt`),
  ]);
  return {
    lifecycle: parseLifecycle(lifecycle),
    started: started === true,
    title: typeof title === 'string' ? title : '',
    scheduledAt: typeof scheduledAt === 'number' ? scheduledAt : null,
  };
}

/** Refuses an id that already holds a tournament. */
export async function requireUnusedId(paths: TournamentPaths): Promise<void> {
  const [started, lifecycle] = await Promise.all([
    readFirebaseOnce(`${paths.tournament}/started`),
    readFirebaseOnce(`${paths.tournament}/lifecycle`),
  ]);
  if (started !== null || lifecycle !== null) throw new Error('A tournament with this ID already exists.');
}

/** The id of a newly stored image under `media/{tournamentId}`. */
export function newImageId(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

/** Refuses a tournament that does not exist or is finished; `what` names what a finished tournament keeps ("screenshots"). */
export async function requireEditableTournament(paths: TournamentPaths, what: string): Promise<void> {
  const facts = await readStoredFacts(paths);
  if (!facts.lifecycle) throw new Error('This tournament does not exist.');
  if (facts.lifecycle.status === 'finished') {
    throw new Error(`This tournament is finished. Reopen it to change its ${what}.`);
  }
}

/** The whole stored tournament, read once (when it is finished, to find its winners). */
export async function readStoredState(
  paths: TournamentPaths,
  tournamentId: string,
): Promise<TournamentState> {
  return normalizeLiveTournamentState(await readDecoded(paths.tournament), {
    tournamentId: () => tournamentId,
  });
}

/** Applies a plan in one atomic update, or throws the plan's refusal message. */
export async function applyPlan(plan: UpdatePlan): Promise<void> {
  if (!plan.ok) throw new Error(plan.message);
  if (Object.keys(plan.updates).length) await updateFirebase(plan.updates);
}
