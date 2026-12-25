import { poolingPlaceBestText } from '../../../domain/tournament/best-place';
import { deriveRoomSize, getGameFormat, unitLabelPluralLower } from '../../../domain/tournament/formats';
import { ordinal } from '../../../lib/ordinal';
import {
  HEAD_TO_HEAD_TOP_LEVELS,
  HEAD_TO_HEAD_WORDS,
} from '../../../domain/tournament/layered-plan-head-to-head';
import { headToHeadRooms, type LevelRound } from '../../../domain/tournament/layered-search';
import {
  cleanAlternativesFor,
  differsFromUsualValues,
  parseTopCounts,
  planLayeredFor,
  type LayeredForm,
  type TopCountLine,
} from '../../../domain/tournament/layered-form';
import { fullRoomTopLevels, type LayeredPlan } from '../../../domain/tournament/layered-plan';
import type { RoomSize } from '../../../domain/tournament/types';
import { NOTHING_TO_PLAN, gamesAgainst, lastResortFlag, roomsWord, sourceOf } from './plan-summary-text';

/**
 * What the Setup panel of a layered bracket says for this form and head count: the numbers the app worked out, each with
 * who set it and why, the grid of rounds by levels, the flags in words, and whether the form differs from the usual
 * values; or why there is no bracket (the words generation refuses with), or that it waits for a head count. Pure.
 */

/** One number of the plan as the list shows it. */
export interface SummaryNumber {
  key: 'play' | 'inBracket' | 'levels' | 'topLevel' | 'bracketRounds' | 'games';
  label: string;
  value: string;
  /** "the app's: <reason>", "yours", or "yours: <what the app made of it>". */
  source: string;
}

/** A room of a cell: its seats and the top places that go on (null for the Final, where the title is decided). */
export interface GridRoom {
  seats: number;
  top: number | null;
}

/** What one level plays in one round. `name` is the level's own, or a semi-final's or the Final's. */
export interface GridCell {
  name: string;
  rooms: GridRoom[];
  /** Where the top places go when it is not the next round of the same level, or what the others do. */
  note: string;
}

export interface GridColumn {
  title: string;
  /** One entry per row of the grid (`SummaryGrid.rows`): null where the level plays nothing this round. */
  cells: Array<GridCell | null>;
  /** Players sitting out this round, waiting for Semi-Final B. */
  waiting: number;
  /** Players out of the bracket after this round. */
  out: number;
}

export interface SummaryGrid {
  /** The levels, the top level first. */
  rows: string[];
  columns: GridColumn[];
}

/** One level of one bracket round, with the top places of each room the plan gives it and what was typed for it. */
export interface TopCountRow {
  /** "Round 6 - Middle": the name the typed line is kept under. */
  name: string;
  /** The top places of each room in the plan: the typed number where one was typed. */
  top: number;
  /** The number as typed, '' for none. */
  typed: string;
}

/** What the first semi-final's others do in the plan, and what was typed. */
export interface SemiOthersRow {
  value: 'play-on' | 'wait' | 'last-semi';
  typed: '' | 'play-on' | 'wait';
  /** Typed, and the first semi-final is in the last round: its others go to Semi-Final B whatever is chosen. */
  noLongerApplies: boolean;
}

export type LayeredSummary =
  | { kind: 'waiting'; message: string }
  | {
      kind: 'refused';
      message: string;
      /** What was typed for the top places of each room, so that it can be cleared while the bracket is refused. */
      typedTopCounts: TopCountLine[];
    }
  | {
      kind: 'ready';
      heading: string;
      numbers: SummaryNumber[];
      flags: string[];
      grid: SummaryGrid;
      topCounts: TopCountRow[];
      /** Typed top places of each room for a round or level this plan does not have. */
      noLongerApply: TopCountLine[];
      semiOthers: SemiOthersRow;
      /**
       * In head to head, where no top places are typed: a line per round with best losers ("Round 5 - Lower: the 4
       * best-placed losers go on (by pooling place)"); null in rooms of more than two.
       */
      bestLosers: string[] | null;
      /** A line per round the top level rests, in head to head; else none. */
      rests: string[];
      /** With best losers in head to head, the warning that names what runs without them; else null. */
      lastResort: string | null;
      /** The form's table rounds, Semis or Finals format differ from the usual values. */
      differsFromUsual: boolean;
    };

/** The games, as a number of the list when "Games in all" is typed: the heading has them in any case. */
function gamesNumbersOf(plan: LayeredPlan, gamesTarget: string): SummaryNumber[] {
  const source = gamesAgainst(plan.games, gamesTarget);
  return source ? [{ key: 'games', label: 'Games', value: `${plan.games}`, source }] : [];
}

