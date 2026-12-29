import { newTournamentSetup } from '../../src/domain/tournament/state-defaults';
import type {
  GameFormatKey,
  PersistedSetup,
  ScheduleLogicKey,
  TeamScoringRuleKey,
} from '../../src/domain/tournament/types';
import type { PoolingKind } from './kinds';
import type { PoolingLevel } from './score-model';
import { HEAD_TIE_MARGIN } from './simulate';

/**
 * What the whole-tournament comparison plays: the families of modes (modes the score model cannot tell apart are one
 * family), the four brackets the app writes for any head count, and the Setup form of one of each.
 */

export type FamilyKey = 'ffa' | 'rooms4' | 'rooms3' | 'solo' | 'teams' | 'pairs';

export interface Family {
  key: FamilyKey;
  name: string;
  gameFormat: GameFormatKey;
  /** The kind whose real rooms score its games. */
  kind: PoolingKind;
  /** Head to head only: the tie margin of its match results. */
  margin?: number;
  teamScoringRule?: TeamScoringRuleKey;
  counts: number[];
  levels: PoolingLevel[];
}

const ROOM_LEVELS: PoolingLevel[] = ['ffa-like', 'team-like'];
const HEAD_COUNTS = [12, 17, 23, 31, 37];
const TEAM_ROOM_COUNTS = [17, 25, 31, 37, 43];

export const FAMILIES: Family[] = [
  {
    key: 'ffa',
    name: 'FFA',
    gameFormat: 'ffa-individual',
    kind: 'ffa',
    counts: [23, 31, 37, 43, 53],
    levels: ROOM_LEVELS,
  },
  {
    key: 'rooms4',
    name: '2v2v2v2',
    gameFormat: 'team-2v2v2v2',
    kind: '2v2v2v2',
    teamScoringRule: 'survival-teams',
    counts: TEAM_ROOM_COUNTS,
    levels: ROOM_LEVELS,
  },
  {
    key: 'rooms3',
    name: '2v2v2 and 3v3v3',
    gameFormat: 'team-3v3v3',
    // The only rooms of three with scores: the 10 real rooms of that size among 2v2v2v2's.
    kind: '2v2v2v2',
    teamScoringRule: 'sum-members',
    counts: TEAM_ROOM_COUNTS,
    levels: ROOM_LEVELS,
  },
  {
    key: 'solo',
    name: '1v1',
    gameFormat: 'individual-1v1',
    kind: '1v1',
    margin: HEAD_TIE_MARGIN['1v1'],
    counts: HEAD_COUNTS,
    levels: ['h2h-1v1'],
  },
  {
    key: 'teams',
    name: '2v2, 3v3 and 4v4',
    gameFormat: 'team-3v3',
    kind: '3v3',
    margin: HEAD_TIE_MARGIN['3v3'],
    teamScoringRule: 'sum-members',
    counts: HEAD_COUNTS,
    levels: ['h2h-team'],
  },
];

/** 2v2's own tie margin is far from 3v3's, so it also runs on its own at one count, as a check. */
export const PAIRS_CHECK: Family = {
  key: 'pairs',
  name: '2v2 (check)',
  gameFormat: 'team-2v2',
  kind: '2v2',
  margin: HEAD_TIE_MARGIN['2v2'],
  teamScoringRule: 'survival-teams',
  counts: [23],
  levels: ['h2h-team'],
};

export function familyOf(key: FamilyKey): Family {
  return [...FAMILIES, PAIRS_CHECK].find((family) => family.key === key) as Family;
}

export type Bracket = 'single' | 'double' | 'layered' | 'ladder';

export const BRACKETS: Bracket[] = ['single', 'double', 'layered', 'ladder'];

/** The app leads with the layered bracket: every difference is paired with it. */
export const REFERENCE_BRACKET: Bracket = 'layered';

export const BRACKET_NAMES: Record<Bracket, string> = {
  single: 'single elimination',
  double: 'double elimination',
  layered: 'the layered bracket',
  ladder: 'the ladder',
};

/** Rooms of three or more take the shared final, head to head the race Grand Final. */
function scheduleLogicOf(family: Family, bracket: Bracket): ScheduleLogicKey {
  if (bracket === 'single') return 'single-elimination';
  if (bracket !== 'double') return bracket;
  return family.margin ? 'double-elimination' : 'double-elimination-shared-final';
}

/**
 * How long a tournament is made: its pooling rounds, how many are not counted, a typed "Games in all", and, in the
 * layered bracket and the ladder, a typed "Bracket rounds" and number in the bracket.
 */
export interface Length {
  rounds: number;
  uncounted: number;
  gamesTarget?: number;
  bracketRounds?: number;
  inBracket?: number;
}

function poolingSetup(family: Family, length: Length): Partial<PersistedSetup> {
  const rounds = String(length.rounds);
  const nonCountingRounds = String(length.uncounted);
  if (!family.margin) {
    return { poolingPhase: 'qual-table', qualRoundsOverride: rounds, nonCountingRounds };
  }
  return {
    poolingPhase: 'swiss',
    swissRoundsOverride: rounds,
    nonCountingRounds,
    scoring: 'match-results',
    tieMargin: String(family.margin),
  };
}

const typed = (value?: number) => (value ? String(value) : '');

/** "Bracket rounds" and the number in the bracket, typed in the bracket's own two fields. */
function bracketSetup(bracket: Bracket, { bracketRounds, inBracket }: Length): Partial<PersistedSetup> {
  if (bracket === 'ladder') {
    return { ladderRounds: typed(bracketRounds), ladderInLadder: typed(inBracket) };
  }
  if (bracket === 'layered') {
    return { layeredRounds: typed(bracketRounds), layeredInBracket: typed(inBracket) };
  }
  return {};
}

/** A new tournament's Setup form with the family, the bracket and the length typed; the rest is the app's own. */
export function setupOf(family: Family, bracket: Bracket, length: Length): PersistedSetup {
  return {
    ...newTournamentSetup(),
    gameFormat: family.gameFormat,
    scheduleLogic: scheduleLogicOf(family, bracket),
    qualAdv: '',
    teamScoringRule: family.teamScoringRule ?? '',
    gamesTarget: typed(length.gamesTarget),
    ...poolingSetup(family, length),
    ...bracketSetup(bracket, length),
  };
}
