export type ActiveTab = 'tournaments' | 'info' | 'admin' | 'bracket' | 'standings' | 'rankings';

/** `team-<n>v<n>…` keys come from the format rule in formats.ts (players per team × teams per room). */
export type GameFormatKey = 'ffa-individual' | 'individual-1v1' | `team-${string}`;

export type ScheduleLogicKey =
  | 'single-elimination'
  | 'double-elimination'
  | 'double-elimination-shared-final'
  | 'kings-valley'
  | 'waterfall-bracket'
  /** Only a Setup choice and a settings snapshot hold it: the tournament it generates is a Custom bracket (`state.scheduleLogic` is 'waterfall-bracket', `gamemodeConfig.upperLowerVersion` marks it). */
  | 'upper-lower'
  /** Same as 'upper-lower': only a Setup choice and a settings snapshot hold it; the tournament is a Custom bracket marked by `gamemodeConfig.layeredVersion`. */
  | 'layered'
  /** Same as 'upper-lower': only a Setup choice and a settings snapshot hold it; the tournament is a Custom bracket marked by `gamemodeConfig.ladderVersion`. */
  | 'ladder';

export type PoolingPhaseKey = 'none' | 'qual-table' | 'swiss' | 'group-stage';

export type ScoringSystemKey = 'fairpoints' | 'positional-points' | 'match-results';
/** The versions of the points rule a tournament can store (`gamemodeConfig.pointsVersion`). */
export type PointsVersion = 2 | 3 | 4 | 5 | 6 | 7;

/** The rules a tournament plays, raised by one per rule change (`rule-versions.ts`). */
export type RulesVersion = 1 | 2 | 3;

/** The result of one game of a head-to-head match under match-result scoring: Win, Tie Win, Tie Loss, Loss, or Tie (equal scores). */
export type MatchResultCode = 'W' | 'TW' | 'TL' | 'L' | 'T';
/** 'adaptive' (default): each round's room draw is computed live from real prior-round results (tieredSeed/swissPair). 'fixed': the whole qual-table/Swiss schedule is published upfront at generation time, from a random order of the units and never from results -- see fixed-draws.ts. */
export type DrawPublicationKey = 'adaptive' | 'fixed';
export type OddCountStrategyKey = 'none' | 'bye' | 'flex';
export type TeamScoringRuleKey = 'sum-members' | 'designated-player' | 'survival-teams';
export type RoundRobinMode = 'single' | 'double';

/** How a group stage sends units to the bracket: so many per group (the default, and what a stored tournament without the field does), or a total shared between the groups by an even split or a fair cut (`group-exit.ts`). */
export type GroupExitMode = 'per-group' | 'even-split' | 'fair-cut';
type BracketKey = 'winners' | 'losers' | 'grand-final';
export type AbsenceAnswer = 'absent' | 'played';

export interface TeamMember {
  name: string;
  userId?: string;
}

export interface TournamentTeam {
  teamId: string;
  teamName: string;
  members: Array<TeamMember | null>;
}

export type TournamentRoster = string[] | TournamentTeam[];

export interface RoomSize {
  min: number;
  max: number;
  ideal: number;
  /** The sizes used only when no split into `min` to `max` exists, best first. */
  lastResort?: readonly number[];
  /**
   * The bracket rounds the app plans hold full rooms of `ideal`: its "Advance to bracket" and every elimination
   * target are multiples of it. Set for team formats with three or more teams per room.
   */
  fullRooms?: true;
}

export interface GameFormatDefinition {
  key: GameFormatKey;
  label: string;
  /** The format's name in one line of running text: "FFA", "1v1", "4v4". */
  shortLabel: string;
  unitLabel: 'Player' | 'Team';
  unitLabelPlural: 'Players' | 'Teams';
  teamSize?: number;
  /** Team formats only: how many teams share a room. */
  teamsPerRoom?: number;
  defaultRoomSize?: RoomSize;
  idealRoomSize?: number;
  supportedOddCountStrategies?: OddCountStrategyKey[];
  /** What an unset odd-count strategy means for this format (only set where the format has options). */
  defaultOddCountStrategy?: OddCountStrategyKey;
}

export interface GroupStageMatch {
  group: string;
  pair: [string, string];
}

/** The best `count` of the rooms' `place`-th places (1-based) go to a later round. */
export interface WaterfallBestRoute {
  place: number;
  count: number;
  destination: number;
  /** "BY POOLING PLACE" in the line: the candidates are ranked by their place at the pooling exit, not by relative score. Written only when the line has it. */
  byPoolingPlace?: true;
}

