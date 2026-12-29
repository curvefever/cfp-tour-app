import { computeQualificationStandings } from '../../src/domain/tournament/advancement';
import { generateTournament } from '../../src/domain/tournament/generation';
import { getGameFormat } from '../../src/domain/tournament/formats';
import { createTournamentRuntime } from '../../src/domain/tournament/runtime';
import { scoredTeamSize, scoreKeysForPosition } from '../../src/domain/tournament/scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../../src/domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../src/domain/tournament/transitions';
import { isBestOfRound, winsNeeded } from '../../src/domain/tournament/match-format';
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
  '2v2': 'team-2v2',
  '3v3': 'team-3v3',
};

/**
 * Each community's close-game rule as a tie margin on the score model's scale, where a room averages 1000. The 1v1
 * sheet scores a win by 10 points or less as close (median room total 260: 10 × 2000 / 260 = 77); the 3v3 sheet gives
 * a full win only above 50 (median total 1156: 87). `fit-h2h.ts --real` prints both. The 2v2 margin is the prod test run
 * 1796907604309's own 50 over a round of two games, whose fully played rooms had a median total of 684: 50 × 4000 / 684
 * = 292 on the model's scale for a two-game round, 146 for one game (the study scales a margin by the games of a round).
 */
export const HEAD_TIE_MARGIN: Record<HeadKind, number> = { '1v1': 77, '2v2': 146, '3v3': 87 };

/** Head to head is scored by match results, which need a tie margin; neither format has one by default. */
function headScoring(kind: HeadKind): Partial<PersistedSetup> {
  return { scoring: 'match-results', tieMargin: String(HEAD_TIE_MARGIN[kind]) };
}

