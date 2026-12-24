import { parseTypedLines, type TypedLine } from '../../../domain/tournament/app-plan-form';
import { formHasEntryRound } from '../../../domain/tournament/entry-round';
import { getGameFormat } from '../../../domain/tournament/formats';
import { planLadderFor, type LadderForm } from '../../../domain/tournament/ladder-form';
import type { RoomMove } from '../../../domain/tournament/ladder-moves';
import type { LadderPlan } from '../../../domain/tournament/ladder-plan';
import type { LadderRound } from '../../../domain/tournament/ladder-search';
import { differsFromUsualValues } from '../../../domain/tournament/layered-form';
import type { RoomSize } from '../../../domain/tournament/types';
import { NOTHING_TO_PLAN, gamesAgainst, lastResortFlag, sourceOf } from './plan-summary-text';

/**
 * What the Setup panel of a ladder says for this form and head count: the numbers the app worked out, each with who set
 * it and why, the grid of rooms by rounds with who moves where, the flags in words, and whether the form differs from the
 * usual values; or why there is no ladder (the words generation refuses with), or that it waits for a head count. Pure.
 */

/** One number of the plan as the list shows it. */
export interface LadderNumber {
  key: 'play' | 'inLadder' | 'outAtTable' | 'bracketRounds' | 'games';
  label: string;
  value: string;
  source: string;
}

/** One room of one round; in head to head, one ladder round's matches. */
export interface LadderBox {
  /** "Room 2" in a ladder round ("11 matches" in head to head); in the ending, the round's own name. */
  name: string;
  seats: number;
  /** "2 up · 3 stay · 2 out"; in full rooms of teams "1 up two rooms · 1 stay · 2 down". */
  goes: string;
  /** The room is not there in the next round. */
  ends: boolean;
  /**
   * On the bottom room of a ladder round: the round's name, the number out in the plan, the number as typed ('' for
   * none), the least that can be typed (0 in head to head and in full rooms of teams, where a round may send nobody
   * out) and, in full rooms of teams, the two rooms the number is the total of ("Rooms 5 and 6").
   */
  out: { round: string; planned: number; typed: string; least: number; from?: string } | null;
}

export interface LadderColumn {
  title: string;
  /** One entry per row of the grid (`LadderGridModel.rows`): null where the round has no such room. */
  boxes: Array<LadderBox | null>;
  /** Players out of the ladder after this round. */
  out: number;
}

export interface LadderGridModel {
  /** "Room 1" (the top) to "Room k"; in head to head "Matches", then "Room 2" for the two-room stage. */
  rows: string[];
  columns: LadderColumn[];
}

export type LadderSummary =
  | { kind: 'waiting'; message: string }
  | {
      kind: 'refused';
      message: string;
      /** The numbers typed out of a round, so that one can be cleared while the ladder is refused. */
      typedOutCounts: TypedLine[];
    }
  | {
      kind: 'ready';
      heading: string;
      numbers: LadderNumber[];
      flags: string[];
      grid: LadderGridModel;
      /** Numbers typed out of a round this plan does not have. */
      noLongerApply: TypedLine[];
      /** The form's table rounds, Semis or Finals format differ from the usual values. */
      differsFromUsual: boolean;
    };

/** The one line over a plan: who plays, the ladder, who is out at the table, and the games. Setup puts the registered before it. */
export function ladderHeading(plan: LadderPlan): string {
  // Nobody out at the table (no pooling phase, everyone who plays goes on) is not worth a figure.
  const out = plan.outAtTable > 0 ? ` · ${plan.outAtTable} out at the table` : '';
  return `${plan.play.value} expected to play · ${plan.inLadder.value} in the ladder${out} · ${plan.games} games`;
}

function numbersOf(plan: LadderPlan, gamesTarget: string, entryRound: boolean): LadderNumber[] {
  return [
    { key: 'play', label: 'Expected to play', value: `${plan.play.value}`, source: sourceOf(plan.play) },
    {
      key: 'inLadder',
      label: 'In the ladder',
      value: `${plan.inLadder.value}`,
      source: sourceOf(plan.inLadder),
    },
    ...(plan.outAtTable > 0
      ? [
          {
            key: 'outAtTable' as const,
            label: 'Out at the table',
            value: `${plan.outAtTable}`,
            source: `the ${plan.play.value} who play less the ${plan.inLadder.value} in the ladder`,
          },
        ]
      : []),
    {
      key: 'bracketRounds',
      label: 'Bracket rounds',
      value: `${plan.bracketRounds.value}`,
      source: sourceOf(plan.bracketRounds),
    },
    {
      key: 'games',
      label: 'Games',
      value: `${plan.games}`,
      source:
        gamesAgainst(plan.games, gamesTarget) ??
        `the whole tournament, ${entryRound ? 'the warm-up and the entry round' : 'the table'} included, as the formats count them`,
    },
  ];
}

