import { computeQualificationStandings } from '../../src/domain/tournament/advancement';
import { generateTournament } from '../../src/domain/tournament/generation';
import { getGameFormat } from '../../src/domain/tournament/formats';
import { createTournamentRuntime } from '../../src/domain/tournament/runtime';
import { scoredTeamSize, scoreKeysForPosition } from '../../src/domain/tournament/scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../../src/domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../src/domain/tournament/transitions';
import type {
  GameFormatKey,
  PersistedSetup,
  TournamentState,
  TournamentTeam,
} from '../../src/domain/tournament/types';
import { CUT, type Kind } from './cuts';
import type { HeadKind, PoolingKind } from './kinds';
import { applyPolicy, type Policy } from './policies';
import type { RoomObservation } from './real-rooms';
import { gaussian, seededRandom } from './random';
import { LEGACY_MODEL, type ScoreModel } from './score-model';

/** A: four qualification rounds, the first not counted (the audited tournament). B: three rounds, all counted. C: four rounds, all counted. */
export type Mode = 'A' | 'B' | 'C';

export { CUT };
export type { Kind };

export interface Config {
  kind: Kind;
  count: number;
  mode: Mode;
}

export function configKey(config: Config): string {
  return `${config.kind}-${config.count}-${config.mode}`;
}

const GAME_FORMAT: Record<PoolingKind, GameFormatKey> = {
  '2v2v2v2': 'team-2v2v2v2',
  ffa: 'ffa-individual',
  '1v1': 'individual-1v1',
  '3v3': 'team-3v3',
};

/**
 * Each community's close-game rule as a tie margin on the score model's scale, where a room averages 1000. The 1v1
 * sheet scores a win by 10 points or less as close (median room total 260: 10 × 2000 / 260 = 77); the 3v3 sheet gives
 * a full win only above 50 (median total 1156: 87). `fit-h2h.ts --real` prints both.
 */
export const HEAD_TIE_MARGIN: Record<HeadKind, number> = { '1v1': 77, '3v3': 87 };

/** Head to head is scored by match results, which need a tie margin; neither format has one by default. */
function headScoring(kind: HeadKind): Partial<PersistedSetup> {
  return { scoring: 'match-results', tieMargin: String(HEAD_TIE_MARGIN[kind]) };
}

/** What a kind's Setup form holds beside its game format: the team scoring rule, and head to head the match results. */
const KIND_SETUP: Record<PoolingKind, Partial<PersistedSetup>> = {
  '2v2v2v2': { teamScoringRule: 'survival-teams' },
  ffa: {},
  '1v1': headScoring('1v1'),
  '3v3': { teamScoringRule: 'sum-members', ...headScoring('3v3') },
};

export interface RunResult {
  strengths: Map<string, number>;
  /** The state after the last qualification round was scored. */
  finalState: TournamentState;
  /** Each unit's place (0 = best) and room size in round 1. */
  roundOnePlaces: Map<string, { place: number; roomSize: number }>;
  qualRounds: number;
  firstCounted: number;
  /** Every qualification round's rooms as scored: units and scores best first. */
  rooms: RoomObservation[];
  /** The standings before the last qualification round: the units best first, with their points. */
  beforeLast: { order: string[]; points: Map<string, number> };
}

/** A started tournament of `count` units of a kind, drawn with the given Setup settings on top of single elimination. */
export function startTournament(
  field: { kind: PoolingKind; count: number },
  settings: NonNullable<Parameters<typeof createDefaultSetup>[0]>,
  random: () => number,
): TournamentState {
  const config = field;
  const teamSize = getGameFormat(GAME_FORMAT[config.kind])?.teamSize ?? 0;
  const players =
    teamSize > 0
      ? Array.from({ length: config.count }, (_, index): TournamentTeam => ({
          teamId: `t${index + 1}`,
          teamName: `Team ${index + 1}`,
          members: Array.from({ length: teamSize }, (_, slot) => ({ name: `${'abc'[slot]}${index}` })),
        }))
      : Array.from({ length: config.count }, (_, index) => `P${index + 1}`);
  const setup = createDefaultSetup({
    gameFormat: GAME_FORMAT[config.kind],
    ...KIND_SETUP[config.kind],
    scheduleLogic: 'single-elimination',
    ...settings,
  });
  const result = generateTournament(
    createDefaultTournamentState({ confirmedCount: config.count, players }),
    setup,
    createTournamentRuntime({ random: { next: random } }),
  );
  if (result.status !== 'generated')
    throw new Error(`generation refused: ${config.kind}-${config.count}: ${result.message}`);
  return { ...result.state, started: true };
}

