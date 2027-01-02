import { gamesTargetOf } from '../../../domain/tournament/app-plan-form';
import { APP_WRITTEN_LOGICS, type AppWrittenLogic } from '../../../domain/tournament/app-written-bracket';
import { SCHEDULE_LOGIC_WORDS, unitLabelPluralLower } from '../../../domain/tournament/formats';
import { ladderGateRefusal, planLadderFor } from '../../../domain/tournament/ladder-form';
import { layeredGateRefusal, planLayeredFor } from '../../../domain/tournament/layered-form';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { roundsInAllOf, suggestedBracket, type RoundsToType } from './bracket-suggestion';
import { ladderFlags, ladderGridOf } from './ladder-summary';
import { gridOf, layeredFlags } from './layered-summary';
import { NOTHING_TO_PLAN } from './plan-summary-text';

/**
 * The brackets the app can write for this form and head count, one line each, for the versions panel of Setup. Each line
 * reads the plan its own panel shows, with that bracket's own typed fields, or with the one field "Use this" on it types:
 * nothing is planned another way. One line at most is marked as suggested (`bracket-suggestion.ts`). Pure.
 */

/** What one bracket's plan comes to. */
interface VersionFigures {
  /** Units in the bracket, and those of the units expected to play who are out at the table. */
  inBracket: number;
  outAtTable: number;
  games: number;
  /** The rounds played before the bracket and the bracket's own. */
  roundsInAll: number;
  /** The plan's flags, in the words of the bracket's own panel. */
  flags: string[];
  /** The units playing in each bracket round, in order. */
  shape: number[];
}

type Planned = ({ ok: true } & VersionFigures) | { ok: false; message: string };

export type VersionLine = {
  logic: AppWrittenLogic;
  name: string;
  /** The schedule logic of the form is this one. */
  inUse: boolean;
  /** The field "Use this" types as well: on an added line only, whose plan is the one with it typed. */
  typed?: TypedByLine;
  /** Why this line's plan is the suggested one; on the suggested line only. */
  suggestedBecause?: string;
} & (
  | ({
      refused: null;
      /** "14 ✓", "12 · 2 under" or "16 · 2 over" against "Games in all"; just the number with none. */
      gamesNote: string;
      /** Whether the games are the "Games in all" asked for; null with none. */
      gamesMet: boolean | null;
    } & VersionFigures)
  | { refused: string }
);

export type BracketVersions = {
  /** Why the typed "Games in all" cannot be read; the lines are then as with none. */
  gamesRefusal: string | null;
} & ({ kind: 'waiting'; message: string } | { kind: 'ready'; lines: VersionLine[] });

type LevelsChoice = '2' | '3';

type TypedByLine = RoundsToType | { field: 'layeredLevels'; value: LevelsChoice };

const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

function layeredVersion(form: PersistedSetup, count: number): Planned {
  const planned = planLayeredFor(form, count);
  if (!planned.ok) return planned;
  const { plan, roomSize, firstRound } = planned;
  return {
    ok: true,
    inBracket: plan.inBracket.value,
    outAtTable: plan.outAtTable,
    games: plan.games,
    roundsInAll: roundsInAllOf(form, count, plan.bracketRounds.value),
    flags: layeredFlags(plan, roomSize, unitLabelPluralLower(form.gameFormat)),
    shape: gridOf(plan, firstRound).columns.map((column) =>
      sum(column.cells.flatMap((cell) => cell?.rooms.map((room) => room.seats) ?? [])),
    ),
  };
}

function ladderVersion(form: PersistedSetup, count: number): Planned {
  const planned = planLadderFor(form, count);
  if (!planned.ok) return planned;
  const { plan, roomSize, firstRound } = planned;
  return {
    ok: true,
    inBracket: plan.inLadder.value,
    outAtTable: plan.outAtTable,
    games: plan.games,
    roundsInAll: roundsInAllOf(form, count, plan.bracketRounds.value),
    flags: ladderFlags(plan, roomSize),
    shape: ladderGridOf(plan, firstRound).columns.map((column) =>
      sum(column.boxes.map((box) => box?.seats ?? 0)),
    ),
  };
}

const VERSIONS: Record<
  AppWrittenLogic,
  {
    /** Whether the form's game format and pooling phase allow this bracket. */
    allowed: (form: PersistedSetup) => boolean;
    plan: (form: PersistedSetup, count: number) => Planned;
  }
