import { joinWithAnd } from '../../lib/join-with-and';
import { ordinal } from '../../lib/ordinal';
import { compareStandings, rankingPoints, sameStanding } from './standing-compare';
import { fairCutShape, type FairCutChancePlace } from './fair-cut';
import { groupSizesOf } from './group-settings';
import { comparesBySize } from './rule-versions';
import { heldTieDecision } from './scoring';
import type { GroupExitMode, TournamentState, TournamentStanding } from './types';

/**
 * How a group stage sends units to the bracket. `per-group` sends the same number from every group (the default,
 * and what a tournament stored without `cfg.groupExit` does). With a total (`even-split` or `fair-cut`) `cfg.qualAdv`
 * is the number of units that go through in all, shared between groups of different sizes: an even split gives every
 * group `floor(total / groups)` and the leftover spots go to the best of the next in line; a fair cut gives each group
 * size its fair share of the eliminations (`fairCutShape`, with the groups as its rooms). Teams of different groups
 * are compared on points per match, then relative score. Rule and examples: `docs/rules.md`, "Group stage exit".
 */

/** The tie-resolution key of a tie at a chance spot, between teams of different groups: the first (or only) one. */
export const GROUP_EXIT_TIE_KEY = 'group-exit-cutoff';

/** The key of the exit's tie at this index, best level first: `group-exit-cutoff`, then `group-exit-cutoff-2`, `-3`… */
export function groupExitTieKey(index: number): string {
  return index === 0 ? GROUP_EXIT_TIE_KEY : `${GROUP_EXIT_TIE_KEY}-${index + 1}`;
}

/** True for the keys of the group exit's ties between groups (`groupExitTieKey`). */
export function isGroupExitCutoffKey(key: string): boolean {
  return key === GROUP_EXIT_TIE_KEY || new RegExp(`^${GROUP_EXIT_TIE_KEY}-[0-9]+$`).test(key);
}

function groupExitMode(cfg: { groupExit?: GroupExitMode }): GroupExitMode {
  return cfg.groupExit ?? 'per-group';
}

/** The group stage sends a total, not so many per group. */
export function groupExitIsTotal(cfg: { groupExit?: GroupExitMode }): boolean {
  return groupExitMode(cfg) !== 'per-group';
}

/** The groups that share one rule: all of them (per group, even split) or those of one size (fair cut). */
export interface GroupExitClass {
  /** The group sizes it covers, largest first. */
  sizes: number[];
  /** The groups' positions in `state.groups`. */
  groups: number[];
  /** Places 1…direct of each of its groups always go through. */
  direct: number;
  /** The places that only some of its groups go through from. */
  chancePlaces: FairCutChancePlace[];
  /** Spots over all its chance places: fewest and most units of the class that go through there. */
  minSpots: number;
  maxSpots: number;
}

export interface GroupExitShape {
  mode: GroupExitMode;
  /** The qualifiers per group (`per-group`) or the total advancing (the other modes). */
  amount: number;
  classes: GroupExitClass[];
}

function allGroups(groupSizes: readonly number[]): number[] {
  return groupSizes.map((_, index) => index);
}

function distinctSizes(groupSizes: readonly number[]): number[] {
  return [...new Set(groupSizes)].sort((first, second) => second - first);
}