export interface TournamentRound {
  roundNum: number;
  players: number;
  rooms: number[];
  byeCount: number;
  isQual: boolean;
  isNoElim: boolean;
  isSemis: boolean;
  isFinal: boolean;
  advPerRoom: number | null;
  advTotal: number;
  luckyCount: number;
  isSwiss?: boolean;
  pairingTBD?: boolean;
  /** Played and used to seed the next round, but excluded from the cumulative qualification/Swiss standings (materializeStandings, advancement.ts). Set on a pooling phase's own leading rounds at generation time -- never toggled mid-tournament. */
  excludeFromStandings?: boolean;
  isGroupStage?: boolean;
  roomGroups?: string[];
  matches?: GroupStageMatch[];
  groupByes?: string[];
  numGames?: number;
  /** Set only on a Best-of round (a waterfall round, or the Semis or Final of the other bracket formats): odd, 3-9. A room plays until a unit has won (bestOf + 1) / 2 games, and `numGames` holds the most games a room can need (`bestOfGameCount`). */
  bestOf?: number;
  /** Set only on a WINS round (a Custom bracket round of one room of two): the wins each of its two arrivals needs, by the round the unit comes from. `bestOf` is unset and `numGames` is `a + b - 1`. */
  winTargets?: WinTarget[];
  bracket?: BracketKey;
  winnersTo?: number | null;
  losersTo?: number | null;
  bracketPhaseFirstRound?: boolean;
  wbFinalistName?: string;
  isKingsValley?: boolean;
  /** A Kings Valley round's moves per room: units promoted, demoted, and cut from the bottom room. Written at generation; no production code reads them (`kingsValleyRoundMoves` computes the moves), the tests pin them. */
  kvPromoteCounts?: number[];
  kvDemoteCounts?: number[];
  kvEliminateCount?: number;
  /** Organiser-authored waterfall/rank-band bracket round -- see waterfall-bracket.ts. Its own dispatch tag, sibling to isKingsValley, rather than reusing `bracket`/`BracketKey` (a closed WB/LB/grand-final vocabulary this doesn't fit). */
  isWaterfall?: boolean;
  /** Index-aligned with `rooms`; within a room, index-aligned with rank (`waterfallRoutes[room][rank - 1]` is that rank's destination). A destination is an absolute index into `state.rounds`, resolved at generation time from the organiser's graph -- or 'eliminated'. Only set when isWaterfall is true. */
  waterfallRoutes?: Array<Array<number | 'eliminated'>>;
  /** The graph's room sizes for this round, written only when it was drawn short (fewer units arrived than declared: a withdrawal), in which case `rooms`/`players` hold the real shape. The shape check of a live graph edit and the next draw of this round read it. Only set when isWaterfall is true. */
  declaredRooms?: number[];
  /** Set on the last qualification round when the waterfall graph has a Qual source, at the moment the standings are routed: the final standings in rank order (cut-off tie resolutions applied), with each unit's room share. A graph edit after the bracket is entered replays this instead of recomputing the table from the current roster, whose ranks shift after a withdrawal. `levelRun` numbers the units that finished level with each other (`levelExitRuns`) and that the line sent to one destination at that moment (a run it split was ranked in full by its tie card), stored because later corrections, withdrawals and graph saves would change who reads as level and unranked; absent on a unit level with nobody or ranked by a card, and on every unit of a tournament that entered its bracket before it was stored. */
  standingsExitOrder?: Array<{ name: string; roomShare: number; levelRun?: number }>;
  /** Set on the last qualification round when the waterfall graph has a Qual source: where each final standing goes. Index = standings rank - 1; a destination is an absolute index into `state.rounds` (or 'eliminated'), the same convention as `waterfallRoutes`. Its length is the highest routed rank; every rank past the end is eliminated. */
  standingsRoutes?: Array<number | 'eliminated'>;
  /** The organiser's own round label from the waterfall graph (e.g. "SemiA", "6B"), read by bracketRoundLabels() instead of a synthetic "Round N". Only set when isWaterfall is true. */
  customLabel?: string;
  /** The waterfall column this round is played in (numbered from 1; the qualification table is column 0). Rounds of one column are played together and sit next to each other in `state.rounds`. Only set on waterfall rounds of a tournament generated with columns; a round without it is played on its own. */
  waterfallColumn?: number;
  /** True when the organiser gave this round its column number ("COLUMN 2" in the graph) rather than leaving it automatic: the pin that keeps the round where it is when the routing changes. Written wherever `waterfallColumn` is. */
  waterfallColumnSet?: true;
  /** RANKING in the waterfall graph: a placement match that sends nobody on. Only set on waterfall rounds. */
  waterfallRanking?: true;
  /** A BEST line of the waterfall graph ("R4.BEST: 1 OF 6->R5"): the best `count` of the rooms' `place`-th places (1-based) go to the round `destination` (an absolute index into `state.rounds`); the rest of that place follow the rooms' own lines. Who goes is derived from the scores and the tie decision, never stored. Only set on a waterfall round of a graph with a BEST line. */
  waterfallBest?: WaterfallBestRoute;
  /** Which match stage a round of the built-in upper and lower bracket plays (`gamemodeConfig.upperLowerVersion`): a Semi-Final round the Semis format, the Final the Finals format, every other round the bracket rounds format. Absent on every other waterfall round, which plays the format of its own graph line. */
  graphMatchStage?: 'bracket' | 'semis' | 'finals';
  /** 1-indexed game numbers of this round (only ever meaningful on the Final) scored under a temporary placeholder name -- see TournamentState.anonymousFinalists. */
  anonymousGames?: number[];
  /** Organiser-supplied fixed reseed mode for THIS round's own advancement into the next round, overriding the automatic diversity/balance taper (tieredSeed/tieredBracketSeed, wave-draw.ts). WB elimination rounds only (single-elimination / double-elimination-shared-final's WB-to-WB transitions) -- see generation.ts's eliminationSeedingOverrides. */
  seedingOverride?: 'diversity' | 'balance' | 'random';
  /** This qual-table/Swiss round's real player-to-room assignment, computed once at generation time (fixed-draws.ts) instead of live via tieredSeed/swissPair -- only set when gamemodeConfig.drawPublication === 'fixed'. Mirrors matches/groupByes' role for group-stage rounds: state.assignments[roundIndex] stays empty until this round is actually reached (see transitions.ts), so this is the source of truth for a not-yet-played fixed round's content. */
  fixedRoomAssignments?: RoundAssignment[];
}

/** The wins one arrival of a WINS round needs. `from` is the absolute index of the round the unit comes from (for a Qual or Groups band, the pooling round holding `standingsRoutes`). */
export interface WinTarget {
  from: number;
  wins: number;
}

export interface RoundAssignment {
  name: string;
  room: number | null;
  isLucky?: boolean;
  /** Placed, moved or reinstated by the organiser via a line-up correction (lineup-edit.ts). Only ever written as `true`. */
  manual?: true;
  /** A bye (`room: null`) taken by a likely absentee under `absenceVersion` 4: it earns no points and counts as a missed round until the unit is marked back before the round is sent on (which deletes the flag). */
  absentBye?: true;
  /** The seed the unit arrived with in a Custom bracket round fed by a pooling phase (`PendingBracketSeed.seed`); its room's seed for the round it feeds. */
  seed?: number;
  /** A unit that arrived through a BEST line under `bestPickSeedVersion` 1: its rank in the race that picked it, 1 for the first pick (`PendingBracketSeed.pick`). It is seeded after every unit that arrived by its room's line (at rules version 1 only where seed lines draw the round, `seedsPicksLastInEveryDraw`), and listed after them in its room. Absent on every other unit. */
  pick?: number;
  /** The game wins this unit needs in a WINS round, taken from the round it came from (`TournamentRound.winTargets`). Absent in every other round. */
  winsNeeded?: number;
}

/**
 * A Final-round game slot scored under a temporary placeholder name instead
 * of the real finalist's, per TournamentRound.anonymousGames. Generated once
 * (in finalist order, from that round's own assignments) the first time any
 * of that Final's games is flagged anonymous, then held stable across every
 * subsequently-flagged game in the same Final.
 */
export interface AnonymousFinalist {
  alias: string;
  realKey: string;
  connected: boolean;
}

