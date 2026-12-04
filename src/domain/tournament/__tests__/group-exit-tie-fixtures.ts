import { createDefaultTournamentState } from '../state-defaults';
import type { RoundAssignment, TournamentState } from '../types';
import { buildRound } from './test-fixtures';

/**
 * Shared by the tests of the group exit's ties between groups (`group-exit.ts`, `chanceTies`): a 1v1 group stage of
 * one round in groups 4, 4, 4, 4, 3, 3 (labels A to F), with a fair-cut exit of 13. The groups of 4 send 2 each and
 * at most 2 of their four 3rds, all level (a loss, relative score 0.5); the groups of 3 send 1 each and at least 1
 * of their two 2nds, level lower down (a loss, 0.29). So the exit has two ties at different levels: two spots for the
 * 3rds of 4, one for the 2nds of 3.
 */

const FOURS = ['A', 'B', 'C', 'D'];
const THREES = ['E', 'F'];

const membersOf = (label: string, size: number) =>
  Array.from({ length: size }, (_, index) => `${label.toLowerCase()}${index + 1}`);

/** The groups of 4 play x1 v x2 (400-100) and x3 v x4 (300-100); the groups of 3 play x1 v x2 (300-50), x3 has a bye. */
export function twoExitTies({
  marked = true,
  tieResolutions = {},
}: { marked?: boolean; tieResolutions?: TournamentState['tieResolutions'] } = {}): TournamentState {
  const groups = [
    ...FOURS.map((label) => ({ label, members: membersOf(label, 4) })),
    ...THREES.map((label) => ({ label, members: membersOf(label, 3) })),
  ];
  const rooms: Array<{ names: string[]; points: number[] }> = groups.flatMap(({ members }) =>
    members.length === 4
      ? [
          { names: members.slice(0, 2), points: [400, 100] },
          { names: members.slice(2), points: [300, 100] },
        ]
      : [{ names: members.slice(0, 2), points: [300, 50] }],
  );
  const assignments: RoundAssignment[] = [
    ...rooms.flatMap(({ names }, index) => names.map((name) => ({ name, room: index + 1, isLucky: false }))),
    ...THREES.map((label) => ({ name: `${label.toLowerCase()}3`, room: null, isLucky: false })),
  ];
  const scores: Record<string, number> = Object.fromEntries(
    rooms.flatMap(({ points }, index) => points.map((value, seat) => [`r0-rm${index + 1}-p${seat}`, value])),
  );
  const { gamemodeConfig } = createDefaultTournamentState();
  return createDefaultTournamentState({
    gameFormat: 'individual-1v1',
    players: groups.flatMap((group) => group.members),
    started: true,
    curRound: 0,
    cfg: { poolingPhase: 'group-stage', groupExit: 'fair-cut', qualAdv: 13 },
    gamemodeConfig: {
      ...gamemodeConfig,
      roomSize: { min: 2, max: 2, ideal: 2 },
      ...(marked ? { roomSizeCutVersion: 1 as const } : {}),
    },
    groups,
    rounds: [
      buildRound({
        roundNum: 1,
        isGroupStage: true,
        rooms: rooms.map(() => 2),
        players: 22,
        byeCount: 2,
        roomGroups: rooms.map((_, index) => groups[groupOfRoom(index)].label),
      }),
      buildRound({ roundNum: 2, rooms: [2, 2, 2, 2, 2, 2], players: 13, byeCount: 1 }),
    ],
    assignments: [assignments, []],
    scores,
    tieResolutions,
  });
}

/** The groups of 4 play two rooms each (rooms 0-7), the groups of 3 one (rooms 8-9). */
function groupOfRoom(index: number): number {
  return index < FOURS.length * 2 ? Math.floor(index / 2) : FOURS.length + index - FOURS.length * 2;
}

/** The 3rds of the groups of 4, level for two spots, and the 2nds of the groups of 3, level for one. */
export const LEVEL_THIRDS_OF_FOUR = ['a4', 'b4', 'c4', 'd4'];
export const LEVEL_SECONDS_OF_THREE = ['e2', 'f2'];
