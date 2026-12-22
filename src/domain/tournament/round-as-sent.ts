import { withoutPointsByHandAfterExit, withoutRoundPointsByHand } from './hand-points';
import { roundKeyPrefix } from './scoring';
import type { RoundAsSent, TournamentState } from './types';

/**
 * The values of a past round as they were when it was sent on, kept once a room of it is corrected
 * (`past-room-corrections.ts`). The replays route such a round from `asSent(state)`; everything else reads `state`.
 * A leaf module: the replays and the advance import it, so it imports nothing of theirs.
 */

type AsSentParts = Pick<TournamentState, 'roundsAsSent'>;

/** The key a round's snapshot is stored under. Never a bare number: the database would turn number keys into an array. */
export function roundAsSentKey(roundIndex: number): string {
  return `r${roundIndex}`;
}

/** Whether the round has a snapshot. */
export function hasRoundAsSent(state: AsSentParts, roundIndex: number): boolean {
  return state.roundsAsSent?.[roundAsSentKey(roundIndex)] !== undefined;
}

/** The snapshot of the round's current scores, absence answers and tie decisions. */
export function snapshotRound(state: TournamentState, roundIndex: number, at: number): RoundAsSent {
  const prefix = roundKeyPrefix(roundIndex);
  const own = <Value>(record: Record<string, Value>) =>
    Object.entries(record).filter(([key]) => key.startsWith(prefix));
  return {
    at,
    scores: Object.fromEntries(
      own(state.scores).flatMap(([key, value]) => (value === null ? [] : [[key, value] as const])),
    ),
    absences: Object.fromEntries(own(state.absences)),
    tieResolutions: Object.fromEntries(own(state.tieResolutions)),
  };
}

/** `record` with every key of the round replaced by the snapshot's (a key the snapshot lacks is gone). */
function replacingRound<Value>(
  record: Record<string, Value>,
  roundIndex: number,
  kept: Record<string, Value>,
): Record<string, Value> {
  const prefix = roundKeyPrefix(roundIndex);
  return {
    ...Object.fromEntries(Object.entries(record).filter(([key]) => !key.startsWith(prefix))),
    ...kept,
  };
}

/**
 * The state with each snapshotted round's scores, absence answers and tie decisions in place of the current ones.
 * What a replay routes a past round from: it reads the units' destinations from this state and builds its result from
 * the real one, so the corrected scores are never written back. The same object when no round has a snapshot.
 */
export function asSent(state: TournamentState): TournamentState {
  const kept = Object.entries(state.roundsAsSent ?? {});
  if (kept.length === 0) return state;
  let { scores, absences, tieResolutions } = state;
  for (const [key, sent] of kept) {
    const roundIndex = Number(key.slice(1));
    scores = replacingRound(scores, roundIndex, sent.scores ?? {});
    absences = replacingRound(absences, roundIndex, sent.absences ?? {});
    tieResolutions = replacingRound(tieResolutions, roundIndex, sent.tieResolutions ?? {});
  }
  return { ...state, scores, absences, tieResolutions };
}

/** Puts a corrected value back to what it was: no `before` is no value. */
function putBack<Value>(record: Record<string, Value>, key: string, before: Value | undefined): void {
  if (before === undefined) delete record[key];
  else record[key] = before;
}

/**
 * The state with the pooling rounds' scores, answers and points by hand as the bracket was entered with them. A
 * pooling round keeps no snapshot: every correction made after the exit (`afterExit`) is taken back from what it
 * recorded, newest first, so the earliest `before` stands.
 */
export function asAtPoolingExit(state: TournamentState): TournamentState {
  const scores = { ...state.scores };
  const absences = { ...state.absences };
  const since = (state.scoreCorrections ?? []).filter((correction) => correction.afterExit);
  for (const correction of since.reverse()) {
    for (const { key, before } of correction.changes ?? []) putBack(scores, key, before);
    for (const { key, before } of correction.answers ?? []) putBack(absences, key, before);
  }
  return { ...state, scores, absences, pointsByHand: withoutPointsByHandAfterExit(state) };
}

/** The state without the snapshots of these rounds: they are sent on again from their current values. */
export function withoutRoundsAsSent(
  state: TournamentState,
  roundIndices: readonly number[],
): TournamentState {
  const kept = state.roundsAsSent;
  if (!kept) return state;
  const dropped = new Set(roundIndices.map(roundAsSentKey));
  if (!Object.keys(kept).some((key) => dropped.has(key))) return state;
  return {
    ...state,
    roundsAsSent: Object.fromEntries(Object.entries(kept).filter(([key]) => !dropped.has(key))),
  };
}

/** The state without the re-draw offer (any press clears it). The same object when there is none. */
export function withoutRedrawOffer(state: TournamentState): TournamentState {
  if (state.redrawOffer === undefined) return state;
  const { redrawOffer: _offer, ...rest } = state;
  return rest;
}

/** The state without what the round's draw left of its corrections: its snapshot, its records, its points by hand and a re-draw offer for it. */
export function withoutRoundCorrections(state: TournamentState, roundIndex: number): TournamentState {
  const next = withoutRoundPointsByHand(withoutRoundsAsSent(state, [roundIndex]), roundIndex);
  const records = next.scoreCorrections?.filter((record) => record.round !== roundIndex);
  const cleaned =
    records && records.length !== next.scoreCorrections?.length
      ? { ...next, scoreCorrections: records }
      : next;
  return cleaned.redrawOffer === roundIndex ? withoutRedrawOffer(cleaned) : cleaned;
}

/**
 * The state with the names in every snapshot's tie decisions rewritten: a rename (`rename`) or a removal (`strip`,
 * which drops the name). Wherever the current decisions are rewritten, the snapshots' are too.
 */
export function mappingRoundsAsSentNames(
  state: TournamentState,
  change: { rename: (name: string) => string } | { strip: string },
): TournamentState {
  const kept = state.roundsAsSent;
  if (!kept) return state;
  const mapValue = (value: string | string[]): string | string[] => {
    if ('rename' in change) return Array.isArray(value) ? value.map(change.rename) : change.rename(value);
    const filtered = (Array.isArray(value) ? value : [value]).filter((name) => name !== change.strip);
    return Array.isArray(value) ? filtered : (filtered[0] ?? '');
  };
  return {
    ...state,
    roundsAsSent: Object.fromEntries(
      Object.entries(kept).map(([key, sent]) => [
        key,
        {
          ...sent,
          tieResolutions: Object.fromEntries(
            Object.entries(sent.tieResolutions ?? {}).map(([tie, value]) => [tie, mapValue(value)]),
          ),
        },
      ]),
    ),
  };
}
