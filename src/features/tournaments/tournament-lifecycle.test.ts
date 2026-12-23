import { describe, expect, it } from 'vitest';
import {
  canDelete,
  canFinish,
  canPublish,
  canReopen,
  canReturnToDraft,
  canUnpublish,
  isDraft,
  isListedForViewers,
  isOpenByLinkForViewers,
  STARTING_SOON_MS,
  tournamentPhase,
  transitionRefusal,
  type LifecycleSubject,
} from './tournament-lifecycle';

const MINUTE = 60 * 1000;
const SCHEDULED = Date.UTC(2026, 9, 18, 18, 0);

const published = { status: 'published', started: false, scheduledAt: SCHEDULED } as const;

describe('tournamentPhase', () => {
  it('is upcoming more than an hour before the scheduled time', () => {
    expect(tournamentPhase(published, SCHEDULED - 61 * MINUTE)).toBe('upcoming');
  });

  it('is starting soon from one hour before, including the boundary', () => {
    expect(STARTING_SOON_MS).toBe(60 * MINUTE);
    expect(tournamentPhase(published, SCHEDULED - 60 * MINUTE)).toBe('starting-soon');
    expect(tournamentPhase(published, SCHEDULED - 59 * MINUTE)).toBe('starting-soon');
    expect(tournamentPhase(published, SCHEDULED - 1 * MINUTE)).toBe('starting-soon');
  });

  it('stays starting soon after the scheduled time until it starts', () => {
    expect(tournamentPhase(published, SCHEDULED)).toBe('starting-soon');
    expect(tournamentPhase(published, SCHEDULED + 3 * 60 * MINUTE)).toBe('starting-soon');
  });

  it('is ongoing once started, at any time', () => {
    expect(tournamentPhase({ ...published, started: true }, SCHEDULED - 5 * 60 * MINUTE)).toBe('ongoing');
    expect(tournamentPhase({ ...published, started: true }, SCHEDULED + MINUTE)).toBe('ongoing');
  });

  it('is finished whenever the status says so', () => {
    expect(tournamentPhase({ ...published, status: 'finished', started: true }, SCHEDULED)).toBe('finished');
  });

  it('is a draft whatever the date', () => {
    expect(tournamentPhase({ ...published, status: 'draft' }, SCHEDULED)).toBe('draft');
  });

  it('is upcoming, never starting soon, when no time is set', () => {
    expect(tournamentPhase({ ...published, scheduledAt: null }, SCHEDULED)).toBe('upcoming');
  });
});

describe('isDraft', () => {
  const stateWith = (status: 'draft' | 'published' | 'finished') => ({
    lifecycle: { status, testRun: false, createdAt: 1, finishedAt: null },
  });

  it('is true for a draft only', () => {
    expect(isDraft(stateWith('draft'))).toBe(true);
    expect(isDraft(stateWith('published'))).toBe(false);
    expect(isDraft(stateWith('finished'))).toBe(false);
  });

  it('is false for a tournament without a lifecycle', () => {
    expect(isDraft({ lifecycle: undefined })).toBe(false);
  });
});

describe('isListedForViewers', () => {
  it('never shows a draft', () => {
    expect(isListedForViewers({ status: 'draft', testRun: false }, 'prod')).toBe(false);
    expect(isListedForViewers({ status: 'draft', testRun: true }, 'test')).toBe(false);
  });

  it('shows a published or finished tournament on production', () => {
    expect(isListedForViewers({ status: 'published', testRun: false }, 'prod')).toBe(true);
    expect(isListedForViewers({ status: 'finished', testRun: false }, 'prod')).toBe(true);
  });

  it('hides a test run on production but not on the test site', () => {
    expect(isListedForViewers({ status: 'published', testRun: true }, 'prod')).toBe(false);
    expect(isListedForViewers({ status: 'finished', testRun: true }, 'prod')).toBe(false);
    expect(isListedForViewers({ status: 'published', testRun: true }, 'test')).toBe(true);
  });
});

