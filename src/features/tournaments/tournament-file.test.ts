import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fixtureTournaments,
  scoreCurrentRound,
  setupOf,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { withSeededRandom } from '../../domain/tournament/__tests__/seeded-random';
import { computeRankings } from '../../domain/tournament/rankings';
import { CURRENT_RULES_VERSION } from '../../domain/tournament/rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { normalizeLiveTournamentState, normalizePersistedSetup } from '../../lib/persistence/live-state';
import { fakeFirebaseValue, resetFakeFirebase } from '../../test-support/fake-firebase';
import { IMAGE_DATA_URL, testPaths } from '../../test-support/server-test-data';
import { unmarshalFromFirebase } from '../sync/firebase-marshal';
import {
  buildTournamentFile,
  parseTournamentFile,
  picturesToSend,
  tournamentImageIds,
  type TournamentFile,
} from './tournament-file';
import { importTournament } from './tournament-lifecycle.server-fns';

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('../sync/firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => Promise.resolve(),
}));

const NOT_A_FILE = 'This file is not an exported tournament.';
const NEWER = "This file was made by a newer version of the site and can't be read here.";
const DAMAGED = "This file is damaged: its tournament can't be read.";

const state = createDefaultTournamentState({ title: 'Autumn Cup' });
const file = buildTournamentFile({ state, setup: createDefaultSetup(), images: {}, exportedAt: 7 });

/** The text of a valid file with `change` over it. */
const textWith = (change: Record<string, unknown>) => JSON.stringify({ ...file, ...change });

function parsed(text: string): TournamentFile {
  const result = parseTournamentFile(text);
  if (!result.ok) throw new Error(result.message);
  return result.file;
}

describe('parseTournamentFile', () => {
  it("leaves the stored tournament's stamps out of the file", () => {
    const stamped = { ...state, revision: { draw: 'abcd1234', scores: 'efgh5678' } };
    const built = buildTournamentFile({
      state: stamped,
      setup: createDefaultSetup(),
      images: {},
      exportedAt: 7,
    });
    expect(built.tournament).not.toHaveProperty('revision');
    const parsed = parseTournamentFile(JSON.stringify({ ...built, tournament: stamped }));
    expect(parsed.ok && parsed.file.tournament).not.toHaveProperty('revision');
  });

  it('reads back what was built', () => {
    expect(parsed(JSON.stringify(file))).toEqual(file);
  });

  it.each<[string, string, string]>([
    ['text that is not JSON', 'title;players', NOT_A_FILE],
    ['JSON that is no object', '[1, 2]', NOT_A_FILE],
    ['another kind of file', textWith({ kind: 'curve-roster' }), NOT_A_FILE],
    ['a later file version', textWith({ version: 2 }), NEWER],
    [
      'later rules, whatever else it holds',
      textWith({
        tournament: {
          ...state,
          gameFormat: 'new',
          gamemodeConfig: { rulesVersion: CURRENT_RULES_VERSION + 1 },
        },
      }),
      NEWER,
    ],
    ['no file version', textWith({ version: undefined }), DAMAGED],
    ['no tournament', textWith({ tournament: undefined }), DAMAGED],
    ['a broken tournament', textWith({ tournament: { ...state, rounds: 3 } }), DAMAGED],
    ['players that are not a list', textWith({ tournament: { ...state, players: 'all' } }), DAMAGED],
    ['no Setup', textWith({ setup: undefined }), DAMAGED],
    ['a Setup field that is not text', textWith({ setup: { roster: ['a'] } }), DAMAGED],
  ])('refuses %s', (_what, text, message) => {
    expect(parseTournamentFile(text)).toEqual({ ok: false, message });
  });

  it('fills the Setup fields the file lacks', () => {
    expect(parsed(textWith({ setup: { roster: 'Ann' } })).setup).toEqual(
      createDefaultSetup({ roster: 'Ann' }),
    );
  });

  it('keeps only the images that can be uploaded', () => {
    const images = { good0001: IMAGE_DATA_URL, bad00001: 'https://example.com/a.png', bad00002: 5 };
    expect(parsed(textWith({ images })).images).toEqual({ good0001: IMAGE_DATA_URL });
    expect(parsed(textWith({ images: 'none' })).images).toEqual({});
  });
});

describe('the pictures of a file', () => {
  const info = {
    scheduledAt: null,
    rulesText: '',
    screenshots: ['shot0001', 'shot0002'],
    notePictures: {
      'Round 1': { round: 'pict0001', g1: 'pict0002' },
      Final: { round: 'pict0001', g1: 'pict0001' },
    },
  };
  const pictured = createDefaultTournamentState({ info });
  const images = { shot0001: IMAGE_DATA_URL, pict0001: IMAGE_DATA_URL };
  const withPictures = buildTournamentFile({
    state: pictured,
    setup: createDefaultSetup(),
    images,
    exportedAt: 7,
  });

  it('lists each id once', () => {
    expect(tournamentImageIds(pictured)).toEqual(['shot0001', 'shot0002', 'pict0001', 'pict0002']);
    expect(tournamentImageIds(state)).toEqual([]);
  });

  it('sends each screenshot, then each settings picture once with its other boxes, a missing one as null', () => {
    expect(picturesToSend(parsed(JSON.stringify(withPictures)))).toEqual([
      { kind: 'screenshot', dataUrl: IMAGE_DATA_URL },
      { kind: 'screenshot', dataUrl: null },
      {
        kind: 'settings',
        dataUrl: IMAGE_DATA_URL,
        box: { roundName: 'Round 1', slot: 'round' },
        reuses: [
          { roundName: 'Final', slot: 'round' },
          { roundName: 'Final', slot: 'g1' },
        ],
      },
      { kind: 'settings', dataUrl: null, box: { roundName: 'Round 1', slot: 'g1' }, reuses: [] },
    ]);
  });

  it('takes an id spelling a built-in property as missing', () => {
    const odd = { ...info, screenshots: ['constructor'], notePictures: {} };
    const tournament = createDefaultTournamentState({ info: odd });
    expect(picturesToSend({ ...withPictures, tournament })).toEqual([{ kind: 'screenshot', dataUrl: null }]);
  });
});