/** What the exit asks of each group, before any score is in. `amount` is the qualifiers per group, or the total. */
export function groupExitShape(
  groupSizes: readonly number[],
  mode: GroupExitMode,
  amount: number,
): GroupExitShape {
  if (mode === 'fair-cut') {
    // A group of one unit (left by removals) sends its winner out of the total, as a lone unit of a round does.
    const lone = groupSizes.filter((size) => size === 1).length;
    const classes = fairCutShape(groupSizes, Math.max(0, amount - lone)).groups.map(
      (group): GroupExitClass => ({
        sizes: [group.size],
        groups: group.rooms.map((room) => room - 1),
        direct: group.direct,
        chancePlaces: group.chancePlaces,
        minSpots: group.minSpots,
        maxSpots: group.maxSpots,
      }),
    );
    return { mode, amount, classes };
  }
  if (mode === 'even-split') {
    const direct = groupSizes.length ? Math.floor(amount / groupSizes.length) : 0;
    const extra = groupSizes.length ? amount % groupSizes.length : 0;
    const chancePlaces = extra > 0 ? [{ place: direct + 1, minSpots: extra, maxSpots: extra }] : [];
    const cls: GroupExitClass = {
      sizes: distinctSizes(groupSizes),
      groups: allGroups(groupSizes),
      direct,
      chancePlaces,
      minSpots: extra,
      maxSpots: extra,
    };
    return { mode, amount, classes: [cls] };
  }
  const cls: GroupExitClass = {
    sizes: distinctSizes(groupSizes),
    groups: allGroups(groupSizes),
    direct: amount,
    chancePlaces: [],
    minSpots: 0,
    maxSpots: 0,
  };
  return { mode, amount, classes: [cls] };
}

/** The exit shape of a tournament's groups, from its settings. */
export function groupExitShapeOf(state: Pick<TournamentState, 'groups' | 'cfg'>): GroupExitShape {
  const mode = groupExitMode(state.cfg);
  const amount = mode === 'per-group' ? (state.cfg.qualifiersPerGroup ?? 0) : (state.cfg.qualAdv ?? 0);
  return groupExitShape(
    state.groups.map((group) => group.members.length),
    mode,
    amount,
  );
}

/**
 * Places 1…n of each group (by its position in `state.groups`) that always go through. A group the shape leaves out
 * (the fair cut ignores a group of one unit, left by removals) still sends its winner; `groupExitShape` takes that spot
 * off the total.
 */
export function groupDirectCounts(shape: GroupExitShape, groupCount: number): number[] {
  const direct = Array.from({ length: groupCount }, () => 1);
  for (const cls of shape.classes) for (const group of cls.groups) direct[group] = cls.direct;
  return direct;
}

/** Units that go through in all: the total of a total mode, groups times qualifiers per group otherwise. */
export function groupExitEntryCount(shape: GroupExitShape, groupCount: number): number {
  return shape.mode === 'per-group' ? groupCount * shape.amount : shape.amount;
}

interface Candidate {
  group: number;
  /** Place in its group's table, 1-based. */
  place: number;
  entry: TournamentStanding;
}

/** The units level at a chance spot, some of which the spot leaves out: the organiser decides. */
export interface GroupExitTie {
  /** Its tie-resolution key (`groupExitTieKey`). */
  key: string;
  /** Level units with the group each belongs to (position in `state.groups`). */
  players: Array<{ entry: TournamentStanding; group: number }>;
  /** How many of them go through. */
  spots: number;
}

export interface GroupExitSelection {
  /** The units that go through, for the bracket's seeding: places taken in tiers (each tier best first), then the chance spots. */
  advancing: string[];
  /** The units taken at chance places, in the order they were taken. */
  chance: string[];
  /** Per group (position in `state.groups`), the units that go through, in table order. */
  throughByGroup: string[][];
  /** Per group, how many rows of its table go through as things stand: its direct places and the chance spots taken so far. */
  cutByGroup: number[];
  /** The ties at the chance spots, best level first: one per level in a marked tournament (`comparesBySize`), else at most one merged tie. */
  ties: GroupExitTie[];
}

/** Best first: points per match, then relative score, then the organiser's order among level units. */
function orderCandidates(resolved: readonly string[]) {
  const rank = (name: string) => {
    const index = resolved.indexOf(name);
    return index < 0 ? resolved.length : index;
  };
  return (first: TournamentStanding, second: TournamentStanding) =>
    compareStandings(first, second) || rank(first.name) - rank(second.name);
}