/** The plan's flags in words: rooms of a size outside the normal ones, and rounds that cut over half of the bottom room. */
export function ladderFlags(plan: LadderPlan, roomSize: RoomSize): string[] {
  const flags: string[] = [];
  if (plan.lastResortRooms > 0) flags.push(lastResortFlag(plan.lastResortRooms, roomSize));
  if (plan.overHalfRounds > 0) {
    const rounds = plan.overHalfRounds === 1 ? '1 round' : `${plan.overHalfRounds} rounds`;
    flags.push(`${rounds} where the bottom room loses more than half of its players`);
  }
  return flags;
}

const goesText = (move: RoomMove): string =>
  [
    [move.upTwo ?? 0, 'up two rooms'],
    [move.up, 'up'],
    [move.stay, 'stay'],
    [move.down, 'down'],
    [move.out, 'out'],
  ]
    .filter(([count]) => count !== 0)
    .map(([count, word]) => `${count} ${word}`)
    .join(' · ');

const roundName = (firstRound: number, index: number): string => `Round ${firstRound + index}`;

/** A ladder round of rooms of two: head to head. */
const roomsOfTwo = (round: LadderRound): boolean => round.rooms.every((move) => move.size === 2);

/** A ladder round of full rooms of teams: its winners move up two rooms. */
const winnersGoUpTwo = (round: LadderRound): boolean => round.rooms.some((move) => move.upTwo !== undefined);

/** "Rooms 5 and 6" when the teams a round sends out are from two rooms. */
function twoRoomsOut(round: LadderRound): string | undefined {
  const rooms = round.rooms.flatMap((move, room) => (move.out > 0 ? [room + 1] : []));
  return rooms.length === 2 ? `Rooms ${rooms[0]} and ${rooms[1]}` : undefined;
}

/** A head-to-head ladder round in one box: its matches, and the losers of its two lowest out, or nobody. */
function matchesBox(round: LadderRound, out: NonNullable<LadderBox['out']>): LadderBox {
  const matches = round.rooms.length;
  return {
    name: `${matches} matches`,
    seats: 2 * matches,
    goes: round.out > 0 ? `the losers of Rooms ${matches - 1} and ${matches} go out` : 'nobody out',
    ends: false,
    out: { ...out, least: 0 },
  };
}

/** The rooms of a ladder round of more than two, in the rows of the grid. */
function roomBoxes(
  round: LadderRound,
  rows: string[],
  roomsNext: number,
  out: NonNullable<LadderBox['out']>,
): Array<LadderBox | null> {
  const from = twoRoomsOut(round);
  const roundOut = { ...out, least: winnersGoUpTwo(round) ? 0 : out.least, ...(from ? { from } : {}) };
  return rows.map((name, room): LadderBox | null => {
    const move = round.rooms[room];
    if (!move) return null;
    return {
      name,
      seats: move.size,
      goes: goesText(move),
      ends: room >= roomsNext,
      out: room === round.rooms.length - 1 ? roundOut : null,
    };
  });
}

/** The rooms of every ladder round, in a column each: in head to head, one box of matches per round. */
function ladderColumns(
  plan: LadderPlan,
  firstRound: number,
  rows: string[],
  typedText: string,
): LadderColumn[] {
  const typed = new Map(parseTypedLines(typedText).map((line) => [line.name, line.value]));
  return plan.rounds.map((round, index) => {
    const title = roundName(firstRound, index);
    const out = { round: title, planned: round.out, typed: typed.get(title) ?? '', least: 1 };
    const roomsNext = plan.rounds[index + 1]?.rooms.length ?? 2;
    const boxes = roomsOfTwo(round)
      ? rows.map((_, row) => (row === 0 ? matchesBox(round, out) : null))
      : roomBoxes(round, rows, roomsNext, out);
    return { title, boxes, out: round.out };
  });
}

