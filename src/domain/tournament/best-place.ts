import { ordinal } from '../../lib/ordinal';
import { unitsAwaitingAnswer } from './absences';
import { poolingPlaces } from './pooling-place';
// Room-result helpers only: the present units of a room, a unit's share of its room's average, and the equality of
// two shares.
import { relativeRoomShare, scoreRoom } from './room-results';
import { sameRoomShare } from './standing-compare';
import {
  comparableRoomTotal,
  heldTieDecision,
  isRoomScored,
  orderRoomWithPlaces,
  withPicksFirst,
} from './scoring';
import type { TournamentRound, TournamentState } from './types';

/**
 * "The best n of the k-th places go to round X" (`TournamentRound.waterfallBest`): who goes. It is worked out from the
 * scores and the tie decision every time and never stored, so routing, replay, Previous, the expected draw and the
 * Bracket all read the same answer. The rest of that place follow their rooms' own lines. A line "BY POOLING PLACE"
 * ranks its candidates by their place at the pooling exit (`pooling-place.ts`) instead of their score, and has no
 * tie card: two candidates never share a pooling place.
 */

/** One unit at the best place of a room, with its score relative to the room's average. */
export interface BestCandidate {
  name: string;
  room: number;
  share: number;
  /** False for a room whose points are all zero (or not scored yet): its candidate ranks after every scored one. */
  hasPoints: boolean;
  /** Its place at the pooling exit, from 1; set only on a line ranked "BY POOLING PLACE" (absent for a unit the exit did not rank). */
  poolingPlace?: number;
}

/** Candidates nothing separates (the same share, or no points in either room) straddling the cut: the organiser picks `spots` of them. */
export interface BestPlaceTie {
  kind: 'best-place';
  key: string;
  /** The round whose best place this is. */
  roundIndex: number;
  players: BestCandidate[];
  rm: null;
  place: number;
  /** How many of the tied units still get through. */
  spots: number;
  /** The round they would go to. */
  destination: number;
}

export interface BestPlaceChoice {
  /** Best first, after the tie decision. */
  candidates: BestCandidate[];
  chosen: string[];
  rest: string[];
  /** The card the organiser must settle, or null (none, or a room still being scored). */
  tie: BestPlaceTie | null;
}

/**
 * What a line ranked by pooling place does, in words: "the 4 best-placed losers go on (by pooling place)" when it
 * picks the 2nd places of rooms of two, "the 2 best-placed 3rd places go on (by pooling place)" otherwise.
 */
export function poolingPlaceBestText(best: { count: number; place: number }, roomsOfTwo: boolean): string {
  const one = best.count === 1;
  const what =
    roomsOfTwo && best.place === 2
      ? one
        ? 'loser'
        : 'losers'
      : `${ordinal(best.place)} place${one ? '' : 's'}`;
  const who = one ? `the best-placed ${what} goes` : `the ${best.count} best-placed ${what} go`;
  return `${who} on (by pooling place)`;
}

/** The key the organiser's decision on a round's best-place tie is stored under. */
export function bestPlaceTieKey(roundIndex: number): string {
  return `r${roundIndex}-best`;
}

function candidatesAt(state: TournamentState, roundIndex: number, round: TournamentRound, place: number) {
  const placeOf = round.waterfallBest?.byPoolingPlace ? poolingPlaces(state) : null;
  const candidates: BestCandidate[] = [];
  for (let room = 1; room <= round.rooms.length; room += 1) {
    const present = scoreRoom(state, roundIndex, room, 0);
    const hasPoints = comparableRoomTotal(present) > 0;
    for (const { entry, place: held } of orderRoomWithPlaces(present, roundIndex, room, state)) {
      if (held !== place) continue;
      const poolingPlace = placeOf?.(entry.name);
      candidates.push({
        name: entry.name,
        room,
        share: relativeRoomShare(entry, present),
        hasPoints,
        ...(poolingPlace === undefined ? {} : { poolingPlace }),
      });
    }
  }
  return candidates;
}

/** Best first: rooms with points before rooms without, then the higher share; the same share goes by room order. */
function compareCandidates(first: BestCandidate, second: BestCandidate): number {
  if (first.hasPoints !== second.hasPoints) return first.hasPoints ? -1 : 1;
  if (first.hasPoints && !sameRoomShare(first.share, second.share)) return second.share - first.share;
  return first.room - second.room || first.name.localeCompare(second.name);
}