/** The candidates at the lowest place among them, best first. */
function lowestPlaceFirst(
  open: readonly Candidate[],
  better: (first: TournamentStanding, second: TournamentStanding) => number,
): Candidate[] {
  const lowest = Math.min(...open.map((candidate) => candidate.place));
  return open
    .filter((candidate) => candidate.place === lowest)
    .sort((first, second) => better(first.entry, second.entry));
}

/**
 * Who goes through, from each group's table (best first, units without a counted match last, the within-group cut-off
 * order applied). The direct places of every group first, in tiers. Then the chance spots, one at a time: every size
 * class offers its best next in line (its lowest place still open, then points per match, then relative score), the
 * spot goes to the best of those, and a class takes at most its most spots while the fewest of every class stay
 * reachable. A team's 3rd place is therefore never passed over for another group's 4th of the same size. Last, while
 * fewer units go through than the exit's entry count (a group left too short by removals cannot fill its places),
 * the spots it lost go one at a time to the best next in line of every group, whatever its size or class.
 *
 * The ties at the chance spots are the ones the standings make by themselves; the organiser's picks then order their
 * units, each tie's while they hold for it. Only level units are compared by the picks, so the picks of several ties
 * are applied at once.
 */
export function groupExitSelection(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'tieResolutions' | 'gamemodeConfig'>,
  tables: ReadonlyArray<readonly TournamentStanding[]>,
  shape: GroupExitShape = groupExitShapeOf(state),
): GroupExitSelection {
  const undecided = selectionInOrder(state, tables, shape, []);
  const { ties } = undecided;
  const ranked = ties.flatMap(
    (tie) => heldTieDecision(state, tie.key, { players: tie.players.map((player) => player.entry) }).ranked,
  );
  return ranked.length === 0 ? undecided : { ...selectionInOrder(state, tables, shape, ranked), ties };
}

/** The selection with level units taken in the order of `picked`, those not in it last. */
function selectionInOrder(
  state: Pick<TournamentState, 'groups' | 'cfg' | 'gamemodeConfig'>,
  tables: ReadonlyArray<readonly TournamentStanding[]>,
  shape: GroupExitShape,
  picked: readonly string[],
): GroupExitSelection {
  const direct = groupDirectCounts(shape, state.groups.length);
  const advancing: string[] = [];
  for (let tier = 0; tier < Math.max(0, ...direct); tier += 1) {
    const finishers = tables
      .flatMap((table, group) => (tier < direct[group] && table[tier] ? [table[tier]] : []))
      .sort(compareStandings);
    advancing.push(...finishers.map((finisher) => finisher.name));
  }

  const better = orderCandidates(picked);
  const nextPlace = direct.map((count) => count + 1);
  const taken = shape.classes.map(() => 0);
  const picks: Candidate[] = [];
  const steps: Array<{ picked: Candidate; rivals: Candidate[] }> = [];
  /** A class's next in line: its groups' units at the lowest place still open, best first. */
  const classOffer = (index: number): Candidate[] => {
    const cls = shape.classes[index];
    const last = cls.chancePlaces[cls.chancePlaces.length - 1]?.place ?? 0;
    const open = cls.groups.flatMap((group) => {
      const place = nextPlace[group];
      const entry = place <= last ? tables[group]?.[place - 1] : undefined;
      return entry ? [{ group, place, entry }] : [];
    });
    return lowestPlaceFirst(open, better);
  };
  const spots = shape.mode === 'per-group' ? 0 : shape.amount - direct.reduce((sum, count) => sum + count, 0);
  for (let left = spots; left > 0; left -= 1) {
    const owed = shape.classes.reduce((sum, cls, index) => sum + Math.max(0, cls.minSpots - taken[index]), 0);
    const offers = shape.classes.flatMap((cls, index) => {
      if (taken[index] >= cls.maxSpots) return [];
      if (owed >= left && taken[index] >= cls.minSpots) return [];
      const offer = classOffer(index);
      return offer.length > 0 ? [{ index, offer, best: offer[0] }] : [];
    });
    if (offers.length === 0) break;
    const winner = offers.reduce((leading, offer) =>
      better(offer.best.entry, leading.best.entry) < 0 ? offer : leading,
    );
    picks.push(winner.best);
    taken[winner.index] += 1;
    nextPlace[winner.best.group] += 1;
    steps.push({ picked: winner.best, rivals: offers.flatMap((offer) => offer.offer) });
  }
  // A group too short to fill its places gives the spot to the best next in line of the other groups.
  const entryCount = groupExitEntryCount(shape, state.groups.length);
  while (advancing.length + picks.length < entryCount) {
    const offer = lowestPlaceFirst(
      tables.flatMap((table, group) => {
        const entry = table[nextPlace[group] - 1];
        return entry ? [{ group, place: nextPlace[group], entry }] : [];
      }),
      better,
    );
    if (offer.length === 0) break;
    picks.push(offer[0]);
    nextPlace[offer[0].group] += 1;
    steps.push({ picked: offer[0], rivals: offer });
  }
  advancing.push(...picks.map((pick) => pick.entry.name));

  return {
    advancing,
    chance: picks.map((pick) => pick.entry.name),
    throughByGroup: tables.map((table, group) => [
      ...table.slice(0, direct[group]).map((entry) => entry.name),
      ...picks.filter((pick) => pick.group === group).map((pick) => pick.entry.name),
    ]),
    cutByGroup: direct.map((count, group) => count + picks.filter((pick) => pick.group === group).length),
    ties: chanceTies(picks, steps, comparesBySize(state)),
  };
}

