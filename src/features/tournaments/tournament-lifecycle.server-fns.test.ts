import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtureTournaments,
  loadedState,
  setupOf,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { STALE_DRAW_MESSAGE } from '../../domain/tournament/pre-start-roster';
import { tournamentWinners } from '../../domain/tournament/rankings';
import { CURRENT_RULES_VERSION } from '../../domain/tournament/rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TournamentRevision } from '../../domain/tournament/types';
import {
  FAKE_SERVER_NOW,
  fakeFirebaseValue,
  fakeFirebaseWrites,
  resetFakeFirebase,
} from '../../test-support/fake-firebase';
import { TEST_HOST, testPaths } from '../../test-support/server-test-data';
import { marshalForFirebase, unmarshalFromFirebase } from '../sync/firebase-marshal';
import { getTournamentPaths } from '../sync/firebase-paths';
import { writeTournamentPatch } from '../sync/tournament-write.server-fns';
import { WRITE_ID_PATTERN } from '../sync/write-kinds';
import { addAnnotation } from './annotations';
import { tournamentPhase } from './tournament-lifecycle';
import {
  createTournament,
  deleteTournament,
  finishTournament,
  importTournament,
  publishTournament,
  reopenTournament,
  returnTournamentToDraft,
  startTournament,
} from './tournament-lifecycle.server-fns';
import {
  DAMAGED_FILE_MESSAGE,
  MAX_IMPORT_STATE_BYTES,
  NEWER_FILE_MESSAGE,
} from './tournament-lifecycle.shared';

const permission = vi.hoisted(() => ({ require: vi.fn(() => Promise.resolve()) }));
/** The site the requests come to. */
const site = vi.hoisted(() => ({ host: '' }));

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request(`https://${site.host}/_serverFn/x`),
}));
vi.mock('../sync/firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => permission.require(),
}));

function fixtureNamed(id: string): FixtureTournament {
  const found = fixtureTournaments().find((fixture) => fixture.id === id);
  if (!found) throw new Error(`No fixture ${id}.`);
  return found;
}

/** The database holding `fixture` as the app stores it. */
function seedFixture(fixture: FixtureTournament) {
  resetFakeFirebase({ [testPaths(fixture.id).tournament]: storedState(fixture) });
}

