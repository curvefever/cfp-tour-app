import { groupSettingsOfCfg, groupSizesOf } from './group-settings';
import { pointsByHandOf } from './hand-points';
import { drawnAheadStatus } from './redraw';
import { lastAssignedRound } from './round-columns';
import type { GroupStageMatch, TournamentRound, TournamentState } from './types';

/**
 * A reserve, a walk-up or a unit coming back joins a group stage by a rest seat: a round left in which a member of
 * its group rests (is on the group's bye). It plays whoever rests, so a rest becomes a match and nobody else's
 * published match changes. A group whose round robin fills the round (an even group) rests nobody in it.
 */

/** The group rounds a joiner can still be given: the ones after the round in play, and after any round drawn ahead that stays as it is. */
function roundsLeft(state: TournamentState): number[] {
  const first =
    drawnAheadStatus(state, state.curRound) === 'locked' ? lastAssignedRound(state) + 1 : state.curRound + 1;
  return state.rounds.flatMap((round, index) => (index >= first && round.isGroupStage ? [index] : []));
}

const hasRestingMember = (round: TournamentRound, members: readonly string[]): boolean =>
  (round.groupByes ?? []).some((name) => members.includes(name));

/** The rounds left in which at least one member of the group rests. */
export function restSeatsLeft(state: TournamentState, groupIndex: number): number[] {
  const members = state.groups[groupIndex]?.members ?? [];
  return roundsLeft(state).filter((index) => hasRestingMember(state.rounds[index], members));
}

/**
 * The group a joiner goes to: of the groups with a rest seat left, the one with the fewest members (a group that
 * lost a unit counts smaller); a tie goes to the group with the most such rounds, then to the first. Null when
 * no group has one.
 */
export function joinerGroup(state: TournamentState): number | null {
  const candidates = state.groups
    .map((group, index) => ({ index, size: group.members.length, rests: restSeatsLeft(state, index).length }))
    .filter((candidate) => candidate.rests > 0);
  candidates.sort((a, b) => a.size - b.size || b.rests - a.rests || a.index - b.index);
  return candidates[0]?.index ?? null;
}

/**
 * The size of the group in its round robin as generated: its units in Round 1, matches and bye, removed ones
 * included and a joiner never. The group sizes the Setup settings gave are the reading of the odd group's bye
 * (which a removed unit's bye leaves no name for); the paired units of Round 1 say whether they fit.
 */
function generatedGroupSize(state: TournamentState, groupIndex: number): number {
  const first = state.rounds.find((round) => round.isGroupStage);
  const label = state.groups[groupIndex]?.label;
  const paired = 2 * (first?.matches ?? []).filter((match) => match.group === label).length;
  const settings = groupSettingsOfCfg(state.cfg);
  const planned =
    state.cfg.n === undefined ? undefined : groupSizesOf(state.cfg.n, settings.groupSize)[groupIndex];
  if (planned === paired || planned === paired + 1) return planned;
  const members = state.groups[groupIndex]?.members ?? [];
  return paired + (first && hasRestingMember(first, members) ? 1 : 0);
}

/** The matches a member of the group was scheduled to play: (g − 1) in a single round robin, twice that in a double one. */
export function scheduledMatches(state: TournamentState, groupIndex: number): number {
  const perMember = Math.max(0, generatedGroupSize(state, groupIndex) - 1);
  return groupSettingsOfCfg(state.cfg).roundRobinMode === 'double' ? 2 * perMember : perMember;
}

const matchesOfRounds = (rounds: readonly TournamentRound[]): GroupStageMatch[] =>
  rounds.flatMap((round) => (round.isGroupStage ? (round.matches ?? []) : []));

/**
 * The matches a unit has in the group rounds: one for each round it has a place in. A round reached (the round in
 * play, a round before it, a round drawn ahead and kept) counts when the unit has a room seat in it or points set by
 * hand there (the points a removal kept: it played that room); the published match of a round it left in is no
 * match it played. A round not reached counts from its published matches.
 */
