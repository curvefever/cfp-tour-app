import type { TournamentState } from '../../domain/tournament/types';
import { isValidPathSegment, NOTE_MAPS } from './tournament-write.shared';
import { FIREBASE_EMPTY_OBJECT_SENTINEL_KEY, marshalForFirebase } from './firebase-marshal';

type TournamentRecord = Record<string, unknown>;

// The server owns these: a patch never carries them, and a remote snapshot always wins them.
const SERVER_OWNED_KEYS = ['tournamentId', 'lifecycle', 'started', 'revision'] as const;

/** The state without the fields only the server writes; a patch is built from states stripped this way. */
export function withoutServerOwned(state: TournamentState): TournamentState {
  const copy = { ...state };
  for (const key of SERVER_OWNED_KEYS) delete copy[key as keyof TournamentState];
  if (copy.info) {
    const { screenshots: _screenshots, notePictures: _notePictures, ...info } = copy.info;
    copy.info = info as TournamentState['info'];
  }
  return copy;
}

/** The paths of a patch that hold values: the markers that keep a map from being dropped are left out. */
export function writtenPaths(patch: object): string[] {
  return Object.keys(patch).filter((path) => !path.endsWith(`/${FIREBASE_EMPTY_OBJECT_SENTINEL_KEY}`));
}

/** `stored` once a call has written `next` to it: what the server owns stays as stored. */
export function withWritten(stored: TournamentState, next: TournamentState): TournamentState {
  const written = withoutServerOwned(next);
  return { ...stored, ...written, info: written.info && { ...stored.info, ...written.info } };
}

/** The maps two admins can add to at once: filled from empty, they are written entry by entry, never as a whole. */
const SHARED_MAPS: ReadonlySet<string> = new Set([
  'scores',
  'finalScores',
  'absences',
  'tieResolutions',
  'confirmations',
  'backFromAbsence',
  'declaredAbsent',
  ...NOTE_MAPS,
]);

function isPlainObject(value: unknown): value is TournamentRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Deep equality for JSON values, ignoring object key order. */
function isSameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => isSameValue(item, b[index]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a).filter((key) => a[key] !== undefined);
    const otherKeys = Object.keys(b).filter((key) => b[key] !== undefined);
    return keys.length === otherKeys.length && keys.every((key) => isSameValue(a[key], b[key]));
  }
  return false;
}

function isNonEmptyObject(value: unknown): value is TournamentRecord {
  return isPlainObject(value) && Object.keys(value).length > 0;
}

function isNonEmptyArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.length > 0;
}

/** Whether a map holds nothing: it is missing, or has no entry. */
function isEmptyMap(value: unknown): boolean {
  return value === undefined || value === null || (isPlainObject(value) && !Object.keys(value).length);
}

function childKeys(previous: TournamentRecord, next: TournamentRecord): string[] {
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])];
}

/** Child paths of one key whose values differ; `null` when the key has to be written whole instead. */
function diffObjectChildren(
  key: string,
  previous: TournamentRecord,
  next: TournamentRecord,
): Record<string, unknown> | null {
  const keys = childKeys(previous, next);
  if (!keys.every(isValidPathSegment)) return null;
  const patch: Record<string, unknown> = {};
  for (const child of keys) {
    const path = `${key}/${child}`;
    if (SHARED_MAPS.has(path)) Object.assign(patch, diffKey(path, previous[child], next[child]));
    else if (!isSameValue(previous[child], next[child]))
      patch[path] = next[child] === undefined ? null : marshalForFirebase(next[child]);
  }
  return patch;
}

/**
 * The entries of a shared map that held nothing. The marker Firebase holds for an empty map is deleted with them,
 * since a map that still holds it is read as empty.
 */
function fillEmptyMap(key: string, next: TournamentRecord): Record<string, unknown> | null {
  const entries = diffObjectChildren(key, {}, next);
  return entries && { ...entries, [`${key}/${FIREBASE_EMPTY_OBJECT_SENTINEL_KEY}`]: null };
}

function diffArrayItems(key: string, previous: unknown[], next: unknown[]): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  next.forEach((item, index) => {
    if (index < previous.length && isSameValue(previous[index], item)) return;
    patch[`${key}/${index}`] = marshalForFirebase(item);
  });
  return patch;
}

function diffKey(key: string, previous: unknown, next: unknown): Record<string, unknown> {
  if (next === undefined) return previous === undefined ? {} : { [key]: null };
  if (previous !== undefined && isSameValue(previous, next)) return {};
  if (isNonEmptyObject(previous) && isNonEmptyObject(next)) {
    return diffObjectChildren(key, previous, next) ?? { [key]: marshalForFirebase(next) };
  }
  if (isNonEmptyArray(previous) && isNonEmptyArray(next) && next.length >= previous.length) {
    return diffArrayItems(key, previous, next);
  }
  if (SHARED_MAPS.has(key) && isEmptyMap(previous) && isNonEmptyObject(next)) {
    return fillEmptyMap(key, next) ?? { [key]: marshalForFirebase(next) };
  }
  // A new key, a type change or an empty side: Firebase keeps a marker object where a value is empty, and a
  // child written under one would leave the marker in place, so the whole key is written.
  return { [key]: marshalForFirebase(next) };
}

/**
 * The Firebase multi-path update that turns `previous` into `next`, two levels deep (`scores/<key>`,
 * `assignments/3`), three for the notes (`info/roundNotes/<round>`), with every value marshalled. `null` when
 * nothing changed. Never holds a path together with one of its children.
 */
export function buildTournamentPatch(previous: object, next: object): Record<string, unknown> | null {
  const before = previous as TournamentRecord;
  const after = next as TournamentRecord;
  const patch: Record<string, unknown> = {};
  for (const key of childKeys(before, after)) {
    Object.assign(patch, diffKey(key, before[key], after[key]));
  }
  return Object.keys(patch).length ? patch : null;
}

/**
 * `stored` (a value as Firebase holds it) after the multi-path update `patch`, without touching `stored`:
 * each path is set on a copy, `null` deletes, a missing parent is created.
 */
export function applyPatchToStored(stored: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const root = (isPlainObject(stored) ? JSON.parse(JSON.stringify(stored)) : {}) as TournamentRecord;
  for (const [path, value] of Object.entries(patch)) {
    const segments = path.split('/');
    const last = segments.pop()!;
    const parent = segments.reduce<TournamentRecord>((node, segment) => {
      node[segment] ??= {};
      return node[segment] as TournamentRecord;
    }, root);
    if (value === null) delete parent[last];
    else parent[last] = value;
  }
  return root;
}