/**
 * A unit on its way to a round of a bracket (a double-elimination route, or an arrival of a Custom bracket), before
 * it is assigned to a physical room.
 * `tierRank` and `pct` (the score relative to the room average, 1 = average; the
 * in-tier order only) are tagged once, at the moment this entry is pushed onto
 * `pendingBracketSeeds` (see `advanceDoubleElimination` in double-elimination-advance.ts) --
 * the same room-rank-position signal `buildAdvancementTiers` derives for the
 * generic reseeding path, captured here because a target round's pool can
 * accumulate from more than one source round, by which point there is no
 * single round left to re-derive it from.
 * A Custom bracket fed by a pooling phase also tags `seed` (a qualifier: its place in the exit order from 1; a room
 * arrival: its source room's seed, the best seed of the seats drawn into that room) and `from` (the index of the
 * round the unit comes from: the pooling round holding `standingsRoutes` for a qualifier). Absent on a double
 * elimination route and on a pool pushed before they existed.
 * `pick` is written under `bestPickSeedVersion` 1 on a unit a BEST line sent on: its rank in the race that picked it, from 1
 * (the order `bestPlaceChoice` gives), stored here when Next Round makes the pick. A pick is seeded after every unit that
 * arrived by its room's line, the picks among themselves by `from` (the earlier source round first) and then `pick`: in
 * every draw from rules version 2, earlier only where seed lines draw the round (rooms of two).
 */
export interface PendingBracketSeed {
  name: string;
  isLucky?: boolean;
  tierRank: number;
  pct: number;
  seed?: number;
  from?: number;
  pick?: number;
}

/** A past round's values as they were when it was sent on, kept when a past room of it is corrected (past-room-corrections.ts): the replays route the round from these. */
export interface RoundAsSent {
  /** When it was kept (epoch ms). Also keeps the entry from being empty: the database drops an empty record. */
  at: number;
  /** The round's scores by score key; a score of null is not kept. */
  scores: Record<string, number>;
  /** The round's absence answers by score key. */
  absences: Record<string, AbsenceAnswer>;
  /** Every tie decision that belongs to the round (the keys that start with `r{round}-`), as stored. */
  tieResolutions: Record<string, string | string[]>;
}

/** A unit's points for one pooling round set by the organiser, with the reason shown beside them. */
export interface PointsByHand {
  points: number;
  reason: string;
  /** Set when it was made after the bracket was entered (its exit order is stored): the bracket keeps the table as it stood. */
  afterExit?: boolean;
}

/** One Save of a corrected past room: what changed, for the "corrected" mark and its details. */
export interface ScoreCorrection {
  round: number;
  room: number;
  /** When it was saved (epoch ms). */
  at: number;
  /** Set when a pooling round was corrected after the bracket was entered (its exit order is stored): the bracket keeps the table as it stood. */
  afterExit?: boolean;
  /** Each score that changed; a missing `before` or `after` is no score (the database drops null). Read as `changes ?? []`: a correction of answers alone has none, and the database drops an empty list. */
  changes?: Array<{ key: string; before?: number; after?: number }>;
  /** Each answer of a score of 0 that differs from the stored one; a missing `before` or `after` is no answer. */
  answers?: Array<{ key: string; before?: AbsenceAnswer; after?: AbsenceAnswer }>;
}

/** One press of Next Round in a Custom bracket of `dependencyPlayVersion`. */
export interface WaterfallStep {
  /** The rounds this press sent on. */
  sent: number[];
  /** The rounds this press drew. Read as `drew ?? []`: the database drops an empty list. */
  drew: number[];
  /** Undone by Previous, but a round it drew has a score: the draw stays and the rounds it sent on are in play again. */
  reopened?: boolean;
}

/** One counted round of a unit's standing. `score` and `rank` (place in its room) are null for a bye, which still earns points. */
export interface StandingRoundResult {
  roundIndex: number;
  score: number | null;
  rank: number | null;
  points: number;
  bye: boolean;
  /** The place was shared with another unit on the same score. */
  shared?: boolean;
  /** Match-result scoring only: the result of each game of the round (a Best of 3: of the match), for the displays. */
  results?: MatchResultCode[];
  /** Per-match group standings only: a win counted because the opponent was absent, for a unit with no other counted match. */
  walkover?: boolean;
  /** A bye taken while likely absent (`RoundAssignment.absentBye`): it earns no points. */
  absentBye?: boolean;
  /** The points are the organiser's (`state.pointsByHand`), not what the room or the bye gave; the reason shows beside them. */
  byHand?: { reason: string };
}

/** One unit's meetings with another unit it was level with on points, added up (`TieBreakNote`). `points` are its own and the opponent's. `roundIndexes` are empty when the match carries none. */
export interface TieBreakMeeting {
  opponent: string;
  result: 'beat' | 'lost' | 'level';
  points: [number, number];
  roundIndexes: number[];
}

/** How a unit was placed among the units level with it on points (`withHeadToHead`): what the Tie-break column reads. */
export interface TieBreakNote {
  /** None: alone on its points. Head to head: its mini-table placed it. Beat all, lost to all: Sweep placed it. Room share: nothing but room share (and the organiser) separates it from the units of `block`. */
  kind: 'none' | 'head-to-head' | 'beat-all' | 'lost-to-all' | 'room-share';
  /** The other units level with it on points, in the table's order at the time. */
  level: string[];
  /** Its meetings with those units, by opponent. */
  meetings: TieBreakMeeting[];
  /** Beat all, lost to all: how many units it beat, or lost to, when it was placed (the units left, less itself). */
  over?: number;
  /** Head to head: the points of the mini-table that placed it, best first. */
  miniTable?: Array<{ name: string; points: number }>;
  /** Room share: the other units it was left level with after head to head and Sweep; room share ordered them. */
  block?: string[];
  /** Room share: the units Sweep placed first or last before room share, in the order placed, with how many each beat or lost to. */
  swept?: Array<{ name: string; kind: 'beat-all' | 'lost-to-all'; over: number }>;
  /** Room share: every two of the level units played each other. */
  allMet?: boolean;
  /** Room share: some two of the level units played each other (not necessarily this one). */
  anyMet?: boolean;
}

export interface TournamentStanding {
  name: string;
  /** Points total: the sum of the points of every counted round (a round not played earns 0, a bye earns 1st-place points); null until the unit has a result. The field name is persisted. Higher is better. */
  totalFP: number | null;
  totalScore: number;
  /** Counted rounds played in a room (byes excluded). */
  played: number;
  /** Tie-breaker, higher is better: per round, score ÷ own room's total × the room's scored units (1 = an average score in that room; an all-zero room gives 1), averaged over the rounds played in a room (byes skipped). Null when there are none. */
  roomShare?: number | null;
  /** Per counted round with a result, for the Standings table; a counted round the unit didn't play has no entry. */
  rounds?: StandingRoundResult[];
  /** Group stage with `groupAverageVersion` 2 only: the counted matches (a no-show's 0 included; byes and matches void for the unit are not). */
  matches?: number;
  /** A group stage unit that joined after the start (or came back): how many of `matches` are the matches it missed, counted as 0 (`missedGroupMatches`). Absent when none. */
  missedMatches?: number;
  /** Group stage with `groupAverageVersion` 2 only: `totalFP` ÷ `matches`, set once the unit has a counted match. Groups are ranked by it (`rankingPoints`, standing-compare.ts). */
  averagePoints?: number;
  /** On a unit level with others on points: the points it took from its matches against those units (a mini-table, group-standings.ts). The first tie-break, before the room share; units still level after both are the organiser's to place. Set in a group stage with `groupAverageVersion` 2 (points per match), and from `pointsVersion` 5 in a Swiss or a head-to-head qualification table when every unit of the run played every other (`ranksHeadToHeadFirst`). */
  headToHead?: number;
  /** The position, within the run of level units, where the unit's final level starts: set with `headToHead`, and in a run Sweep placed units of, on every unit of the run. Units still level after every head-to-head split (a cycle), and the units Sweep left to room share, share it; `sameTableStanding` reads it. */
  headToHeadLevel?: number;
  /** From `withHeadToHead`: how the unit was placed among those level with it on points; set on every unit with a result in a table that ranks head to head (a group stage, a Swiss or head-to-head qualification table from `pointsVersion` 5). */
  tieBreak?: TieBreakNote;
}