/**
 * A chance spot is a tie when, at any step, a unit offered for it was level with the unit it went to and ended up
 * unplaced (its size may be full by the next step, so it is never offered again): the level units of each step, with
 * the picks level with them. `perLevel` (a marked tournament) makes one tie per level, best first; else every such
 * tie of the selection is one merged cluster. `spots` is how many of a tie's units go through.
 */
function chanceTies(
  picks: readonly Candidate[],
  steps: ReadonlyArray<{ picked: Candidate; rivals: Candidate[] }>,
  perLevel: boolean,
): GroupExitTie[] {
  const placed = new Set(picks.map((pick) => pick.entry.name));
  const cluster = new Map<string, Candidate>();
  for (const { picked, rivals } of steps) {
    const unplaced = rivals.filter(
      (rival) => !placed.has(rival.entry.name) && sameStanding(rival.entry, picked.entry),
    );
    if (unplaced.length === 0) continue;
    const level = [...picks, ...unplaced].filter((candidate) => sameStanding(candidate.entry, picked.entry));
    for (const candidate of level) cluster.set(candidate.entry.name, candidate);
  }
  const players = [...cluster.values()];
  if (players.length === 0) return [];
  const levels = perLevel ? levelsOf(players) : [players];
  return levels.map((level, index) => ({
    key: groupExitTieKey(index),
    players: level.map((candidate) => ({ entry: candidate.entry, group: candidate.group })),
    spots: level.filter((candidate) => placed.has(candidate.entry.name)).length,
  }));
}

/** The candidates split into runs level with each other (`sameStanding`), best run first. */
function levelsOf(candidates: readonly Candidate[]): Candidate[][] {
  const levels: Candidate[][] = [];
  for (const candidate of [...candidates].sort((first, second) =>
    compareStandings(first.entry, second.entry),
  )) {
    const level = levels.find((run) => sameStanding(run[0].entry, candidate.entry));
    if (level) level.push(candidate);
    else levels.push([candidate]);
  }
  return levels;
}

/** The points per match (or points) the tied units are level on, for the tie cluster. */
export function groupExitTiePoints(tie: GroupExitTie): number {
  return rankingPoints(tie.players[0].entry) ?? 0;
}

