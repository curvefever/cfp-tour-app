import type { RoundOutcome } from './room-results';
import type { PointsByHand, TournamentState } from './types';

/**
 * Points by hand, the read side: the organiser's value for one unit's points in one pooling round. A leaf module the
 * standings import; the writers and their rules are in `points-by-hand.ts`.
 */

/** The key a round's values are stored under. Never a bare number: the database would turn number keys into an array. */
export function pointsByHandKey(roundIndex: number): string {
  return `r${roundIndex}`;
}

/** The round's values by unit name, in the order they were set. */
export function pointsByHandOfRound(
  state: TournamentState,
  roundIndex: number,
): Array<[string, PointsByHand]> {
  return Object.entries(state.pointsByHand?.[pointsByHandKey(roundIndex)] ?? {});
}

/** The value set for the unit in the round, if any. */
export function pointsByHandOf(
  state: TournamentState,
  roundIndex: number,
  name: string,
): PointsByHand | null {
  return state.pointsByHand?.[pointsByHandKey(roundIndex)]?.[name] ?? null;
}

/** A round with no result of its own for the unit (a void match, a room not scored yet): the value is all it gave. */
function handOnlyOutcome(roundIndex: number, { points, reason }: PointsByHand): RoundOutcome {
  return { roundIndex, score: null, rank: null, points, bye: false, share: null, byHand: { reason } };
}

/**
 * The round's values laid over the results a standings builder collected for it. `accumulatorOf` finds the unit's
 * accumulator from the name the value is stored under (the seat's holder in a group stage), or nothing for a unit
 * the table does not hold. The value replaces the points of the unit's result for the round (room share, score and
 * place stay as they were) or, with no result, is the round's result; either way the round counts as played.
 */
export function applyPointsByHand(
  state: TournamentState,
  roundIndex: number,
  accumulatorOf: (name: string) => { rounds: RoundOutcome[] } | undefined,
): void {
  for (const [name, hand] of pointsByHandOfRound(state, roundIndex)) {
    const accumulator = accumulatorOf(name);
    if (!accumulator) continue;
    const at = accumulator.rounds.findIndex((outcome) => outcome.roundIndex === roundIndex);
    if (at === -1) {
      accumulator.rounds.push(handOnlyOutcome(roundIndex, hand));
      continue;
    }
    const { absentBye: _absentBye, ...own } = accumulator.rounds[at];
    accumulator.rounds[at] = { ...own, points: hand.points, byHand: { reason: hand.reason } };
  }
}

/** Whether a pooling round was corrected, or a unit's points set by hand, after the bracket was entered: the bracket keeps the table as it stood. */
export function correctedAfterExit(state: TournamentState): boolean {
  return (
    Boolean(state.scoreCorrections?.some((correction) => correction.afterExit)) ||
    Object.values(state.pointsByHand ?? {}).some((round) =>
      Object.values(round).some((hand) => hand.afterExit),
    )
  );
}

/** The values set before the bracket was entered; what one of them was before a later change is not stored. */
export function withoutPointsByHandAfterExit(state: TournamentState): TournamentState['pointsByHand'] {
  return Object.fromEntries(
    Object.entries(state.pointsByHand ?? {}).map(([round, values]) => [
      round,
      Object.fromEntries(Object.entries(values).filter(([, hand]) => !hand.afterExit)),
    ]),
  );
}

/** The state with the round's values dropped: its draw is gone (a re-draw or a discard), so are the points set for its units. */
export function withoutRoundPointsByHand(state: TournamentState, roundIndex: number): TournamentState {
  const key = pointsByHandKey(roundIndex);
  if (!state.pointsByHand?.[key]) return state;
  const { [key]: _dropped, ...rest } = state.pointsByHand;
  return { ...state, pointsByHand: rest };
}

/** The values of every round with each unit name renamed: a rename of a unit. */
export function renamePointsByHand(
  state: TournamentState,
  rename: (name: string) => string,
): Pick<TournamentState, 'pointsByHand'> {
  if (!state.pointsByHand) return {};
  return {
    pointsByHand: Object.fromEntries(
      Object.entries(state.pointsByHand).map(([key, round]) => [
        key,
        Object.fromEntries(Object.entries(round).map(([name, hand]) => [rename(name), hand])),
      ]),
    ),
  };
}

/** A swap in the round in play: the value set for the seat's unit goes to the unit that takes the seat over. */
export function movePointsByHand(
  state: TournamentState,
  roundIndex: number,
  oldName: string,
  newName: string,
): TournamentState {
  const key = pointsByHandKey(roundIndex);
  const round = state.pointsByHand?.[key];
  if (!round?.[oldName]) return state;
  const { [oldName]: moved, ...rest } = round;
  return { ...state, pointsByHand: { ...state.pointsByHand, [key]: { ...rest, [newName]: moved } } };
}
