import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import type { TournamentState } from '../../domain/tournament/types';
import { unmarshalFromFirebase } from './firebase-marshal';
import {
  isFinished,
  isInPlay,
  lossOf,
  renamedFinalist,
  roundOfPath,
  seatOfPath,
  type Loss,
} from './score-seats';
import { buildTournamentPatch, withoutServerOwned, writtenPaths } from './tournament-patch';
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

export interface LostScore {
  key: string;
  value: number | null;
  /**
   * `round-closed`: another admin moved the tournament on. `seat-changed`: someone else now sits where it was typed.
   * `round-not-opened`: only a change that was not saved had opened its round.
   * `finished`: the tournament was finished. `box-closed`: its box went away before it was left, although its seat
   * could still take it. `set-back`: it was changed back after a send that failed, and the value sent is stored.
   * `replaced`: its send failed, and another admin saved a different one there since.
   */
  reason:
    | 'round-closed'
    | 'seat-changed'
    | 'round-not-opened'
    | 'finished'
    | 'box-closed'
    | 'set-back'
    | 'replaced';
  /** Who it was typed for: the unit as the draw names it, and the team member for a member's box. */
  unit: string | null;
  member?: string;
}

/** Why a typed score is lost: its seat cannot take it, or only its box went. */
type ScoreLoss = Loss | 'box-closed';

/** What could not be kept when a newer tournament arrived. */
export interface GivenUp {
  /** Scores that were not saved, named one by one. */
  lateScores: LostScore[];
  /** Something else changed here was dropped. */
  changeDropped: boolean;
}

export interface Rebased extends GivenUp {
  state: TournamentState;
}

/** The maps that hold what was typed for a seat or a finalist; `tieResolutions` holds decisions about them. */
const VALUE_MAPS: ReadonlySet<string> = new Set(['scores', 'finalScores', 'absences']);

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

/** A value as compared: an emptied Final box holds `''`, which is no score, like a missing entry. */
function comparedAt(state: TournamentState, path: string): unknown {
  const value = valueAt(state, path) ?? null;
  return value === '' && path.startsWith('finalScores/') ? null : value;
}

