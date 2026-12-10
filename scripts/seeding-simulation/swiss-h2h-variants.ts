import { sameRoomShare, samePoints } from '../../src/domain/tournament/standing-compare';

/**
 * Five ways of using head to head to order units level on points in a Swiss (D5, "The Swiss tie-break review"), each one
 * function over the same input: a level group, the meetings among its members, and what a unit takes from a won
 * meeting. After a variant's own step room share orders the units it left level, and the group's given order (the
 * engine's, its tie decisions applied) orders the rest.
 *
 *   TODAY  head to head only when every two units of the group met: the units' mini-table, then each smaller group
 *          still level on it by a mini-table of only its own meetings, until a group is the whole group it was cut
 *          from (a loop); otherwise room share. This is what the engine does (`withHeadToHead`, `everyPairMet`).
 *   F63    FIDE 6.3: a unit is placed first when it stays alone on top of the mini-table of the units still in the
 *          group whatever the unplayed meetings would have been; then the next place among the rest the same way;
 *          when no unit can be placed, room share orders the rest.
 *   SWEEP  a unit that beat every other unit of the group goes first, one that lost to every other goes last; repeat on
 *          the rest; then room share.
 *   PAIR   room share's order, then every meeting that says the opposite is obeyed: the order closest to room share
 *          in which each unit stands above every unit it beat, units in a loop (A beat B, B beat C, C beat A) not
 *          compared with each other. Unique: units are placed one at a time, each the highest in room share's order
 *          among those no unplaced unit beat (a topological order, ties broken by room share's position).
 *   PAIR-UP  the same order built from the bottom: at each step the lowest unit in room share's order among those that
 *          beat no unplaced unit (loops excluded alike) goes last of what is left. It differs from PAIR when a lower unit
 *          beat a higher one: PAIR sinks the loser just below the winner, PAIR-UP lifts the winner just above the loser.
 *          (A literal swap of the two units is not computed: with several conflicting meetings it is not well defined.)
 *
 * A meeting is beaten by the unit that took more points by the unit that took more points: under match results a Win and a Tie Win beat, a Tie Loss and a
 * Loss lose. A pair that met more than once counts as one meeting, its points summed. Equal points are no verdict.
 */

export const VARIANTS = ['TODAY', 'F63', 'SWEEP', 'PAIR', 'PAIR-UP'] as const;
export type Variant = (typeof VARIANTS)[number];

export interface GroupUnit {
  name: string;
  roomShare: number;
}

/** One pair's meetings summed: the points `first` took and the points `second` took. */
export interface Meeting {
  first: string;
  second: string;
  firstPoints: number;
  secondPoints: number;
}

export interface GroupInput {
  /** The units level on points, in the engine's order. */
  units: GroupUnit[];
  meetings: Meeting[];
  /** The most a unit takes from one meeting (the Win points of a round). */
  win: number;
}

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);

/** The meeting between two units, from `first`'s side: the points it took and the points the other took. */
function sideOf(meetings: readonly Meeting[], unit: string, other: string): [number, number] | null {
  for (const meeting of meetings) {
    if (meeting.first === unit && meeting.second === other)
      return [meeting.firstPoints, meeting.secondPoints];
    if (meeting.first === other && meeting.second === unit)
      return [meeting.secondPoints, meeting.firstPoints];
  }
  return null;
}

export const metEach = (meetings: readonly Meeting[], first: string, second: string): boolean =>
  sideOf(meetings, first, second) !== null;

/** Every two of the units met. */
export function everyPairMet(names: readonly string[], meetings: readonly Meeting[]): boolean {
  return names.every((first, index) =>
    names.slice(index + 1).every((second) => metEach(meetings, first, second)),
  );
}

/** 1: `unit` beat `other`, -1: lost to it, 0: level or not met. */
function verdict(meetings: readonly Meeting[], unit: string, other: string): number {
  const sides = sideOf(meetings, unit, other);
  if (!sides || samePoints(sides[0], sides[1])) return 0;
  return sides[0] > sides[1] ? 1 : -1;
}

/** The units in room share's order, best first; units level on it keep their given order. */
function byRoomShare(units: readonly GroupUnit[]): GroupUnit[] {
  return [...units].sort((first, second) =>
    sameRoomShare(first.roomShare, second.roomShare) ? 0 : second.roomShare - first.roomShare,
  );
}

/** What each of `names` took from the meetings among them. */
function miniTable(names: readonly string[], meetings: readonly Meeting[]): Map<string, number> {
  return new Map(
    names.map((name) => [
      name,
      sum(names.flatMap((other) => (other === name ? [] : [sideOf(meetings, name, other)?.[0] ?? 0]))),
    ]),
  );
}

/** Today's rule on units that all met: split by mini-table, each smaller group again, a group as big as its run stays. */
function splitLevels(names: string[], meetings: readonly Meeting[]): string[][] {
  const table = miniTable(names, meetings);
  const sorted = [...names].sort((first, second) => {
    const [a, b] = [table.get(first) ?? 0, table.get(second) ?? 0];
    return samePoints(a, b) ? 0 : b - a;
  });
  const levels: string[][] = [];
  for (const name of sorted) {
    const last = levels.at(-1);
    if (last && samePoints(table.get(last[0]) ?? 0, table.get(name) ?? 0)) last.push(name);
    else levels.push([name]);
  }
  if (levels.length === 1) return levels;
  return levels.flatMap((level) => (level.length < 2 ? [level] : splitLevels(level, meetings)));
}

function orderToday({ units, meetings }: GroupInput): string[] {
  const names = units.map((unit) => unit.name);
  if (units.length < 2 || !everyPairMet(names, meetings)) return byRoomShare(units).map((unit) => unit.name);
  const share = new Map(units.map((unit, index) => [unit.name, index]));
  const sortedByShare = (level: string[]) =>
    byRoomShare(level.map((name) => units[share.get(name) as number])).map((unit) => unit.name);
  return splitLevels(names, meetings).flatMap(sortedByShare);
}