function numbersOf(plan: LayeredPlan): SummaryNumber[] {
  const levels = plan.levels.map((level) => `${level.name} ${level.players}`).join(' · ');
  return [
    { key: 'play', label: 'Expected to play', value: `${plan.play.value}`, source: sourceOf(plan.play) },
    {
      key: 'inBracket',
      label: 'In the bracket',
      value: `${plan.inBracket.value}`,
      source: sourceOf(plan.inBracket),
    },
    {
      key: 'levels',
      label: 'Levels',
      value: `${plan.levelCount.value}: ${levels}`,
      source: sourceOf(plan.levelCount),
    },
    { key: 'topLevel', label: 'Top level', value: `${plan.topLevel.value}`, source: sourceOf(plan.topLevel) },
    {
      key: 'bracketRounds',
      label: 'Bracket rounds',
      value: `${plan.bracketRounds.value}`,
      source: sourceOf(plan.bracketRounds),
    },
  ];
}

/**
 * The plan's flags in words: rooms of a size outside the normal ones, and rooms where more than half do not stay. `units`
 * is the format's plural unit ("teams"), "players" by default.
 */
export function layeredFlags(plan: LayeredPlan, roomSize: RoomSize, units = 'players'): string[] {
  const flags: string[] = [];
  if (plan.lastResortRooms > 0) flags.push(shortRoomsFlag(plan.lastResortRooms, roomSize, units));
  if (plan.longShotRooms > 0) {
    flags.push(
      `${roomsWord(plan.longShotRooms)} where more than half of the ${units} do not stay in their level`,
    );
  }
  return flags;
}

/** With full rooms the rooms one short (the Lower level's first round with everyone in), else the rooms of a last-resort size. */
function shortRoomsFlag(rooms: number, roomSize: RoomSize, units: string): string {
  if (!roomSize.fullRooms) return lastResortFlag(rooms, roomSize);
  return `${roomsWord(rooms)} of ${roomSize.ideal - 1} ${units}, one short of a full room, so that everyone who plays is in the bracket`;
}

/** The best of a place a level sends: "the best 3rd place", "the 2 best 3rd places", or '' when none. */
function bestWords(level: LevelRound): string {
  const place = ordinal(level.top + 1);
  if (level.best === 0) return '';
  return level.best === 1 ? `the best ${place} place` : `the ${level.best} best ${place} places`;
}

const roomsOfTwo = (level: LevelRound): boolean => level.rooms.every((seats) => seats === 2);

/** What the best losers of a level of rooms of two do: "the 4 best-placed losers go on (by pooling place)". */
const bestLosersWords = (level: LevelRound): string =>
  poolingPlaceBestText({ count: level.best, place: 2 }, true);

/** A level of rooms of two: the winners stay (or go to Semi-Final B), the best losers by pooling place with them. */
function headToHeadNote(level: LevelRound): string {
  const best = level.best > 0 ? bestLosersWords(level) : '';
  if (level.topGoes === 'stay') return best;
  const winners = level.rooms.length === 1 ? 'the winner goes' : 'the winners go';
  return `${winners} to Semi-Final B${best ? `; ${best}` : ''}`;
}

function levelNote(level: LevelRound): string {
  if (roomsOfTwo(level)) return headToHeadNote(level);
  const best = bestWords(level);
  const goes = level.best === 1 ? 'goes' : 'go';
  if (level.topGoes === 'stay') return best ? `${best} ${goes} on with the top ${level.top}` : '';
  const top = level.rooms.length === 1 ? `the top ${level.top}` : `the top ${level.top} of each room`;
  return `${top}${best ? ` and ${best}` : ''} go to Semi-Final B`;
}

/** The room on top of the short bracket planned for this form and head count, or undefined when it is not one. */
export function shortTopRoom(form: LayeredForm, registered: number | null): number | undefined {
  const planned = registered === null ? null : planLayeredFor(form, registered);
  return planned?.ok && planned.plan.short ? planned.plan.finalPlayers : undefined;
}

/** The hint under "Top level": the top levels the format's room size allows, or the one a short bracket has. */
export function topLevelHint(form: Pick<LayeredForm, 'gameFormat'>, shortRoom?: number): string {
  if (shortRoom)
    return `One full room (${shortRoom} ${unitLabelPluralLower(form.gameFormat)}): a short bracket.`;
  const format = getGameFormat(form.gameFormat);
  const roomSize = format && deriveRoomSize(format);
  if (roomSize && headToHeadRooms(roomSize)) {
    const [small, middle, large] = HEAD_TO_HEAD_TOP_LEVELS;
    return `${small}, ${middle} or ${large} ${unitLabelPluralLower(form.gameFormat)}.`;
  }
  if (!roomSize?.fullRooms) return 'Two equal rooms (12, 14 or 16 players), or one full room.';
  const { tops, mostRooms } = fullRoomTopLevels(roomSize);
  const [one, two, most] = tops;
  return `One, two or ${mostRooms} full rooms (${one}, ${two} or ${most} ${unitLabelPluralLower(form.gameFormat)}).`;
}