export interface TournamentGroup {
  label: string;
  members: string[];
}

/** A team slot that changed hands: the first round the new holder counts in, and who held it until then (absent: it was vacant). */
export interface MemberChange {
  round: number;
  slot: number;
  before?: TeamMember;
}

interface DefenderChange {
  round: number;
  memberIdx: number;
}

/** What a removal changed in the rounds in play, kept so that it can be undone (removal-undo.ts). */
export interface RemovalInPlayUndo {
  /** `curRound` when the unit left. */
  curRound: number;
  /** The unit's seat in its round in play, when it had one. */
  seat?: {
    roundIndex: number;
    /** Its place in that round's assignments. */
    assignmentIndex: number;
    entry: RoundAssignment;
    /** Null for a bye: such a seat has no scores or answers. */
    room: number | null;
    /** Its place among the units of its room. */
    position: number;
    /** Its score entries (every game and member), by score key. */
    scores?: Record<string, number | null>;
    /** Its absence answers, by key. */
    absences?: Record<string, AbsenceAnswer>;
    /** The names of its room (or of the byes) right after the removal. */
    lineup?: string[];
  };
  /** The points the unit's seat had already earned in that round (its room complete; a counted table or Swiss round; never 0; a bye comes back as a bye), from the standings before the removal. A return sets them by hand (unit-return.ts): the seat and its result went with the removal. */
  points?: number;
  qualTable?: Array<{ index: number; entry: TournamentStanding }>;
  /** Its places in the pending pools of the rounds it was waiting for, and the pools right after the removal. */
  pools?: Array<{ destination: string; index: number; seed: PendingBracketSeed }>;
  poolsAfter?: Record<string, PendingBracketSeed[]>;
  luckyLosers?: Array<{ round: number; index: number }>;
  byes?: Array<{ round: number; index: number }>;
  groups?: Array<{ group: number; index: number }>;
  /** The rounds drawn ahead with scores that the unit was seated in and was taken out of too. Such a removal can't be undone: the undo does not restore the shifted scores there. Absent when none. */
  lockedRounds?: number[];
  /** The rounds after `curRound` (with their line-ups, byes and lucky losers) before the removal, and a fingerprint of them right after it (removal-undo.ts). */
  future: { before: FutureRounds; afterFingerprint: string };
}

/** The part of a tournament after `curRound` that a removal can change. */
export interface FutureRounds {
  rounds?: TournamentRound[];
  assignments?: RoundAssignment[][];
  byes?: string[][];
  luckyLosers?: string[][];
}

/** What undoing a removal puts back. Written for every removal; `inPlay` only after the start. */
export interface RemovalUndo {
  /** The unit itself: a name, or a whole team (the roster no longer holds it). */
  unit: string | TournamentTeam;
  list: 'players' | 'reserves';
  /** Its place in that list. */
  index: number;
  inPlay?: RemovalInPlayUndo;
}

/**
 * A roster unit removed or swapped out mid-tournament. Snapshotted at the
 * moment of departure (via unitDisplay(), before the unit is stripped from
 * state.players) -- for a team, the live TournamentTeam object backing its
 * display name is gone once removed, so there's nothing left in state to
 * re-derive `label`/`members` from afterward.
 */
export interface WithdrawnUnit {
  name: string;
  label: string;
  members: string[] | null;
  playedAnyMatch: boolean;
  /** A team that left: the names of its members who played, worked out before it was stripped (so a vacant slot cannot shift the reading). Absent on a unit recorded before it was stored; Copy players then reads `members` by slot. */
  playedMembers?: string[];
  reason: 'removed' | 'swapped';
  /** `curRound` when the unit left. Absent on a unit recorded before it was stored; a group stage reads that as left during the group stage (group-standings.ts). */
  round?: number;
  /** The unit that took this one's place; set only when reason is 'swapped'. A live graph edit replays played rounds' recorded line-ups, which still hold the outgoing name, and follows this to the unit now in the tournament. */
  replacedBy?: string;
  /** The round whose absent seat (its 0 and mark) the replacement took over at the swap; set only when the swapped-out unit was absent from its room. The ABSENT panel leaves that absence out for the replacement. */
  absentRound?: number;
  /** Set on a removal; a removal stored without it cannot be undone. */
  undo?: RemovalUndo;
  /** The names of the unit (its own that another unit had, a team's members' that another member or individual reserve had; spelled the same) already in use when it left, so that its undo and its return do not read them as taken since. Absent when none. */
  sharedNames?: string[];
  /** Set on a swap: the unit itself (a name, or the whole team), so that it can come back. A removal keeps it in `undo.unit`. Absent on a swap stored before it existed. */
  unit?: string | TournamentTeam;
}

/**
 * A unit that left and came back during the pooling phase (unit-return.ts), oldest first. Its withdrawal moved here
 * from `withdrawnUnits`, so everything that reads `withdrawnUnits` as "left and not here" stays right; only the record
 * of who left and came back, and `inheritedAbsences`, read this list.
 */
export interface ReturnedUnit {
  name: string;
  label: string;
  reason: 'removed' | 'swapped';
  /** `curRound` when the unit left. Absent on a unit recorded before it was stored. */
  round?: number;
  /** The round the unit is drawn into: the first round after the column in play when it came back. */
  returnedRound: number;
  /** As on the withdrawal: the unit that took its seat, and the round of the absent seat it took over. */
  replacedBy?: string;
  absentRound?: number;
}

export interface GeneratedTournamentConfig {
  n: number;
  poolingPhase: PoolingPhaseKey;
  qualAdv: number;
  groupSize: number;
  roundRobinMode: RoundRobinMode;
  qualifiersPerGroup: number;
  /** Absent means 'per-group'. With a total mode `qualAdv` is the total and `qualifiersPerGroup` is ignored. */
  groupExit?: GroupExitMode;
  /** Set when the Final (or the Semis) is a Best of N instead of summed games. */
  finalsBestOf?: number;
  semisBestOf?: number;
}

