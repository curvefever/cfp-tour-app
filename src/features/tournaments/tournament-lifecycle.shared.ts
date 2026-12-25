import { GAME_FORMATS } from '../../domain/tournament/formats';
import { computeRankings } from '../../domain/tournament/rankings';
import { CURRENT_RULES_VERSION } from '../../domain/tournament/rule-versions';
import { withoutRetiredLogic } from '../../domain/tournament/retired-brackets';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import type { PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { normalizeLiveTournamentState } from '../../lib/persistence/live-state';
import {
  cleanPatchPaths,
  isValidPathSegment,
  validateTournamentId,
  validateWriteId,
} from '../sync/tournament-write.shared';
import { MAX_SUMMARY_TEXT_LENGTH } from './tournament-summary';

export const NEWER_FILE_MESSAGE = "This file was made by a newer version of the site and can't be read here.";
export const DAMAGED_FILE_MESSAGE = "This file is damaged: its tournament can't be read.";

/** The most an imported tournament weighs as JSON, its pictures not counted. */
export const MAX_IMPORT_STATE_BYTES = 2 * 1024 * 1024;

export type CreateTournamentInput = {
  tournamentId: string;
  state: TournamentState;
  setup: PersistedSetup;
  testRun: boolean;
};

/** A status change, optionally with the patch that goes in the same update (e.g. the cleared rounds). */
export type TransitionInput = {
  tournamentId: string;
  patch?: Record<string, unknown>;
  /** Back to draft only: the id the stamps will hold, so that the calling tab knows the change as its own. */
  writeId?: string;
};

export type StartTournamentInput = {
  tournamentId: string;
  patch: Record<string, unknown>;
  /** The id the stamps will hold. */
  writeId?: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The known Setup fields of `value`, the missing ones at their default and a retired bracket as the one that replaced it; throws when a field is not text. */
export function cleanSetup(value: unknown): PersistedSetup {
  if (!isRecord(value)) throw new Error('Invalid setup.');
  const defaults = createDefaultSetup();
  const setup: Record<string, unknown> = { ...defaults };
  for (const key of Object.keys(defaults)) {
    if (value[key] === undefined) continue;
    if (typeof value[key] !== 'string') throw new Error(`Invalid value for setup field: ${key}`);
    setup[key] = value[key];
  }
  return withoutRetiredLogic(setup as unknown as PersistedSetup);
}

export function validateCreateInput(input: CreateTournamentInput): CreateTournamentInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid tournament.');
  const tournamentId = validateTournamentId(input.tournamentId);
  if (!isRecord(input.state) || !Array.isArray(input.state.players))
    throw new Error('Invalid tournament data.');
  const state = { ...input.state } as Record<string, unknown>;
  // A client's `adminProof` (the old admin password) is not stored.
  delete state.adminProof;
  return {
    tournamentId,
    state: state as unknown as TournamentState,
    setup: cleanSetup(input.setup),
    testRun: input.testRun === true,
  };
}

function isNewerRules(gamemodeConfig: unknown): boolean {
  if (!isRecord(gamemodeConfig)) return false;
  const version = gamemodeConfig.rulesVersion;
  return typeof version === 'number' && version > CURRENT_RULES_VERSION;
}

function hasStorableKeys(value: unknown): boolean {
  if (Array.isArray(value)) return value.every(hasStorableKeys);
  if (!isRecord(value)) return true;
  return Object.entries(value).every(([key, child]) => isValidPathSegment(key) && hasStorableKeys(child));
}

/** A round of `rounds`, or 0 while there are none (before Generate). */
function isCurrentRoundIndex(curRound: unknown, roundCount: number): boolean {
  if (typeof curRound !== 'number' || !Number.isInteger(curRound)) return false;
  return curRound >= 0 && curRound < Math.max(roundCount, 1);
}

function hasReadableRounds({ rounds, assignments, scores, curRound }: Record<string, unknown>): boolean {
  return (
    Array.isArray(rounds) &&
    Array.isArray(assignments) &&
    isRecord(scores) &&
    isCurrentRoundIndex(curRound, rounds.length)
  );
}

function hasReadableDescription({ gameFormat, title, info }: Record<string, unknown>): boolean {
  // Own keys only: a plain object also answers to `toString` and `constructor`.
  if (typeof gameFormat !== 'string' || !Object.hasOwn(GAME_FORMATS, gameFormat)) return false;
  if (typeof title !== 'string' || title.length > MAX_SUMMARY_TEXT_LENGTH) return false;
  if (info === undefined) return true;
  if (!isRecord(info)) return false;
  return (info.scheduledAt ?? null) === null || Number.isFinite(info.scheduledAt);
}

function isSmallEnough(state: unknown): boolean {
  return new TextEncoder().encode(JSON.stringify(state)).length <= MAX_IMPORT_STATE_BYTES;
}

/** Why a tournament read from an exported file cannot be imported, or `null` when it can be stored. */
export function importedStateRefusal(state: unknown): string | null {
  if (!isRecord(state)) return DAMAGED_FILE_MESSAGE;
  // First: a newer version's tournament may well fail the checks below.
  if (isNewerRules(state.gamemodeConfig)) return NEWER_FILE_MESSAGE;
  const readable =
    Array.isArray(state.players) &&
    hasReadableRounds(state) &&
    hasReadableDescription(state) &&
    isSmallEnough(state) &&
    hasStorableKeys(state);
  return readable ? null : DAMAGED_FILE_MESSAGE;
}

/** What the server writes itself is left out: the status, and the picture lists (the pictures are uploaded afterwards). */
function withoutServerWritten(state: TournamentState): TournamentState {
  const { lifecycle: _lifecycle, info, ...rest } = state;
  if (!info) return rest;
  const { notePictures: _notePictures, ...kept } = info;
  return { ...rest, info: { ...kept, screenshots: [] } };
}

export function validateImportInput(input: CreateTournamentInput): CreateTournamentInput {
  const valid = validateCreateInput(input);
  const refusal = importedStateRefusal(valid.state);
  if (refusal) throw new Error(refusal);
  return { ...valid, state: withoutServerWritten(valid.state) };
}

/** The imported state as the app loads it; refused when its rankings can't be worked out. */
export function loadImportedState(state: TournamentState, tournamentId: string): TournamentState {
  try {
    const { revision: _revision, ...loaded } = normalizeLiveTournamentState(state, {
      tournamentId: () => tournamentId,
    });
    computeRankings(loaded);
    return loaded;
  } catch {
    throw new Error(DAMAGED_FILE_MESSAGE);
  }
}

const validWriteId = (writeId: unknown) =>
  writeId === undefined ? {} : { writeId: validateWriteId(writeId) };

export function validateTransitionInput(input: TransitionInput): TransitionInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid tournament update.');
  const tournamentId = validateTournamentId(input.tournamentId);
  const patch = input.patch === undefined ? {} : { patch: cleanPatchPaths(input.patch) };
  return { tournamentId, ...patch, ...validWriteId(input.writeId) };
}

export function validateStartInput(input: StartTournamentInput): StartTournamentInput {
  if (!input || typeof input !== 'object') throw new Error('Invalid tournament update.');
  const tournamentId = validateTournamentId(input.tournamentId);
  const patch = cleanPatchPaths(input.patch);
  if (!Object.keys(patch).length) throw new Error('Invalid tournament patch.');
  return { tournamentId, patch, ...validWriteId(input.writeId) };
}
