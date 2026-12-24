/**
 * The switches of the rules that changed after tournaments had been stored, read in one place.
 *
 * A new tournament stores one number, `gamemodeConfig.rulesVersion` (`CURRENT_RULES_VERSION`), raised by one per rule
 * change. Each rule helper asks whether the tournament's rules version is at least the one the rule came with
 * (`hasRule`). A tournament stored before the rules version existed has none: it reads its own stamps (`pointsVersion`,
 * `absenceVersion`, ...), and the earlier rule where a stamp is missing, so each helper says what that earlier rule was.
 * A config with a rules version never reads the stamps, even when they are present.
 *
 * "From `pointsVersion` 5", "`absenceVersion` 4" and the like, in comments and docs elsewhere, name rules that every
 * tournament with a rules version has. `storedBeforeRulesVersion` is the written definition of version 1: the config
 * of a tournament stored before the rules version, with the same rules.
 *
 * To add a rule: raise `RulesVersion` (`types.ts`) and `CURRENT_RULES_VERSION` to N, and read the new rule as
 * `hasRule(state, N, () => false)`: a tournament stored before the rules version never has a later rule.
 *
 * Nothing outside this file, `generation-plan-bracket.ts` and `types.ts` reads or names the stored fields. Two stamps
 * are not read: `cutVersion` and `groupAverageVersion`. The format marks (`upperLowerVersion`, `entryRoundVersion`,
 * `layeredVersion`, `ladderVersion`) say which bracket the app wrote, not which rules apply; they are read as they are.
 */
import { matchResultsAllowed } from './match-results';
import type { RulesVersion, TournamentState } from './types';

type GamemodeConfig = TournamentState['gamemodeConfig'];

/** A state as far as a switch needs it. */
type WithConfig = Pick<TournamentState, 'gamemodeConfig'>;

/** The same, for the callers (`round-columns.ts`, `bracket.ts`) that also take a state with no config at all. */
type WithOptionalConfig = Partial<WithConfig>;

/** For a rule that also reads the settings a schedule is built from, before they are part of a state (`schedule-generation.ts`). */
type WithSettings = { gamemodeConfig?: Partial<GamemodeConfig> };

/** The rules a new tournament plays. Raise it, and `RulesVersion`, with each rule change. */
export const CURRENT_RULES_VERSION: RulesVersion = 3;

/** The stamps a tournament stored before the rules version holds for rules version 1: the written definition of version 1. */
const RULE_STAMPS_OF_VERSION_1 = {
  pointsVersion: 7,
  cutVersion: 2,
  groupAverageVersion: 2,
  absenceVersion: 6,
  vacantSlotVersion: 1,
  dependencyPlayVersion: 2,
  roomSizeCutVersion: 1,
  bestPickSeedVersion: 1,
} as const satisfies Partial<GamemodeConfig>;

/**
 * The config as a tournament stored before the rules version would hold it, with the same rules: `rulesVersion` taken
 * off and version 1's eight stamps written instead, so the rules of later versions are gone with it. A config without
 * `rulesVersion` comes back unchanged. For tests and fixtures that model an older tournament from a newly generated one.
 */
export function storedBeforeRulesVersion(gamemodeConfig: GamemodeConfig): GamemodeConfig {
  if (gamemodeConfig.rulesVersion === undefined) return gamemodeConfig;
  const { rulesVersion: _rulesVersion, ...rest } = gamemodeConfig;
  return { ...rest, ...RULE_STAMPS_OF_VERSION_1 };
}

/** A rule that came with rules version `since`; a tournament stored before the rules version reads `stored` from its own stamps instead. */
function hasRule(
  state: WithSettings,
  since: RulesVersion,
  stored: (config: Partial<GamemodeConfig>) => boolean,
): boolean {
  const rulesVersion = state.gamemodeConfig?.rulesVersion;
  if (rulesVersion !== undefined) return rulesVersion >= since;
  return stored(state.gamemodeConfig ?? {});
}

/** `pointsVersion` 2: a smaller room reads the points table scaled to its size. Earlier: the same table in every room, Standard from the largest room size down to 1, a Custom table read place by place. */
export function usesScaledPoints(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 2);
}

/** `pointsVersion` 3: a room larger than the table's largest reads it scaled, as smaller rooms do (rooms of 9 and 10 in FFA, an over-cap room). Earlier: such a room reads the table as it is, so its places past the table earn nothing. */
export function scalesLargerRooms(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 3);
}

/** `pointsVersion` 4: under match results, a win against an absent or removed opponent in a Swiss or qualification table is a Tie Win for each game, like a bye. Earlier: the bye is a Tie Win and such a win a full Win. */
export function forfeitWinIsTieWin(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 4);
}