export interface WaterfallRoundSpec {
  label: string;
  roomSizes: number[];
  isFinal: boolean;
  /** RANKING on the ROUNDS line: a placement match that sends nobody on. */
  isRanking?: true;
  /** True when the organiser numbered the round's column (COLUMN n), false/absent when it is automatic. */
  columnSet?: true;
  /** Best of N (odd, 3-9), written BO<n> on the ROUNDS line. At most one of `bestOf` and `games` is set. */
  bestOf?: number;
  /** N games, summed (1-4), written GAMES <n> on the ROUNDS line. */
  games?: number;
  /** WINS on the ROUNDS line: the room's two units each need their own number of game wins. The two targets, resolved (typed or by column); `from` is a round of the ordered graph, or 'qual' for the Qual or Groups line. */
  winTargets?: Array<{ from: number | 'qual'; wins: number }>;
}

/**
 * The fully validated, topologically-sorted graph -- `rounds[0]` is always
 * the entry round (the one with no incoming bands), and every band's
 * destination has already been resolved to an index into `rounds`/`routes`
 * (or the literal 'eliminated'). `routes[i][room]` is index-aligned with
 * `rounds[i].roomSizes` and, within a room, index-aligned with rank (i.e.
 * `routes[i][room][rank - 1]` is that rank's destination) -- a flat
 * per-rank array rather than a list of {fromRank,toRank} ranges, since a
 * real band is often non-contiguous ("ranks 5 and 8 both go to 6B") and a
 * per-rank array sidesteps range-splitting entirely, both for this
 * validator's own partition check and for a later O(1) rank lookup.
 */
export interface OrderedWaterfallGraph {
  rounds: WaterfallRoundSpec[];
  /** Index-aligned with `rounds`: the column each round is played in (from 1). Rounds of one column are next to each other. */
  columns: number[];
  routes: Array<Array<Array<number | 'eliminated'>>>;
  /** Index-aligned with `rounds`: the round's BEST line, the destination an index into `rounds`. Absent when no round has one. */
  best?: Array<WaterfallBestRoute | null>;
  /**
   * Where the qualification table's standings go, when the graph has a Qual
   * source: index = standings rank - 1, value = index into `rounds` or
   * 'eliminated'. Its length is the highest routed rank (anything past the
   * end is eliminated).
   */
  qualRoutes?: Array<number | 'eliminated'>;
}

