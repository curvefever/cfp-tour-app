import type { TournamentRevision } from '../../domain/tournament/types';

/**
 * What a patch changes, what it must have been built on for the server to store it, and what it marks as changed.
 * Shared by the browser and the server. Each stamp (`tournaments/{id}/revision`) holds the id of the last write that
 * set it.
 */

export type StampName = keyof TournamentRevision;
export type WriteKind = 'free' | 'notes' | 'scores' | 'draw';

export const STAMP_NAMES: readonly StampName[] = ['draw', 'scores', 'notes'];

const KIND_RULES: Record<WriteKind, { needs: readonly StampName[]; stamps: readonly StampName[] }> = {
  free: { needs: [], stamps: [] },
  notes: { needs: ['notes'], stamps: ['notes'] },
  scores: { needs: ['draw'], stamps: ['scores'] },
  draw: { needs: ['draw', 'scores'], stamps: ['draw', 'scores'] },
};

/** The maps of answers about a round: one entry is a `scores` change, the map written whole is a `draw` change. */
export const SCORE_MAPS: ReadonlySet<string> = new Set([
  'scores',
  'finalScores',
  'absences',
  'tieResolutions',
]);

function kindOf(path: string): WriteKind {
  const [key, child] = path.split('/');
  if (key === 'title' || key === 'info') return 'free';
  if (key === 'annotations') return 'notes';
  if (child === undefined) return 'draw';
  if (key === 'confirmations') return 'free';
  return SCORE_MAPS.has(key) ? 'scores' : 'draw';
}

export function kindsOf(patch: Record<string, unknown>): WriteKind[] {
  return [...new Set(Object.keys(patch).map(kindOf))];
}

function stampsOf(kinds: WriteKind[], rule: 'needs' | 'stamps'): StampName[] {
  return STAMP_NAMES.filter((stamp) => kinds.some((kind) => KIND_RULES[kind][rule].includes(stamp)));
}

/**
 * The stamps that must not have changed since a patch of these kinds was built. One sent after a failed send also
 * needs the scores unchanged, whatever its kinds: it may hold a value another admin has saved over meanwhile, and once
 * any patch is saved its sender forgets the failed one.
 */
export function neededStamps(kinds: WriteKind[], afterFailed = false): StampName[] {
  const needed = stampsOf(kinds, 'needs');
  return afterFailed ? [...needed, 'scores'] : needed;
}

/** The stamps a patch of these kinds sets. */
export const writtenStamps = (kinds: WriteKind[]): StampName[] => stampsOf(kinds, 'stamps');

/**
 * The stamps a saved write leaves known to whoever sent it: those it both needed unchanged and set. The server took it,
 * so nothing else had moved them. A stamp it set without needing it may hold another admin's write that only a snapshot
 * shows.
 */
export function knownStamps(kinds: WriteKind[]): StampName[] {
  const needed = neededStamps(kinds);
  return writtenStamps(kinds).filter((stamp) => needed.includes(stamp));
}

/** Whether one of the needed stamps changed; a missing, `null` and empty stamp are all "never set". */
export function isStale(needed: StampName[], builtOn: TournamentRevision, stored: TournamentRevision) {
  return needed.some((stamp) => (builtOn[stamp] || '') !== (stored[stamp] || ''));
}

export const WRITE_ID_PATTERN = /^[a-z0-9]{8}$/;

/** A new id for one write, short because every score's patch carries it. */
export function newWriteId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join('');
}