/** The two-room stage, Semi-Final B and the Final. */
function endingColumns(plan: LadderPlan, firstRound: number, rows: string[]): LadderColumn[] {
  const { room, fromSemiFinalA, fromRoom2, fromSemiFinalB } = plan.ending;
  const box = (name: string, goes: string): LadderBox => ({
    name,
    seats: room,
    goes,
    ends: false,
    out: null,
  });
  const column = (title: string, boxes: LadderBox[], out: number): LadderColumn => ({
    title,
    boxes: rows.map((_, row) => boxes[row] ?? null),
    out,
  });
  const stage = roundName(firstRound, plan.rounds.length);
  return [
    column(
      stage,
      [
        box('Semi-Final A', `${fromSemiFinalA} to the Final · ${room - fromSemiFinalA} to Semi-Final B`),
        box(`${stage} - Room 2`, `${fromRoom2} to Semi-Final B · ${room - fromRoom2} out`),
      ],
      room - fromRoom2,
    ),
    column(
      'Semi-Final B',
      [box('Semi-Final B', `${fromSemiFinalB} to the Final · ${room - fromSemiFinalB} out`)],
      room - fromSemiFinalB,
    ),
    column('Final', [box('Final', 'the title is decided here')], 0),
  ];
}

/** The rows of the grid: a room each, the top first; in head to head, the matches and the two-room stage's Room 2. */
function rowsOf(plan: LadderPlan): string[] {
  if (plan.rounds.every(roomsOfTwo)) return ['Matches', 'Room 2'];
  const count = Math.max(...plan.rounds.map((round) => round.rooms.length));
  return Array.from({ length: count }, (_, index) => `Room ${index + 1}`);
}

/** The grid: a column per bracket round and a row per room, the top room first; in head to head, a box per round. */
export function ladderGridOf(plan: LadderPlan, firstRound: number, typedOutCounts = ''): LadderGridModel {
  const rows = rowsOf(plan);
  return {
    rows,
    columns: [
      ...ladderColumns(plan, firstRound, rows, typedOutCounts),
      ...endingColumns(plan, firstRound, rows),
    ],
  };
}

/** The summary of the ladder for this form and head count (null before a roster is loaded). */
export function ladderSummary(
  form: LadderForm,
  registered: number | null,
  /** The number of the first ladder round when the tournament is under way and numbers it itself. */
  firstRoundNumber?: number,
): LadderSummary {
  const format = getGameFormat(form.gameFormat);
  if (!format || registered === null) return { kind: 'waiting', message: NOTHING_TO_PLAN };
  const planned = planLadderFor(form, registered, firstRoundNumber);
  if (!planned.ok) {
    return {
      kind: 'refused',
      message: planned.message,
      typedOutCounts: parseTypedLines(form.ladderOutCounts),
    };
  }
  const { plan, roomSize, firstRound } = planned;
  const unused = plan.outCounts
    .filter((entry) => !entry.applies)
    .map((entry) => ({ name: roundName(firstRound, entry.round), value: `${entry.out}` }));
  return {
    kind: 'ready',
    heading: `${registered} registered · ${ladderHeading(plan)}`,
    numbers: numbersOf(plan, form.gamesTarget, formHasEntryRound(form)),
    flags: ladderFlags(plan, roomSize),
    grid: ladderGridOf(plan, firstRound, form.ladderOutCounts),
    noLongerApply: [...planned.orphans, ...unused],
    differsFromUsual: differsFromUsualValues(form, registered),
  };
}

/** The placeholders of the typed fields: the number the app works out, given what else is typed ("automatic" when there is no plan). */
export function ladderPlaceholders(
  form: LadderForm,
  registered: number | null,
  /** The number of the first ladder round when the tournament is under way and numbers it itself. */
  firstRoundNumber?: number,
): Record<'play' | 'inLadder' | 'bracketRounds', string> {
  const automatic = 'automatic';
  const none = { play: automatic, inLadder: automatic, bracketRounds: automatic };
  if (registered === null) return none;
  const planned = planLadderFor(form, registered, firstRoundNumber);
  if (!planned.ok) return none;
  const { plan } = planned;
  return {
    play: `${plan.play.value}`,
    inLadder: `${plan.inLadder.value}`,
    bracketRounds: `${plan.bracketRounds.value}`,
  };
}