export interface MaterializedGamemodeConfig {
  qualRounds: number;
  swissRounds: number;
  /** How many of the qual-table/Swiss phase's own leading rounds are played but excluded from the cumulative standings (see TournamentRound.excludeFromStandings). 0 = every round counts. */
  nonCountingRounds: number;
  teamScoringRule: TeamScoringRuleKey;
  oddCountStrategy?: OddCountStrategyKey;
  roomSize: RoomSize;
  semisSize: number;
  finalSize: number;
  scoring: ScoringSystemKey;
  /** Organiser-supplied rank->points table (highest rank first), only present when scoring === 'positional-points'. See generation.ts for validation. */
  positionalPointsTable?: number[];
  /** Match-result scoring only (`scoring` 'match-results'): the points of a Win, Tie win, Tie loss and Loss. generation.ts validates them. */
  matchResultPoints?: [number, number, number, number];
  /** Match-result scoring only: the most points a game can be won by and still be a Tie win (or lost by and still be a Tie loss). */
  tieMargin?: number;
  /** Which rules the tournament plays, raised by one per rule change (`rule-versions.ts`). Generation writes it. With it, the stamps below (`pointsVersion`, `cutVersion`, `dependencyPlayVersion`, `roomSizeCutVersion`, `bestPickSeedVersion`, `groupAverageVersion`, `absenceVersion`, `vacantSlotVersion`) are not read. Version 1 reads as `pointsVersion` 7, `absenceVersion` 6, `vacantSlotVersion` 1, `dependencyPlayVersion` 2, `roomSizeCutVersion` 1, `bestPickSeedVersion` 1, `cutVersion` 2 and `groupAverageVersion` 2. Version 2 adds counted meetings in the room draws (`countsMeetings`), the search for the best combination of all of a bracket draw's waves (`searchesWholeDraw`) and the units a BEST line picked seeded last in rooms of any size (`seedsPicksLastInEveryDraw`). */
  rulesVersion?: RulesVersion;
  /** Which points rule the tournament scores with. Absent = the earlier rule (Standard = largest room size down to 1, a Custom table read place by place, whatever the room size); 2 = the new Standard tables, with a smaller room reading the table scaled to its size (scoring.ts); 3 = a room larger than the table's largest reads it scaled too. Generation no longer writes it; a tournament stored before the rules version keeps the points of its own version. Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  pointsVersion?: PointsVersion;
  /** Which cut an elimination round makes: 2 = the fair cut (fair-cut.ts: each room size loses its share, a room's winner always advances) in single elimination, Semis and double elimination winners and losers rounds. Generation no longer writes it; the app no longer reads it (every tournament is cut this way); the earlier cut, absent = every room advances the same number and the rest are lucky losers across rooms, is no longer in the code (`HANDOFF_LOG.md`, "J3"). Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  cutVersion?: 2;
  /** How a Custom bracket is played. Absent = a column at a time: Next Round sends on the whole column in play. 1 = dependency play: a round is drawn as soon as its own feeders are sent on, several rounds can be in play at once, and Next Round sends on every finished round (`usesDependencyPlay`, `waterfallSteps`, round-columns.ts). Generation no longer writes it; it only has an effect in a Custom bracket, and a tournament stored before the rules version without it keeps column play. 1 also holds a round with a hand-set COLUMN back until every earlier column is sent on; from 2 a COLUMN only places the round in the layout (`columnHoldsRound`). Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  dependencyPlayVersion?: 1 | 2;
  /** 1 = rooms and groups of different sizes are compared the fair cut's way (`comparesBySize`): a Custom bracket round whose rooms all route one boundary (places 1 to k to one round, the rest to one other or out) shares those seats across rooms of different present sizes by the fair cut, and Rankings order the units a fair cut leaves out by the cut (`waterfall-fair-cut.ts`); units out of a group stage rank by group size, place first within a size (`groupOutOrder`), and the group exit's cross-group ties are one card per level. Absent = fixed places per room, Rankings place first, and one merged group exit tie card. Generation no longer writes it; a hand edit of an app-written graph keeps the rules version. Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  roomSizeCutVersion?: 1;
  /** 1 = a unit a BEST line sends on (a best loser, a best of a place) is seeded after every other arrival of the round it joins where seed lines draw it, the picks in the order their race picked them, and listed after the other units of its room (`PendingBracketSeed.pick`, `seedsBestLosersLast`). Absent = a pick carries its source room's seed, level with that room's winner. Generation no longer writes it; a tournament stored before the rules version without it keeps its draws. Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  bestPickSeedVersion?: 1;
  /** Marks a Custom bracket the app works out itself: the built-in upper and lower bracket (upper-lower.ts). `scheduleLogic` stays 'waterfall-bracket'; this is what `bracketLogicOf` reads. */
  upperLowerVersion?: 1 | 2;
  /** 1 = the qualification table in front of the bracket is an entry round: the Setup form held no pooling phase, and the tournament plays one warm-up and one entry round, whose results place everyone who plays (`entry-round.ts`). It changes wording only (`hasEntryRound`) and lets a short field at the entry exit through (`advanceFromStandings`); the rest is the table it is. Read only in `rule-versions.ts`. */
  entryRoundVersion?: 1;
  /** An upper and lower bracket of version 2 only: the units in the roster that its plan in use was made for. Read only in `rule-versions.ts`. */
  upperLowerPlay?: number;
  /** An upper and lower bracket of version 2 only: the units in the roster at which the organiser pressed "Keep the current plan". Read only in `rule-versions.ts`. */
  upperLowerKeptPlay?: number;
  /** Marks a Custom bracket the app works out itself: the layered bracket (layered-plan.ts, layered-graph.ts). `scheduleLogic` stays 'waterfall-bracket'; read only in `rule-versions.ts`. */
  layeredVersion?: 1;
  /** A layered bracket only: the number who play that its plan was made for (`planLayered`'s expected to play). Stored with the mark so a later plan can be compared with it; read only in `rule-versions.ts`. */
  layeredPlay?: number;
  /** A layered bracket only: the number who play at which the organiser pressed "Keep the current plan"; the card for a new plan comes back only when the number who play moves away from it. Read only in `rule-versions.ts`. */
  layeredKeptPlay?: number;
  /** Marks a Custom bracket the app works out itself: the ladder (ladder-plan.ts, ladder-graph.ts). `scheduleLogic` stays 'waterfall-bracket'; read only in `rule-versions.ts`. */
  ladderVersion?: 1;
  /** A ladder only: the number who play that its plan was made for (`planLadder`'s expected to play). Read only in `rule-versions.ts`. */
  ladderPlay?: number;
  /** A ladder only: the number who play at which the organiser pressed "Keep the current plan". Read only in `rule-versions.ts`. */
  ladderKeptPlay?: number;
  /** How a group stage ranks its groups: 2 = points per match played, with a bye or a match against an absent or removed unit not counted (group-standings.ts). Generation no longer writes it; the app no longer reads it (every tournament is ranked this way); the earlier rule, absent = total points with a bye and a lone unit's walkover counted as wins, is no longer in the code (`HANDOFF_LOG.md`, "J3"). Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  groupAverageVersion?: 2;
  /** Whether a typed score of 0 asks if the unit was absent (absences.ts). Absent = the earlier behaviour: no questions, no marks, no per-player weighting. Generation no longer writes it; a tournament stored before the rules version without it keeps its scores. 1 = the same, with a Custom bracket room routing an absentee by its rank (below every present unit); 2 = an absentee of a Custom bracket room never takes a seat above the room's last place: it keeps its rank's seat only when that seat leads where the room's last place goes, else it is out (`routesAbsenteesByLastPlace`); 3 = version 2 plus likely absentees: the draws place a unit absent from its last round first, one per room, and the confirmation mark reads "?" until the organiser marks it back (`tracksLikelyAbsentees`, `likely-absentees.ts`); 4 = version 3 plus pairing: a head-to-head pooling draw after the tournament's first round puts the likely absentees in pairs together, and a leftover one takes the bye, worth no points while it is likely absent (`pairsLikelyAbsentees`); 5 = version 4 plus a 0 under One score per team asks and blocks like every other mode, where before it counted as played unanswered (`asksOneScorePerTeamZeros`). Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  absenceVersion?: 1 | 2 | 3 | 4 | 5 | 6;
  /** 1 = a team slot vacated after it played keeps its stored scores in every round (`keepsVacatedSlotScores`, scoring.ts). Absent = a vacant slot reads 0 in every round, past rounds included. Generation no longer writes it; a tournament stored before the rules version without it keeps its scores. Stored tournaments only: a tournament with `rulesVersion` reads this rule from it. */
  vacantSlotVersion?: 1;
  drawPublication: DrawPublicationKey;
  lbQualifiers?: number;
  /** Organiser-supplied ordered WB elimination-round survivor-count targets (single-elimination / double-elimination-shared-final only). Replaces the automatic geometric-decay curve entirely when set. */
  explicitTargets?: number[];
  /** Organiser-supplied fixed reseed mode per WB elimination round, index-aligned with explicitTargets. Only valid alongside explicitTargets -- see generation.ts. */
  explicitSeedingOverrides?: Array<'diversity' | 'balance' | 'random' | undefined>;
  /** The organiser's parsed/validated waterfall routing graph (waterfall-graph-check.ts), only present when bracketPhase === 'waterfall-bracket'. Consumed once by waterfallBracketPhase() at generation time -- every round's own rank-band routing lives on TournamentRound.waterfallRoutes after that, so nothing downstream reads this back off state. */
  graph?: OrderedWaterfallGraph;
  bracketPhase: ScheduleLogicKey;
  finalsGames: number;
  semisGames: number;
  /** Best of N for the Final and the Semis (absent = summed games). Written by generation; see match-format.ts. */
  finalsBestOf?: number;
  semisBestOf?: number;
  /** The match format of the other stages (round-match-formats.ts), each written only when it is not the default of one game: summed games, or a Best of N. */
  poolingGames?: number;
  poolingBestOf?: number;
  bracketGames?: number;
  bracketBestOf?: number;
  losersGames?: number;
  losersBestOf?: number;
  /** A round's own format over its stage's, by `roundNoteNames`, written as a ROUNDS-line token ("BO3", "GAMES 2"). Absent when there is none. */
  matchOverrides?: Record<string, string>;
  grandFinalWbTarget: number;
  grandFinalLbTarget: number;
}

/** The id of the last write that changed the draw (with the roster), the scores, or the tournament notes. */
export interface TournamentRevision {
  draw?: string;
  scores?: string;
  notes?: string;
}

