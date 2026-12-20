/**
 * An in-memory stand-in for `src/features/sync/firebase-admin.server.ts`: the same four functions on one JSON tree,
 * paths split on `/`. No rules, no listeners, no ordering. A test mocks the real module with this one and seeds the
 * tree with `resetFakeFirebase`.
 */

/** What the database's own clock (`{ '.sv': 'timestamp' }`, written by `serverNow()`) is stored as. */
export const FAKE_SERVER_NOW = 1_700_000_000_000;

type Tree = Record<string, unknown>;

let root: Tree = {};
let writes = 0;

const isContainer = (value: unknown): value is Tree => typeof value === 'object' && value !== null;
const segmentsOf = (path: string): string[] => path.split('/').filter(Boolean);
const copy = <T>(value: T): T => (value === undefined ? value : structuredClone(value));

function withServerTimestamps(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withServerTimestamps);
  if (!isContainer(value)) return value;
  if (value['.sv'] === 'timestamp') return FAKE_SERVER_NOW;
  return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, withServerTimestamps(child)]));
}

function valueAt(tree: unknown, path: string): unknown {
  let node = tree;
  for (const key of segmentsOf(path)) {
    if (!isContainer(node)) return null;
    node = node[key];
  }
  return node === undefined ? null : node;
}

/** Sets the value at `path`; `null` deletes it, and a parent left empty goes with it, as in Firebase. */
function setAt(tree: Tree, path: string, value: unknown): void {
  if (value === undefined) throw new Error(`Firebase cannot store undefined (at ${path}).`);
  const keys = segmentsOf(path);
  const last = keys.pop();
  if (last === undefined) throw new Error('The fake database has no write at its root.');
  const parents: Tree[] = [tree];
  for (const key of keys) {
    const parent = parents[parents.length - 1];
    if (!isContainer(parent[key])) parent[key] = {};
    parents.push(parent[key] as Tree);
  }
  const holder = parents[parents.length - 1];
  if (value === null) delete holder[last];
  else holder[last] = withServerTimestamps(copy(value));
  for (let depth = parents.length - 1; depth > 0; depth -= 1) {
    if (Object.keys(parents[depth]).length > 0) break;
    delete parents[depth - 1][keys[depth - 1]];
  }
}

function applyUpdates(updates: Record<string, unknown>): void {
  const next = copy(root);
  for (const [path, value] of Object.entries(updates)) setAt(next, path, value);
  root = next;
  writes += 1;
}

// Each function answers with a promise, as the real ones do; a failure inside rejects it.
export function updateFirebase(updates: Record<string, unknown>): Promise<void> {
  return new Promise((resolve) => {
    applyUpdates(updates);
    resolve();
  });
}

export function readFirebaseOnce(path: string): Promise<unknown> {
  return new Promise((resolve) => resolve(copy(valueAt(root, path))));
}

export function transactFirebase(path: string, update: (current: unknown) => unknown): Promise<boolean> {
  return new Promise((resolve) => {
    const next = update(copy(valueAt(root, path)));
    if (next === undefined) return resolve(false);
    applyUpdates({ [path]: next });
    resolve(true);
  });
}

/** Sets a boolean flag from "not true" to true in one transaction; `false` when it was already true. */
export function claimFirebaseFlag(path: string): Promise<boolean> {
  return transactFirebase(path, (current) => (current === true ? undefined : true));
}

/** Empties the database and fills it with `seed` (path → value); the write count starts again at 0. */
export function resetFakeFirebase(seed: Record<string, unknown> = {}): void {
  root = {};
  for (const [path, value] of Object.entries(seed)) setAt(root, path, value);
  writes = 0;
}

/** The value at `path` without the async, or `null`. */
export function fakeFirebaseValue(path: string): unknown {
  return copy(valueAt(root, path));
}

/** How many updates and committed transactions the code under test made since the last reset. */
export function fakeFirebaseWrites(): number {
  return writes;
}
