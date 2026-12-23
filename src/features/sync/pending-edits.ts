import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import type { TournamentState } from '../../domain/tournament/types';
import { unmarshalFromFirebase } from './firebase-marshal';
import { buildTournamentPatch, withoutServerOwned } from './tournament-patch';
import { isStale, kindsOf, SCORE_MAPS, type WriteKind } from './write-kinds';

/** A change as the screens make it: the next state, worked out from the current one. */
export type Redo = (current: TournamentState) => TournamentState;

/** One change made here and not yet known to be stored. */
export interface PendingEdit {
  paths: string[];
  kinds: WriteKind[];
  previous: TournamentState;
  next: TournamentState;
  /** The change itself, when the screen gave a function: it can be run again on a newer state. */
  redo?: Redo;
}

export interface LateScore {
  key: string;
  value: number | null;
}

/** What could not be kept when a newer tournament arrived. */
export interface GivenUp {
  /** Scores of a round another admin has since closed. */
  lateScores: LateScore[];
  /** Something else changed here was dropped. */
  changeDropped: boolean;
}

export interface Rebased extends GivenUp {
  state: TournamentState;
}

const SCORE_PATH = 'scores/';
/** The round a score, absence or tie key belongs to (`r2-rm0-p1`, `r2-best`). */
const ROUND_KEY = /^r(\d+)-/;

/** The stored tournament as the app reads it (markers decoded); null when the value is no tournament. */
export function readStored(payload: unknown): TournamentState | null {
  const decoded = unmarshalFromFirebase(payload);
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
  return { ...(decoded as TournamentState) };
}

/** `current` with what is stored over it; the two score maps are exactly the stored ones, empty when missing. */
export function mergeRemote(current: TournamentState, stored: TournamentState): TournamentState {
  return { ...current, ...stored, scores: stored.scores ?? {}, finalScores: stored.finalScores ?? {} };
}

function valueAt(source: unknown, path: string): unknown {
  return path
    .split('/')
    .reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], source);
}

/** Whether `stored` already has, at every one of `paths`, what `state` has there. */
export function holds(stored: TournamentState, state: TournamentState, paths: readonly string[]): boolean {
  const there = withoutServerOwned(stored);
  const here = withoutServerOwned(state);
  return paths.every((path) => sameStoredValue(valueAt(there, path) ?? null, valueAt(here, path) ?? null));
}

/** `target` with the value at `path` taken from `source`, deleted when `source` has none; copies what it changes. */
function withValueAt(target: unknown, source: unknown, [key, ...rest]: string[]): unknown {
  const copy: unknown = Array.isArray(target) ? [...target] : { ...(target as object | undefined) };
  const record = copy as Record<string, unknown>;
  const value = (source as Record<string, unknown> | undefined)?.[key];
  if (rest.length) record[key] = withValueAt(record[key], value, rest);
  else if (value === undefined) delete record[key];
  else record[key] = value;
  return copy;
}

function layOver(state: TournamentState, edit: PendingEdit): TournamentState {
  return edit.paths.reduce<unknown>(
    (result, path) => withValueAt(result, edit.next, path.split('/')),
    state,
  ) as TournamentState;
}

/** A change run again; null when it cannot be worked out on this state. */
function runAgain(redo: Redo, state: TournamentState): TournamentState | null {
  try {
    return redo(state);
  } catch (error) {
    console.warn('Could not work a change out again', error);
    return null;
  }
}

function sameScores(first: TournamentState, second: TournamentState): boolean {
  return [...SCORE_MAPS].every((map) => {
    const key = map as keyof TournamentState;
    return sameStoredValue(first[key] ?? {}, second[key] ?? {});
  });
}

/** `state` with `edit` applied to it again; null when the edit has to be given up. */
function replay(state: TournamentState, edit: PendingEdit, drawMoved: boolean): TournamentState | null {
  if (!edit.kinds.includes('draw')) return edit.redo ? runAgain(edit.redo, state) : layOver(state, edit);
  if (drawMoved) return null;
  if (edit.redo) {
    const redone = runAgain(edit.redo, state);
    return redone === state ? null : redone;
  }
  // A finished state was worked out from the scores it holds: it is kept only while those are still the scores.
  return sameScores(edit.previous, state) ? layOver(state, edit) : null;
}

