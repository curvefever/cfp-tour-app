import { unitsAwaitingAnswer } from './absences';
import { getAllTies, isTieResolved } from './advancement';
import { type BestCandidate, bestPlaceChoice, standsAgainstCandidate } from './best-place';
import { decidedByFairCut, fairCutResultOf, standsAgainstUnit, type FairCutUnit } from './fair-cut';
import { isCurrentRound } from './round-columns';
import { isRoomScored } from './scoring';
import type { TournamentState } from './types';

/**
 * Who of a race's candidates is already certain, while the round is still being played (`docs/rules.md`, "Lucky
 * losers"). A race is a best of a place (`waterfallBest`) or the lucky-loser race of a round the fair cut decides
 * (`decidedByFairCut`). Pure, from the scores and the tie decisions every time; never stored. Once the round is sent on
 * the race is a record (`race-record.ts`) and this is empty.
 *
 * "Certain" means with everyone who is seated playing: an absence answered later in a room still playing, or a
 * corrected score, can change it.
 */

/** Through: a spot whatever the rooms still playing bring. Beaten: the spots are already taken by better ones. Undecided: neither yet. */
export type RaceOutlook = 'through' | 'beaten' | 'undecided';

/** A candidate with the room it comes from. */
interface Contender {
  name: string;
  room: number;
}

/** What one contest between candidates has: the spots it gives (the fewest and the most, a spare cut can move them), and the rooms that can still bring a candidate. */
interface Contest<T extends Contender> {
  candidates: T[];
  minSpots: number;
  maxSpots: number;
  /** Rooms of the contest that are not settled: each may still bring one better candidate. */
  waiting: number;
  standsAgainst: (candidate: T, other: T) => 'ahead' | 'behind' | 'level';
}

/** The state of the round's rooms: which are settled, and whether a tie card or room tie is open anywhere in the round. */
interface Settling {
  settled: (room: number) => boolean;
  tiePending: boolean;
}

/**
 * A room is settled when every score is in, no score of 0 waits for an answer and no tie inside it is pending: only then
 * do its places mean anything.
 */
function settlingOf(state: TournamentState, roundIndex: number): Settling {
  const pending = Object.entries(getAllTies(state, roundIndex)).filter(
    ([key, tie]) => !isTieResolved(key, tie, state),
  );
  const tiedRooms = new Set(pending.flatMap(([, tie]) => (typeof tie.rm === 'number' ? [tie.rm] : [])));
  return {
    settled: (room) =>
      isRoomScored(state, roundIndex, room) &&
      unitsAwaitingAnswer(state, roundIndex, room).size === 0 &&
      !tiedRooms.has(room),
    tiePending: pending.length > 0,
  };
}

/**
 * The outlook of each candidate of a contest. A candidate of a room not settled is undecided. For the others:
 * through when, even if every room not settled brings a better candidate, it keeps a spot (the candidates better or
 * exactly level, and the rooms to come, are fewer than the fewest spots); beaten when the settled candidates
 * strictly better than it already fill the most spots.
 */
function judge<T extends Contender>(contest: Contest<T>, { settled }: Settling): Map<string, RaceOutlook> {
  const outlook = new Map<string, RaceOutlook>();
  const sure = contest.candidates.filter((candidate) => settled(candidate.room));
  for (const candidate of contest.candidates) {
    if (!settled(candidate.room)) {
      outlook.set(candidate.name, 'undecided');
      continue;
    }
    const others = sure.filter((other) => other !== candidate);
    const stands = others.map((other) => contest.standsAgainst(other, candidate));
    const ahead = stands.filter((stand) => stand === 'ahead').length;
    const level = stands.filter((stand) => stand === 'level').length;
    if (ahead + level + contest.waiting < contest.minSpots) outlook.set(candidate.name, 'through');
    else if (ahead >= contest.maxSpots) outlook.set(candidate.name, 'beaten');
    else outlook.set(candidate.name, 'undecided');
  }
  return outlook;
}

/**
 * Every room of the contests is settled and no tie of the round is open: the result is final, so the ones the round
 * chooses are through and the rest beaten. (A tie card the organiser has settled is a decision, not a doubt.)
 */
function finalOutlook(names: readonly string[], chosen: ReadonlySet<string>): Map<string, RaceOutlook> {
  return new Map(names.map((name): [string, RaceOutlook] => [name, chosen.has(name) ? 'through' : 'beaten']));
}

function bestPlaceOutlook(
  state: TournamentState,
  roundIndex: number,
  settling: Settling,
): Map<string, RaceOutlook> {
  const round = state.rounds[roundIndex];
  const best = round.waterfallBest;
  const choice = bestPlaceChoice(state, roundIndex);
  if (!best || !choice) return new Map();
  // A room without a seat at the place brings no candidate.
  const rooms = round.rooms.flatMap((size, index) => (size >= best.place ? [index + 1] : []));
  const waiting = rooms.filter((room) => !settling.settled(room));
  if (waiting.length === 0 && !settling.tiePending) {
    return finalOutlook(
      choice.candidates.map(({ name }) => name),
      new Set(choice.chosen),
    );
  }
  return judge<BestCandidate>(
    {
      candidates: choice.candidates,
      minSpots: best.count,
      maxSpots: best.count,
      waiting: waiting.length,
      standsAgainst: (candidate, other) =>
        standsAgainstCandidate(Boolean(best.byPoolingPlace), candidate, other),
    },
    settling,
  );
}

function fairCutOutlook(
  state: TournamentState,
  roundIndex: number,
  settling: Settling,
): Map<string, RaceOutlook> {
  const result = fairCutResultOf(state, roundIndex);
  if (!result) return new Map();
  const outlook = new Map<string, RaceOutlook>();
  const allWaiting = result.groups.flatMap((group) => group.rooms).filter((room) => !settling.settled(room));
  if (allWaiting.length === 0 && !settling.tiePending) {
    const candidates = result.groups.flatMap((group) => group.candidates.map(({ name }) => name));
    return finalOutlook(candidates, new Set(result.luckyNames));
  }
  for (const group of result.groups) {
    // Only the rooms of the same size can bring a candidate to the same place.
    const waiting = group.rooms.filter((room) => !settling.settled(room)).length;
    for (const { place, minSpots, maxSpots } of group.chancePlaces) {
      const contest: Contest<FairCutUnit> = {
        candidates: group.candidates.filter((unit) => unit.place === place),
        minSpots,
        maxSpots,
        waiting,
        standsAgainst: standsAgainstUnit,
      };
      for (const [name, unitOutlook] of judge(contest, settling)) outlook.set(name, unitOutlook);
    }
  }
  return outlook;
}

/**
 * The outlook of every candidate of the round's race (by name), or empty for a round without a race and for a round
 * sent on. A unit that is through or beaten never changes back (until an absence is answered or a score corrected,
 * see above), and equals what Next Round then does.
 */
export function raceOutlook(state: TournamentState, roundIndex: number): Map<string, RaceOutlook> {
  const round = state.rounds[roundIndex];
  if (!round || !isCurrentRound(state, roundIndex) || !(state.assignments[roundIndex] ?? []).length) {
    return new Map();
  }
  if (round.waterfallBest) return bestPlaceOutlook(state, roundIndex, settlingOf(state, roundIndex));
  if (decidedByFairCut(state, roundIndex))
    return fairCutOutlook(state, roundIndex, settlingOf(state, roundIndex));
  return new Map();
}
