import { compareStandings, sameStanding } from './standing-compare';
import type { TournamentStanding } from './types';

/**
 * The order of the units out at a group stage, when groups differ in size (`comparesBySize`; `docs/rules.md`,
 * "Rankings"): inside one group size place comes first, because a group's results depend on who else is in it;
 * across sizes, points per match, then relative score. The same rule the fair cut gives rooms (`fairCutOutOrder`).
 */

interface OutUnit {
  name: string;
  size: number;
  /** Position in its group's table, 1-based. */
  place: number;
  standing: TournamentStanding;
}

/**
 * The out units in levels, best first. `tables` holds each group's table (best first, cut-off order applied) and
 * `groupSizes` each group's size, both in `state.groups` order; only the units in `out` are ranked. Each size is a
 * queue ordered by place, then standing; the merge takes the best head by standing (the smaller size first when
 * level). Neighbours share a level when their standings are equal and, within one size, their places too.
 */
export function groupOutOrder(
  tables: ReadonlyArray<readonly TournamentStanding[]>,
  groupSizes: readonly number[],
  out: ReadonlySet<string>,
): string[][] {
  return levelsOf(mergeQueues(sizeQueues(tables, groupSizes, out)));
}

/** One queue per group size, smallest size first, each ordered by place then standing. */
function sizeQueues(
  tables: ReadonlyArray<readonly TournamentStanding[]>,
  groupSizes: readonly number[],
  out: ReadonlySet<string>,
): OutUnit[][] {
  const bySize = new Map<number, OutUnit[]>();
  tables.forEach((table, group) => {
    const size = groupSizes[group] ?? table.length;
    table.forEach((standing, index) => {
      if (!out.has(standing.name)) return;
      bySize.set(size, [
        ...(bySize.get(size) ?? []),
        { name: standing.name, size, place: index + 1, standing },
      ]);
    });
  });
  return [...bySize.entries()]
    .sort(([first], [second]) => first - second)
    .map(([, queue]) =>
      queue.sort(
        (first, second) => first.place - second.place || compareStandings(first.standing, second.standing),
      ),
    );
}

/** The queues merged: each step takes the best head by standing; a level head keeps the earlier (smaller) size's. */
function mergeQueues(queues: readonly OutUnit[][]): OutUnit[] {
  const next = queues.map(() => 0);
  const merged: OutUnit[] = [];
  for (;;) {
    let best = -1;
    queues.forEach((queue, index) => {
      const head = queue[next[index]];
      if (!head) return;
      if (best < 0 || compareStandings(head.standing, queues[best][next[best]].standing) < 0) best = index;
    });
    if (best < 0) return merged;
    merged.push(queues[best][next[best]]);
    next[best] += 1;
  }
}

function sameLevel(first: OutUnit, second: OutUnit): boolean {
  return (
    sameStanding(first.standing, second.standing) &&
    (first.size !== second.size || first.place === second.place)
  );
}

function levelsOf(units: readonly OutUnit[]): string[][] {
  const levels: string[][] = [];
  units.forEach((unit, index) => {
    const previous = units[index - 1];
    if (previous && sameLevel(previous, unit)) levels[levels.length - 1].push(unit.name);
    else levels.push([unit.name]);
  });
  return levels;
}