function levelCell(level: LevelRound): GridCell {
  return {
    name: level.level,
    rooms: level.rooms.map((seats) => ({ seats, top: level.top })),
    note: levelNote(level),
  };
}

const SEMI_A_NOTE: Record<'play-on' | 'wait' | 'last-semi', string> = {
  'play-on': 'the others play on in the level below',
  wait: 'the others wait for Semi-Final B',
  'last-semi': 'the others go to Semi-Final B',
};

/** In head to head Semi-Final A is one match: its one loser. */
const SEMI_A_LOSER_NOTE: Record<'play-on' | 'wait' | 'last-semi', string> = {
  'play-on': 'the loser plays on in the level below',
  wait: 'the loser waits for Semi-Final B',
  'last-semi': 'the loser goes to Semi-Final B',
};

/** The grid: a column per round and a row per level; Semi-Final A takes the top row in its round, Semi-Final B and the Final close it. */
export function gridOf(plan: LayeredPlan, firstRound: number): SummaryGrid {
  const rows = plan.levels.map((level) => level.name);
  const rowOf = (name: string): number => rows.indexOf(name as (typeof rows)[number]);
  const full = plan.finalPlayers;
  const columns: GridColumn[] = plan.rounds.map((round, index) => {
    const cells: Array<GridCell | null> = rows.map(() => null);
    for (const level of round.levels) cells[rowOf(level.level)] = levelCell(level);
    const resting = round.resting?.level;
    if (resting) cells[rowOf(resting)] = { name: resting, rooms: [], note: 'rests this round' };
    if (round.firstSemiFinal) {
      cells[0] = {
        name: 'Semi-Final A',
        rooms: [{ seats: full, top: plan.firstSemiFinal.toFinal }],
        note: (full === 2 ? SEMI_A_LOSER_NOTE : SEMI_A_NOTE)[round.firstSemiFinal.others],
      };
    }
    return { title: `Round ${firstRound + index}`, cells, waiting: round.waiting, out: round.out };
  });
  const closing = (title: string, top: number | null, note: string): GridColumn => ({
    title,
    cells: rows.map((_, row) => (row === 0 ? { name: title, rooms: [{ seats: full, top }], note } : null)),
    waiting: 0,
    out: top === null ? 0 : full - top,
  });
  const lastToFinal = plan.lastSemiFinal.toFinal;
  columns.push(closing('Semi-Final B', lastToFinal, ''), closing('Final', null, 'the title is decided here'));
  return { rows, columns };
}

const topCountName = (firstRound: number, round: number, level: string): string =>
  `Round ${firstRound + round} - ${level}`;

/** A row for every level of every round the plan has (the first semi-final's room has no choice of its own). */
function topCountRowsOf(plan: LayeredPlan, firstRound: number, typedText: string): TopCountRow[] {
  const typed = new Map(parseTopCounts(typedText).map((line) => [line.name, line.top]));
  return plan.rounds.flatMap((round, index) =>
    round.levels.map((level) => {
      const name = topCountName(firstRound, index, level.level);
      return { name, top: level.top, typed: typed.get(name) ?? '' };
    }),
  );
}

/** In head to head, a line per level round with best losers; null in rooms of more than two. */
function bestLosersOf(plan: LayeredPlan, firstRound: number, roomSize: RoomSize): string[] | null {
  if (!headToHeadRooms(roomSize)) return null;
  return plan.rounds.flatMap((round, index) =>
    round.levels
      .filter((level) => level.best > 0)
      .map((level) => `${topCountName(firstRound, index, level.level)}: ${bestLosersWords(level)}`),
  );
}

/** In head to head, a line per rest: whose losers join the level below after it, and what can already start. */
function restsOf(plan: LayeredPlan, firstRound: number): string[] {
  return plan.rounds.flatMap((round, index) => {
    if (!round.resting) return [];
    const { level } = round.resting;
    const before = topCountName(firstRound, index - 1, level);
    const joins = topCountName(firstRound, index + 1, plan.levels[1].name);
    const next = plan.rounds[index + 1].firstSemiFinal
      ? 'Semi-Final A'
      : topCountName(firstRound, index + 1, level);
    return [
      `Round ${firstRound + index}: the ${level} rests. The losers of ${before} join ${joins}; ${next} can start as soon as ${before} is done.`,
    ];
  });
}