function matchesOfUnit(state: TournamentState, key: string): number {
  const reachedTo = Math.max(state.curRound, lastAssignedRound(state));
  return state.rounds.filter((round, index) => {
    if (!round.isGroupStage || !(round.matches ?? []).some((match) => match.pair.includes(key))) return false;
    if (index > reachedTo) return true;
    const seated = (state.assignments[index] ?? []).some(
      (entry) => entry.name === key && entry.room !== null,
    );
    return seated || pointsByHandOf(state, index, key) !== null;
  }).length;
}

/**
 * The matches a unit that joined (or came back) misses and counts 0 for: what a member of its group was scheduled to
 * play minus the matches it has, never below 0. Worked out when it joins and stored (`missedGroupMatches`).
 */
export function missedMatchesOf(state: TournamentState, key: string, groupIndex: number): number {
  return Math.max(0, scheduledMatches(state, groupIndex) - matchesOfUnit(state, key));
}

/** Which of the resting members the joiner plays: fewest meetings with it so far, then fewest matches, then member order. */
function chosenRester(
  rounds: readonly TournamentRound[],
  members: readonly string[],
  round: TournamentRound,
  key: string,
) {
  const resting = members.filter((name) => (round.groupByes ?? []).includes(name));
  const matches = matchesOfRounds(rounds);
  const meetings = (name: string) =>
    matches.filter((match) => match.pair.includes(name) && match.pair.includes(key)).length;
  const played = (name: string) => matches.filter((match) => match.pair.includes(name)).length;
  const ranked = resting.map((name, order) => ({ name, order }));
  ranked.sort(
    (a, b) => meetings(a.name) - meetings(b.name) || played(a.name) - played(b.name) || a.order - b.order,
  );
  return ranked[0]?.name;
}

/** The round with the joiner in it: a match against `rester`, or the joiner on the group's bye when nobody rests. */
function withJoinerIn(
  round: TournamentRound,
  label: string,
  groupLabels: readonly string[],
  key: string,
  rester: string | undefined,
): TournamentRound {
  const players = round.players + 1;
  if (rester === undefined) {
    const groupByes = [...(round.groupByes ?? []), key];
    return { ...round, players, groupByes, byeCount: groupByes.length };
  }
  const matches = round.matches ?? [];
  const order = groupLabels.indexOf(label);
  const at = matches.filter((match) => groupLabels.indexOf(match.group) <= order).length;
  const groupByes = (round.groupByes ?? []).filter((name) => name !== rester);
  const nextMatches = [
    ...matches.slice(0, at),
    { group: label, pair: [rester, key] as [string, string] },
    ...matches.slice(at),
  ];
  const roomGroups = round.roomGroups ?? matches.map((match) => match.group);
  return {
    ...round,
    players,
    matches: nextMatches,
    roomGroups: [...roomGroups.slice(0, at), label, ...roomGroups.slice(at)],
    rooms: nextMatches.map(() => 2),
    groupByes,
    byeCount: groupByes.length,
  };
}

/**
 * The state with `key` in the group and in every round left of it: it plays one of the members who rest in the round
 * (one match for it, none lost to anybody), and goes on the group's bye when nobody does. Rounds played, in play or
 * drawn ahead and kept are untouched. The unit's missed matches are stored (`missedGroupMatches`).
 */
export function withGroupJoiner(state: TournamentState, key: string, groupIndex: number): TournamentState {
  const group = state.groups[groupIndex];
  if (!group) return state;
  const members = [...group.members.filter((name) => name !== key), key];
  const groupLabels = state.groups.map((entry) => entry.label);
  const rounds = [...state.rounds];
  for (const index of roundsLeft(state)) {
    const rester = chosenRester(rounds, members.slice(0, -1), rounds[index], key);
    rounds[index] = withJoinerIn(rounds[index], group.label, groupLabels, key, rester);
  }
  const joined = {
    ...state,
    rounds,
    groups: state.groups.map((entry, index) => (index === groupIndex ? { ...entry, members } : entry)),
  };
  const missed = missedMatchesOf(joined, key, groupIndex);
  const { [key]: _previous, ...others } = state.missedGroupMatches ?? {};
  return { ...joined, missedGroupMatches: missed > 0 ? { ...others, [key]: missed } : others };
}
