import { withoutRoundAbsences } from './absences';
import { recordedUnits, replayBracketPools, sameNames } from './bracket-replay';
import { roundHasAnyScore, roundKeyPrefix } from './scoring';
import { rewindRoomHistory } from './room-history';
import { withoutRoundCorrections } from './round-as-sent';
import { lastAssignedRound, roundColumn } from './round-columns';
import type { TournamentRound, TournamentState } from './types';

/**
 * What "Next Round" does when the round after `roundIndex` is already drawn
 * (the organiser pressed Previous): nothing drawn ahead, re-draw it from the
 * current results, or step forward to it unchanged.
 */
export type DrawnAheadStatus = 'none' | 'redraw' | 'locked';

/**
 * A later drawn round with scores can't be thrown away: it steps forward (see docs/rules.md, "Going back a
 * round"). A double elimination or waterfall round that has been advanced from (anything from `roundIndex`
 * up to the one before the last drawn round) already pushed its units into pendingBracketSeeds; a re-draw
 * rebuilds those pools by replaying the rounds before it, and only goes ahead when that replay explains the
 * pools as they are now (`replayExplainsPools`), else it steps forward too.
 */
export function drawnAheadStatus(state: TournamentState, roundIndex: number): DrawnAheadStatus {
  const next = roundColumn(state.rounds, roundIndex).end + 1;
  if (!state.assignments[next]?.length) return 'none';
  const lastDrawn = lastAssignedRound(state);
  for (let index = next; index <= lastDrawn; index += 1) {
    if (!state.assignments[index]?.length) continue;
    if (roundHasAnyScore(state, index, state.rounds[index])) return 'locked';
  }
  // The last drawn column hasn't been advanced from: only the rounds before its first one have.
  const lastAdvanced = roundColumn(state.rounds, lastDrawn).start;
  for (let index = roundIndex; index < lastAdvanced; index += 1) {
    if (state.rounds[index]?.bracket || state.rounds[index]?.isWaterfall) {
      return replayExplainsPools(state, roundIndex) ? 'redraw' : 'locked';
    }
  }
  return 'redraw';
}

/** The rounds drawn ahead that stay as they are (they have scores, `drawnAheadStatus` 'locked'): from the round after the one in play up to the one before `firstRoundLeft`. Empty when nothing is drawn ahead or the draw ahead will be redone. */
export function lockedDrawnAheadRounds(state: TournamentState): number[] {
  const first = firstRoundLeft(state);
  return Array.from(
    { length: Math.max(0, first - state.curRound - 1) },
    (_, offset) => state.curRound + 1 + offset,
  );
}

/** The first round a joiner can be given: the one after the round in play, or after a round drawn ahead that stays as it is (it has scores). */
export function firstRoundLeft(state: TournamentState): number {
  return drawnAheadStatus(state, state.curRound) === 'locked'
    ? lastAssignedRound(state) + 1
    : state.curRound + 1;
}

/**
 * True when advancing into `round` counted its bye in `poolingByeCounts`: the
 * generic no-elimination branch (selectPoolingBye) and Swiss (swissPair)
 * do; fixed draws and group stages never do (transitions.ts).
 */
function advanceCountedPoolingBye(round: TournamentRound): boolean {
  if (round.fixedRoomAssignments || round.isGroupStage) return false;
  return Boolean(round.isNoElim || round.isSwiss);
}

function undoPoolingByeCounts(counts: Record<string, number>, names: string[]): void {
  for (const name of names) {
    const remaining = (counts[name] ?? 0) - 1;
    if (remaining > 0) counts[name] = remaining;
    else delete counts[name];
  }
}

/**
 * True when the recorded results explain every bracket pool and lucky-loser list after `roundIndex`'s
 * column: for each later round, the units it holds now (its pool, its line-up and its byes, current names,
 * withdrawn units gone) minus every unit of the rounds about to be advanced from again (their line-ups and
 * byes) are exactly the units the replay of the rounds before the column sends it. Each unit is in one place
 * at a time, so the subtraction is exact. Anything else (a removal made while viewing an earlier round, a
 * hand-edited database) is an unknown state a re-draw must not build on.
 */
function replayExplainsPools(state: TournamentState, roundIndex: number): boolean {
  const { start, end: keep } = roundColumn(state.rounds, roundIndex);
  const lastAdvanced = roundColumn(state.rounds, lastAssignedRound(state)).start;
  const { current, lineUp } = recordedUnits(state);
  const redone = new Set(
    current(
      Array.from({ length: Math.max(lastAdvanced - start, 0) }, (_, offset) => start + offset).flatMap(
        (index) => [...lineUp(index), ...(state.byes[index] ?? [])],
      ),
    ),
  );
  const outsideRedone = (names: string[]) => current(names).filter((name) => !redone.has(name));
  const replay = replayBracketPools(state, start);
  const same = (actual: string[], replayed: string[] | undefined) => sameNames(actual, replayed ?? []);

  for (let index = keep + 1; index < state.rounds.length; index += 1) {
    // A drawn round lists its byes in its line-up too (room null): count each unit once.
    const seated = lineUp(index);
    const held = [
      ...(state.pendingBracketSeeds[index] ?? []).map((seed) => seed.name),
      ...seated,
      ...(state.byes[index] ?? []).filter((name) => !seated.includes(name)),
    ];
    const replayedPool = replay.pools.get(index)?.map((seed) => seed.name);
    if (!same(outsideRedone(held), replayedPool)) return false;
    if (!same(outsideRedone(state.luckyLosers[index] ?? []), replay.lucky.get(index))) return false;
  }
  return true;
}