function buildTournament(config: Config, random: () => number): TournamentState {
  return startTournament(
    config,
    {
      poolingPhase: 'qual-table',
      qualAdv: String(CUT[config.kind]),
      qualRoundsOverride: config.mode === 'B' ? '3' : '4',
      nonCountingRounds: config.mode === 'A' ? '1' : '0',
    },
    random,
  );
}

/** Scores the current round: each seated unit performs at its strength plus noise, and the model hands a room's distinct integer scores out in that order. */
export function scoreRound(
  state: TournamentState,
  strengths: Map<string, number>,
  noise: number,
  random: () => number,
  model: ScoreModel,
  modelRandom: () => number,
): {
  state: TournamentState;
  places: Map<string, { place: number; roomSize: number }>;
  rooms: Array<RoomObservation & { room: number }>;
} {
  const roundIndex = state.curRound;
  const scores = { ...state.scores };
  const places = new Map<string, { place: number; roomSize: number }>();
  const rooms: Array<RoomObservation & { room: number }> = [];
  const byRoom = new Map<number, string[]>();
  for (const { name, room } of state.assignments[roundIndex]) {
    if (room !== null) byRoom.set(room, [...(byRoom.get(room) ?? []), name]);
  }
  for (const [room, names] of byRoom) {
    const performance = new Map(
      names.map((name) => [name, (strengths.get(name) as number) + noise * gaussian(random)]),
    );
    const ranked = [...names].sort((a, b) => (performance.get(b) as number) - (performance.get(a) as number));
    ranked.forEach((name, place) => places.set(name, { place, roomSize: names.length }));
    const roomScores = model.roomScores(
      ranked.map((name) => performance.get(name) as number),
      modelRandom,
    );
    const value = new Map(ranked.map((name, place) => [name, roomScores[place]] as const));
    rooms.push({ round: roundIndex, qualification: true, units: ranked, scores: roomScores, room });
    names.forEach((name, position) => {
      const keys = scoreKeysForPosition({ roundIndex, room, position, teamSize: scoredTeamSize(state) });
      keys.forEach((key, index) => {
        scores[key] = index === 0 ? (value.get(name) as number) : 1;
      });
    });
  }
  return { state: { ...state, scores }, places, rooms };
}

function standingsBefore(state: TournamentState): RunResult['beforeLast'] {
  const standings = computeQualificationStandings(state);
  return {
    order: standings.map((entry) => entry.name),
    points: new Map(standings.map((entry) => [entry.name, entry.totalFP ?? 0])),
  };
}

export function simulate(
  config: Config,
  policy: Policy,
  noise: number,
  seed: number,
  model: ScoreModel = LEGACY_MODEL,
): RunResult {
  const random = seededRandom(seed);
  let state = buildTournament(config, random);
  const qualRounds = state.rounds.filter((round) => round.isQual).length;
  const firstCounted = state.rounds.findIndex((round) => round.isQual && !round.excludeFromStandings);
  const strengths = new Map(state.assignments[0].map((entry) => [entry.name, gaussian(random)] as const));
  const policyRandom = seededRandom(seed ^ 0x9e3779b9);
  const modelRandom = seededRandom(seed ^ 0x85ebca6b);
  const rooms: RoomObservation[] = [];
  let roundOnePlaces = new Map<string, { place: number; roomSize: number }>();
  let beforeLast = { order: [] as string[], points: new Map<string, number>() };
  for (let round = 0; round < qualRounds; round += 1) {
    if (round === qualRounds - 1) beforeLast = standingsBefore(state);
    const scored = scoreRound(state, strengths, noise, random, model, modelRandom);
    rooms.push(...scored.rooms);
    if (round === 0) roundOnePlaces = scored.places;
    if (round === qualRounds - 1) {
      state = scored.state;
      break;
    }
    const advanced = advanceTournamentRound(scored.state);
    if (advanced.status !== 'advanced')
      throw new Error(`no advance in ${configKey(config)}: ${advanced.status}`);
    state = applyPolicy(advanced.state, round + 1, policy, {
      firstCounted,
      lastRound: qualRounds - 1,
      random: policyRandom,
      kind: config.kind,
    });
  }
  return { strengths, finalState: state, roundOnePlaces, qualRounds, firstCounted, rooms, beforeLast };
}