/** `pointsVersion` 6: under match results, a round of several summed games is one match: the games' scores are added up and the round has one result (a bye or a win without playing is one result too). Earlier: each game had its own result and the round's points were their sum. */
export function scoresMatchPerRound(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 6);
}

/**
 * `pointsVersion` 5: in a Swiss, and in a qualification table whose rooms are always two units (a head-to-head format
 * without Flex), units level on points are ordered by head to head first, when every one of them played every other,
 * then by room share. Earlier: room share alone. A Swiss is always rooms of two, whatever the odd-count strategy. The
 * group stage has its own head to head, whatever the version.
 */
export function ranksHeadToHeadFirst(
  state: WithConfig & Pick<TournamentState, 'cfg' | 'gameFormat'>,
): boolean {
  if (!hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 5)) return false;
  const { poolingPhase } = state.cfg;
  if (poolingPhase === 'swiss') return true;
  return (
    poolingPhase === 'qual-table' &&
    matchResultsAllowed(poolingPhase, state.gameFormat, state.gamemodeConfig.oddCountStrategy)
  );
}

/**
 * `pointsVersion` 7: in a Swiss or a head-to-head qualification table that ranks head to head first
 * (`ranksHeadToHeadFirst`), a run of units level on points in which not every two met is also ordered by Sweep: a unit
 * that beat every other goes first, one that lost to every other goes last, and the units left start again. Earlier
 * (versions 5 and 6): such a run keeps its room-share order. The group stage has its own head to head, with no Sweep.
 */
export function sweepsHeadToHead(state: WithConfig & Pick<TournamentState, 'cfg' | 'gameFormat'>): boolean {
  return ranksHeadToHeadFirst(state) && hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 7);
}

/**
 * `pointsVersion` 7: a walkover win counts as a bye when the Swiss picks the bye, so a unit that already took a free win
 * (a bye it was present for, or a walkover win) is passed over for the units with fewer. Earlier: only the byes counted.
 */
export function countsWalkoverAsBye(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.pointsVersion ?? 0) >= 7);
}

/** `dependencyPlayVersion` 1 or more: a Custom bracket plays by dependency play. Earlier: a column at a time, Next Round sends on the whole column in play. */
export function hasDependencyPlayVersion(state: WithOptionalConfig): boolean {
  return hasRule(state, 1, (c) => (c.dependencyPlayVersion ?? 0) >= 1);
}

/**
 * Below `dependencyPlayVersion` 2 a hand-set `COLUMN` also holds its round back until every earlier column is sent on.
 * From 2 it only places the round in the layout: the round is drawn as soon as its own feeders are sent on.
 */
export function columnHoldsRound(state: WithOptionalConfig): boolean {
  return !hasRule(state, 1, (c) => (c.dependencyPlayVersion ?? 0) >= 2);
}

/**
 * `roomSizeCutVersion` 1: rooms and groups of different sizes are compared by the fair cut's rule. A Custom bracket round of one boundary
 * shares its seats across rooms of different present sizes by the fair cut (`waterfall-fair-cut.ts`); units out of a group stage rank by
 * group size, place first within a size (`groupOutOrder`), and the group exit's cross-group ties are one card per level.
 * Earlier: every room sends the same places on, Rankings put place first, and the group exit's ties merge into one card.
 */
export function comparesBySize(state: WithOptionalConfig): boolean {
  return hasRule(state, 1, (c) => c.roomSizeCutVersion === 1);
}

/**
 * `bestPickSeedVersion` 1: a unit a BEST line sends on is a pick, seeded after every other arrival of the round it joins and
 * listed after the other units of its room; the picks go in the order their race picked them. Earlier: a pick carries its source
 * room's seed, level with that room's winner.
 */
export function seedsBestLosersLast(state: WithOptionalConfig): boolean {
  return hasRule(state, 1, (c) => c.bestPickSeedVersion === 1);
}

/** Rules version 2: a room draw charges a repeat by how often the pair has met, in full during pooling and less the nearer the draw is to the end. Earlier: every repeat costs the same, however often the pair met. */
export function countsMeetings(state: WithSettings): boolean {
  return hasRule(state, 2, () => false);
}

/** Rules version 2: a bracket draw looks for the best combination of all its waves (`improveWaveFill`), never a less balanced one. Earlier: one wave at a time, and no choice is taken back. */
export function searchesWholeDraw(state: WithSettings): boolean {
  return hasRule(state, 2, () => false);
}

/** Rules version 2: a unit a BEST line sends on is seeded after every other arrival whatever the rooms' size. Earlier: only where seed lines draw the round (rooms of two, `seedsBestLosersLast`); in any other draw a pick is seated with the units of its place. */
export function seedsPicksLastInEveryDraw(state: WithSettings): boolean {
  return hasRule(state, 2, () => false);
}

