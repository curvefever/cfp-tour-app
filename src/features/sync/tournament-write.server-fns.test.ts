import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TournamentRevision } from '../../domain/tournament/types';
import { fakeFirebaseValue, fakeFirebaseWrites, resetFakeFirebase } from '../../test-support/fake-firebase';
import { lifecycleOf, testPaths } from '../../test-support/server-test-data';
import { writeTournamentPatch } from './tournament-write.server-fns';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('./firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

const paths = testPaths('cup');

/** Sends `patch`, built on the stamps `builtOn`; the stamps it sets will hold `writeId`. */
function send(patch: Record<string, unknown>, builtOn: TournamentRevision = {}, writeId = 'write001') {
  return writeTournamentPatch({ data: { tournamentId: 'cup', patch, writeId, builtOn } });
}

/** The same from a tab whose earlier send failed. */
function sendAfterFailed(patch: Record<string, unknown>, builtOn: TournamentRevision) {
  const data = { tournamentId: 'cup', patch, writeId: 'write001', builtOn, afterFailed: true };
  return writeTournamentPatch({ data });
}

const STORED = { draw: 'draw0001', scores: 'score001', notes: 'note0001' };
const stored = (path: string) => fakeFirebaseValue(`${paths.tournament}/${path}`);

/** A published tournament, stamped unless `revision` is null. */
function seed(revision: TournamentRevision | null = STORED) {
  resetFakeFirebase({
    [`${paths.tournament}/lifecycle`]: lifecycleOf('published'),
    [`${paths.tournament}/title`]: 'Autumn Cup',
    ...(revision && { [`${paths.tournament}/revision`]: revision }),
  });
}

describe('writeTournamentPatch', () => {
  beforeEach(() => {
    permission.require.mockClear();
    seed();
  });

  it('writes nothing of a draw change built before a score that is stored', async () => {
    const outcome = await send({ curRound: 1, title: 'Next' }, { ...STORED, scores: 'before00' });
    expect(outcome).toEqual({ status: 'stale' });
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('writes nothing of a score typed on a draw that is no longer the stored one', async () => {
    const outcome = await send({ 'scores/r0-rm0-p0': 5 }, { ...STORED, draw: 'before00' });
    expect(outcome).toEqual({ status: 'stale' });
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('saves two scores built on the same stamps, in one update each with its stamp', async () => {
    expect(await send({ 'scores/r0-rm0-p0': 5 }, STORED, 'first001')).toEqual({ status: 'saved' });
    expect(await send({ 'scores/r0-rm0-p1': 3 }, STORED, 'second02')).toEqual({ status: 'saved' });
    expect(stored('scores')).toEqual({ 'r0-rm0-p0': 5, 'r0-rm0-p1': 3 });
    expect(stored('revision')).toEqual({ ...STORED, scores: 'second02' });
    expect(fakeFirebaseWrites()).toBe(2);
  });

  it('marks the draw and the scores as changed by a draw change', async () => {
    expect(await send({ curRound: 1 }, STORED)).toEqual({ status: 'saved' });
    expect(stored('revision')).toEqual({ ...STORED, draw: 'write001', scores: 'write001' });
  });

  it('saves a title whatever the stamps, and stamps nothing', async () => {
    expect(await send({ title: 'Winter Cup' })).toEqual({ status: 'saved' });
    expect(stored('title')).toBe('Winter Cup');
    expect(stored('revision')).toEqual(STORED);
  });

  it('refuses the second of two notes written at once', async () => {
    expect(await send({ annotations: ['mine'] }, STORED, 'first001')).toEqual({ status: 'saved' });
    expect(await send({ annotations: ['yours'] }, STORED, 'second02')).toEqual({ status: 'stale' });
    expect(stored('annotations')).toEqual(['mine']);
    expect(stored('revision/notes')).toBe('first001');
  });

  it('accepts the first write of a tournament stored without stamps', async () => {
    seed(null);
    expect(await send({ curRound: 1 })).toEqual({ status: 'saved' });
    expect(stored('revision')).toEqual({ draw: 'write001', scores: 'write001' });
  });

  it('handles two calls started together one after the other', async () => {
    const outcomes = await Promise.all([
      send({ curRound: 1 }, STORED, 'first001'),
      send({ curRound: 2 }, STORED, 'second02'),
    ]);
    expect(outcomes).toEqual([{ status: 'saved' }, { status: 'stale' }]);
    expect(stored('curRound')).toBe(1);
  });

  describe('a patch sent after a failed one', () => {
    const BEHIND = { ...STORED, scores: 'before00' };

    it('writes nothing when a score has been saved since it was built', async () => {
      expect(await sendAfterFailed({ 'scores/r0-rm0-p0': 5 }, BEHIND)).toEqual({ status: 'stale' });
      expect(fakeFirebaseWrites()).toBe(0);
    });

    it('is saved when no score has been saved since', async () => {
      expect(await sendAfterFailed({ 'scores/r0-rm0-p0': 5 }, STORED)).toEqual({ status: 'saved' });
      expect(stored('scores')).toEqual({ 'r0-rm0-p0': 5 });
    });

    it('is the only one refused: a first send of a score is saved all the same', async () => {
      expect(await send({ 'scores/r0-rm0-p0': 5 }, BEHIND)).toEqual({ status: 'saved' });
    });

    it('is refused with a title alone too, whose saved send would end the marking', async () => {
      expect(await sendAfterFailed({ title: 'Winter Cup' }, BEHIND)).toEqual({ status: 'stale' });
      expect(stored('title')).toBe('Autumn Cup');
    });

    it('gets the finished refusal once the tournament is finished', async () => {
      resetFakeFirebase({
        [`${paths.tournament}/lifecycle`]: lifecycleOf('finished'),
        [`${paths.tournament}/revision`]: STORED,
      });
      await expect(sendAfterFailed({ 'scores/r0-rm0-p0': 5 }, BEHIND)).rejects.toThrow(
        'This tournament is finished. Reopen it to change it.',
      );
      expect(fakeFirebaseWrites()).toBe(0);
    });
  });

  it('refuses the patch of a stale admin tab once the tournament is finished, and writes nothing', async () => {
    resetFakeFirebase({
      [`${paths.tournament}/lifecycle`]: lifecycleOf('finished'),
      [`${paths.tournament}/title`]: 'Autumn Cup',
      [`${paths.tournament}/revision`]: STORED,
    });
    // Built on nothing, so also stale: the refusal comes first.
    await expect(send({ curRound: 1 })).rejects.toThrow(
      'This tournament is finished. Reopen it to change it.',
    );
    expect(fakeFirebaseWrites()).toBe(0);
    expect(fakeFirebaseValue(`${paths.tournament}/title`)).toBe('Autumn Cup');
  });
});