/** The way out of a refusal that the groups cannot share a size, while Setup is open. */
export const GROUP_EXIT_ADVICE = 'choose Even split or Fair cut.';

/**
 * A refusal of the groups' exit as the running Admin tells it: the exit cannot be changed once the groups run, so the
 * advice to choose another one gives way to the plan in use staying.
 */
export function whileGroupsRun(message: string): string {
  const advice = `: ${GROUP_EXIT_ADVICE}`;
  return message.endsWith(advice) ? `${message.slice(0, -advice.length)}; the plan in use stays.` : message;
}

/** "3 groups (5, 4, 4)": the groups a roster is split into. */
function describeGroupSizes(groupSizes: readonly number[]): string {
  return `${groupSizes.length} group${groupSizes.length === 1 ? '' : 's'} (${groupSizes.join(', ')})`;
}

/**
 * Why the exit amount can't be shared between the groups of `unitCount` units split by `groupSize`, or null when it
 * can. Every group sends its winner, and everyone may go on (the groups then only decide who starts where). Per group,
 * `total` is the qualifiers per group: at least 1, and at most the smallest real group (the split can make groups
 * smaller than the Setup's size, and a smaller group can't send more than it has). Otherwise `total` is the number of
 * units advancing: at least one per group and at most the units there are; an even split and a fair cut then share it.
 */
export function groupExitRefusal(
  unitCount: number,
  groupSize: number,
  mode: GroupExitMode,
  total: number,
  unitPlural: string,
): string | null {
  return groupExitRefusalForSizes(groupSizesOf(unitCount, groupSize), mode, total, unitPlural);
}

/** `groupExitRefusal` for groups that already exist (a running tournament's real sizes, after any withdrawals). */
function groupExitRefusalForSizes(
  groupSizes: readonly number[],
  mode: GroupExitMode,
  total: number,
  unitPlural: string,
): string | null {
  const unitCount = groupSizes.reduce((sum, size) => sum + size, 0);
  const groups = describeGroupSizes(groupSizes);
  if (mode === 'per-group') return perGroupRefusal(groupSizes, groups, unitCount, total, unitPlural);
  if (total < groupSizes.length) {
    return `Advance to bracket (${total}) is below the number of groups: ${groups} each send their winner, so at least ${groupSizes.length} ${unitPlural} must go through.`;
  }
  if (total > unitCount) {
    return `Advance to bracket (${total}) is more than the ${unitCount} ${unitPlural} there are.`;
  }
  return null;
}

/** What a Groups line that sends `sentOn` units on makes of the group exit settings, or why the groups can't take it. */
export type GroupsLineExit = { refusal: string | null; qualAdv?: number; qualifiersPerGroup?: number };

/**
 * The group exit a Groups line implies: its highest routed rank is the total of an even split or a fair cut, and per
 * group it is the qualifiers per group times the groups (the groups must share it evenly).
 */
export function groupsLineExit(
  groupSizes: readonly number[],
  mode: GroupExitMode,
  sentOn: number,
  unitPlural: string,
): GroupsLineExit {
  const groupCount = groupSizes.length;
  if (mode !== 'per-group') {
    return { refusal: groupExitRefusalForSizes(groupSizes, mode, sentOn, unitPlural), qualAdv: sentOn };
  }
  if (sentOn % groupCount !== 0) {
    const lower = sentOn - (sentOn % groupCount);
    const routes = lower > 0 ? `${lower} or ${lower + groupCount}` : `${groupCount}`;
    return {
      refusal: `The Groups line sends ${sentOn} on, but ${groupCount} groups can't each send the same number -- route ${routes}, or choose Even split or Fair cut.`,
    };
  }
  const qualifiersPerGroup = sentOn / groupCount;
  return {
    refusal: groupExitRefusalForSizes(groupSizes, 'per-group', qualifiersPerGroup, unitPlural),
    qualifiersPerGroup,
  };
}

