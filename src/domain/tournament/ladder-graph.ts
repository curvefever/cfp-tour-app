import {
  bandsOf,
  bandsText,
  finalLine,
  graphTextOf,
  qualLine,
  roundLine,
  type Goers,
} from './app-graph-text';
import type { LayeredGraphOptions } from './layered-graph';
import type { RoomMove } from './ladder-moves';
import type { LadderPlan } from './ladder-plan';

/**
 * The ladder as Custom bracket graph text, the form the Custom bracket engine plays (`docs/rules.md`, "Ladder"). Pure:
 * the plan says every room and who moves where; this file only names the rounds and writes the lines. Every room is a
 * round of its own: "Round n - Room 1" (the top) to "Round n - Room k", n counted on from the table; in the two-room
 * stage the top room is "Semi-Final A" and the other "Round n - Room 2"; then "Semi-Final B" and "Final". `formatOf`
 * gives the match format token of a round: the text the app derives has none, the text "Adjust rounds by hand" writes
 * carries the formats the Setup selects said. The pooling line is `Qual`, or `Groups` after a group stage (`source`); it
 * fills the first rooms top first.
 */

const SEMI_FINAL_A = 'Semi-Final A';
const SEMI_FINAL_B = 'Semi-Final B';
const FINAL = 'Final';

/** What room `room` of round `round` is called (both from 0); the round after the last ladder round is the two-room stage. */
function roomName(plan: LadderPlan, firstRoundNumber: number, round: number, room: number): string {
  if (round === plan.rounds.length && room === 0) return SEMI_FINAL_A;
  return `Round ${firstRoundNumber + round} - Room ${room + 1}`;
}

/** Where a room's players go, the best first: up two rooms, up one, the same room, down one. Those left over are out. */
function goersOf(move: RoomMove, room: number, next: (room: number) => string): Goers[] {
  return [
    { players: move.upTwo ?? 0, to: room > 1 ? next(room - 2) : '' },
    { players: move.up, to: room > 0 ? next(room - 1) : '' },
    { players: move.stay, to: next(room) },
    { players: move.down, to: next(room + 1) },
  ];
}

const routeLine = (name: string, groups: Goers[]): string => `${name}: ${bandsText(bandsOf(groups))}`;

/** How the graph text is written beyond the plan: as `LayeredGraphOptions`. */
export type LadderGraphOptions = LayeredGraphOptions;

/** The graph text of a plan. `firstRoundNumber` is the number of the first ladder round ("Round 5" after four table rounds). */
export function ladderGraphText(
  plan: LadderPlan,
  firstRoundNumber: number,
  { formatOf = () => '', source = 'qual', finalWins = null }: LadderGraphOptions = {},
): string {
  const nameOf = (round: number, room: number) => roomName(plan, firstRoundNumber, round, room);
  const { room: full, fromSemiFinalA, fromRoom2, fromSemiFinalB } = plan.ending;
  const roundLines: string[] = [];
  const routes = [
    qualLine(
      plan.rounds[0].rooms.map((move, room) => ({ players: move.size, to: nameOf(0, room) })),
      source,
    ),
  ];
  plan.rounds.forEach((round, index) => {
    round.rooms.forEach((move, room) => {
      const name = nameOf(index, room);
      roundLines.push(roundLine(name, `${move.size}`, formatOf));
      routes.push(
        routeLine(
          name,
          goersOf(move, room, (to) => nameOf(index + 1, to)),
        ),
      );
    });
  });
  const secondRoom = nameOf(plan.rounds.length, 1);
  roundLines.push(
    ...[SEMI_FINAL_A, secondRoom, SEMI_FINAL_B].map((name) => roundLine(name, `${full}`, formatOf)),
    finalLine(FINAL, full, finalWins),
  );
  routes.push(
    routeLine(SEMI_FINAL_A, [
      { players: fromSemiFinalA, to: FINAL, wins: finalWins?.upper },
      { players: full - fromSemiFinalA, to: SEMI_FINAL_B },
    ]),
    routeLine(secondRoom, [{ players: fromRoom2, to: SEMI_FINAL_B }]),
    routeLine(SEMI_FINAL_B, [{ players: fromSemiFinalB, to: FINAL, wins: finalWins?.lower }]),
  );
  return graphTextOf(roundLines, routes);
}
