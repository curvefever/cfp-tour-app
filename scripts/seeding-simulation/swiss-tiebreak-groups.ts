import { samePoints } from '../../src/domain/tournament/standing-compare';
import type { TournamentState } from '../../src/domain/tournament/types';
import { CANDIDATES, type Candidate, type TiebreakResult } from './swiss-tiebreaks';
import type { TiedGroup } from './swiss-tied-groups';

/**
 * Part 1 of the review: each tied group of a real Swiss as a table (who met whom, every candidate's order of it),
 * with the cuts an order moves marked. A cut is what the bracket reads off the table: the entry line (the first `entry`
 * places go on), each place's route (`routes[place - 1]`: which round of the graph its unit starts in), and the seeds
 * (the place itself).
 */

export interface Cuts {
  entry: number;
  routes: number[];
}

/** The bracket's cuts as the stored graph declares them: one route per place that goes on, in the order of the table. */
export function cutsOf(state: TournamentState): Cuts {
  const routes = (state.gamemodeConfig as { graph?: { qualRoutes?: number[] } }).graph?.qualRoutes ?? [];
  return { entry: routes.length, routes };
}

const shown = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(2));

/** Each pair that met: who took more, with the points of each (a level meeting is a draw). */
function meetingLines(group: TiedGroup, label: (unit: string) => string): string[] {
  return group.meetings.map((meeting) => {
    const { first, second, firstPoints, secondPoints } = meeting;
    const score = `${shown(firstPoints)}–${shown(secondPoints)}`;
    if (samePoints(firstPoints, secondPoints)) return `${label(first)} drew with ${label(second)} (${score})`;
    return firstPoints > secondPoints
      ? `${label(first)} beat ${label(second)} (${score})`
      : `${label(second)} beat ${label(first)} (${shown(secondPoints)}–${shown(firstPoints)})`;
  });
}

/** What an order does to the cuts, against today's order of the same group: "same", or what moves. */
function movesOf(order: string[], today: string[], first: number, cuts: Cuts): string {
  if (order.join('|') === today.join('|')) return 'same';
  const placeOf = (list: string[], unit: string) => first + list.indexOf(unit);
  const moved = order.filter((unit) => placeOf(order, unit) !== placeOf(today, unit));
  const entering = (list: string[]) => list.filter((_, index) => first + index <= cuts.entry);
  const entryMoves =
    entering(order).slice().sort().join('|') !== entering(today).slice().sort().join('|')
      ? [`ENTRY LINE (${cuts.entry})`]
      : [];
  const routeMoves = moved.some(
    (unit) => cuts.routes[placeOf(order, unit) - 1] !== cuts.routes[placeOf(today, unit) - 1],
  )
    ? ['ROUTE']
    : [];
  return [...entryMoves, ...routeMoves, 'seeds'].join(' + ');
}

/** The tied groups of a table: markdown, one block per group. */
export function groupTables(
  result: TiebreakResult,
  cuts: Cuts,
  label: (unit: string) => string,
  candidates: readonly Candidate[] = CANDIDATES,
): string[] {
  const points = new Map(result.units.map((unit) => [unit.name, unit.points]));
  const lines: string[] = [];
  for (const group of result.groups) {
    const start = Math.min(...group.members.map((name) => result.orders.TODAY.indexOf(name))) + 1;
    const pairs = (group.members.length * (group.members.length - 1)) / 2;
    const unit = group.members[0];
    lines.push(
      `**Places ${start}–${start + group.members.length - 1}, ${group.members.length} units on ${shown(points.get(unit) ?? 0)} points** (${group.meetings.length} of ${pairs} pairs met${group.allMet ? ', every pair' : ''})`,
      '',
      ...meetingLines(group, label).map((line) => `- ${line}`),
      ...(group.meetings.length === 0 ? ['- no two of them met'] : []),
      '',
      '| candidate | order within the group | moves, against today |',
      '|---|---|---|',
    );
    for (const candidate of candidates) {
      const order = result.orders[candidate].filter((name) => group.members.includes(name));
      const today = result.orders.TODAY.filter((name) => group.members.includes(name));
      lines.push(
        `| ${candidate} | ${order.map(label).join(' > ')} | ${candidate === 'TODAY' ? '(today)' : movesOf(order, today, start, cuts)} |`,
      );
    }
    lines.push('');
  }
  return lines;
}
