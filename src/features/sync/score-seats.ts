import { teamMembersInRound } from '../../domain/tournament/member-history';
import { findUnit, isWithdrawnName } from '../../domain/tournament/roster';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import { parseScoreKey } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { SCORE_MAPS } from './write-kinds';

/**
 * Where a score, absence or tie path (`scores/<key>`) belongs in a tournament: its round, and who sits where it was
 * typed. A score may only be laid on a tournament where both still hold.
 */

export interface Seat {
  unit: string;
  /** The team member the box was for, when every member takes a score. */
  member?: string;
}

/**
 * `finished`: the tournament takes only notes now. `closed`: its round is no longer in play. `seat`: someone else
 * sits where it was typed.
 */
export type Loss = 'finished' | 'closed' | 'seat';

/** The round a room's score, absence or tie key belongs to (`r2-rm0-p1`, `r2-best`). */
const ROUND_KEY = /^r(\d+)-/;
/** A Final's score key: the game, the unit's name, and a team member's slot. */
const FINAL_KEY = /^game(\d+)-(.*?)(?:-m(\d+))?$/;

const finalRound = (state: TournamentState) => state.rounds?.findIndex((round) => round.isFinal) ?? -1;

export function parseFinalKey(key: string) {
  const [, game, unit, slot] = FINAL_KEY.exec(key) ?? [];
  if (unit === undefined) return null;
  return { game: Number(game), unit, slot: slot === undefined ? null : Number(slot) };
}

export function roundOfPath(state: TournamentState, path: string): number | undefined {
  const [map, key] = path.split('/');
  if (!SCORE_MAPS.has(map)) return undefined;
  if (map === 'finalScores') return finalRound(state) < 0 ? undefined : finalRound(state);
  const round = ROUND_KEY.exec(key)?.[1];
  return round === undefined ? undefined : Number(round);
}

export const isFinished = (state: TournamentState) => state.lifecycle?.status === 'finished';

export function isInPlay(state: TournamentState, round: number): boolean {
  return round < (state.rounds?.length ?? 0) && isCurrentRound(state, round);
}

/** The box of one typed value: the unit it was for and, in a member's box, the team's slot. */
interface Box {
  unit: string;
  slot: number | null;
  round: number;
}

const finalists = (state: TournamentState) => state.assignments?.[finalRound(state)] ?? [];

/** The Final's keys name their unit, which holds its seat while it is one of the finalists. */
function finalBox(state: TournamentState, key: string): Box | null {
  const parsed = parseFinalKey(key);
  if (!parsed || !finalists(state).some((entry) => entry.name === parsed.unit)) return null;
  return { unit: parsed.unit, slot: parsed.slot, round: finalRound(state) };
}

function boxOf(state: TournamentState, path: string): Box | null {
  const [map, key] = path.split('/');
  if (!SCORE_MAPS.has(map) || map === 'tieResolutions') return null;
  if (map === 'finalScores') return finalBox(state, key);
  const parsed = parseScoreKey(key);
  if (!parsed) return null;
  const room = (state.assignments?.[parsed.roundIndex] ?? []).filter((entry) => entry.room === parsed.room);
  const unit = room[parsed.position]?.name;
  return unit === undefined ? null : { unit, slot: parsed.memberIndex, round: parsed.roundIndex };
}

/** Who the box of `path` was for in `state`, as its round saw the team; null when the path belongs to no seat. */
export function seatOfPath(state: TournamentState, path: string): Seat | null {
  const box = boxOf(state, path);
  if (!box) return null;
  const { unit, slot, round } = box;
  return slot === null ? { unit } : { unit, member: teamMembersInRound(state, unit, round)[slot]?.name };
}

const isUnknown = (state: TournamentState, name: string) =>
  findUnit(state.players, name) === undefined &&
  findUnit(state.reserves, name) === undefined &&
  !isWithdrawnName(state, name);

/**
 * Whether the unit `was` of `typedOn` is the one `state` calls `now`: a rename leaves the old name nowhere, while a
 * unit that was replaced, removed or moved is still on record.
 */
const isRename = (typedOn: TournamentState, state: TournamentState, was: string, now: string) =>
  isUnknown(state, was) && isUnknown(typedOn, now);

/** How often a team's slot changed hands up to the box's round: a member's rename is no change. */
const handOvers = (state: TournamentState, { unit, slot, round }: Box) =>
  (state.memberChanges?.[unit] ?? []).filter((change) => change.slot === slot && change.round <= round)
    .length;

/** How often the seat of `path`'s box has changed hands: the box of a new holder is another box. */
export function handOversOfPath(state: TournamentState, path: string): number {
  const box = boxOf(state, path);
  return box ? handOvers(state, box) : 0;
}

/** Whether whoever a value was typed for in `typedOn` still sits in its box in `state`. */
export function holdsSeat(typedOn: TournamentState, state: TournamentState, path: string): boolean {
  const typed = boxOf(typedOn, path);
  if (!typed) return true;
  const now = boxOf(state, path);
  if (!now || (now.unit !== typed.unit && !isRename(typedOn, state, typed.unit, now.unit))) return false;
  return typed.slot === null || handOvers(typedOn, typed) === handOvers(state, typed);
}

/** The finalist a Final's score was typed for, when renamed since: it is stored under the name. */
export function renamedFinalist(typedOn: TournamentState, state: TournamentState, path: string) {
  const [map, key] = path.split('/');
  const was = map === 'finalScores' ? parseFinalKey(key)?.unit : undefined;
  if (was === undefined) return null;
  const now = finalists(state)[finalists(typedOn).findIndex((entry) => entry.name === was)]?.name;
  return now && now !== was && isRename(typedOn, state, was, now) ? { was, now } : null;
}

/** Why `path`, typed on `typedOn`, cannot be laid on `state`; null when it can. */
export function lossOf(path: string, typedOn: TournamentState, state: TournamentState): Loss | null {
  if (isFinished(state)) return 'finished';
  const round = roundOfPath(typedOn, path);
  if (round !== undefined && isInPlay(typedOn, round) && !isInPlay(state, round)) return 'closed';
  return holdsSeat(typedOn, state, path) ? null : 'seat';
}