describe('tournament lifecycle server functions', () => {
  beforeEach(() => {
    permission.require.mockClear();
    site.host = TEST_HOST;
  });

  it('marks the draw and the scores as changed on a start and on a return to draft', async () => {
    const drawn = fixtureNamed('drawn-ffa-31');
    const paths = testPaths(drawn.id);
    const revision = () => fakeFirebaseValue(`${paths.tournament}/revision`) as TournamentRevision;
    seedFixture(drawn);

    await startTournament({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } });
    const started = revision();
    expect(started.draw).toMatch(WRITE_ID_PATTERN);
    expect(started).toEqual({ draw: started.draw, scores: started.draw });

    await returnTournamentToDraft({ data: { tournamentId: drawn.id } });
    expect(revision().draw).toMatch(WRITE_ID_PATTERN);
    expect(revision().draw).not.toBe(started.draw);
    expect(revision().scores).toBe(revision().draw);
  });

  describe('startTournament', () => {
    const drawn = fixtureNamed('drawn-ffa-31');
    const paths = testPaths(drawn.id);
    const start = () => startTournament({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } });

    it('starts a tournament once', async () => {
      seedFixture(drawn);
      await start();
      expect(fakeFirebaseValue(`${paths.tournament}/started`)).toBe(true);
      expect(fakeFirebaseValue(`${paths.index}/started`)).toBe(true);
      await expect(start()).rejects.toThrow('This tournament has already started.');
    });

    it('marks the notes as changed when the start writes any', async () => {
      seedFixture(drawn);
      const annotations = marshalForFirebase(addAnnotation([], 'Late start', '2026-12-23T10:00:00Z'));
      const data = { tournamentId: drawn.id, patch: { curRound: 0, annotations }, writeId: 'write001' };
      await startTournament({ data });
      expect(fakeFirebaseValue(`${paths.tournament}/revision`)).toEqual({
        draw: 'write001',
        scores: 'write001',
        notes: 'write001',
      });
    });

    it('refuses the second of two simultaneous starts', async () => {
      seedFixture(drawn);
      const results = await Promise.allSettled([start(), start()]);
      expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
      const refused = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      expect((refused?.reason as Error).message).toBe('This tournament has already started.');
    });

    it('leaves no started flag when the draw no longer fits the roster', async () => {
      seedFixture(drawn);
      const fewerPlayers = marshalForFirebase(drawn.state.players.slice(1));
      await expect(
        startTournament({ data: { tournamentId: drawn.id, patch: { players: fewerPlayers } } }),
      ).rejects.toThrow(STALE_DRAW_MESSAGE);
      expect(fakeFirebaseValue(`${paths.tournament}/started`)).not.toBe(true);
      expect(fakeFirebaseWrites()).toBe(0);
    });
  });

  /** Each patch is sent right after the status change, while that one is still being carried out. */
  describe('a patch that arrives during a status change', () => {
    /** As a browser sends it: built on the stamps the database holds at that moment. */
    function sendPatch(tournamentId: string, patch: Record<string, unknown>) {
      const stored = fakeFirebaseValue(`${testPaths(tournamentId).tournament}/revision`);
      const builtOn = (stored ?? {}) as TournamentRevision;
      return writeTournamentPatch({ data: { tournamentId, patch, writeId: 'write001', builtOn } });
    }

    const stored = (tournamentId: string, path: string) =>
      unmarshalFromFirebase(fakeFirebaseValue(`${testPaths(tournamentId).tournament}/${path}`));

    it('keeps a roster change out of a tournament that is starting', async () => {
      const drawn = fixtureNamed('drawn-ffa-31');
      seedFixture(drawn);
      const fewerPlayers = marshalForFirebase(drawn.state.players.slice(1));

      const [, outcome] = await Promise.all([
        startTournament({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } }),
        sendPatch(drawn.id, { players: fewerPlayers }),
      ]);

      expect(outcome).toEqual({ status: 'stale' });
      expect(stored(drawn.id, 'players')).toHaveLength(drawn.state.players.length);
    });

    it('keeps the old draw out of a tournament that is going back to draft', async () => {
      const drawn = fixtureNamed('drawn-ffa-31');
      seedFixture(drawn);
      await startTournament({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } });

      const [, outcome] = await Promise.all([
        returnTournamentToDraft({ data: { tournamentId: drawn.id, patch: { curRound: 0 } } }),
        sendPatch(drawn.id, { curRound: 3 }),
      ]);

      expect(outcome).toEqual({ status: 'stale' });
      expect(stored(drawn.id, 'curRound')).toBe(0);
    });

    it('refuses it once a tournament is being finished', async () => {
      const complete = fixtureNamed('ffa37-final-complete');
      seedFixture(complete);

      const finish = finishTournament({ data: { tournamentId: complete.id } });
      await expect(sendPatch(complete.id, { title: 'Renamed' })).rejects.toThrow(
        'This tournament is finished.',
      );
      await finish;
      expect(stored(complete.id, 'title')).toBe(complete.state.title);
    });

    it('stores it in a tournament that is being reopened', async () => {
      const finished = fixtureNamed('ffa37-finished');
      seedFixture(finished);

      const [, outcome] = await Promise.all([
        reopenTournament({ data: { tournamentId: finished.id } }),
        sendPatch(finished.id, { title: 'Renamed' }),
      ]);

      expect(outcome).toEqual({ status: 'saved' });
      expect(stored(finished.id, 'title')).toBe('Renamed');
    });
  });

  it('stores the winners of the stored tournament when it is finished, though the call carries none', async () => {
    const complete = fixtureNamed('ffa37-final-complete');
    seedFixture(complete);
    const expected = tournamentWinners(loadedState(complete));
    expect(expected.length).toBeGreaterThan(0);
    await finishTournament({ data: { tournamentId: complete.id } });
    const paths = testPaths(complete.id);
    expect(unmarshalFromFirebase(fakeFirebaseValue(`${paths.index}/winners`))).toEqual(expected);
    expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/status`)).toBe('finished');
  });

  describe('createTournament', () => {
    const paths = testPaths('new-cup');
    const create = (testRun = false) =>
      createTournament({
        data: {
          tournamentId: 'new-cup',
          state: createDefaultTournamentState(),
          setup: createDefaultSetup(),
          testRun,
        },
      });

    beforeEach(() => resetFakeFirebase());

    it('stores a test run on the test site even when the call says it is not one', async () => {
      await create();
      expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/testRun`)).toBe(true);
      expect(fakeFirebaseValue(`${paths.index}/testRun`)).toBe(true);
      expect(fakeFirebaseValue(`${paths.tournament}/lifecycle/createdAt`)).toBe(FAKE_SERVER_NOW);
    });

    it.each([true, false])('follows the call for a test run on production (ticked: %s)', async (testRun) => {
      site.host = 'tournaments.curvefever.pro';
      await create(testRun);
      const production = getTournamentPaths('new-cup', site.host);
      expect(fakeFirebaseValue(`${production.tournament}/lifecycle/testRun`)).toBe(testRun);
      expect(fakeFirebaseValue(`${production.index}/testRun`)).toBe(testRun);
    });

    it('stores a tournament that has not started', async () => {
      await create();
      expect(fakeFirebaseValue(`${paths.tournament}/started`)).toBe(false);
      expect(fakeFirebaseValue(`${paths.index}/started`)).toBe(false);
    });

    it('refuses an id that already holds a tournament and writes nothing', async () => {
      resetFakeFirebase({ [`${paths.tournament}/lifecycle`]: { status: 'draft' } });
      await expect(create()).rejects.toThrow('A tournament with this ID already exists.');
      expect(fakeFirebaseWrites()).toBe(0);
    });
  });
});

