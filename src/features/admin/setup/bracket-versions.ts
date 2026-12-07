import { gamesTargetOf } from '../../../domain/tournament/app-plan-form';
import { APP_WRITTEN_LOGICS, type AppWrittenLogic } from '../../../domain/tournament/app-written-bracket';
import { SCHEDULE_LOGIC_WORDS, unitLabelPluralLower } from '../../../domain/tournament/formats';
import { ladderGateRefusal, planLadderFor } from '../../../domain/tournament/ladder-form';
import { layeredGateRefusal, planLayeredFor } from '../../../domain/tournament/layered-form';
import type { PersistedSetup } from '../../../domain/tournament/types';
import { planUpperLowerFor, upperLowerGames } from '../../../domain/tournament/upper-lower-form';
import { upperLowerShape } from '../../../domain/tournament/upper-lower';
import { ladderFlags, ladderGridOf } from './ladder-summary';
import { gridOf, layeredFlags } from './layered-summary';
import { NOTHING_TO_PLAN } from './plan-summary-text';
import { upperLowerOut } from './upper-lower-summary';

/**
 * The brackets the app can write for this form and head count, one line each, for the versions panel of Setup. Each line
 * reads the plan its own panel shows, with that bracket's own typed fields: nothing is planned another way. Pure.
 */

/** What one bracket's plan comes to. */
interface VersionFigures {
  /** Units in the bracket, and those of the units expected to play who are out at the table. */
  inBracket: number;
  outAtTable: number;
  games: number;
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
  /** The Levels "Use this" types as well: on the layered line with the other number of levels only. */
  levels?: LevelsChoice;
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
    flags: ladderFlags(plan, roomSize),
    shape: ladderGridOf(plan, firstRound).columns.map((column) =>
      sum(column.boxes.map((box) => box?.seats ?? 0)),
    ),
  };
}

function upperLowerVersion(form: PersistedSetup, count: number): Planned {
  const planned = planUpperLowerFor(form, count);
  if (!planned.ok) return planned;
  const { plan, roomSize } = planned;
  const shape = upperLowerShape(plan.entry, roomSize, plan.firstRound, plan.upper);
  const { games, playersByColumn } = upperLowerGames(form, shape, roomSize, count);
  return {
    ok: true,
    inBracket: plan.entry,
    outAtTable: upperLowerOut(count, plan.entry),
    games,
    flags: [],
    shape: playersByColumn,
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
  // Offered after any pooling phase: it splits the qualifiers by their pooling place.
  'upper-lower': { allowed: (form) => form.poolingPhase !== 'none', plan: upperLowerVersion },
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
  return [own, { ...other, name: `Layered, ${levels} levels`, levels }];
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
  return { kind: 'ready', lines, gamesRefusal };
}
