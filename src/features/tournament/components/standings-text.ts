import { largestRoomSize, roomPointsByPlace } from '../../../domain/tournament/room-results';
import { rankingPoints, sameTableStanding } from '../../../domain/tournament/standing-compare';
import { unitDisplay } from '../../../domain/tournament/roster';
import {
  forfeitWinIsTieWin,
  ranksHeadToHeadFirst,
  scalesLargerRooms,
  sweepsHeadToHead,
  usesScaledPoints,
} from '../../../domain/tournament/rule-versions';
import { getGameFormat } from '../../../domain/tournament/formats';
import { matchResultSettings } from '../../../domain/tournament/match-results';
import { scoresMatchPerRound } from '../../../domain/tournament/rule-versions';
import { formatStandingValue } from '../../../domain/tournament/scoring';
import {
  isCountedRound,
  type StandingsDisplay,
  type StandingsDisplayTable,
} from '../../../domain/tournament/standings-display';
import type { StandingRoundResult, TieBreakNote, TournamentState } from '../../../domain/tournament/types';
import { ordinal, placeOrdinal } from '../../../lib/ordinal';
import { groupExitCutSentence } from './group-exit-text';

/** Where the standings are: how many rounds are in, that they are final, or when they start. */
export function standingsProgressSentence(display: StandingsDisplay): string {
  if (display.phase === 'upcoming') return `Standings start after Round ${display.firstCountedRoundNum}.`;
  if (display.phase === 'final') return 'These are the final standings.';
  return `After ${display.roundsDone} of ${display.roundsTotal} rounds.`;
}

/** "1st = 10, 2nd = 8, …": the places of a room with what each earns. */
function placesList(points: readonly number[]): string {
  return points.map((value, index) => `${ordinal(index + 1)} = ${value}`).join(', ');
}

/** The sizes of the rooms played in counted rounds that read the points table scaled, largest first. */
function scaledRoomSizes(state: TournamentState, largestRoom: number): number[] {
  const sizes = state.rounds.filter(isCountedRound).flatMap((round) => round.rooms);
  const largerToo = scalesLargerRooms(state);
  const isScaled = (size: number) => size >= 2 && (size < largestRoom || (largerToo && size > largestRoom));
  return [...new Set(sizes)].filter(isScaled).sort((a, b) => b - a);
}

/** One sentence per scaled room size of the counted rounds, for a tournament that scales points to the room. */
function scaledRoomSentences(state: TournamentState, largestRoom: number): string[] {
  return scaledRoomSizes(state, largestRoom).map(
    (size) =>
      `In a room of ${size}: ${placesList(roomPointsByPlace(state, size))} (places spread evenly between first and last).`,
  );
}

/**
 * "Each round is scored by the points gap of its games added up: W, a win by more than 100 = 3 · TW, …" from the
 * tournament's own values (`pointsVersion` 6; earlier "Each game is scored by the points gap", then "A round's games
 * add up." when the rounds have several games), then the Best of 3 mapping when the group rounds have one.
 */
function matchResultsSentence(state: TournamentState): string {
  const settings = matchResultSettings(state);
  if (!settings) return '';
  const [win, tieWin, tieLoss, loss] = settings.points;
  const margin = settings.tieMargin;
  const tie = formatStandingValue((tieWin + tieLoss) / 2);
  const groupRounds = state.rounds.filter((round) => round.isGroupStage || round.isQual || round.isSwiss);
  const bestOf = groupRounds.some((round) => round.bestOf !== undefined)
    ? ' A Best of 3 counts as one match: 2–0 is a win, 2–1 a tie win.'
    : '';
  const perRound = scoresMatchPerRound(state);
  const summed =
    !perRound && groupRounds.some((round) => round.bestOf === undefined && (round.numGames ?? 1) > 1)
      ? " A round's games add up."
      : '';
  const scored = perRound
    ? 'Each round is scored by the points gap of its games added up'
    : 'Each game is scored by the points gap';
  const equal = perRound ? 'equal totals' : 'equal scores';
  return `${scored}: W, a win by more than ${margin} = ${win} · TW, a win by ${margin} or less = ${tieWin} · TL, a loss by ${margin} or less = ${tieLoss} · L, a loss by more than ${margin} = ${loss} · T, ${equal} = ${tie}.${bestOf}${summed}`;
}

