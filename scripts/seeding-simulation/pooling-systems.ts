import type { PersistedSetup, PoolingPhaseKey } from '../../src/domain/tournament/types';
import type { PoolingKind } from './kinds';

/** The pooling systems the comparison plays (A1), as data: what Setup is given, and which draw replaces the app's. */

export type PoolingDraw = 'app' | 'standings-every-round' | 'last-by-standings';

export type SystemGroup = 'rooms' | 'head-to-head';

export interface PoolingSystem {
  key: string;
  /** The name in plain words, for the report. */
  name: string;
  phase: PoolingPhaseKey;
  setup: Partial<PersistedSetup>;
  draw: PoolingDraw;
  /** The games a round's tie margin is scaled by (the kind's margin is per game); none: the kind's margin as it is. */
  tieMarginGames?: number;
}

type Games = 'one' | 'two' | 'best-of-3';

const GAME_SETUP: Record<Games, Partial<PersistedSetup>> = {
  one: { poolingGames: '1', poolingBestOf: '' },
  two: { poolingGames: '2', poolingBestOf: '' },
  'best-of-3': { poolingGames: '1', poolingBestOf: '3' },
};

const GAME_KEY: Record<Games, string> = { one: '', two: '-2g', 'best-of-3': '-bo3' };
const GAME_NAME: Record<Games, string> = {
  one: '',
  two: ', 2 games a round',
  'best-of-3': ', Best of 3 a round',
};

const DRAW_KEY: Record<PoolingDraw, string> = {
  app: '',
  'standings-every-round': '-standings',
  'last-by-standings': '-laststandings',
};
const DRAW_NAME: Record<PoolingDraw, string> = {
  app: "today's draw",
  'standings-every-round': 'rooms by standings every round (prototype)',
  'last-by-standings': 'last round by standings (prototype)',
};

const uncountedName = (uncounted: number) => (uncounted === 0 ? 'all counted' : 'the first not counted');

interface RoundsPlan {
  rounds: number;
  uncounted: 0 | 1;
  games?: Games;
  draw?: PoolingDraw;
}

function tableOrSwiss(phase: 'qual-table' | 'swiss', plan: RoundsPlan): PoolingSystem {
  const { rounds, uncounted, games = 'one', draw = 'app' } = plan;
  const swiss = phase === 'swiss';
  const how = swiss ? 'Swiss' : DRAW_NAME[draw];
  return {
    key: `${swiss ? 'swiss' : 'table'}-r${rounds}-u${uncounted}${GAME_KEY[games]}${DRAW_KEY[draw]}`,
    name: `${swiss ? '' : 'table, '}${how}, ${rounds} rounds, ${uncountedName(uncounted)}${GAME_NAME[games]}`,
    phase,
    draw,
    setup: {
      poolingPhase: phase,
      ...(swiss ? { swissRoundsOverride: String(rounds) } : { qualRoundsOverride: String(rounds) }),
      nonCountingRounds: String(uncounted),
      ...GAME_SETUP[games],
    },
  };
}

interface GroupPlan {
  size: 4 | 5;
  mode: 'single' | 'double';
  exit: 'fair-cut' | 'even-split';
  games?: Games;
}

const EXIT_NAME = { 'fair-cut': 'fair cut', 'even-split': 'even split' };

function groupStage({ size, mode, exit, games = 'one' }: GroupPlan): PoolingSystem {
  return {
    key: `groups-${size}-${mode}-${exit}${GAME_KEY[games]}`,
    name: `groups of ${size}, ${mode} round robin, ${EXIT_NAME[exit]}${GAME_NAME[games]}`,
    phase: 'group-stage',
    draw: 'app',
    setup: {
      poolingPhase: 'group-stage',
      groupSize: String(size),
      roundRobinMode: mode,
      groupExit: exit,
      nonCountingRounds: '0',
      ...GAME_SETUP[games],
    },
  };
}

const UNCOUNTED = [0, 1] as const;

function roomsSystems(): PoolingSystem[] {
  const oneGame = [3, 4, 5, 6].flatMap((rounds) =>
    UNCOUNTED.map((uncounted) => tableOrSwiss('qual-table', { rounds, uncounted })),
  );
  const twoGames = [2, 3].flatMap((rounds) =>
    UNCOUNTED.map((uncounted) => tableOrSwiss('qual-table', { rounds, uncounted, games: 'two' })),
  );
  const standings = [3, 4, 5, 6].map((rounds) =>
    tableOrSwiss('qual-table', { rounds, uncounted: 1, draw: 'standings-every-round' }),
  );
  const last = tableOrSwiss('qual-table', { rounds: 4, uncounted: 1, draw: 'last-by-standings' });
  return [...oneGame, ...twoGames, ...standings, last];
}

function headToHeadSystems(): PoolingSystem[] {
  const tables = [4, 5, 6, 7].flatMap((rounds) =>
    UNCOUNTED.map((uncounted) => tableOrSwiss('qual-table', { rounds, uncounted })),
  );
  const swisses = [3, 4, 5, 6, 7].flatMap((rounds) =>
    UNCOUNTED.map((uncounted) => tableOrSwiss('swiss', { rounds, uncounted })),
  );
  const shapes = [
    { size: 4, mode: 'single' },
    { size: 4, mode: 'double' },
    { size: 5, mode: 'single' },
  ] as const;
  const groups = shapes.flatMap((shape) =>
    (['fair-cut', 'even-split'] as const).map((exit) => groupStage({ ...shape, exit })),
  );
  const longer = (['two', 'best-of-3'] as const).flatMap((games) => [
    tableOrSwiss('qual-table', { rounds: 4, uncounted: 1, games }),
    tableOrSwiss('swiss', { rounds: 5, uncounted: 0, games }),
    groupStage({ size: 4, mode: 'single', exit: 'fair-cut', games }),
  ]);
  return [...tables, ...swisses, ...groups, ...longer];
}

/**
 * The Swiss of the tie-break review (D5): 4 and 5 rounds, all counted, two games a round scored as one match, the tie
 * margin scaled to the round. Apart from `SYSTEMS`, so the pooling comparison's cells stay as they were.
 */
export const REVIEW_SYSTEMS: PoolingSystem[] = [4, 5].map((rounds) => ({
  ...tableOrSwiss('swiss', { rounds, uncounted: 0, games: 'two' }),
  key: `swiss-r${rounds}-u0-2gm`,
  tieMarginGames: 2,
}));

export const SYSTEMS: Record<SystemGroup, PoolingSystem[]> = {
  rooms: roomsSystems(),
  'head-to-head': headToHeadSystems(),
};

/** What the other systems of a mode are compared with: the organiser's practice, and a new head-to-head tournament's default. */
export const REFERENCE: Record<SystemGroup, string> = {
  rooms: 'table-r4-u1',
  'head-to-head': 'swiss-r5-u0',
};

export const MODES: PoolingKind[] = ['ffa', '2v2v2v2', '1v1', '3v3'];

export const systemGroupOf = (mode: PoolingKind): SystemGroup =>
  mode === 'ffa' || mode === '2v2v2v2' ? 'rooms' : 'head-to-head';

export function systemOf(mode: PoolingKind, key: string): PoolingSystem {
  const found = [...SYSTEMS[systemGroupOf(mode)], ...REVIEW_SYSTEMS].find((system) => system.key === key);
  if (!found) throw new Error(`no system ${key} for ${mode}`);
  return found;
}