/** "6", "6 or 7", "5, 6 or 7". */
const joinWithOr = (values: number[]): string =>
  values.length < 2 ? values.join() : `${values.slice(0, -1).join(', ')} or ${values[values.length - 1]}`;

/**
 * The warning of a head-to-head plan with best losers: the numbers of bracket rounds and the sizes that run without
 * them. With three levels none are looked for: each such plan takes too long to try many.
 */
function lastResortOf(
  form: LayeredForm,
  registered: number,
  plan: LayeredPlan,
  firstRoundNumber?: number,
): string {
  if (plan.levels.length === 3) return HEAD_TO_HEAD_WORDS.lastResort;
  const { rounds, sizes } = cleanAlternativesFor(form, registered, firstRoundNumber);
  const ways = [
    rounds.length > 0 ? `${joinWithOr(rounds)} bracket rounds at this size` : '',
    sizes ? `${sizes} in the bracket` : '',
  ].filter(Boolean);
  return ways.length > 0
    ? HEAD_TO_HEAD_WORDS.lastResortWithout(ways.join(', or '))
    : HEAD_TO_HEAD_WORDS.lastResortEverywhere;
}

/** The typed lines whose round or level the plan does not have: lines that name no round of a bracket, and typed numbers the plan marks as not applying. */
function noLongerApplyOf(plan: LayeredPlan, firstRound: number, orphans: TopCountLine[]): TopCountLine[] {
  const unused = plan.topCounts
    .filter((entry) => !entry.applies)
    .map((entry) => ({ name: topCountName(firstRound, entry.round, entry.level), top: `${entry.top}` }));
  return [...orphans, ...unused];
}

/** The one line over a plan: who plays, the bracket, who is out at the table, and the games. Setup puts the registered before it. */
export function planHeading(plan: LayeredPlan): string {
  // Nobody out at the table (no pooling phase, everyone who plays goes on) is not worth a figure.
  const out = plan.outAtTable > 0 ? ` · ${plan.outAtTable} out at the table` : '';
  return `${plan.play.value} expected to play · ${plan.inBracket.value} in the bracket${out} · ${plan.games} games`;
}

/** The summary of the layered bracket for this form and head count (null before a roster is loaded). */
export function layeredSummary(
  form: LayeredForm,
  registered: number | null,
  /** The number of the first bracket round when the tournament is under way and numbers it itself. */
  firstRoundNumber?: number,
): LayeredSummary {
  const format = getGameFormat(form.gameFormat);
  if (!format || registered === null) return { kind: 'waiting', message: NOTHING_TO_PLAN };
  const planned = planLayeredFor(form, registered, firstRoundNumber);
  if (!planned.ok) {
    return {
      kind: 'refused',
      message: planned.message,
      typedTopCounts: parseTopCounts(form.layeredTopCounts),
    };
  }
  const { plan, roomSize, firstRound } = planned;
  const bestLosers = bestLosersOf(plan, firstRound, roomSize);
  return {
    kind: 'ready',
    heading: `${registered} registered · ${planHeading(plan)}`,
    numbers: [...numbersOf(plan), ...gamesNumbersOf(plan, form.gamesTarget)],
    flags: layeredFlags(plan, roomSize, unitLabelPluralLower(form.gameFormat)),
    grid: gridOf(plan, firstRound),
    topCounts: topCountRowsOf(plan, firstRound, form.layeredTopCounts),
    noLongerApply: noLongerApplyOf(plan, firstRound, planned.orphans),
    semiOthers: {
      value: plan.semiOthers.value,
      typed: form.layeredSemiOthers,
      noLongerApplies: form.layeredSemiOthers !== '' && plan.semiOthers.value === 'last-semi',
    },
    bestLosers,
    rests: restsOf(plan, firstRound),
    lastResort: bestLosers?.length ? lastResortOf(form, registered, plan, firstRoundNumber) : null,
    differsFromUsual: differsFromUsualValues(form, registered),
  };
}

/** The placeholders of the typed fields: the number the app works out, given what else is typed ("automatic" when there is no plan). */
export function layeredPlaceholders(
  form: LayeredForm,
  registered: number | null,
): Record<Exclude<SummaryNumber['key'], 'games'>, string> {
  const automatic = 'automatic';
  const none = {
    play: automatic,
    inBracket: automatic,
    levels: automatic,
    topLevel: automatic,
    bracketRounds: automatic,
  };
  if (registered === null) return none;
  const planned = planLayeredFor(form, registered);
  if (!planned.ok) return none;
  const { plan } = planned;
  return {
    play: `${plan.play.value}`,
    inBracket: `${plan.inBracket.value}`,
    levels: `${plan.levelCount.value}`,
    topLevel: `${plan.topLevel.value}`,
    bracketRounds: `${plan.bracketRounds.value}`,
  };
}