/** Rules version 3: a shared-Final double elimination of three or more teams a room, with no typed round targets, is planned in full rooms (`double-elimination-full-rooms.ts`). Earlier: one curve for the winners bracket with the losers bracket fitted around it, in rooms of mixed sizes. */
export function plansSharedFinalInFullRooms(state: WithSettings): boolean {
  return hasRule(state, 3, () => false);
}

/** `absenceVersion` 1 or more: a typed 0 asks whether the unit was absent. Earlier: no questions, no marks, no per-player weighting. */
export function usesAbsences(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 1);
}

/** `absenceVersion` 2 or more: a Custom bracket room keeps an absentee out of any seat above its last place. Earlier (version 1): an absentee was routed by its rank. */
export function routesAbsenteesByLastPlace(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 2);
}

/** `absenceVersion` 4: a head-to-head pooling draw after the first round pairs the likely absentees together, and a leftover one takes a bye worth no points. Earlier (versions 1 to 3): the draws give each likely absentee a real opponent in a room of two. */
export function pairsLikelyAbsentees(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 4);
}

/** `absenceVersion` 5: a score of 0 under One score per team asks whether the team was absent and blocks Next Round, as in every other mode. Earlier (versions 1 to 4): such a 0 is never asked and counts as played unless a member is marked absent by hand. */
export function asksOneScorePerTeamZeros(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 5);
}

/**
 * `absenceVersion` 6: a room where every unit but one is answered absent in every game is scored with nothing typed for
 * the one present: its unit has the walkover. Earlier (versions 1 to 5): the room waits for a score of the present unit too.
 */
export function scoresWalkoverWithoutScore(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 6);
}

/** `absenceVersion` 3: the draws and the confirmation marks know who was absent last round. Earlier (versions 1 and 2): the draws and marks ignore who was absent last round. */
export function tracksLikelyAbsentees(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => (c.absenceVersion ?? 0) >= 3);
}

/** `vacantSlotVersion` 1: a team slot vacated after it played keeps its stored scores in every round, and a vacant slot is never "missing". Earlier: a vacant slot reads 0 in every round, past rounds included. */
export function keepsVacatedSlotScores(state: WithConfig): boolean {
  return hasRule(state, 1, (c) => c.vacantSlotVersion === 1);
}

/** `upperLowerVersion`: the Custom bracket is the built-in upper and lower bracket. It marks a format, not an earlier rule: without it the Custom bracket is the organiser's own graph. */
export function isUpperLowerBracket(state: WithConfig): boolean {
  return Boolean(state.gamemodeConfig.upperLowerVersion);
}

/** `upperLowerVersion` 2: a change of head count during pooling is offered as a new plan, and nothing changes until the organiser uses it. Version 1: the rooms are worked out again by themselves. */
export function asksBeforeUpperLowerReplan(state: WithConfig): boolean {
  return state.gamemodeConfig.upperLowerVersion === 2;
}

/** The units in the roster that the plan in use of an upper and lower bracket of version 2 was made for, or undefined (`upperLowerPlay`). */
export function upperLowerPlayOf(state: WithConfig): number | undefined {
  return asksBeforeUpperLowerReplan(state) ? state.gamemodeConfig.upperLowerPlay : undefined;
}

/** The units in the roster at which the organiser kept the plan in use of an upper and lower bracket, or undefined for none (`upperLowerKeptPlay`). */
export function upperLowerKeptPlayOf(state: WithConfig): number | undefined {
  return asksBeforeUpperLowerReplan(state) ? state.gamemodeConfig.upperLowerKeptPlay : undefined;
}

/** The config of an upper and lower bracket planned for `units`: any kept number is cleared, the plan in use is the new one. */
export function withUpperLowerPlay(gamemodeConfig: GamemodeConfig, units: number): GamemodeConfig {
  const { upperLowerKeptPlay: _kept, ...rest } = gamemodeConfig;
  return { ...rest, upperLowerPlay: units };
}

/** The config of an upper and lower bracket whose plan in use was kept at `units` in the roster. */
export function withUpperLowerKept(gamemodeConfig: GamemodeConfig, units: number): GamemodeConfig {
  return { ...gamemodeConfig, upperLowerKeptPlay: units };
}

/** `entryRoundVersion`: the table in front of the bracket is a warm-up and an entry round (`entry-round.ts`). It changes the words and lets a short field at the entry exit through; the rest is the table it is. */
export function hasEntryRound(state: WithOptionalConfig): boolean {
  return Boolean(state.gamemodeConfig?.entryRoundVersion);
}