/** Whether `stored` already has, at every one of `paths`, what `state` has there. */
export function holds(stored: TournamentState, state: TournamentState, paths: readonly string[]): boolean {
  const there = withoutServerOwned(stored);
  const here = withoutServerOwned(state);
  return paths.every((path) => sameStoredValue(comparedAt(there, path), comparedAt(here, path)));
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

/** `state` with the value at each of `paths` taken from `from`. */
export function layOver(
  state: TournamentState,
  paths: readonly string[],
  from: TournamentState,
): TournamentState {
  return paths.reduce<unknown>(
    (result, path) => withValueAt(result, from, path.split('/')),
    state,
  ) as TournamentState;
}

/** The oldest change waiting at each path: what it started from is what its box held before all of them. */
export function oldestChanges(edits: readonly PendingEdit[]): Map<string, PendingEdit> {
  const oldest = new Map<string, PendingEdit>();
  for (const edit of edits) for (const path of edit.paths) if (!oldest.has(path)) oldest.set(path, edit);
  return oldest;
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

/** `replayed` without the paths given up, which the change no longer carries: it is laid over from now on. */
function keepWhatIsLeft(
  replayed: TournamentState,
  before: TournamentState,
  edit: PendingEdit,
  givenUp: readonly string[],
): TournamentState {
  edit.paths = edit.paths.filter((path) => !givenUp.includes(path));
  edit.redo = undefined;
  return givenUp.reduce<unknown>(
    (state, path) => withValueAt(state, before, path.split('/')),
    replayed,
  ) as TournamentState;
}

function sameScores(first: TournamentState, second: TournamentState): boolean {
  return [...SCORE_MAPS].every((map) => {
    const key = map as keyof TournamentState;
    return sameStoredValue(first[key] ?? {}, second[key] ?? {});
  });
}

/**
 * `state` with `edit` applied to it again; null when the edit has to be given up. With `asMade`, a change of values is
 * laid over as it was made instead of run again, so that it does nothing it did not do then.
 */
function replay(
  state: TournamentState,
  edit: PendingEdit,
  drawMoved: boolean,
  asMade: boolean,
): TournamentState | null {
  if (!edit.kinds.includes('draw'))
    return edit.redo && !asMade ? runAgain(edit.redo, state) : layOver(state, edit.paths, edit.next);
  if (drawMoved) return null;
  if (edit.redo) {
    const redone = runAgain(edit.redo, state);
    return redone === state ? null : redone;
  }
  // A finished state was worked out from the scores it holds: it is kept only while those are still the scores.
  return sameScores(edit.previous, state) ? layOver(state, edit.paths, edit.next) : null;
}

export const carriesScores = (edit: PendingEdit) =>
  edit.kinds.includes('scores') && !edit.kinds.includes('draw');

/** The paths a change is judged by: what a score change did to an answer or a tie decision goes with its score. */
export function judgedPaths(edit: PendingEdit): string[] {
  const scores = carriesScores(edit)
    ? edit.paths.filter((path) => /^(scores|finalScores)\//u.test(path))
    : [];
  return scores.length ? scores : edit.paths;
}

/** A waiting Final score follows its finalist to a new name. */
function followRenames(edit: PendingEdit, state: TournamentState): void {
  if (!carriesScores(edit)) return;
  for (const path of edit.paths) {
    const renamed = renamedFinalist(edit.previous, state, path);
    if (!renamed) continue;
    const { was, now } = renamed;
    edit.previous = renameIndividual(edit.previous, was, now);
    edit.next = renameIndividual(edit.next, was, now);
    edit.paths = edit.paths.map((other) => (other === path ? path.replace(`-${was}`, `-${now}`) : other));
    // Run again, the change would write under the old name.
    edit.redo = undefined;
  }
}

/**
 * The paths of `edit` that are set back. They are matched by the names they were sent under, and returned under those
 * a waiting Final score has once it has followed its finalist to a new one.
 */
function setBackPaths(
  edit: PendingEdit,
  state: TournamentState,
  isSetBack: (path: string) => boolean,
): string[] {
  const wasSetBack = edit.paths.map(isSetBack);
  followRenames(edit, state);
  return edit.paths.filter((_, index) => wasSetBack[index]);
}

/** The score, absence and tie paths of `edit` that can no longer be laid on `state`, and why. */
function lostPaths(edit: PendingEdit, state: TournamentState): Map<string, Loss> {
  const lost = new Map<string, Loss>();
  if (!carriesScores(edit)) return lost;
  for (const path of edit.paths) {
    const loss = lossOf(path, edit.previous, state);
    if (loss) lost.set(path, loss);
  }
  return lost;
}

/** Whether nothing that was typed is left to save: what else the change did goes with it. */
function isAllLost(edit: PendingEdit, lost: Map<string, Loss>): boolean {
  return lost.size > 0 && edit.paths.every((path) => lost.has(path) || !VALUE_MAPS.has(path.split('/')[0]));
}

function lostReason(path: string, loss: ScoreLoss, edit: PendingEdit, base: TournamentState | null) {
  if (loss === 'finished' || loss === 'box-closed') return loss;
  if (loss === 'seat') return 'seat-changed';
  const round = roundOfPath(edit.previous, path)!;
  return isInPlay(base ?? edit.previous, round) ? 'round-closed' : 'round-not-opened';
}

/**
 * The lost scores to name. One that is stored anyway is not, except one typed for another unit, which always is. A box
 * that merely closed names whoever sits there now; the others name whom it was typed for.
 */
function lostScores(
  edit: PendingEdit,
  lost: Map<string, ScoreLoss>,
  stored: TournamentState,
  base: TournamentState | null,
): LostScore[] {
  return [...lost].flatMap(([path, loss]) => {
    const [map, key] = path.split('/');
    if (map !== 'scores' && map !== 'finalScores') return [];
    if (loss !== 'seat' && holds(stored, edit.next, [path])) return [];
    const value = edit.next[map][key];
    const typedFor = seatOfPath(loss === 'box-closed' ? stored : edit.previous, path);
    return [
      {
        key,
        value: typeof value === 'number' ? value : null,
        reason: lostReason(path, loss, edit, base),
        unit: null,
        ...typedFor,
      },
    ];
  });
}

/** The paths of a change. A score map written whole is named entry by entry: others add entries to it too. */
function editedPaths(patch: object, previous: TournamentState, next: TournamentState): string[] {
  return writtenPaths(patch).flatMap((path) => {
    if (!SCORE_MAPS.has(path)) return [path];
    const before = (previous[path as keyof TournamentState] ?? {}) as Record<string, unknown>;
    const after = (next[path as keyof TournamentState] ?? {}) as Record<string, unknown>;
    return Object.keys({ ...before, ...after })
      .filter((key) => !sameStoredValue(before[key], after[key]))
      .map((key) => `${path}/${key}`);
  });
}

/** The newer tournament the pending changes are applied to, and what is known about it. */
interface Newer {
  stored: TournamentState;
  base: TournamentState | null;
  ownIds: ReadonlySet<string>;
  isSetBack: (path: string) => boolean;
  isReplaced: (path: string) => boolean;
}

/**
 * `state` with what can be kept of `edit` applied to it, and what cannot added to `givenUp`; null when nothing of the
 * edit is left. A change that is set back is applied like any other, since later ones may be built on it: its paths are
 * added to `setBack`, to get what is stored again once every change is applied, and nothing about them is told here.
 * A score change set back whole is applied as it was made: run again on a newer tournament, it could remove an answer
 * or a tie decision another admin saved there, which putting its own paths back would not undo.
 */
function applyEdit(
  state: TournamentState,
  edit: PendingEdit,
  { stored, base, ownIds, isSetBack, isReplaced }: Newer,
  setBack: Set<string>,
  givenUp: GivenUp,
): TournamentState | null {
  // A change of values another admin replaced is forgotten whole: nothing is worked out from it again.
  if (carriesScores(edit) && judgedPaths(edit).every(isReplaced)) return null;
  const drawMoved =
    isStale(['draw'], (base ?? edit.previous).revision ?? {}, stored.revision ?? {}) &&
    !ownIds.has(stored.revision?.draw ?? '');
  const mine = setBackPaths(edit, state, isSetBack);
  mine.forEach((path) => setBack.add(path));
  const wanted = edit.paths.filter((path) => !mine.includes(path));
  const lost = lostPaths(edit, state);
  // A finished tournament refuses every patch but the notes.
  const refused = isFinished(stored) && edit.kinds.some((kind) => kind !== 'notes');
  const asMade = carriesScores(edit) && mine.length === edit.paths.length;
  const replayed = refused || isAllLost(edit, lost) ? null : replay(state, edit, drawMoved, asMade);
  const lostWanted = new Map([...lost].filter(([path]) => wanted.includes(path)));
  const scores = lostScores(edit, lostWanted, stored, base);
  givenUp.lateScores.push(...scores);
  // A change that leaves no score to name is told as dropped, unless what it wanted is stored anyway.
  if (!replayed && !scores.length && !holds(stored, edit.next, wanted)) givenUp.changeDropped = true;
  return replayed && lost.size ? keepWhatIsLeft(replayed, state, edit, [...lost.keys()]) : replayed;
}

/**
 * `state` with what `start` holds at the set-back paths. A path neither of them holds is left alone: laying nothing
 * there would add the map around it.
 */
function putBack(state: TournamentState, start: TournamentState, setBack: ReadonlySet<string>) {
  const held = [...setBack].filter(
    (path) => valueAt(state, path) !== undefined || valueAt(start, path) !== undefined,
  );
  return layOver(state, held, start);
}

/** The change from `previous` to `next` as it waits to be saved; null when it changes nothing stored. */
function pendingEdit(previous: TournamentState, next: TournamentState, redo?: Redo): PendingEdit | null {
  const patch = buildTournamentPatch(withoutServerOwned(previous), withoutServerOwned(next));
  const paths = patch ? editedPaths(patch, previous, next) : [];
  if (!paths.length) return null;
  const kinds = kindsOf(Object.fromEntries(paths.map((path) => [path, true])));
  return { paths, kinds, previous, next, redo };
}

/**
 * The scores lost with a box that went while a typed score was still in it (`next` is `typedOn` with that score):
 * judged like a score waiting to be saved, and lost with the box itself when its seat in `latest` could still take
 * it. None that `latest` already holds. `storedBefore` is what was stored before `latest` arrived.
 */
export function lostBoxScores(
  typedOn: TournamentState,
  next: TournamentState,
  latest: TournamentState,
  storedBefore: TournamentState | null,
): LostScore[] {
  const edit = pendingEdit(typedOn, next);
  if (!edit) return [];
  followRenames(edit, latest);
  const lost = new Map<string, ScoreLoss>(
    edit.paths.map((path) => [path, lossOf(path, edit.previous, latest) ?? 'box-closed']),
  );
  return lostScores(edit, lost, latest, storedBefore);
}

/** The changes made here and not yet known to be stored, in the order they were made. */
export class PendingEdits {
  private edits: PendingEdit[] = [];

  record(previous: TournamentState, next: TournamentState, redo?: Redo): void {
    // React may run one updater twice: the second run takes the place of the first.
    const last = this.edits.at(-1);
    if (last && last.previous === previous && last.redo === redo) this.edits.pop();
    const edit = pendingEdit(previous, next, redo);
    if (edit) this.edits.push(edit);
  }

  all(): PendingEdit[] {
    return [...this.edits];
  }

  /**
   * Forgets changes that are stored. At a box their write did not send (`isSent`), nothing was stored by it: a change
   * left there started from what the oldest forgotten one did.
   */
  drop(done: readonly PendingEdit[], isSent: (path: string) => boolean): void {
    const oldest = oldestChanges(this.edits);
    this.edits = this.edits.filter((edit) => !done.includes(edit));
    for (const [path, first] of oldest) {
      if (done.includes(first) && !isSent(path)) this.startFrom(first.previous, (other) => other === path);
    }
  }

  /**
   * The boxes `isStored` matches are known to be stored as `state` has them: the changes still waiting there start from
   * that. A change `sent` with the value is left as it is.
   */
  startFrom(
    state: TournamentState,
    isStored: (path: string) => boolean,
    sent: readonly PendingEdit[] = [],
  ): void {
    for (const [path, oldest] of oldestChanges(this.edits)) {
      if (isStored(path) && !sent.includes(oldest)) oldest.previous = layOver(oldest.previous, [path], state);
    }
  }

  clear(): void {
    this.edits = [];
  }

  /**
   * The state to show now that `stored` has arrived: it, with the pending changes applied to it again. `base` is what
   * was stored before (null before the first snapshot), `ownIds` the ids of the writes this tab sent. What
   * `isSetBack` matches keeps the stored value, without a word.
   */
  rebase(
    current: TournamentState,
    stored: TournamentState,
    base: TournamentState | null,
    ownIds: ReadonlySet<string>,
    isSetBack: (path: string) => boolean = () => false,
    isReplaced: (path: string) => boolean = () => false,
  ): Rebased {
    const givenUp: GivenUp = { lateScores: [], changeDropped: false };
    const newer = { stored, base, ownIds, isSetBack, isReplaced };
    const setBack = new Set<string>();
    const start = this.startingState(current, stored);
    let state = start;
    this.edits = this.edits.filter((edit) => {
      const applied = applyEdit(state, edit, newer, setBack, givenUp);
      // Put back at once, so that a Next Round after it is worked out from what is stored.
      if (applied) state = putBack(applied, start, new Set(edit.paths.filter(isReplaced)));
      return applied !== null;
    });
    // Another admin's value stays there: what was typed over it has nothing left to go back to.
    this.startFrom(start, (path) => setBack.has(path));
    return { state: putBack(state, start, setBack), ...givenUp };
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
