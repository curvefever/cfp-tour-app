import type { GroupMatchPoints } from './group-standings';
import { samePoints } from './standing-compare';
import type { TieBreakMeeting, TieBreakNote } from './types';

/** One key for a pair of units, whichever comes first (a unit name never holds a line break). */
export const pairKey = (first: string, second: string) => [first, second].sort().join('\n');

/** The points each of two units took in all their meetings, summed, and the rounds they met in. */
interface PairMeetings {
  points: Record<string, number>;
  roundIndexes: number[];
}

/** The meetings of a table's played matches, by pair. */
export type Meetings = Map<string, PairMeetings>;

export function meetingsOf(matches: readonly GroupMatchPoints[]): Meetings {
  const meetings: Meetings = new Map();
  for (const { points, roundIndex } of matches) {
    const [first, second] = Object.keys(points);
    const key = pairKey(first, second);
    const total = meetings.get(key) ?? { points: { [first]: 0, [second]: 0 }, roundIndexes: [] };
    total.points[first] += points[first];
    total.points[second] += points[second];
    if (roundIndex !== undefined) total.roundIndexes.push(roundIndex);
    meetings.set(key, total);
  }
  return meetings;
}

/** Whether a unit took more points than another in the meetings they had (two meetings are added up; a level meeting, or none, is nobody's win). */
export function beats(meetings: Meetings, unit: string, other: string): boolean {
  const total = meetings.get(pairKey(unit, other))?.points;
  return total !== undefined && !samePoints(total[unit], total[other]) && total[unit] > total[other];
}

/** Whether every two of the units played each other. */
export function everyPairMet(units: readonly { name: string }[], meetings: Meetings): boolean {
  return units.every((first, index) =>
    units.slice(index + 1).every((second) => meetings.has(pairKey(first.name, second.name))),
  );
}

/** A unit Sweep placed before room share, with how many units it beat or lost to. */
type SweptUnit = NonNullable<TieBreakNote['swept']>[number];

/** What every note of one run of level units shares. */
export interface TieBreakRun {
  names: string[];
  meetings: Meetings;
  allMet: boolean;
  anyMet: boolean;
  swept: SweptUnit[];
}

export function tieBreakRun(
  units: readonly { name: string }[],
  meetings: Meetings,
  swept: SweptUnit[] = [],
): TieBreakRun {
  const names = units.map((unit) => unit.name);
  const anyMet = names.some((first, index) =>
    names.slice(index + 1).some((second) => meetings.has(pairKey(first, second))),
  );
  return { names, meetings, allMet: everyPairMet(units, meetings), anyMet, swept };
}

function meetingOf(name: string, opponent: string, meetings: Meetings): TieBreakMeeting[] {
  const total = meetings.get(pairKey(name, opponent));
  if (!total) return [];
  const own = total.points[name];
  const theirs = total.points[opponent];
  const result = samePoints(own, theirs) ? 'level' : own > theirs ? 'beat' : 'lost';
  return [
    { opponent, result, points: [own, theirs], roundIndexes: [...total.roundIndexes].sort((a, b) => a - b) },
  ];
}

/** The note of a unit of a run: the units level with it and its meetings with them, then what placed it (`extras`). */
export function tieBreakNote(
  name: string,
  kind: TieBreakNote['kind'],
  run: TieBreakRun,
  extras: Partial<TieBreakNote> = {},
): TieBreakNote {
  const level = run.names.filter((other) => other !== name);
  return {
    kind,
    level,
    meetings: level.flatMap((opponent) => meetingOf(name, opponent, run.meetings)),
    ...extras,
  };
}

/** The note of a unit room share placed: among `block`, after the units of `swept`. */
export function roomShareNote(name: string, block: readonly string[], run: TieBreakRun): TieBreakNote {
  return tieBreakNote(name, 'room-share', run, {
    block: block.filter((other) => other !== name),
    allMet: run.allMet,
    anyMet: run.anyMet,
    ...(run.swept.length ? { swept: run.swept } : {}),
  });
}
