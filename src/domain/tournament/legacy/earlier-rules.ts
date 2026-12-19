/**
 * The two rules that tournaments stored before `cutVersion` 2 and `groupAverageVersion` 2 played, kept for a possible
 * return or a comparison. NOTHING IN THE APP IMPORTS THIS FILE: every tournament, stamped or not, is read by the
 * rules that were `cutVersion` 2 and `groupAverageVersion` 2. A new tournament carries the rules version instead of
 * the two stamps, and the rules version includes both rules.
 *
 * To wire the earlier rules back, the switches below go where they were read before:
 * - `earlierFairCutSwitch`: `usesFairCut` (`fair-cut.ts`, which then returns false without it), `bracket.ts` (the
 *   `fairCutSlots` branch of the feeder pools), `schedule-preview-rows.ts` (`fairCutNote`) and `bracket-legend.ts`
 *   (the lucky-loser paragraph: "Spare spots are awarded to players by score relative to their room's average.").
 *   The earlier cut has no code of its own: it is the equal-advancement path (every room advances the same number,
 *   the rest are lucky losers across rooms) that the rounds the fair cut does not cover still use.
 * - `earlierGroupAverageSwitch`: `computeGroupStandings` (`advancement.ts`, which then calls
 *   `earlierGroupStandings` when it is false), `standings-display.ts` (the round marks' group seats),
 *   `RoomCard.tsx` (the lone unit's note and the voiding units), `RoundBody.tsx` (the swapped names) and
 *   `standings-text.ts` (the explanation and the column heads of a group table).
 */
import {
  isHeldBackLiveRoom,
  materializeStandings,
  SOLO_WIN,
  walkoverNames,
  type StandingAccumulator,
  type StandingsOptions,
} from '../advancement';
import { isWalkoverRoom, roomOutcomes, walkoverOutcome, type RoundOutcome } from '../room-results';
import { hasRulesVersion } from '../rule-versions';
import type { TournamentState, TournamentStanding } from '../types';

/** A state as far as a switch needs it. */
type WithConfig = Pick<TournamentState, 'gamemodeConfig'>;

/** `cutVersion` 2: an elimination round cuts by the fair cut (`fair-cut.ts`). Earlier: every room advances the same number and the rest are lucky losers across rooms. */
export function earlierFairCutSwitch(state: Partial<WithConfig>): boolean {
  return hasRulesVersion(state) || state.gamemodeConfig?.cutVersion === 2;
}

/** `groupAverageVersion` 2: a group stage ranks by points per match played. Earlier: total points, a bye and a lone unit's walkover counted as wins. */
export function earlierGroupAverageSwitch(state: WithConfig): boolean {
  return hasRulesVersion(state) || state.gamemodeConfig.groupAverageVersion === 2;
}

/** The results of a room played as usual: none for a walkover room or a live room not fully scored yet. */
function playedRoomOutcomes(
  state: TournamentState,
  roundIndex: number,
  room: number,
  options: StandingsOptions | undefined,
): Array<RoundOutcome & { name: string }> {
  if (isWalkoverRoom(state, roundIndex, room) || isHeldBackLiveRoom(state, roundIndex, room, options))
    return [];
  return roomOutcomes(state, roundIndex, room);
}

/**
 * The group tables of a tournament with no `groupAverageVersion`: total points, with a bye and a lone unit's walkover
 * counted as wins (`computeGroupStandings` before the per-match rule became the only one).
 */
export function earlierGroupStandings(
  state: TournamentState,
  options?: StandingsOptions,
): Record<string, TournamentStanding[]> {
  const byGroup = new Map<string, Map<string, StandingAccumulator>>();
  const groupOf = new Map<string, string>();
  for (const group of state.groups) {
    byGroup.set(group.label, new Map(group.members.map((name) => [name, { name, rounds: [] }])));
    for (const name of group.members) groupOf.set(name, group.label);
  }

  for (const [roundIndex, round] of state.rounds.entries()) {
    if (!round.isGroupStage) continue;
    for (let room = 1; room <= round.rooms.length; room += 1) {
      const groupLabel = round.roomGroups?.[room - 1];
      if (!groupLabel) continue;
      for (const { name, ...outcome } of playedRoomOutcomes(state, roundIndex, room, options)) {
        byGroup.get(groupLabel)?.get(name)?.rounds.push(outcome);
      }
    }
    const { byes, lone } = walkoverNames(state, roundIndex, round);
    for (const name of [...byes, ...lone]) {
      byGroup
        .get(groupOf.get(name) ?? '')
        ?.get(name)
        ?.rounds.push(walkoverOutcome(state, roundIndex, SOLO_WIN));
    }
  }

  return Object.fromEntries(
    [...byGroup].map(([label, entries]) => [label, materializeStandings([...entries.values()])]),
  );
}