/** What the draws of rounds leave besides their line-ups, which discarding a draw undoes. */
interface DrawBookkeeping {
  roomHistory: Record<string, number>;
  poolingByeCounts: Record<string, number>;
  byes: string[][];
  tieResolutions: Record<string, string | string[]>;
  absences: TournamentState['absences'];
}

function copyBookkeeping(state: TournamentState): DrawBookkeeping {
  return {
    roomHistory: state.roomHistory,
    poolingByeCounts: { ...state.poolingByeCounts },
    byes: state.byes.map((round) => [...round]),
    tieResolutions: { ...state.tieResolutions },
    absences: state.absences,
  };
}

/**
 * Undoes what the draw of round `index` left in `book` (mutated): its roomHistory entries, pooling-bye counts, byes,
 * tie resolutions and absence answers. `state.assignments` still holds the draw, which the rewind of the history reads.
 */
function discardRoundDraw(book: DrawBookkeeping, state: TournamentState, index: number): void {
  const round = state.rounds[index];
  // A fixed draw is folded into the history at generation and never re-recorded.
  if (!round.fixedRoomAssignments) {
    book.roomHistory = rewindRoomHistory(book.roomHistory, state.assignments, index);
  }
  if (advanceCountedPoolingBye(round)) undoPoolingByeCounts(book.poolingByeCounts, book.byes[index] ?? []);
  if (book.byes[index]) book.byes[index] = [];
  for (const key of Object.keys(book.tieResolutions)) {
    if (key.startsWith(roundKeyPrefix(index))) delete book.tieResolutions[key];
  }
  book.absences = withoutRoundAbsences(book.absences, index);
}

/**
 * Pure. Throws away the draws of exactly the rounds listed (highest first, so each rewind still sees the earlier
 * rounds it replays): line-ups and everything `discardRoundDraw` undoes. The pools are left to the caller.
 */
export function discardRoundDraws(state: TournamentState, roundIndices: readonly number[]): TournamentState {
  const book = copyBookkeeping(state);
  for (const index of [...roundIndices].sort((first, second) => second - first)) {
    if (state.assignments[index]?.length) discardRoundDraw(book, state, index);
  }
  const discarded: TournamentState = {
    ...state,
    ...book,
    assignments: state.assignments.map((round, index) => (roundIndices.includes(index) ? [] : round)),
  };
  // A round whose draw is gone has no corrections left to show or to route from.
  return roundIndices.reduce(
    (current, index) =>
      state.assignments[index]?.length ? withoutRoundCorrections(current, index) : current,
    discarded,
  );
}

/**
 * Pure. Throws away every draw after `roundIndex` so the next advance starts
 * from the same bookkeeping as a first advance: the discarded rounds'
 * roomHistory entries, pooling-bye counts, byes and tie resolutions are
 * undone, and the pending pools and lucky losers of every later round are
 * rebuilt by replaying the rounds before `roundIndex`'s column (the units
 * those rounds sent on are the only ones that can be waiting). Highest round
 * first, so each rewind still sees the earlier (also stale) rounds it
 * replays. Round shapes are left alone; the advance re-fits them. A Custom
 * bracket's presses go with its draws.
 */
export function discardDrawsAfter(state: TournamentState, roundIndex: number): TournamentState {
  const keep = roundColumn(state.rounds, roundIndex).end;
  const replay = replayBracketPools(state, roundColumn(state.rounds, roundIndex).start);
  const pendingBracketSeeds = Object.fromEntries([
    ...Object.entries(state.pendingBracketSeeds).filter(([index]) => Number(index) <= keep),
    ...[...replay.pools].filter(([index]) => index > keep),
  ]);
  const luckyLosers = state.luckyLosers.map((round, index) =>
    index > keep ? [...(replay.lucky.get(index) ?? [])] : [...round],
  );
  const drawn = state.assignments.flatMap((round, index) => (index > keep && round.length ? [index] : []));
  const discarded = discardRoundDraws(state, drawn);
  return {
    ...discarded,
    assignments: state.assignments.slice(0, keep + 1),
    luckyLosers,
    pendingBracketSeeds,
    waterfallSteps: [],
  };
}