describe('importTournament', () => {
  const played = fixtureNamed('ffa37-finished');
  const paths = testPaths('copy-cup');
  const stored = (path: string) => unmarshalFromFirebase(fakeFirebaseValue(path));

  /** The call an import makes for the finished fixture, with `state` changed. */
  function importCall(state: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
    const call = {
      tournamentId: 'copy-cup',
      state: { ...loadedState(played), ...state },
      setup: setupOf(played),
      testRun: false,
      ...data,
    };
    return importTournament({ data: call });
  }

  beforeEach(() => {
    permission.require.mockClear();
    site.host = TEST_HOST;
    resetFakeFirebase();
  });

  it('asks for the permission before anything else', async () => {
    resetFakeFirebase({ [`${paths.tournament}/started`]: true });
    permission.require.mockRejectedValueOnce(new Error('Not a Tour Host.'));
    await expect(importCall()).rejects.toThrow('Not a Tour Host.');
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('refuses an id that already holds a tournament', async () => {
    resetFakeFirebase({ [`${paths.tournament}/lifecycle`]: { status: 'draft' } });
    await expect(importCall()).rejects.toThrow('A tournament with this ID already exists.');
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('stores a finished original as a started draft with no finish time and no winners', async () => {
    await importCall();
    expect(stored(`${paths.tournament}/lifecycle`)).toEqual({
      status: 'draft',
      testRun: true,
      createdAt: FAKE_SERVER_NOW,
      finishedAt: null,
    });
    expect(stored(`${paths.tournament}/started`)).toBe(true);
    expect(stored(`${paths.tournament}/tournamentId`)).toBe('copy-cup');
    expect(stored(paths.index)).toMatchObject({ status: 'draft', started: true, finishedAt: null });
    expect(stored(`${paths.index}/winners`)).toBeNull();
  });

  it('keeps a tournament that had not started unstarted', async () => {
    const drawn = fixtureNamed('drawn-ffa-31');
    await importCall({ ...loadedState(drawn) }, { setup: setupOf(drawn) });
    expect(stored(`${paths.tournament}/started`)).toBe(false);
    expect(stored(`${paths.index}/started`)).toBe(false);
  });

  it("ignores the lifecycle and the picture lists of the call's state", async () => {
    const lifecycle = { status: 'published', testRun: false, createdAt: 5, finishedAt: 6 };
    const info = {
      ...loadedState(played).info,
      screenshots: ['abcdefgh'],
      notePictures: { Final: { round: 'abcdefgh' } },
    };
    await importCall({ lifecycle, info, adminProof: 'old' });
    expect(stored(`${paths.tournament}/lifecycle/status`)).toBe('draft');
    expect(stored(`${paths.tournament}/info/screenshots`)).toEqual([]);
    expect(stored(`${paths.tournament}/info/notePictures`)).toBeNull();
    expect(stored(`${paths.tournament}/adminProof`)).toBeNull();
  });

  it.each([true, false])(
    'follows the call for a test run on production, not the file (ticked: %s)',
    async (testRun) => {
      site.host = 'tournaments.curvefever.pro';
      const lifecycle = { status: 'published', testRun: !testRun, createdAt: 1, finishedAt: null };
      await importCall({ lifecycle }, { testRun });
      const production = getTournamentPaths('copy-cup', site.host);
      expect(stored(`${production.tournament}/lifecycle/testRun`)).toBe(testRun);
      expect(stored(`${production.index}/testRun`)).toBe(testRun);
    },
  );

  const state = loadedState(played);
  const rounds = state.rounds.length;

  it.each<[string, Record<string, unknown>]>([
    ['an unknown game format', { gameFormat: 'chess' }],
    ['a game format named like a built-in', { gameFormat: 'toString' }],
    ['rounds that are not a list', { rounds: {} }],
    ['assignments that are not a list', { assignments: 'none' }],
    ['scores that are not a record', { scores: [] }],
    ['a current round past the last one', { curRound: rounds }],
    ['a current round below the first', { curRound: -1 }],
    ['a current round between two rounds', { curRound: 0.5 }],
    ['a current round before Generate other than the first', { rounds: [], curRound: 1 }],
    ['a title over 500 characters', { title: 'x'.repeat(501) }],
    ['a scheduled time that is not a number', { info: { ...state.info, scheduledAt: 'soon' } }],
    ['a key the database cannot store', { scores: { 'r0-a.b': 1 } }],
    ['such a key deep inside', { confirmations: { list: [{ '': true }] } }],
    ['more than 2 MB', { membersWhoLeftAfterPlaying: ['x'.repeat(MAX_IMPORT_STATE_BYTES)] }],
    ['rounds whose rankings cannot be worked out', { rounds: [null], curRound: 0 }],
  ])('refuses %s as a damaged file and writes nothing', async (_what, change) => {
    await expect(importCall(change)).rejects.toThrow(DAMAGED_FILE_MESSAGE);
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it('accepts a title of 500 characters and a tournament before Generate', async () => {
    await importCall({ title: 'x'.repeat(500), rounds: [], assignments: [], curRound: 0, started: false });
    expect(fakeFirebaseWrites()).toBe(1);
  });

  it('refuses a tournament with newer rules than the site knows', async () => {
    const gamemodeConfig = { ...state.gamemodeConfig, rulesVersion: CURRENT_RULES_VERSION + 1 };
    await expect(importCall({ gamemodeConfig })).rejects.toThrow(NEWER_FILE_MESSAGE);
    expect(fakeFirebaseWrites()).toBe(0);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['players that are not a list', { state: { ...state, players: null } }, 'Invalid tournament data.'],
    ['a Setup field that is not text', { setup: { roster: 3 } }, 'Invalid value for setup field: roster'],
    ['an id that is not one', { tournamentId: 'a/b' }, 'Invalid tournament ID.'],
  ])('refuses %s and writes nothing', async (_what, data, message) => {
    await expect(importCall({}, data)).rejects.toThrow(message);
    expect(fakeFirebaseWrites()).toBe(0);
  });

  describe('the copy of a tournament whose Final is complete', () => {
    beforeEach(() => importCall());
    const call = { data: { tournamentId: 'copy-cup' } };

    it('is published into an ongoing tournament, then finished with its winners', async () => {
      await expect(finishTournament(call)).rejects.toThrow('Publish the tournament before finishing it.');
      await publishTournament(call);
      const entry = stored(paths.index) as Parameters<typeof tournamentPhase>[0];
      expect(tournamentPhase(entry, FAKE_SERVER_NOW)).toBe('ongoing');
      await finishTournament(call);
      expect(stored(`${paths.index}/winners`)).toEqual(tournamentWinners(state));
      expect(stored(`${paths.tournament}/lifecycle/status`)).toBe('finished');
    });

    it('is deleted like any draft', async () => {
      await deleteTournament(call);
      expect(fakeFirebaseValue(paths.tournament)).toBeNull();
      expect(fakeFirebaseValue(paths.index)).toBeNull();
    });

    it('can be sent back to draft, not started any more', async () => {
      await returnTournamentToDraft(call);
      expect(stored(`${paths.tournament}/started`)).toBe(false);
      expect(stored(`${paths.index}/started`)).toBe(false);
      expect(stored(`${paths.tournament}/lifecycle/status`)).toBe('draft');
    });
  });
});