/** Qualifiers per group's refusal: below 1, or more than the smallest group has (the whole group may go on). */
function perGroupRefusal(
  groupSizes: readonly number[],
  groups: string,
  unitCount: number,
  qualifiers: number,
  unitPlural: string,
): string | null {
  if (qualifiers < 1) return `Qualifiers per group must be a positive number — got ${qualifiers}.`;
  const smallest = Math.min(...groupSizes);
  if (qualifiers <= smallest) return null;
  return `Qualifiers per group (${qualifiers}) is more than the ${smallest} ${unitPlural} of the smallest group: ${unitCount} ${unitPlural} make ${groups}. Use at most ${smallest}, or change the group size.`;
}

/** "group of 5", "groups of 4", "groups of 5 and 4": the groups at these positions, told by their sizes. */
function groupsBySize(groupSizes: readonly number[], groups: readonly number[]): string {
  const sizes = distinctSizes(groups.map((group) => groupSizes[group]));
  return `${groups.length === 1 ? 'group' : 'groups'} of ${joinWithAnd(sizes.map(String))}`;
}

/** A place across some groups: "Group winners", "Runners-up", "3rd places"; for only some of the groups "3rds, groups of 4". */
function tierLabel(groupSizes: readonly number[], groups: readonly number[], place: number): string {
  if (groups.length === groupSizes.length) {
    if (place === 1) return 'Group winners';
    return place === 2 ? 'Runners-up' : `${ordinal(place)} places`;
  }
  return `${ordinal(place)}${groups.length === 1 ? '' : 's'}, ${groupsBySize(groupSizes, groups)}`;
}

/** What may take a chance spot: one place of one size class ("3rds", "4th of the group of 5"). */
function chanceCandidate(
  groupSizes: readonly number[],
  groups: readonly number[],
  place: number,
  plural: boolean,
): string {
  const places = `${ordinal(place)}${plural ? 's' : ''}`;
  return groups.length === groupSizes.length
    ? places
    : `${places} of the ${groupsBySize(groupSizes, groups)}`;
}

/**
 * What each rank of the group exit order is, in plain words, for the Setup editor: one label per rank, rank 1 first.
 * The ranks are the tiers of places every group sends in turn (the winners, then the runners-up, ...) and then the
 * chance spots, which go to the best next in line: "Best 3rds", or "Best of: 4th of the group of 5, 3rds of the
 * groups of 4" where groups of different sizes compete. `total` is the number of ranks (the units that go through);
 * per group it must be a multiple of the number of groups.
 */
export function groupExitRankLabels(
  groupSizes: readonly number[],
  mode: GroupExitMode,
  total: number,
): string[] {
  const groupCount = groupSizes.length;
  if (groupCount === 0 || total < 1) return [];
  const shape = groupExitShape(
    groupSizes,
    mode,
    mode === 'per-group' ? Math.floor(total / groupCount) : total,
  );
  const direct = groupDirectCounts(shape, groupCount);
  const labels: string[] = [];
  for (let place = 1; place <= Math.max(...direct); place += 1) {
    const groups = allGroups(groupSizes).filter((group) => direct[group] >= place);
    const label = tierLabel(groupSizes, groups, place);
    labels.push(...groups.map(() => label));
  }
  const chanceCount = Math.max(0, total - labels.length);
  const chancePlaces = shape.classes.flatMap((cls) => cls.chancePlaces.map((chance) => ({ cls, chance })));
  const alone = chancePlaces.length === 1;
  const candidates = chancePlaces.map(({ cls, chance }) =>
    chanceCandidate(groupSizes, cls.groups, chance.place, alone ? chanceCount > 1 : cls.groups.length > 1),
  );
  const chance = alone ? `Best ${candidates[0]}` : `Best of: ${candidates.join(', ')}`;
  if (chancePlaces.length > 0) labels.push(...Array.from({ length: chanceCount }, () => chance));
  return labels.slice(0, total);
}