/** What a kind's Setup form holds beside its game format: the team scoring rule, and head to head the match results. */
const KIND_SETUP: Record<PoolingKind, Partial<PersistedSetup>> = {
  '2v2v2v2': { teamScoringRule: 'survival-teams' },
  ffa: {},
  '1v1': headScoring('1v1'),
  '2v2': { teamScoringRule: 'survival-teams', ...headScoring('2v2') },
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

/** The engine's own refusal to generate a field with the given settings. */
export class GenerationRefused extends Error {}

/** A started tournament of `count` units in a game format, generated from a whole Setup form. */
export function startFromSetup(
  gameFormat: GameFormatKey,
  count: number,
  setup: PersistedSetup,
  random: () => number,
): TournamentState {
  const teamSize = getGameFormat(gameFormat)?.teamSize ?? 0;
  const players =
    teamSize > 0
      ? Array.from({ length: count }, (_, index): TournamentTeam => ({
          teamId: `t${index + 1}`,
          teamName: `Team ${index + 1}`,
          members: Array.from({ length: teamSize }, (_, slot) => ({ name: `${'abcde'[slot]}${index}` })),
        }))
      : Array.from({ length: count }, (_, index) => `P${index + 1}`);
  const result = generateTournament(
    createDefaultTournamentState({ confirmedCount: count, players }),
    setup,
    createTournamentRuntime({ random: { next: random } }),
  );
  if (result.status !== 'generated') throw new GenerationRefused(result.message);
  return { ...result.state, started: true };
}

/** A started tournament of `count` units of a kind, drawn with the given Setup settings on top of single elimination. */
export function startTournament(
  field: { kind: PoolingKind; count: number },
  settings: NonNullable<Parameters<typeof createDefaultSetup>[0]>,
  random: () => number,
): TournamentState {
  const setup = createDefaultSetup({
    gameFormat: GAME_FORMAT[field.kind],
    ...KIND_SETUP[field.kind],
    scheduleLogic: 'single-elimination',
    ...settings,
  });
  try {
    return startFromSetup(GAME_FORMAT[field.kind], field.count, setup, random);
  } catch (error) {
    if (!(error instanceof GenerationRefused)) throw error;
    throw new GenerationRefused(`generation refused: ${field.kind}-${field.count}: ${error.message}`);
  }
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

/** What scores a round: each unit's strength, the noise of a performance and the score model, each with its stream. */
export interface Scorer {
  strengths: Map<string, number>;
  noise: number;
  random: () => number;
  model: ScoreModel;
  modelRandom: () => number;
}

export interface ScoredRound {
  state: TournamentState;
  /** Each unit's place (0 = best) among the units present, and how many were present, in its room's last game. */
  places: Map<string, { place: number; roomSize: number }>;
  /** Every game played: the units present and their scores, best first. */
  rooms: Array<RoomObservation & { room: number }>;
}

/** One room of the round in play: its units in seat order. */
interface SeatedRoom {
  roundIndex: number;
  room: number;
  names: string[];
}

function seatedRooms(state: TournamentState, roundIndex: number): SeatedRoom[] {
  const byRoom = new Map<number, string[]>();
  for (const { name, room } of state.assignments[roundIndex]) {
    if (room !== null) byRoom.set(room, [...(byRoom.get(room) ?? []), name]);
  }
  return [...byRoom].map(([room, names]) => ({ roundIndex, room, names }));
}

/** Types one seat's score of one game: the first key the score, a team's other members 1. A score of 0 goes to every key. */
function typeScore(
  state: TournamentState,
  scores: TournamentState['scores'],
  seat: { roundIndex: number; room: number; position: number; game: number },
  score: number,
): void {
  const numGames = state.rounds[seat.roundIndex].numGames ?? 1;
  const keys = scoreKeysForPosition({ ...seat, numGames, teamSize: scoredTeamSize(state) });
  const perGame = keys.length / Math.max(numGames, 1);
  keys.slice(seat.game * perGame, (seat.game + 1) * perGame).forEach((key, index) => {
    scores[key] = score === 0 ? 0 : index === 0 ? score : 1;
  });
}

/** One game among the units present: each performs at its strength plus noise, and the model hands distinct integer scores out in that order. */
function playGame(present: string[], scorer: Scorer): { ranked: string[]; scores: number[] } {
  const performance = new Map(
    present.map((name) => [
      name,
      (scorer.strengths.get(name) as number) + scorer.noise * gaussian(scorer.random),
    ]),
  );
  const ranked = [...present].sort((a, b) => (performance.get(b) as number) - (performance.get(a) as number));
  const scores = scorer.model.roomScores(
    ranked.map((name) => performance.get(name) as number),
    scorer.modelRandom,
  );
  return { ranked, scores };
}

/**
 * Plays every game of one room and types its scores; absent seats read 0 in every game. A Best of N stops at the game
 * that gives a unit its last needed win. A room with fewer than two units present is not played, and a unit alone in
 * it types nothing: the engine gives it the walkover.
 */
function playRoom(
  state: TournamentState,
  seated: SeatedRoom,
  scorer: Scorer,
  absent: ReadonlySet<string>,
  out: { scores: TournamentState['scores']; round: ScoredRound },
): void {
  const { roundIndex, room, names } = seated;
  const round = state.rounds[roundIndex];
  const games = Math.max(round.numGames ?? 1, 1);
  const type = (name: string, game: number, score: number) =>
    typeScore(state, out.scores, { roundIndex, room, position: names.indexOf(name), game }, score);
  for (const name of names.filter((candidate) => absent.has(candidate))) {
    for (let game = 0; game < games; game += 1) type(name, game, 0);
  }
  const present = names.filter((name) => !absent.has(name));
  if (present.length < 2) return;
  const needed = isBestOfRound(round) ? winsNeeded(round.bestOf as number) : null;
  const wins = new Map<string, number>();
  for (let game = 0; game < games; game += 1) {
    const { ranked, scores } = playGame(present, scorer);
    ranked.forEach((name, place) => {
      type(name, game, scores[place]);
      out.round.places.set(name, { place, roomSize: present.length });
    });
    out.round.rooms.push({ round: roundIndex, qualification: true, units: ranked, scores, room });
    wins.set(ranked[0], (wins.get(ranked[0]) ?? 0) + 1);
    if (needed !== null && wins.get(ranked[0]) === needed) break;
  }
}

/** Scores the current round, every game of it, with the units in `absent` not showing up. */
export function scoreRound(
  state: TournamentState,
  scorer: Scorer,
  absent: ReadonlySet<string> = new Set(),
): ScoredRound {
  const out = {
    scores: { ...state.scores },
    round: { state, places: new Map(), rooms: [] } as ScoredRound,
  };
  for (const seated of seatedRooms(state, state.curRound)) playRoom(state, seated, scorer, absent, out);
  return { ...out.round, state: { ...state, scores: out.scores } };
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
    const scored = scoreRound(state, { strengths, noise, random, model, modelRandom });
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