/** `layeredVersion`: the Custom bracket is the layered bracket the app writes (`layered-graph.ts`). Like the upper and lower mark it marks a format, not an earlier rule. */
export function isLayeredBracket(state: WithConfig): boolean {
  return Boolean(state.gamemodeConfig.layeredVersion);
}

/** The number who play that a layered bracket's plan was made for, or undefined for a tournament that is not one (`layeredPlay`). */
export function layeredPlayOf(state: WithConfig): number | undefined {
  return isLayeredBracket(state) ? state.gamemodeConfig.layeredPlay : undefined;
}

/** The number who play at which the organiser kept the plan in use, or undefined for none (`layeredKeptPlay`). */
export function layeredKeptPlayOf(state: WithConfig): number | undefined {
  return isLayeredBracket(state) ? state.gamemodeConfig.layeredKeptPlay : undefined;
}

/** The config of a layered bracket planned for `play` who play: any kept number is cleared, the plan in use is the new one. */
export function withLayeredPlay(gamemodeConfig: GamemodeConfig, play: number): GamemodeConfig {
  const { layeredKeptPlay: _kept, ...rest } = gamemodeConfig;
  return { ...rest, layeredPlay: play };
}

/** A config without the numbers who play of a layered bracket's plan, in use or kept: what is left says whether two plans are the same bracket. */
export function withoutLayeredPlayNumbers(gamemodeConfig: GamemodeConfig): GamemodeConfig {
  const { layeredPlay: _play, layeredKeptPlay: _kept, ...rest } = gamemodeConfig;
  return rest;
}

/** The config of a layered bracket whose plan in use was kept at `play` who play. */
export function withLayeredKept(gamemodeConfig: GamemodeConfig, play: number): GamemodeConfig {
  return { ...gamemodeConfig, layeredKeptPlay: play };
}

/** `ladderVersion`: the Custom bracket is the ladder the app writes (`ladder-graph.ts`). Like the other two marks it marks a format, not an earlier rule. */
export function isLadderBracket(state: WithConfig): boolean {
  return Boolean(state.gamemodeConfig.ladderVersion);
}

/** The number who play that a ladder's plan was made for, or undefined for a tournament that is not one (`ladderPlay`). */
export function ladderPlayOf(state: WithConfig): number | undefined {
  return isLadderBracket(state) ? state.gamemodeConfig.ladderPlay : undefined;
}

/** The number who play at which the organiser kept the ladder's plan in use, or undefined for none (`ladderKeptPlay`). */
export function ladderKeptPlayOf(state: WithConfig): number | undefined {
  return isLadderBracket(state) ? state.gamemodeConfig.ladderKeptPlay : undefined;
}

/** The config of a ladder planned for `play` who play: any kept number is cleared, the plan in use is the new one. */
export function withLadderPlay(gamemodeConfig: GamemodeConfig, play: number): GamemodeConfig {
  const { ladderKeptPlay: _kept, ...rest } = gamemodeConfig;
  return { ...rest, ladderPlay: play };
}

/** A config without the numbers who play of a ladder's plan, in use or kept: what is left says whether two plans are the same bracket. */
export function withoutLadderPlayNumbers(gamemodeConfig: GamemodeConfig): GamemodeConfig {
  const { ladderPlay: _play, ladderKeptPlay: _kept, ...rest } = gamemodeConfig;
  return rest;
}

/** The config of a ladder whose plan in use was kept at `play` who play. */
export function withLadderKept(gamemodeConfig: GamemodeConfig, play: number): GamemodeConfig {
  return { ...gamemodeConfig, ladderKeptPlay: play };
}

/** Whether a config carries the mark of a bracket the app wrote itself, of any kind (a config as the builders hold it, not a whole state). */
export function hasAppWrittenMark(
  gamemodeConfig: Pick<GamemodeConfig, 'upperLowerVersion' | 'layeredVersion' | 'ladderVersion'>,
): boolean {
  return Boolean(
    gamemodeConfig.upperLowerVersion || gamemodeConfig.layeredVersion || gamemodeConfig.ladderVersion,
  );
}

/** The config of a Custom bracket the organiser has taken over by hand: no longer marked as a bracket the app wrote (the upper and lower bracket, the layered bracket or the ladder). */
export function withoutAppWrittenMark(gamemodeConfig: GamemodeConfig): GamemodeConfig {
  const {
    upperLowerVersion: _upperLower,
    upperLowerPlay: _upperLowerPlay,
    upperLowerKeptPlay: _upperLowerKept,
    layeredVersion: _layered,
    layeredPlay: _play,
    layeredKeptPlay: _kept,
    ladderVersion: _ladder,
    ladderPlay: _ladderPlay,
    ladderKeptPlay: _ladderKept,
    ...unmarked
  } = gamemodeConfig;
  return unmarked;
}