function pointsSentence(state: TournamentState): string {
  const { scoring, roomSize } = state.gamemodeConfig;
  if (scoring === 'match-results' && matchResultSettings(state)) return matchResultsSentence(state);
  const largestRoom = largestRoomSize(state);
  const points = roomPointsByPlace(state, largestRoom);
  if (roomSize?.max === 2)
    return `Each counted round, a win earns ${points[0]} points and a loss ${points[1]}.`;
  const places = placesList(points);
  const source = scoring === 'positional-points' ? " from the organiser's table" : '';
  if (usesScaledPoints(state)) {
    return [
      `Each counted round, your place in your room earns points${source}: ${places}.`,
      ...scaledRoomSentences(state, largestRoom),
    ].join(' ');
  }
  if (scoring === 'positional-points') {
    return `Each counted round, your place in your room earns points from the organiser's table: ${places}.`;
  }
  const sizeNote = roomSize && roomSize.min === roomSize.max ? '' : ', whatever the size of your room';
  return `Each counted round, your place in your room earns points: ${places}${sizeNote}.`;
}

/**
 * What a bye is worth, as the start of a sentence: a tie win in a Swiss or qualification table scored by match results,
 * else a win. From `pointsVersion` 4 under match results a win against an absent opponent is a tie win too.
 */
function byeSentence(state: TournamentState, display: StandingsDisplay): string {
  const tieWin = matchResultSettings(state) !== null && !display.perGroup;
  if (tieWin && forfeitWinIsTieWin(state))
    return 'A bye or a win against an absent opponent counts as a tie win;';
  return `A bye counts as a ${tieWin ? 'tie win' : 'win'};`;
}

/** "Round 1 doesn't count." / "Rounds 1–2 don't count."; empty when every round counts. */
function nonCountingSentence(state: TournamentState): string {
  const roundNums = state.rounds.filter((round) => round.excludeFromStandings).map((round) => round.roundNum);
  if (roundNums.length === 0) return '';
  return roundNums.length === 1
    ? `Round ${roundNums[0]} doesn't count.`
    : `Rounds ${roundNums[0]}–${roundNums[roundNums.length - 1]} don't count.`;
}

function cutSentence(display: StandingsDisplay): string {
  const cut = display.tables[0]?.cut ?? null;
  const verb = display.phase === 'final' ? 'qualified' : 'go through';
  if (display.groupExit && (display.groupExit.mode !== 'per-group' || cut !== null)) {
    return groupExitCutSentence(display.groupExit, verb);
  }
  if (cut === null) return display.phase === 'final' ? 'Everyone qualified.' : 'Everyone goes through.';
  return display.perGroup ? `The top ${cut} of each group ${verb}.` : `The top ${cut} ${verb}.`;
}

/**
 * The written explanation of the Standings table, one string per paragraph, starting with where the standings are.
 * Every figure (points per place, the cut, the non-counting rounds) comes from the tournament's own settings.
 */
export function standingsExplanation(state: TournamentState, display: StandingsDisplay): string[] {
  const perMatch = display.perGroup;
  const unit = (getGameFormat(state.gameFormat)?.unitLabel ?? 'Player').toLowerCase();
  return [
    standingsProgressSentence(display),
    pointsSentence(state),
    [
      perMatch
        ? `Groups are ranked by points per match (Pts / match). A bye is not a match. A match against a withdrawn opponent is void. A match against an absent opponent is void for the ${unit} that turned up, unless it has no other counted match: then it counts as a win. The absent ${unit} gets 0 for it.`
        : `${byeSentence(state, display)} a missed round earns 0.`,
      nonCountingSentence(state),
    ]
      .filter(Boolean)
      .join(' '),
    perMatch
      ? `Most points per match ranks first. ${cutSentence(display)}`
      : `Points are added up; most points ranks first. ${cutSentence(display)}`,
    tieBreakSentence(state, display, unit),
  ];
}