export interface TournamentState {
  /** Set by the server only (write-kinds.ts); missing on a tournament nothing has stamped yet. */
  revision?: TournamentRevision;
  title: string;
  players: TournamentRoster;
  reserves: TournamentRoster;
  reserveIndividuals: TeamMember[];
  /** Players the organiser has marked as confirmed, keyed by name: an individual's, a team member's or a reserve's, never a team id. Absent means not confirmed (unconfirming deletes the key). The status belongs to the name, so it survives a reload of the roster, a reserve joining and a swap (confirmations.ts). Shown to admins only; scores confirm a player too, worked out with this map and never stored. */
  confirmations: Record<string, true>;
  confirmedCount: number | null;
  tournamentId: string | null;
  rounds: TournamentRound[];
  curRound: number;
  scores: Record<string, number | null>;
  finalScores: Record<string, number | '' | null>;
  assignments: RoundAssignment[][];
  luckyLosers: string[][];
  byes: string[][];
  poolingByeCounts: Record<string, number>;
  /** Canonical pair-key (room-history.ts's roomPairKey) -> round index of that pair's most recent shared room. Written only by the ordinary room-based reseed path (tieredSeed/recordRoomHistory), read for round-to-round rematch avoidance. */
  roomHistory: Record<string, number>;
  pendingBracketSeeds: Record<string, PendingBracketSeed[]>;
  qualTable: TournamentStanding[];
  groups: TournamentGroup[];
  groupStandings: Record<string, TournamentStanding[]>;
  tieResolutions: Record<string, string | string[]>;
  /** The organiser's answer to "absent or played?" for each score of 0, keyed by the score key the 0 is stored under (absences.ts). Counts only while that key's score is still 0. */
  absences: Record<string, AbsenceAnswer>;
  /** Players the organiser marked back from an absence (likely-absentees.ts): player name -> the round index of the absence it answers. A unit is back while one of its players has the entry of its latest absence; a later absence has a later round index, so an old entry is harmless. */
  backFromAbsence: Record<string, number>;
  /** Players the organiser declared absent from a round on, from the Players / Rankings tab (declared-absences.ts): player name -> the round index the declaration starts from. A team is absent only when every one of its players is declared; a declaration stops standing once the unit plays from that round on. Read as `?.`: a stored tournament without the field, and the database dropping an empty record, both mean none. */
  declaredAbsent: Record<string, number>;
  /** The presses of Next Round in a Custom bracket of `dependencyPlayVersion`, oldest first (round-columns.ts reads which rounds are reached and done from them). Read as `?? []`: a stored tournament without the field, and the database dropping an empty list, both mean none. */
  waterfallSteps: WaterfallStep[];
  /** The values of the past rounds that were corrected, as they were when the round was sent on, by round key `r{round}` (past-room-corrections.ts). Read as `?? {}`: a stored tournament without the field, and the database dropping an empty record, both mean none. */
  roundsAsSent?: Record<string, RoundAsSent>;
  /** One entry per Save of a corrected past room, oldest first. Read as `?? []`. */
  scoreCorrections?: ScoreCorrection[];
  /** The organiser's points for a unit in a pooling round, by round key `r{round}` then unit name (points-by-hand.ts): what the round gave the unit is replaced by it in the standings. Read as `?? {}`: a stored tournament without the field, and the database dropping an empty record, both mean none. */
  pointsByHand?: Record<string, Record<string, PointsByHand>>;
  /** The round just corrected that Previous and Next Round could draw again from its corrected results (past-room-corrections.ts); shown only while that still holds. Absent: no offer. */
  redrawOffer?: number;
  defenderChanges: Record<string, DefenderChange[]>;
  withdrawnUnits: WithdrawnUnit[];
  /** The units that left and came back, oldest first (unit-return.ts). A stored tournament without it gets the empty list from the loader's defaults. */
  returnedUnits: ReturnedUnit[];
  /** The matches a unit that joined a group stage after it started (or came back to it) missed, by unit key: the matches a member of its group was scheduled to play minus the matches it was given (group-joiner.ts), worked out when it joined. They count as 0 in its group's table (group-standings.ts). Omitted when 0. Read as `?? {}`: a stored tournament without the field, and the database dropping an empty record, both mean none. */
  missedGroupMatches?: Record<string, number>;
  /** Team formats: the names of members who played and then left a team that stayed (swapped out or removed from a slot), recorded as they left. Copy players lists them. Absent in a tournament stored before it existed: read it as empty. */
  membersWhoLeftAfterPlaying: string[];
  /** Team formats: who held a slot until each swap, fill or removal, by teamId, oldest first (member-history.ts). A room reads the line-up of its round from it. Absent in a tournament stored before it existed, and dropped by the database when empty: read it as empty (every round then reads the current members). */
  memberChanges: Record<string, MemberChange[]>;
  /** The Final's placeholder roster, generated once a Final game is first flagged anonymous (see TournamentRound.anonymousGames) and held stable across the rest of that Final. */
  anonymousFinalists: AnonymousFinalist[];
  reserveOpen: boolean;
  started: boolean;
  /** The pooling settings and the head counts (the pooling phase, "Advance to bracket", the group settings). Empty before Generate. */
  cfg: Partial<GeneratedTournamentConfig>;
  scheduleLogic: ScheduleLogicKey;
  gameFormat: GameFormatKey;
  /** The rooms, scoring, match formats, draw publication, bracket kind and version switches. Empty before Generate. */
  gamemodeConfig: Partial<MaterializedGamemodeConfig>;
  /** The Setup form as typed when this schedule was generated (roster excluded), for copying onto a later tournament -- see tournament-settings.ts. Absent before Generate has run. */
  settings?: TournamentSettings;
  /** Where the tournament stands (draft, published, finished). Written only by the lifecycle server functions; absent when the state has no list entry (not loaded, or deleted). */
  lifecycle?: TournamentLifecycle;
  /** What viewers are told about the tournament: its date, its specific rules and its lobby screenshots. */
  info?: TournamentInfo;
  /** Notes added by admins to the tournament, during it or after it finished. */
  annotations?: TournamentAnnotation[];
}

export type TournamentStatus = 'draft' | 'published' | 'finished';

/** Where a tournament is in its life, as visitors see it; `starting-soon` is computed from the scheduled time. */
export const TOURNAMENT_PHASES = ['draft', 'upcoming', 'starting-soon', 'ongoing', 'finished'] as const;
export type TournamentPhase = (typeof TOURNAMENT_PHASES)[number];

export interface TournamentLifecycle {
  status: TournamentStatus;
  /** A rehearsal: never listed to viewers on production, deletable in any status. */
  testRun: boolean;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds; null until the tournament is finished. */
  finishedAt: number | null;
}

/** Short free-text settings notes shown on the Bracket under a round's title bar: the round's name (`roundNoteNames`) to its note, non-blank text only. */
export type RoundNotes = Record<string, string>;