/** Best first by pooling place: rooms with points before rooms without, then the better place; a unit with no place last. */
function compareByPoolingPlace(first: BestCandidate, second: BestCandidate): number {
  if (first.hasPoints !== second.hasPoints) return first.hasPoints ? -1 : 1;
  const place = (candidate: BestCandidate) => candidate.poolingPlace ?? Number.POSITIVE_INFINITY;
  return place(first) - place(second) || first.room - second.room || first.name.localeCompare(second.name);
}

/** Two candidates nothing separates: both with points and the same share, or both from rooms with no points. */
function levelCandidates(first: BestCandidate, second: BestCandidate): boolean {
  if (first.hasPoints !== second.hasPoints) return false;
  return !first.hasPoints || sameRoomShare(first.share, second.share);
}

/** Where, in `ordered`, the run of level candidates (`levelCandidates`) that the cut after `count` units falls inside begins and ends. */
function straddlingRun(ordered: BestCandidate[], count: number): { start: number; end: number } | null {
  const first = ordered[count - 1];
  const next = ordered[count];
  if (!first || !next || !levelCandidates(first, next)) return null;
  let start = count - 1;
  while (start > 0 && levelCandidates(ordered[start - 1], first)) start -= 1;
  let end = count;
  while (end + 1 < ordered.length && levelCandidates(ordered[end + 1], first)) end += 1;
  return { start, end: end + 1 };
}

/** How a candidate stands against another on a line: ahead, behind, or level (nothing separates them, so the organiser may have to pick). */
export function standsAgainstCandidate(
  byPoolingPlace: boolean,
  candidate: BestCandidate,
  other: BestCandidate,
): 'ahead' | 'behind' | 'level' {
  if (!byPoolingPlace && levelCandidates(candidate, other)) return 'level';
  const order = byPoolingPlace ? compareByPoolingPlace : compareCandidates;
  return order(candidate, other) < 0 ? 'ahead' : 'behind';
}

/** Whether every room that has a place-th seat is fully scored and has no absence question open. */
function roomsAreComplete(state: TournamentState, roundIndex: number, round: TournamentRound, place: number) {
  return round.rooms.every(
    (size, index) =>
      size < place ||
      (isRoomScored(state, roundIndex, index + 1) &&
        unitsAwaitingAnswer(state, roundIndex, index + 1).size === 0),
  );
}

/**
 * Who a round's BEST line sends on, or null for a round without one. `round` is the round whose line is read
 * (a caller replaying an edited graph passes its edited round). Absentees are never candidates; a room without a
 * seat at the place offers none, and fewer candidates than the line asks for all go.
 */
export function bestPlaceChoice(
  state: TournamentState,
  roundIndex: number,
  round: TournamentRound | undefined = state.rounds[roundIndex],
): BestPlaceChoice | null {
  const best = round?.waterfallBest;
  if (!round || !best) return null;
  const sorted = candidatesAt(state, roundIndex, round, best.place).sort(
    best.byPoolingPlace ? compareByPoolingPlace : compareCandidates,
  );
  const key = bestPlaceTieKey(roundIndex);
  const run = best.byPoolingPlace ? null : straddlingRun(sorted, best.count);
  const tied = run ? sorted.slice(run.start, run.end) : [];
  const ordered = run
    ? [
        ...sorted.slice(0, run.start),
        ...withPicksFirst(tied, heldTieDecision(state, key, { players: tied }).ranked),
        ...sorted.slice(run.end),
      ]
    : sorted;
  const tie =
    run && roomsAreComplete(state, roundIndex, round, best.place)
      ? {
          kind: 'best-place' as const,
          key,
          roundIndex,
          players: tied,
          rm: null,
          place: best.place,
          spots: best.count - run.start,
          destination: best.destination,
        }
      : null;
  return {
    candidates: ordered,
    chosen: ordered.slice(0, best.count).map(({ name }) => name),
    rest: ordered.slice(best.count).map(({ name }) => name),
    tie,
  };
}

/** The best-place tie of a round that the organiser has to settle, or null. */
export function bestPlaceTie(state: TournamentState, roundIndex: number): BestPlaceTie | null {
  return bestPlaceChoice(state, roundIndex)?.tie ?? null;
}
