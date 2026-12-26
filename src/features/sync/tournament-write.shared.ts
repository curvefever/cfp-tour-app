import { UNSTORABLE_NAME_CHARACTERS } from '../../domain/tournament/roster';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import type { TournamentRevision } from '../../domain/tournament/types';
import { parseDescriptionFields, type TournamentDescription } from '../tournaments/tournament-summary';
import { STAMP_NAMES, WRITE_ID_PATTERN } from './write-kinds';

export type TournamentPatchInput = {
  patch: Record<string, unknown>;
  /** The descriptive fields of the tournament's list entry that this patch changes, if any. */
  summary?: Partial<TournamentDescription>;
  tournamentId: string;
  /** The id of this write, which the stamps it sets will hold. */
  writeId: string;
  /** The stamps of the stored tournament this patch was built on. */
  builtOn: TournamentRevision;
  /** An earlier send of this tab failed: the patch is refused when any score changed since `builtOn`. */
  afterFailed?: boolean;
};

/** What a patch says about itself, besides what it changes. */
export type PatchStamp = Pick<TournamentPatchInput, 'writeId' | 'builtOn' | 'afterFailed'>;

/** `stale`: something this patch was built on changed meanwhile, and nothing of it was stored. */
export type PatchOutcome = { status: 'saved' | 'stale' };

export const TOURNAMENT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** Whether `segment` can be one step of a Firebase path. */
export function isValidPathSegment(segment: string): boolean {
  return segment.length > 0 && !UNSTORABLE_NAME_CHARACTERS.test(segment);
}

export function validateTournamentId(value: unknown): string {
  const tournamentId = typeof value === 'string' ? value.trim() : '';
  if (!TOURNAMENT_ID_PATTERN.test(tournamentId)) throw new Error('Invalid tournament ID.');
  return tournamentId;
}

// The id never changes; the status fields are written only by the lifecycle server functions, the stamps only by
// the server.
const PATCH_FORBIDDEN_TOP_LEVEL_KEYS = new Set(['tournamentId', 'lifecycle', 'started', 'revision']);

/** The maps of notes inside the info block, written one round at a time. */
export const NOTE_MAPS: readonly string[] = ['info/roundNotes', 'info/gameNotes'];

function isValidPatchPath(path: string): boolean {
  const segments = path.split('/');
  // Only one round of a note map is three steps deep.
  const isRoundNote = segments.length === 3 && NOTE_MAPS.includes(`${segments[0]}/${segments[1]}`);
  if (segments.length > 2 && !isRoundNote) return false;
  if (!segments.every(isValidPathSegment)) return false;
  return !PATCH_FORBIDDEN_TOP_LEVEL_KEYS.has(segments[0]);
}

/** The info lists only the server functions write: a patch that wrote one could drop another admin's upload. */
const SERVER_LISTED_INFO_KEYS = ['screenshots', 'notePictures'];

/** Whether a patch entry writes the screenshots or the settings pictures: as their own path, or inside the info block. */
function carriesServerListedInfo(path: string, value: unknown): boolean {
  if (SERVER_LISTED_INFO_KEYS.some((key) => path === `info/${key}`)) return true;
  return (
    path === 'info' &&
    typeof value === 'object' &&
    value !== null &&
    SERVER_LISTED_INFO_KEYS.some((key) => key in value)
  );
}

/** Checks every path of a patch (the value can be anything, `null` deleting). */
export function cleanPatchPaths(patch: unknown): Record<string, unknown> {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch))
    throw new Error('Invalid tournament patch.');
  const cleaned: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(patch)) {
    if (!isValidPatchPath(path) || carriesServerListedInfo(path, value)) {
      throw new Error(`Invalid tournament patch path: ${path}`);
    }
    cleaned[path] = value;
  }
  return cleaned;
}

export function validateWriteId(value: unknown): string {
  if (typeof value !== 'string' || !WRITE_ID_PATTERN.test(value))
    throw new Error('Invalid tournament update.');
  return value;
}

function validateBuiltOn(value: unknown): TournamentRevision {
  if (!value || typeof value !== 'object') throw new Error('Invalid tournament update.');
  const builtOn: TournamentRevision = {};
  for (const name of STAMP_NAMES) {
    const id = (value as Record<string, unknown>)[name];
    if (id !== undefined) builtOn[name] = validateWriteId(id);
  }
  return builtOn;
}

/** A patch is a set of paths under the tournament, each with its new value (`null` deletes). */
export function validatePatchInput(input: TournamentPatchInput): TournamentPatchInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid tournament update.');
  const tournamentId = validateTournamentId(input.tournamentId);
  const patch = cleanPatchPaths(input.patch);
  if (!Object.keys(patch).length) throw new Error('Invalid tournament patch.');
  const summary = input.summary === undefined ? undefined : parseDescriptionFields(input.summary);
  const writeId = validateWriteId(input.writeId);
  const valid = {
    tournamentId,
    patch,
    writeId,
    builtOn: validateBuiltOn(input.builtOn),
    ...(input.afterFailed === true && { afterFailed: true }),
  };
  return summary ? { ...valid, summary } : valid;
}

export type SetupPatchInput = {
  patch: Record<string, string>;
  /** The descriptive fields of the tournament's list entry that this patch changes, if any. */
  summary?: Partial<TournamentDescription>;
  tournamentId: string;
};

const SETUP_KEYS: ReadonlySet<string> = new Set(Object.keys(createDefaultSetup()));

/** A setup patch is a set of Setup form fields, each with its new text. */
export function validateSetupPatchInput(input: SetupPatchInput): SetupPatchInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid setup update.');
  const tournamentId = validateTournamentId(input.tournamentId);
  if (!input.patch || typeof input.patch !== 'object' || Array.isArray(input.patch)) {
    throw new Error('Invalid setup patch.');
  }
  const entries = Object.entries(input.patch);
  if (!entries.length) throw new Error('Invalid setup patch.');
  for (const [key, value] of entries) {
    if (!SETUP_KEYS.has(key)) throw new Error(`Invalid setup field: ${key}`);
    if (typeof value !== 'string') throw new Error(`Invalid value for setup field: ${key}`);
  }
  const summary = input.summary === undefined ? undefined : parseDescriptionFields(input.summary);
  return summary ? { tournamentId, patch: input.patch, summary } : { tournamentId, patch: input.patch };
}