function isInPlay(state: TournamentState, round: number): boolean {
  return round < (state.rounds?.length ?? 0) && isCurrentRound(state, round);
}

/** The score, absence and tie paths of `edit` whose round was in play in `builtOn` and no longer is. */
function latePaths(edit: PendingEdit, builtOn: TournamentState, remote: TournamentState): string[] {
  if (!edit.kinds.includes('scores') || edit.kinds.includes('draw')) return [];
  return edit.paths.filter((path) => {
    const [map, key] = path.split('/');
    const round = SCORE_MAPS.has(map) ? ROUND_KEY.exec(key)?.[1] : undefined;
    return round !== undefined && isInPlay(builtOn, Number(round)) && !isInPlay(remote, Number(round));
  });
}

/** Adds a given-up edit to the report, unless what it wanted is what is stored anyway. */
function report(givenUp: GivenUp, edit: PendingEdit, stored: TournamentState, late: string[]): void {
  if (holds(stored, edit.next, edit.paths)) return;
  const scores = late.filter((path) => path.startsWith(SCORE_PATH) && !holds(stored, edit.next, [path]));
  if (!scores.length) givenUp.changeDropped = true;
  for (const path of scores) {
    const key = path.slice(SCORE_PATH.length);
    givenUp.lateScores.push({ key, value: edit.next.scores[key] ?? null });
  }
}

/** The changes made here and not yet known to be stored, in the order they were made. */
export class PendingEdits {
  private edits: PendingEdit[] = [];

  record(previous: TournamentState, next: TournamentState, redo?: Redo): void {
    // React may run one updater twice: the second run takes the place of the first.
    const last = this.edits.at(-1);
    if (last && last.previous === previous && last.redo === redo) this.edits.pop();
    const patch = buildTournamentPatch(withoutServerOwned(previous), withoutServerOwned(next));
    if (!patch) return;
    this.edits.push({ paths: Object.keys(patch), kinds: kindsOf(patch), previous, next, redo });
  }

  all(): PendingEdit[] {
    return [...this.edits];
  }

  drop(done: readonly PendingEdit[]): void {
    this.edits = this.edits.filter((edit) => !done.includes(edit));
  }

  clear(): void {
    this.edits = [];
  }

  /**
   * The state to show now that `stored` has arrived: it, with the pending changes applied to it again. `base` is what
   * was stored before (null before the first snapshot), `ownIds` the ids of the writes this tab sent.
   */
  rebase(
    current: TournamentState,
    stored: TournamentState,
    base: TournamentState | null,
    ownIds: ReadonlySet<string>,
  ): Rebased {
    const remote = this.startingState(current, stored);
    const givenUp: GivenUp = { lateScores: [], changeDropped: false };
    let state = remote;
    this.edits = this.edits.filter((edit) => {
      const builtOn = base ?? edit.previous;
      const late = latePaths(edit, builtOn, remote);
      const drawMoved =
        isStale(['draw'], builtOn.revision ?? {}, stored.revision ?? {}) &&
        !ownIds.has(stored.revision?.draw ?? '');
      const replayed = late.length ? null : replay(state, edit, drawMoved);
      if (replayed) state = replayed;
      else report(givenUp, edit, stored, late);
      return replayed !== null;
    });
    return { state, ...givenUp };
  }

  /**
   * What the pending changes are applied to again: `current` with `stored` over it. A top-level field a pending change
   * wrote and `stored` lacks first goes back to what it was before, so that a change given up leaves nothing behind.
   */
  private startingState(current: TournamentState, stored: TournamentState): TournamentState {
    const kept = { ...current } as unknown as Record<string, unknown>;
    // Newest first, so that a field two changes wrote ends as it was before the older one.
    for (const edit of this.all().reverse()) {
      for (const [key] of edit.paths.map((path) => path.split('/'))) {
        if (key in stored) continue;
        const before = (edit.previous as unknown as Record<string, unknown>)[key];
        if (before === undefined) delete kept[key];
        else kept[key] = before;
      }
    }
    return mergeRemote(kept as unknown as TournamentState, stored);
  }
}