/**
 * Whether `unit` stays alone on top of `rest` whatever the unplayed meetings among them would give: its lowest possible
 * total (nothing from its unplayed meetings) against every other unit's highest (a win in each of its unplayed
 * meetings, the one against `unit` included), each measured on the same results.
 */
function aloneOnTop(
  unit: string,
  rest: readonly string[],
  meetings: readonly Meeting[],
  win: number,
): boolean {
  const table = miniTable(rest, meetings);
  const unplayed = (name: string, among: readonly string[]) =>
    among.filter((other) => other !== name && !metEach(meetings, name, other)).length;
  return rest
    .filter((other) => other !== unit)
    .every((other) => {
      const others = rest.filter((name) => name !== unit);
      const gap =
        (table.get(unit) ?? 0) -
        (table.get(other) ?? 0) -
        (metEach(meetings, unit, other) ? 0 : win) -
        win * unplayed(other, others);
      return gap > 1e-9;
    });
}

/** The units FIDE 6.3 places by head to head, best first, and the rest left for room share. */
function fidePlacement({ units, meetings, win }: GroupInput): { placed: string[]; rest: GroupUnit[] } {
  const placed: string[] = [];
  let rest = units.map((unit) => unit.name);
  while (rest.length >= 2) {
    const top = rest.find((name) => aloneOnTop(name, rest, meetings, win));
    if (top === undefined) break;
    placed.push(top);
    rest = rest.filter((name) => name !== top);
  }
  return { placed, rest: units.filter((unit) => rest.includes(unit.name)) };
}

function orderFide(input: GroupInput): string[] {
  const { placed, rest } = fidePlacement(input);
  return [...placed, ...byRoomShare(rest).map((unit) => unit.name)];
}

/** How many units FIDE 6.3 places by head to head in a group: 0 means room share orders all of it. */
export const fidePlacedCount = (input: GroupInput): number => fidePlacement(input).placed.length;

function orderSweep({ units, meetings }: GroupInput): string[] {
  const first: string[] = [];
  const last: string[] = [];
  let rest = units.map((unit) => unit.name);
  const against = (name: string) =>
    rest.filter((other) => other !== name).map((other) => verdict(meetings, name, other));
  for (;;) {
    const top = rest.find((name) => rest.length > 1 && against(name).every((value) => value === 1));
    if (top !== undefined) {
      first.push(top);
      rest = rest.filter((name) => name !== top);
      continue;
    }
    const bottom = rest.find((name) => rest.length > 1 && against(name).every((value) => value === -1));
    if (bottom === undefined) break;
    last.unshift(bottom);
    rest = rest.filter((name) => name !== bottom);
  }
  const middle = byRoomShare(units.filter((unit) => rest.includes(unit.name)));
  return [...first, ...middle.map((unit) => unit.name), ...last];
}

/** Which units reach which through a chain of "beat" (every unit reaches itself). */
function reach(names: readonly string[], meetings: readonly Meeting[]): Map<string, Set<string>> {
  const reached = new Map(names.map((name) => [name, new Set([name])]));
  for (const first of names) {
    for (const second of names) if (verdict(meetings, first, second) === 1) reached.get(first)?.add(second);
  }
  for (const via of names) {
    for (const from of names) {
      if (!reached.get(from)?.has(via)) continue;
      for (const to of reached.get(via) ?? []) reached.get(from)?.add(to);
    }
  }
  return reached;
}

/** The units in room share's order, and who a unit beat or was beaten by outside its own loop. */
function pairTools({ units, meetings }: GroupInput) {
  const shareOrder = byRoomShare(units).map((unit) => unit.name);
  const reached = reach(shareOrder, meetings);
  const sameLoop = (first: string, second: string) =>
    (reached.get(first)?.has(second) ?? false) && (reached.get(second)?.has(first) ?? false);
  const beats = (winner: string, loser: string) =>
    verdict(meetings, winner, loser) === 1 && !sameLoop(winner, loser);
  return { shareOrder, beats };
}

function orderPairUp(input: GroupInput): string[] {
  const { shareOrder, beats } = pairTools(input);
  const bottom: string[] = [];
  let rest = shareOrder;
  while (rest.length > 0) {
    const last = [...rest].reverse().find((name) => !rest.some((other) => beats(name, other)));
    if (last === undefined) throw new Error('pairwise order up: a loop was not excluded');
    bottom.unshift(last);
    rest = rest.filter((name) => name !== last);
  }
  return bottom;
}

function orderPair(input: GroupInput): string[] {
  const { shareOrder, beats } = pairTools(input);
  const beatenBy = (name: string) => shareOrder.filter((other) => beats(other, name));
  const placed: string[] = [];
  while (placed.length < shareOrder.length) {
    const next = shareOrder.find(
      (name) => !placed.includes(name) && beatenBy(name).every((other) => placed.includes(other)),
    );
    if (next === undefined) throw new Error('pairwise order: a loop was not excluded');
    placed.push(next);
  }
  return placed;
}

const ORDERS: Record<Variant, (input: GroupInput) => string[]> = {
  TODAY: orderToday,
  F63: orderFide,
  SWEEP: orderSweep,
  PAIR: orderPair,
  'PAIR-UP': orderPairUp,
};

/** The group's order under a variant. */
export const orderGroup = (variant: Variant, input: GroupInput): string[] => ORDERS[variant](input);

/** The group in room share's order alone: the baseline every variant departs from. */
export const roomShareOrder = (units: readonly GroupUnit[]): string[] =>
  byRoomShare(units).map((unit) => unit.name);