const REL_SCORE =
  "your relative score (how you scored compared with your rooms' average, 100% = average), then the organiser's decision.";

/** How units on equal points are ordered: head to head first in a group stage, and from `pointsVersion` 5 in a Swiss or a head-to-head qualification table (only when all of them played each other); room share alone otherwise. */
function tieBreakSentence(state: TournamentState, display: StandingsDisplay, unit: string): string {
  if (display.perGroup)
    return `On equal points per match: first your results against each other, then ${REL_SCORE}`;
  if (sweepsHeadToHead(state))
    return `On equal points: first your results against each other, when all of you have played each other, or when one of you beat (or lost to) every other; then your relative score (how you scored compared with your rooms' average, 100% = average); then the organiser's decision. Once a ${unit} is placed, the others are compared again from the start.`;
  if (ranksHeadToHeadFirst(state))
    return `On equal points: first your results against each other, when all of you have played each other, then ${REL_SCORE}`;
  return "On equal points, the tie-break is how you scored compared with your rooms' average (100% = an average score in your room).";
}

export interface StandingsHeads {
  /** The round sub-header over the place cell: a result code under match results. */
  rank: string;
  points: string;
  tieBreak: string;
  /** The hover on the tie-break head, in a table whose cells name what placed each unit (`tieBreakCell`). */
  tieBreakTitle?: string;
}

/**
 * The column heads of a standings table. A group stage with per-match standings ranks by points per match. The tie-break
 * head carries a hover with the order of the tie-break when the table's cells say what placed each unit (a group
 * stage, or a Swiss or head-to-head qualification table from `pointsVersion` 5: `hasTieBreakNotes`).
 */
export function standingsHeads(state: TournamentState, display: StandingsDisplay): StandingsHeads {
  const tieBreakTitle = hasTieBreakNotes(display)
    ? { tieBreakTitle: tieBreakHeaderTitle(state, display) }
    : {};
  if (!display.perGroup) return { rank: 'Rank', points: 'Points', tieBreak: 'Tie-break', ...tieBreakTitle };
  return {
    rank: matchResultSettings(state) ? 'Result' : 'Rank',
    points: 'Pts / match',
    tieBreak: 'Tie-break',
    ...tieBreakTitle,
  };
}

/** "2 wins", "1 win", "0 wins": a Best of N round's score cell. */
function winsText(wins: number): string {
  return `${wins} ${wins === 1 ? 'win' : 'wins'}`;
}

export interface RoundCells {
  score: string;
  rank: string;
  points: string;
  /** The hover that says why a cell reads as it does, where "W/O" alone would not. */
  title?: string;
}

/** Why a round reads "W/O": the opponent did not turn up, and the unit has no other counted match. */
const ABSENT_BYE_TITLE = 'Bye while likely absent: no points';
const WALKOVER_TITLE = 'Opponent absent: counted as a win, no other match counted';

/** What a counted round without a result of the unit's own was: a match void for it, or a bye (a group stage with per-match standings). */
export type MissedRound = 'void' | 'bye';

/** The matches under a Points cell: "4 played", or "2 played + 2 missed" when a joiner's missed matches count as 0. */
const matchesText = (matches: number, missed = 0): string =>
  missed ? `${matches - missed} played + ${missed} missed` : `${matches} played`;

/**
 * What a row's Points cell shows: points per match like any points value (one decimal at most; two where the entry is
 * marked `averageNeedsHundredths`) with the total and matches under it, or the points total alone.
 */
export function pointsCell(entry: {
  totalFP: number | null;
  matches?: number;
  averagePoints?: number;
  averageNeedsHundredths?: true;
  missedMatches?: number;
}): {
  main: string;
  detail: string | null;
} {
  if (entry.totalFP === null) return { main: '—', detail: null };
  if (entry.matches === undefined || entry.averagePoints === undefined) {
    return { main: formatStandingValue(entry.totalFP), detail: null };
  }
  const total = formatStandingValue(entry.totalFP);
  return {
    main: entry.averageNeedsHundredths
      ? entry.averagePoints.toFixed(2)
      : formatStandingValue(entry.averagePoints),
    detail: `${total} ${total === '1' ? 'pt' : 'pts'} · ${matchesText(entry.matches, entry.missedMatches)}`,
  };
}