/** Awkward counts of every kind of tournament, in play unless said otherwise. */
const IN_PLAY = [
  'ffa31-pooling',
  'ffa37-quarters',
  'ffa43-quarters',
  'ffa53-quarters',
  'groups-1v1-13',
  'fixed-draws-ffa-37',
  'waterfall-qual-37',
  'layered-31',
  'dependency-play-draws',
  'teams2v2-13',
];
const NOT_IN_PLAY = ['ffa37-finished', 'drawn-ffa-31'];

function fixtureNamed(id: string): FixtureTournament {
  const found = fixtureTournaments().find((fixture) => fixture.id === id);
  if (!found) throw new Error(`No fixture ${id}.`);
  return found;
}

/** A stored tournament as the app loads it. */
const loaded = (stored: unknown): TournamentState =>
  normalizeLiveTournamentState(unmarshalFromFirebase(stored), { tournamentId: () => 'unused' });

/** Exports the fixture, imports the file's text and loads both the original and the stored copy. */
async function exportAndImport(id: string) {
  const fixture = fixtureNamed(id);
  const original = loaded(storedState(fixture));
  const setup = setupOf(fixture);
  const exported = buildTournamentFile({ state: original, setup, images: {}, exportedAt: 7 });
  const read = parsed(JSON.stringify(exported));
  resetFakeFirebase();
  await importTournament({
    data: { tournamentId: `copy-${id}`, state: read.tournament, setup: read.setup, testRun: false },
  });
  const paths = testPaths(`copy-${id}`);
  const copy = loaded(fakeFirebaseValue(paths.tournament));
  const copySetup = normalizePersistedSetup(fakeFirebaseValue(paths.setup));
  return { original, copy, setup, copySetup };
}

/** Everything but what a copy has of its own: its id, its status and its picture ids. */
function shared({ tournamentId: _id, lifecycle: _lifecycle, info, ...rest }: TournamentState) {
  const { screenshots: _screenshots, notePictures: _pictures, ...about } = info ?? {};
  // Every stored tournament holds the list; a fixture does without it until it has a note.
  return { ...rest, annotations: rest.annotations ?? [], info: about };
}

/** Scores the current round and presses Next Round, with the draw's chance seeded. */
function pressNextRound(tournament: TournamentState, seed: number) {
  const scored = scoreCurrentRound(tournament, { seed });
  return withSeededRandom(5, () => advanceTournamentRound(scored));
}

/** The first scores, by seed, that leave no tie in the way of Next Round. */
function seedThatAdvances(tournament: TournamentState): number {
  for (let seed = 1; seed < 40; seed += 1) {
    if (pressNextRound(tournament, seed).status === 'advanced') return seed;
  }
  throw new Error('no seed advances');
}

function pressed(tournament: TournamentState, seed: number): TournamentState {
  const result = pressNextRound(tournament, seed);
  if (result.status !== 'advanced') throw new Error('Next Round was refused');
  return result.state;
}

/** The scores' seeds of the presses up to the first that draws anyone into a room (a round may be drawn already). */
function seedsToADraw(tournament: TournamentState): number[] {
  const before = JSON.stringify(tournament.assignments);
  const seeds: number[] = [];
  let state = tournament;
  while (seeds.length < 4 && JSON.stringify(state.assignments) === before) {
    seeds.push(seedThatAdvances(state));
    state = pressed(state, seeds[seeds.length - 1]);
  }
  return seeds;
}

/** Who is where after the presses. */
function lineUpAfter(tournament: TournamentState, seeds: number[]) {
  const { curRound, assignments, byes, luckyLosers } = seeds.reduce(pressed, tournament);
  return { curRound, assignments, byes, luckyLosers };
}

describe('a tournament exported and imported', () => {
  beforeEach(() => resetFakeFirebase());

  it.each([...IN_PLAY, ...NOT_IN_PLAY])('%s arrives as it was', async (id) => {
    const { original, copy, setup, copySetup } = await exportAndImport(id);
    expect(shared(copy)).toEqual(shared(original));
    expect(copy.lifecycle?.status).toBe('draft');
    expect(copy.tournamentId).toBe(`copy-${id}`);
    expect(copySetup).toEqual(setup);
    expect(computeRankings(copy)).toEqual(computeRankings(original));
  });

  it.each(IN_PLAY)('%s draws the same next round', async (id) => {
    const { original, copy } = await exportAndImport(id);
    const seeds = seedsToADraw(original);
    const next = lineUpAfter(original, seeds);
    expect(next.assignments).not.toEqual(original.assignments);
    expect(lineUpAfter(copy, seeds)).toEqual(next);
  });
});
