import { sameStoredValue } from '../../domain/tournament/app-written-bracket';
import { buildTeamMap } from '../../domain/tournament/roster';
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

/** `closed`: its round is no longer in play. `seat`: someone else sits where it was typed. */
export type Loss = 'closed' | 'seat';

/** The round a room's score, absence or tie key belongs to (`r2-rm0-p1`, `r2-best`). */
const ROUND_KEY = /^r(\d+)-/;
/** A Final's score key: the game, the unit's name, and a team member's slot. */
const FINAL_KEY = /^game\d+-(.*?)(?:-m(\d+))?$/;

const finalRound = (state: TournamentState) => state.rounds?.findIndex((round) => round.isFinal) ?? -1;

export function roundOfPath(state: TournamentState, path: string): number | undefined {
  const [map, key] = path.split('/');
  if (!SCORE_MAPS.has(map)) return undefined;
  if (map === 'finalScores') return finalRound(state) < 0 ? undefined : finalRound(state);
  const round = ROUND_KEY.exec(key)?.[1];
  return round === undefined ? undefined : Number(round);
}

export function isInPlay(state: TournamentState, round: number): boolean {
  return round < (state.rounds?.length ?? 0) && isCurrentRound(state, round);
}

function seat(state: TournamentState, unit: string, memberSlot: number | null): Seat {
  if (memberSlot === null) return { unit };
  return { unit, member: buildTeamMap(state)[unit]?.members?.[memberSlot]?.name };
}

/** The Final's keys name their unit, which holds its seat while it is one of the finalists. */
function finalSeat(state: TournamentState, key: string): Seat | null {
  const [, unit, slot] = FINAL_KEY.exec(key) ?? [];
  const finalists = state.assignments?.[finalRound(state)] ?? [];
  if (!finalists.some((entry) => entry.name === unit)) return null;
  return seat(state, unit, slot === undefined ? null : Number(slot));
}

/** Who the box of `path` was for in `state`; null when the path belongs to no seat of it. */
export function seatOfPath(state: TournamentState, path: string): Seat | null {
  const [map, key] = path.split('/');
  if (!SCORE_MAPS.has(map) || map === 'tieResolutions') return null;
  if (map === 'finalScores') return finalSeat(state, key);
  const parsed = parseScoreKey(key);
  if (!parsed) return null;
  const room = (state.assignments?.[parsed.roundIndex] ?? []).filter((entry) => entry.room === parsed.room);
  const unit = room[parsed.position]?.name;
  return unit === undefined ? null : seat(state, unit, parsed.memberIndex);
}

/** Why `path`, typed on `typedOn`, cannot be laid on `state`; null when it can. */
export function lossOf(path: string, typedOn: TournamentState, state: TournamentState): Loss | null {
  const round = roundOfPath(typedOn, path);
  if (round !== undefined && isInPlay(typedOn, round) && !isInPlay(state, round)) return 'closed';
  const typedFor = seatOfPath(typedOn, path);
  return typedFor && !sameStoredValue(typedFor, seatOfPath(state, path)) ? 'seat' : null;
}