/**
 * One counted round of a table row. A bye shows "Bye" and its points; a round the unit missed (a late joiner's)
 * shows "—" throughout: it adds 0 to the total, but the cell says the unit was not there. A round the unit was
 * absent from reads "ABS" with 0 points. A win counted because the opponent was absent reads "W/O" with its points. A Best of N round (`bestOf`, from the round) reads the games won, "2 wins",
 * where a summed round reads its score.
 */
export function roundCells(
  result: StandingRoundResult | undefined,
  absent = false,
  bestOf?: number,
  missed?: MissedRound,
): RoundCells {
  if (absent) return { score: 'ABS', rank: '—', points: '0' };
  if (!result && missed) return { score: missed === 'void' ? 'Void' : 'Bye', rank: '—', points: '—' };
  if (!result) return { score: '—', rank: '—', points: '—' };
  if (result.bye) {
    return {
      score: 'Bye',
      rank: '—',
      points: formatStandingValue(result.points),
      ...(result.absentBye ? { title: ABSENT_BYE_TITLE } : {}),
    };
  }
  if (result.walkover) {
    return {
      score: 'W/O',
      rank: result.results?.length ? result.results.join(' · ') : '—',
      points: formatStandingValue(result.points),
      title: WALKOVER_TITLE,
    };
  }
  return {
    score: scoreText(result.score, bestOf),
    rank: result.results?.length
      ? result.results.join(' · ')
      : result.rank === null
        ? '—'
        : placeOrdinal({ place: result.rank, shared: result.shared === true }),
    points: formatStandingValue(result.points),
  };
}

/** A round's score cell: "—" for a result with no score of its own (points set by hand), else the score or the games won. */
function scoreText(score: number | null, bestOf: number | undefined): string {
  if (score === null) return '—';
  return bestOf === undefined ? String(score) : winsText(score);
}

/** Which kind of missed round a table entry has in a round, if any. */
export function missedRoundOf(
  entry: { voidRounds?: number[]; byeRounds?: number[] },
  roundIndex: number,
): MissedRound | undefined {
  if (entry.voidRounds?.includes(roundIndex)) return 'void';
  return entry.byeRounds?.includes(roundIndex) ? 'bye' : undefined;
}

/** The tie-break to two decimals ("1.37%"), for the hover on the whole percent; "—" without a played round. */
export function formatTieBreakPrecise(roomShare: number | null | undefined): string {
  return roomShare === null || roomShare === undefined ? '—' : `${(roomShare * 100).toFixed(2)}%`;
}

/**
 * Which units show the same points and the same whole tie-break percent as another unit of the list: for them
 * the whole percent does not tell the order, so the cell hints that the hover holds more.
 */
