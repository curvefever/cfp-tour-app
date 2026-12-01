import { advanceTournamentRound } from '../../src/domain/tournament/transitions';
import type { HeadKind } from './kinds';
import type { RoomObservation } from './real-rooms';
import { gaussian, seededRandom } from './random';
import type { HeadLevel, ScoreModel } from './score-model';
import { scoreRound, startTournament } from './simulate';

/**
 * A head-to-head qualification on the engine, every round counted, for calibration: the app's Swiss or its
 * qualification table of rooms of 2, under match results.
 */

export type HeadDraw = 'swiss' | 'qual-table';

export interface HeadField {
  kind: HeadKind;
  count: number;
  draw: HeadDraw;
  rounds: number;
}

/** An event a level is fitted on: its field, the extract's source, and its sheet's close-game rule in raw points. */
export type SourceField = HeadField & { source: string; closeGap: number };

/**
 * Where each level is fitted: its event's own field, under the app's table of rooms of 2. The 3v3 event drew its
 * first two rounds as a Swiss, but a Swiss can't be fitted (`NOISE`, score-model.ts).
 */
export const SOURCE_FIELDS: Record<HeadLevel, SourceField> = {
  'h2h-1v1': { source: '1v1-may-17', closeGap: 10, kind: '1v1', count: 26, draw: 'qual-table', rounds: 6 },
  'h2h-team': {
    source: '3v3-teams-2025-05',
    closeGap: 50,
    kind: '3v3',
    count: 12,
    draw: 'qual-table',
    rounds: 4,
  },
};

function roundSettings(field: HeadField) {
  const rounds = String(field.rounds);
  return {
    poolingPhase: field.draw,
    ...(field.draw === 'swiss' ? { swissRoundsOverride: rounds } : { qualRoundsOverride: rounds }),
    nonCountingRounds: '0',
    qualAdv: '',
  } as const;
}

/** Every qualification round's rooms as scored, units and scores best first. */
export function simulateHeadToHead(
  field: HeadField,
  noise: number,
  seed: number,
  model: ScoreModel,
): RoomObservation[] {
  const random = seededRandom(seed);
  const modelRandom = seededRandom(seed ^ 0x85ebca6b);
  let state = startTournament(field, roundSettings(field), random);
  const strengths = new Map(state.assignments[0].map((entry) => [entry.name, gaussian(random)] as const));
  const rooms: RoomObservation[] = [];
  for (let round = 0; round < field.rounds; round += 1) {
    const scored = scoreRound(state, { strengths, noise, random, model, modelRandom });
    rooms.push(...scored.rooms);
    if (round === field.rounds - 1) break;
    const advanced = advanceTournamentRound(scored.state);
    if (advanced.status !== 'advanced')
      throw new Error(
        `no advance in ${field.kind}-${field.count}-${field.draw} after round ${round + 1}: ${advanced.status === 'blocked' ? `${advanced.reason}, ${advanced.message}` : advanced.status}`,
      );
    state = advanced.state;
  }
  return rooms;
}
