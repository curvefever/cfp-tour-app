import type { TournamentPhase, TournamentState } from '../../domain/tournament/types';
import type { TourEnvironment } from '../sync/firebase-paths';
import type { TournamentSummary } from './tournament-summary';

export type { TournamentPhase };

/** How long before its scheduled time a published tournament counts as "Starting soon". */
export const STARTING_SOON_MS = 60 * 60 * 1000;

/** The fields of a tournament that decide what it may do next. */
export type LifecycleSubject = Pick<
  TournamentSummary,
  'status' | 'started' | 'testRun' | 'title' | 'scheduledAt'
>;

export function tournamentPhase(
  summary: Pick<TournamentSummary, 'status' | 'started' | 'scheduledAt'>,
  nowMs: number,
): TournamentPhase {
  if (summary.status === 'draft') return 'draft';
  if (summary.status === 'finished') return 'finished';
  if (summary.started) return 'ongoing';
  const startsSoon = summary.scheduledAt !== null && nowMs >= summary.scheduledAt - STARTING_SOON_MS;
  return startsSoon ? 'starting-soon' : 'upcoming';
}

/** Whether the loaded tournament is a draft; one without a lifecycle is not. */
export function isDraft(state: Pick<TournamentState, 'lifecycle'>): boolean {
  return state.lifecycle?.status === 'draft';
}

/**
 * Whether a viewer (not an admin) is shown the tournament in the Tournaments list or opened on it by a visit without
 * a link: never a draft, and on production never a test run.
 */
export function isListedForViewers(
  summary: Pick<TournamentSummary, 'status' | 'testRun'>,
  env: TourEnvironment,
): boolean {
  if (summary.status === 'draft') return false;
  return !(env === 'prod' && summary.testRun);
}

/** Whether a viewer (not an admin) who has the tournament's link may open it: any tournament that is not a draft, a production test run included. */
export function isOpenByLinkForViewers(summary: Pick<TournamentSummary, 'status'>): boolean {
  return summary.status !== 'draft';
}

export type TournamentAction =
  'publish' | 'unpublish' | 'delete' | 'finish' | 'reopen' | 'returnToDraft' | 'start';

/** Why `action` is not allowed on the tournament right now, or `null` when it is. */
export function transitionRefusal(action: TournamentAction, subject: LifecycleSubject): string | null {
  switch (action) {
    case 'publish':
      if (subject.status !== 'draft') return 'This tournament is already published.';
      if (!subject.title.trim()) return 'Give the tournament a title before publishing it.';
      if (subject.scheduledAt === null) return 'Set a date and time before publishing the tournament.';
      return null;
    case 'unpublish':
      if (subject.status !== 'published') return 'Only a published tournament can be unpublished.';
      return subject.started ? 'A tournament that has started cannot be unpublished.' : null;
    case 'delete':
      return subject.status === 'draft' || subject.testRun
        ? null
        : 'Only a draft or a test run can be deleted.';
    case 'finish':
      if (subject.status === 'finished') return 'This tournament is already finished.';
      // Only an imported tournament is a draft that has started.
      if (subject.status === 'draft') return 'Publish the tournament before finishing it.';
      return subject.started ? null : 'A tournament that has not started cannot be finished.';
    case 'reopen':
      return subject.status === 'finished' ? null : 'Only a finished tournament can be reopened.';
    case 'returnToDraft':
      if (subject.status === 'finished') return 'Reopen the tournament before sending it back to draft.';
      return subject.started ? null : 'This tournament has not started.';
    case 'start':
      if (subject.started) return 'This tournament has already started.';
      return subject.status === 'draft' && !subject.title.trim()
        ? 'Give the tournament a title before starting it.'
        : null;
  }
}

export const canPublish = (subject: LifecycleSubject) => transitionRefusal('publish', subject) === null;
export const canUnpublish = (subject: LifecycleSubject) => transitionRefusal('unpublish', subject) === null;
export const canDelete = (subject: LifecycleSubject) => transitionRefusal('delete', subject) === null;
export const canFinish = (subject: LifecycleSubject) => transitionRefusal('finish', subject) === null;
export const canReopen = (subject: LifecycleSubject) => transitionRefusal('reopen', subject) === null;
export const canReturnToDraft = (subject: LifecycleSubject) =>
  transitionRefusal('returnToDraft', subject) === null;