export function sharesWholePercent(
  units: Array<{ points: number | null; share: number | null | undefined }>,
): boolean[] {
  const keyOf = (unit: (typeof units)[number]) =>
    unit.share === null || unit.share === undefined
      ? null
      : `${unit.points === null ? 'none' : formatStandingValue(unit.points)}|${formatTieBreak(unit.share)}`;
  const counts = new Map<string, number>();
  for (const unit of units) {
    const key = keyOf(unit);
    if (key !== null) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return units.map((unit) => {
    const key = keyOf(unit);
    return key !== null && (counts.get(key) ?? 0) > 1;
  });
}

/** The tie-break as a whole percent of the room average ("147%"); "—" when the unit has no played round. */
export function formatTieBreak(roomShare: number | null | undefined): string {
  return roomShare === null || roomShare === undefined ? '—' : `${Math.round(roomShare * 100)}%`;
}

/** A counted round's name in a standings table's header and in a phone row's detail: "Round 3". */
export function standingsRoundLabel(state: TournamentState, roundIndex: number): string {
  return `Round ${state.rounds[roundIndex].roundNum}`;
}

/** `sharesWholePercent` for the entries of one standings table, as every display of it asks. */
export function entriesSharingPercent(entries: StandingsDisplayTable['entries']): boolean[] {
  return sharesWholePercent(
    entries.map((entry) => ({ points: rankingPoints(entry), share: entry.roomShare })),
  );
}

type Entry = StandingsDisplayTable['entries'][number];

/** What the Tie-break cell shows and how it is dressed: muted for no tie and room share, sky for results against each other, gold for the organiser. */
export type TieBreakTone = 'dim' | 'results' | 'room-share' | 'organiser';

export interface TieBreakCell {
  label: string;
  /** The hover, lines split by a line break; undefined for a unit with no result yet. */
  title: string | undefined;
  tone: TieBreakTone;
}

const NUMBER_WORDS = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "three", "ten"; the digits beyond ten. */
function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: readonly string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

const capitalize = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** What every hover of one cell reads from: the table, the unit's row and its note. */
interface HoverContext {
  state: TournamentState;
  table: StandingsDisplayTable;
  entry: Entry;
  note: TieBreakNote;
}

const labelOf = (context: HoverContext, name: string): string => unitDisplay(context.state, name).label;

/** "9 points", "1 point", "1.5 pts per match": what the level units are on, as the table shows it. */
function levelPoints(entry: Entry): string {
  const { main } = pointsCell(entry);
  if (entry.averagePoints !== undefined) return `${main} pts per match`;
  return `${main} ${main === '1' ? 'point' : 'points'}`;
}

/** "Level on 9 points with A and B": the start of every hover but "no tie". */
function levelPhrase(context: HoverContext): string {
  const names = context.note.level.map((name) => labelOf(context, name));
  return `Level on ${levelPoints(context.entry)} with ${joinNames(names)}`;
}

/** " in Round 3", " in Rounds 1 and 3"; nothing when the meetings carry no round. */
function inRounds(state: TournamentState, roundIndexes: readonly number[]): string {
  const nums = roundIndexes.flatMap((index) =>
    state.rounds[index] ? [String(state.rounds[index].roundNum)] : [],
  );
  return nums.length === 0 ? '' : ` in Round${nums.length > 1 ? 's' : ''} ${joinNames(nums)}`;
}

/** "153.4%": one decimal, two where another of `names` would read the same. */
function percentOf(table: StandingsDisplayTable, name: string, names: readonly string[]): string {
  const share = (unitName: string) => table.entries.find((entry) => entry.name === unitName)?.roomShare;
  const own = share(name);
  if (own === null || own === undefined) return '—';
  const tenth = (value: number) => (value * 100).toFixed(1);
  const clash = names.some((other) => {
    const value = share(other);
    return other !== name && value !== null && value !== undefined && tenth(value) === tenth(own);
  });
  return clash ? formatTieBreakPrecise(own) : `${tenth(own)}%`;
}

/** What the unit's own meetings with the level units say: "You beat A and B beat you". */
function meetingsSentence(context: HoverContext): string {
  const parts = context.note.meetings.map(({ opponent, result }) => {
    const name = labelOf(context, opponent);
    if (result === 'beat') return `you beat ${name}`;
    return result === 'lost' ? `${name} beat you` : `you drew with ${name}`;
  });
  return capitalize(joinNames(parts));
}

/** "drew 0–0": the points each took in a meeting that left them level. */
function drewText(points: readonly [number, number]): string {
  return `drew ${formatStandingValue(points[0])}–${formatStandingValue(points[1])}`;
}

/** Why head to head did not decide, for units room share ordered, as the start of a clause: "None of you played each other". */
function notDecidedClause(context: HoverContext): string {
  const { note } = context;
  const size = note.level.length + 1;
  if (note.allMet && size === 2) return `You played each other and ${drewText(note.meetings[0].points)}`;
  if (note.allMet) return 'All of you played each other, but the results left you level';
  if (!note.anyMet) return size === 2 ? "You didn't play each other" : 'None of you played each other';
  const notAll = `not all ${countWord(size)} of you played each other`;
  return note.meetings.length === 0 ? capitalize(notAll) : `${meetingsSentence(context)}, but ${notAll}`;
}

/** How a unit Sweep placed won its place: "beat all three" / "lost to all three", or of the units still below (above) it. */
function sweepClause(
  kind: 'beat-all' | 'lost-to-all',
  over: number,
  size: number,
): { reason: string; place: string } {
  const beat = kind === 'beat-all';
  const whole = over === size;
  const others = whole ? `all ${countWord(over)}` : `the ${countWord(over)} ${beat ? 'below' : 'above'} it`;
  const place = whole ? (beat ? 'first' : 'last') : beat ? 'next' : 'next to last';
  return { reason: `${beat ? 'beat' : 'lost to'} ${others}`, place };
}

/** What Sweep placed before room share: "Kestrel beat all three and goes first; Wren lost to all three and goes last." */
function sweptSentence(context: HoverContext): string {
  const size = context.note.level.length;
  const placed = (context.note.swept ?? []).map(({ name, kind, over }) => {
    const { reason, place } = sweepClause(kind, over, size);
    return `${labelOf(context, name)} ${reason} and goes ${place}`;
  });
  return `${capitalize(placed.join('; '))}.`;
}

/** The units left to room share after Sweep took some out, and whether they met: "Heron and Osprey never played each other". */
function blockClause(context: HoverContext): string {
  const { entry, note } = context;
  const block = note.block ?? [];
  const names = joinNames([entry.name, ...block].map((name) => labelOf(context, name)));
  const met = note.meetings.filter(({ opponent }) => block.includes(opponent));
  if (block.length > 1) return `${names} did not all play each other`;
  return met.length === 0
    ? `${names} never played each other`
    : `${names} played each other and ${drewText(met[0].points)}`;
}

/** "relative score decides: 153.4% (Space Jam 151.1%, Rotisserie otter 129.7%).": the figures room share ordered them by. */
function roomShareSentence(context: HoverContext): string {
  const { entry, note, table } = context;
  const others = note.block ?? [];
  const names = [entry.name, ...others];
  const rest = others.map((name) => `${labelOf(context, name)} ${percentOf(table, name, names)}`);
  return `relative score decides: ${percentOf(table, entry.name, names)}${rest.length ? ` (${rest.join(', ')})` : ''}.`;
}

function roomShareTitle(context: HoverContext): string {
  const reason = context.note.swept?.length
    ? `${sweptSentence(context)} ${blockClause(context)}`
    : notDecidedClause(context);
  return `${levelPhrase(context)}. ${reason}, so ${roomShareSentence(context)}`;
}

/** The units of the block that nothing but the organiser separates from this one (level on points, room share and head to head). */
function organiserTied(context: HoverContext): string[] {
  const { entry, note, table } = context;
  return (note.block ?? []).filter((name) => {
    const other = table.entries.find((candidate) => candidate.name === name);
    return other !== undefined && sameTableStanding(other, entry);
  });
}

function organiserTitle(context: HoverContext, tied: string[], placed: boolean): string {
  const share = formatTieBreakPrecise(context.entry.roomShare);
  const verdict = `the organiser ${placed ? 'decided' : 'decides'}.`;
  if (tied.length === context.note.level.length) {
    return `${levelPhrase(context)}, and the same relative score (${share}): ${verdict}`;
  }
  const names = joinNames(tied.map((name) => labelOf(context, name)));
  return `${levelPhrase(context)}. ${names} ${tied.length > 1 ? 'have' : 'has'} the same relative score (${share}): ${verdict}`;
}

function headToHeadTitle(context: HoverContext): string {
  const { note, entry } = context;
  if (note.level.length === 1) {
    const [meeting] = note.meetings;
    const name = labelOf(context, meeting.opponent);
    const when = inRounds(context.state, meeting.roundIndexes);
    return meeting.result === 'beat'
      ? `${levelPhrase(context)}. You beat ${name}${when}, so you go first.`
      : `${levelPhrase(context)}. ${name} beat you${when}, so ${name} goes first.`;
  }
  const rows = (note.miniTable ?? []).map(
    ({ name, points }) =>
      `${name === entry.name ? 'you' : labelOf(context, name)} ${formatStandingValue(points)}`,
  );
  return `${levelPhrase(context)}. Results against each other: ${rows.join(', ')}.`;
}

function sweepTitle(context: HoverContext): string {
  const { note, entry } = context;
  const { reason, place } = sweepClause(
    note.kind === 'beat-all' ? 'beat-all' : 'lost-to-all',
    note.over ?? note.level.length,
    note.level.length,
  );
  return `${levelPhrase(context)}; not all of you played each other. ${labelOf(context, entry.name)} ${reason}, so it goes ${place}.`;
}

/**
 * The Tie-break cell of a unit in a table that ranks head to head first (`entry.tieBreak`, written by
 * `withHeadToHead`): the word for what placed it among the units on its points, and the hover with the names and the
 * figures. The words come from the note and the table only: the order is never worked out again here. `placed` is
 * whether the organiser's pick placed the unit at a cut-off tie. A unit with no note (no result yet) reads "—" with no
 * hover.
 */
export function tieBreakCell(
  entry: Entry,
  table: StandingsDisplayTable,
  state: TournamentState,
  placed = false,
): TieBreakCell {
  const note = entry.tieBreak;
  if (!note) return { label: '—', title: undefined, tone: 'dim' };
  const context: HoverContext = { state, table, entry, note };
  if (note.kind === 'none') {
    const unit = (getGameFormat(state.gameFormat)?.unitLabel ?? 'Player').toLowerCase();
    return { label: '—', title: `No tie: the only ${unit} on ${levelPoints(entry)}.`, tone: 'dim' };
  }
  if (note.kind === 'head-to-head')
    return { label: 'Head to head', title: headToHeadTitle(context), tone: 'results' };
  if (note.kind !== 'room-share') {
    return {
      label: note.kind === 'beat-all' ? 'Beat all' : 'Lost to all',
      title: sweepTitle(context),
      tone: 'results',
    };
  }
  const tied = organiserTied(context);
  if (tied.length > 0)
    return { label: 'Organiser', title: organiserTitle(context, tied, placed), tone: 'organiser' };
  return { label: 'Rel. score', title: roomShareTitle(context), tone: 'room-share' };
}

/** Whether a standings display has Tie-break notes: a table that ranks head to head first, with a result in it. */
export function hasTieBreakNotes(display: StandingsDisplay): boolean {
  return display.tables.some((table) => table.entries.some((entry) => entry.tieBreak !== undefined));
}

/**
 * The header's hover: the order units on the same points are placed in. A Swiss from `pointsVersion` 7 adds the Sweep
 * line and the restart; the group stage has its own order (per match, no Sweep).
 */
export function tieBreakHeaderTitle(state: TournamentState, display: StandingsDisplay): string {
  const unit = (getGameFormat(state.gameFormat)?.unitLabel ?? 'Player').toLowerCase();
  const relative = `Relative score: how a ${unit} scored against its rooms' average (100% = average).`;
  if (display.perGroup) {
    return [
      'On the same points per match:',
      `1. Head to head.`,
      `2. ${relative}`,
      '3. The organiser decides.',
    ].join('\n');
  }
  const sweep = sweepsHeadToHead(state);
  const steps = [
    'Head to head, when all of them played each other.',
    ...(sweep ? [`A ${unit} that beat every other goes first; one that lost to every other goes last.`] : []),
    relative,
    'The organiser decides.',
  ];
  return [
    'On the same points:',
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    ...(sweep ? [`Once a ${unit} is placed, the rest start again at 1.`] : []),
  ].join('\n');
}

/** The cell word as a phone row reads it in a sentence: "head to head", "relative score 153%", "the organiser's decision". */
function phoneWord(cell: TieBreakCell, entry: Entry): string {
  if (cell.label === 'Rel. score') return `relative score ${formatTieBreak(entry.roomShare)}`;
  if (cell.label === 'Organiser') return "the organiser's decision";
  return cell.label === '—' ? 'none' : cell.label.toLowerCase();
}

/** The unfolded phone row's last line: "Tie-break: head to head. Level on 2 points with Swift. …"; a phone has no hover. */
export function tieBreakPhoneLine(entry: Entry, cell: TieBreakCell): string {
  return `Tie-break: ${phoneWord(cell, entry)}.${cell.title ? ` ${cell.title}` : ''}`;
}