/** The settings note of each game of a round with several games: the round's name (`roundNoteNames`) to its game keys (`g1`…`g9`) to the text, non-blank text only. */
export type GameNotes = Record<string, Record<string, string>>;

/** The picture of each settings box: the round's name to its slot (`round`, or the game keys `g1`…`g9`) to a stored image id. Written only by server functions, like `screenshots`. */
export type NotePictures = Record<string, Record<string, string>>;

export interface TournamentInfo {
  /** Epoch milliseconds of the scheduled start; null while undecided. */
  scheduledAt: number | null;
  rulesText: string;
  /** Optional: Firebase drops empty objects, and older tournaments have none. */
  roundNotes?: RoundNotes;
  /** Optional like `roundNotes`: one note per game of a round that has several. */
  gameNotes?: GameNotes;
  /** Optional: the pictures of the settings boxes, listed by the server functions only (`info/notePictures`). */
  notePictures?: NotePictures;
  /** Ids of the screenshots stored for this tournament. */
  screenshots: string[];
}

export interface TournamentAnnotation {
  text: string;
  timestamp: string;
}

export interface PersistedSetup {
  scheduleLogic: ScheduleLogicKey;
  gameFormat: GameFormatKey;
  scoring: ScoringSystemKey;
  /** Comma-separated rank->points table (highest rank first), e.g. "10,8,6,5,4,3,2,1". Only read when scoring === 'positional-points'. */
  positionalPointsTable: string;
  /** Comma-separated points of a Win, Tie win, Tie loss and Loss, e.g. "3, 2, 1, 0". Only read when scoring === 'match-results'. */
  matchResultPoints: string;
  /** The tie margin in points, as typed; empty takes the game format's default (match-results.ts). Only read when scoring === 'match-results'. */
  tieMargin: string;
  /** Only meaningful for poolingPhase 'qual-table'/'swiss' -- see generation.ts. */
  drawPublication: DrawPublicationKey;
  poolingPhase: PoolingPhaseKey;
  /** The rule an empty pooling field is read by (`poolingRoundsOf`): '1' = the app's numbers for a new tournament, '' = the rule of setups stored without it. */
  poolingDefaultsVersion: string;
  qualAdv: string;
  nonCountingRounds: string;
  groupSize: string;
  roundRobinMode: RoundRobinMode;
  qualifiersPerGroup: string;
  groupExit: GroupExitMode;
  finalsGames: string;
  semisGames: string;
  /** '' = the games above are summed; '3' / '5' / '7' = a Best of N instead. */
  finalsBestOf: string;
  semisBestOf: string;
  /** The match format of the pooling rounds, the bracket rounds before the Semis (winners rounds, ladder rounds) and the losers rounds: the same two fields as the Semis. */
  poolingGames: string;
  poolingBestOf: string;
  bracketGames: string;
  bracketBestOf: string;
  losersGames: string;
  losersBestOf: string;
  /** One line per round whose format differs from its stage's: "Round 2: BO3" (the round's `roundNoteNames` name, a colon, a ROUNDS-line token). Text, like every Setup field (round-match-formats.ts reads it). */
  matchOverrides: string;
  grandFinalWbTarget: string;
  grandFinalLbTarget: string;
  /** "LB qualifiers" of a double elimination with a shared Final: how many of the Final's places the losers bracket sends. */
  lbQualifiers: string;
  semisOverride: string;
  finalOverride: string;
  qualRoundsOverride: string;
  swissRoundsOverride: string;
  eliminationRoundTargets: string;
  eliminationSeedingOverrides: string;
  /** The organiser-authored ROUNDS:/ROUTES: mini-language text (waterfall-graph-text.ts). Only read when scheduleLogic === 'waterfall-bracket'. */
  waterfallGraph: string;
  /** The number the default round names ("Round 4") of `waterfallGraph` are numbered from: the first round after the pooling rounds. '' = not numbered (a graph saved before this was kept): its names are never renumbered. */
  waterfallNumberedFrom: string;
  /** "Advance to bracket" of an upper and lower bracket: how many of the pooling phase's units enter it. '' = automatic: what the pooling setting asks for. A field of its own, apart from `qualAdv`. */
  upperLowerAdvance: string;
  /** "Upper rooms" of an upper and lower bracket: how many of the units that enter start in the upper rooms. '' = evenly (half). */
  upperLowerUpper: string;
  /** The Finals format "Uneven wins" of an upper and lower bracket in a head-to-head format: 'yes' or ''. Beside the Finals Best-of fields, which keep what they were so switching back restores it. */
  finalsUnevenWins: string;
  /** Uneven wins: the wins the upper and the lower finalist need, each '' = the default (1 and 2). */
  finalsUpperWins: string;
  finalsLowerWins: string;
  /** The layered bracket's typed numbers, each '' = the app's own (`planLayered`): how many are expected to play, how many are in the bracket, the bracket rounds after the table, the levels (2 or 3) and the top level. */
  layeredExpected: string;
  layeredInBracket: string;
  layeredRounds: string;
  layeredLevels: string;
  layeredTop: string;
  /** The layered bracket's top places of each room typed per round and level, one line each ("Round 6 - Middle: 3"; `layered-form.ts`); '' = the app's own. */
  layeredTopCounts: string;
  /** What the first semi-final's other half do, typed: 'play-on' or 'wait'; '' = the app's own. */
  layeredSemiOthers: '' | 'play-on' | 'wait';
  /** The ladder's typed numbers, each '' = the app's own (`planLadder`): how many are expected to play, how many are in the ladder and the bracket rounds after the table. */
  ladderExpected: string;
  ladderInLadder: string;
  ladderRounds: string;
  /** The numbers out of the ladder rounds typed per round, one line each ("Round 6: 3"; `ladder-form.ts`); '' = the app's own. */
  ladderOutCounts: string;
  /** "Games in all": the games the whole tournament should take, the table included; '' = no condition. The ladder and the layered bracket choose their bracket rounds to meet it (`planToGames`). */
  gamesTarget: string;
  oddCountStrategy: OddCountStrategyKey | '';
  teamScoringRule: TeamScoringRuleKey | '';
  roster: string;
  reserves: string;
  reserveIndividuals: string;
  /** Compatibility field used by saves from before poolingPhase existed. */
  qual?: 'yes' | 'no';
}

/**
 * The Setup form's settings, snapshotted onto a generated TournamentState --
 * everything in PersistedSetup except the roster fields and the `qual` key.
 * See tournament-settings.ts.
 */
export type TournamentSettings = Omit<PersistedSetup, 'roster' | 'reserves' | 'reserveIndividuals' | 'qual'>;

export interface PersistedTournamentEnvelope {
  T: TournamentState;
  setup: PersistedSetup;
  activeTab: ActiveTab;
}