> = {
  layered: { allowed: (form) => layeredGateRefusal(form) === null, plan: layeredVersion },
  ladder: { allowed: (form) => ladderGateRefusal(form) === null, plan: ladderVersion },
};

function gamesAgainstTarget(games: number, target: number | undefined) {
  if (target === undefined) return { gamesNote: `${games}`, gamesMet: null };
  if (games === target) return { gamesNote: `${games} ✓`, gamesMet: true };
  const gap = games < target ? `${target - games} under` : `${games - target} over`;
  return { gamesNote: `${games} · ${gap}`, gamesMet: false };
}

function lineOf(
  logic: AppWrittenLogic,
  form: PersistedSetup,
  count: number,
  target: number | undefined,
  inUse: boolean,
): VersionLine {
  const head = { logic, name: SCHEDULE_LOGIC_WORDS[logic].list, inUse };
  const planned = VERSIONS[logic].plan(form, count);
  if (!planned.ok) return { ...head, refused: planned.message };
  const { ok: _ok, ...figures } = planned;
  return { ...head, refused: null, ...figures, ...gamesAgainstTarget(figures.games, target) };
}

/**
 * The layered line, then the layered bracket with the other number of levels ("Layered, 3 levels" beside a plan of two)
 * wherever that plan exists: "Use this" on it types that number in Levels.
 */
function layeredLines(
  form: PersistedSetup,
  count: number,
  target: number | undefined,
  inUse: boolean,
): VersionLine[] {
  const own = lineOf('layered', form, count, target, inUse);
  const planned = planLayeredFor(form, count);
  if (!planned.ok) return [own];
  const levels: LevelsChoice = planned.plan.levelCount.value === 2 ? '3' : '2';
  const other = lineOf('layered', { ...form, layeredLevels: levels }, count, target, false);
  if (other.refused !== null) return [own];
  return [
    own,
    { ...other, name: `Layered, ${levels} levels`, typed: { field: 'layeredLevels', value: levels } },
  ];
}

/** The names of the lines that type "Bracket rounds": "Ladder, 8 bracket rounds". */
const SHORT_NAMES: Record<AppWrittenLogic, string> = { layered: 'Layered', ladder: 'Ladder' };

/**
 * The lines with the suggested plan marked: the bracket's own line, or one added under it that types the "Bracket
 * rounds" of the suggested plan.
 */
function markSuggested(
  lines: VersionLine[],
  form: PersistedSetup,
  count: number,
  target: number | undefined,
): VersionLine[] {
  const suggestion = suggestedBracket(form, count);
  if (!suggestion) return lines;
  const { logic, typed, reason: suggestedBecause } = suggestion;
  // A bracket's own line is the first of its lines.
  const own = lines.findIndex((line) => line.logic === logic);
  if (!typed) return lines.map((line, index) => (index === own ? { ...line, suggestedBecause } : line));
  const shorter = lineOf(logic, { ...form, [typed.field]: typed.value }, count, target, false);
  const name = `${SHORT_NAMES[logic]}, ${typed.value} bracket rounds`;
  return [...lines.slice(0, own + 1), { ...shorter, name, typed, suggestedBecause }, ...lines.slice(own + 1)];
}

/**
 * The versions for this form and head count (null before there is one), or null when the form allows fewer than two of
 * the brackets the app writes: there is then nothing to compare.
 */
export function bracketVersions(setup: PersistedSetup, count: number | null): BracketVersions | null {
  const logics = APP_WRITTEN_LOGICS.filter((logic) => VERSIONS[logic].allowed(setup));
  if (logics.length < 2) return null;
  const wanted = gamesTargetOf(setup.gamesTarget);
  const gamesRefusal = wanted.ok ? null : wanted.message;
  if (count === null) return { kind: 'waiting', message: NOTHING_TO_PLAN, gamesRefusal };
  // The form as it is, so that the plans are the ones the panel below has made; without a "Games in all" that cannot be read.
  const form = wanted.ok ? setup : { ...setup, gamesTarget: '' };
  const target = wanted.ok ? wanted.target : undefined;
  const lines = logics.flatMap((logic) => {
    const inUse = setup.scheduleLogic === logic;
    return logic === 'layered'
      ? layeredLines(form, count, target, inUse)
      : [lineOf(logic, form, count, target, inUse)];
  });
  return { kind: 'ready', lines: markSuggested(lines, form, count, target), gamesRefusal };
}