describe('isOpenByLinkForViewers', () => {
  it('never opens a draft, test run or not', () => {
    expect(isOpenByLinkForViewers({ status: 'draft' })).toBe(false);
  });

  it('opens a published or finished tournament, a production test run included', () => {
    expect(isOpenByLinkForViewers({ status: 'published' })).toBe(true);
    expect(isOpenByLinkForViewers({ status: 'finished' })).toBe(true);
  });
});

describe('transition guards', () => {
  const draft: LifecycleSubject = {
    status: 'draft',
    started: false,
    testRun: false,
    title: 'Autumn Cup',
    scheduledAt: SCHEDULED,
  };
  const ongoing: LifecycleSubject = { ...draft, status: 'published', started: true };
  const finished: LifecycleSubject = { ...ongoing, status: 'finished' };

  it('publishes a draft that has a title and a date', () => {
    expect(canPublish(draft)).toBe(true);
  });

  it('names what is missing when publishing is refused', () => {
    expect(transitionRefusal('publish', { ...draft, title: '  ' })).toMatch(/title/);
    expect(transitionRefusal('publish', { ...draft, scheduledAt: null })).toMatch(/date and time/);
    expect(canPublish({ ...draft, status: 'published' })).toBe(false);
  });

  it('unpublishes only a published tournament that has not started', () => {
    const upcoming = { ...draft, status: 'published' } as const;
    expect(canUnpublish(upcoming)).toBe(true);
    expect(canUnpublish(draft)).toBe(false);
    expect(canUnpublish(ongoing)).toBe(false);
    expect(canUnpublish(finished)).toBe(false);
  });

  it('deletes a draft in any case, and anything else only for a test run', () => {
    expect(canDelete(draft)).toBe(true);
    expect(canDelete(ongoing)).toBe(false);
    expect(canDelete(finished)).toBe(false);
    expect(canDelete({ ...ongoing, testRun: true })).toBe(true);
    expect(canDelete({ ...finished, testRun: true })).toBe(true);
  });

  it('finishes a started tournament that is not finished', () => {
    expect(canFinish(ongoing)).toBe(true);
    expect(canFinish(finished)).toBe(false);
    expect(canFinish({ ...draft, status: 'published' })).toBe(false);
  });

  it('never finishes a draft, started or not: an imported one is published first', () => {
    for (const started of [true, false]) {
      expect(transitionRefusal('finish', { ...draft, started })).toBe(
        'Publish the tournament before finishing it.',
      );
    }
  });

  it('lets a started draft be published, deleted or sent back to draft, and nothing else', () => {
    const imported = { ...draft, started: true };
    expect(canPublish(imported)).toBe(true);
    expect(canDelete(imported)).toBe(true);
    expect(canReturnToDraft(imported)).toBe(true);
    expect(canUnpublish(imported)).toBe(false);
    expect(canFinish(imported)).toBe(false);
    expect(canReopen(imported)).toBe(false);
    expect(transitionRefusal('start', imported)).toBe('This tournament has already started.');
  });

  it('reopens only a finished tournament', () => {
    expect(canReopen(finished)).toBe(true);
    expect(canReopen(ongoing)).toBe(false);
    expect(canReopen(draft)).toBe(false);
  });

  it('returns to draft only from started and not finished', () => {
    expect(canReturnToDraft(ongoing)).toBe(true);
    expect(canReturnToDraft(finished)).toBe(false);
    expect(canReturnToDraft({ ...draft, status: 'published' })).toBe(false);
  });

  it('refuses a second start', () => {
    expect(transitionRefusal('start', draft)).toBeNull();
    expect(transitionRefusal('start', ongoing)).toBe('This tournament has already started.');
  });

  it('refuses to start a draft without a title, and says so', () => {
    expect(transitionRefusal('start', { ...draft, title: '  ' })).toBe(
      'Give the tournament a title before starting it.',
    );
  });

  it('starts a draft with no date, since starting fills it in', () => {
    expect(transitionRefusal('start', { ...draft, scheduledAt: null })).toBeNull();
  });

  it('does not ask a published tournament for a title again', () => {
    expect(transitionRefusal('start', { ...draft, status: 'published', title: '' })).toBeNull();
  });
});
