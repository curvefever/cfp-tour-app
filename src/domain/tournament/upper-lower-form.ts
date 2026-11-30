import { deriveRoomSize, getGameFormat, unitLabelPluralLower } from './formats';
import { registeredBelowFloorMessage } from './generation-plan';
import { layeredGamesOf, type PlanGamesForm } from './layered-form';
import { matchFormatToken, parseMatchFormatToken } from './match-format';
import { matchFormatConfig, parseMatchOverrides, stageFormat } from './round-match-formats';
import type { PersistedSetup, RoomSize } from './types';
import { assignWaterfallColumns } from './waterfall-graph-order';
import { appWrittenStageOf } from './app-written-bracket';
import {
  planUpperLower,
  upperLowerGraphText,
  type UpperLowerRound,
  type UpperLowerShape,
} from './upper-lower';

/**
 * What the Setup form and a head count make of an upper and lower bracket, read by the Setup panel and by "Adjust
 * rounds by hand": the plan, or why there is none (the floor of the format first, then the words generation refuses
 * with).
 */
export type UpperLowerFormPlan =
  | { ok: true; plan: Extract<ReturnType<typeof planUpperLower>, { ok: true }>; roomSize: RoomSize }
  | { ok: false; message: string };

export function planUpperLowerFor(form: PersistedSetup, registered: number): UpperLowerFormPlan {
  const format = getGameFormat(form.gameFormat);
  if (!format) return { ok: false, message: 'This game format is not available yet.' };
  const roomSize = deriveRoomSize(format);
  const unitPlural = unitLabelPluralLower(form.gameFormat);
  const tooFew = registeredBelowFloorMessage('upper-lower', roomSize, unitPlural, registered);
  if (tooFew) return { ok: false, message: tooFew };
  const plan = planUpperLower(form, registered, roomSize, unitPlural);
  return plan.ok ? { ok: true, plan, roomSize } : plan;
}

/** The bracket round (the Bracket's column, from 1) of every round of the shape, whose rounds list each feeder before what it feeds. */
function columnsOf(rounds: UpperLowerRound[]): number[] {
  const columns = assignWaterfallColumns(
    rounds.map(({ name }) => ({
      label: name,
      column: null,
      feeders: rounds.flatMap((feeder, index) =>
        feeder.rooms.some((bands) => bands.some((band) => band.to === name)) ? [index] : [],
      ),
    })),
  );
  if (!columns.ok) throw new Error(columns.error);
  return columns.value;
}

/**
 * The games of the whole tournament with an upper and lower bracket, and the units playing in each bracket round. The
 * games are counted as the other brackets the app writes count theirs: the table's, then for each bracket round the most
 * any of its rooms' stages takes (the formats of the selects; per-round overrides are not counted).
 */
export function upperLowerGames(
  form: PlanGamesForm,
  shape: UpperLowerShape,
  roomSize: RoomSize,
  registered: number,
): { games: number; playersByColumn: number[] } {
  const games = layeredGamesOf(form, roomSize, registered);
  const ofStage = { bracket: games.bracket ?? 1, semis: games.semis, finals: games.final };
  const columns = columnsOf(shape.rounds);
  const byColumn = Array.from({ length: Math.max(...columns) }, (_, index) =>
    shape.rounds.filter((_round, at) => columns[at] === index + 1),
  );
  return {
    games: byColumn.reduce(
      (total, rounds) =>
        total + Math.max(...rounds.map((round) => ofStage[appWrittenStageOf(round.name, round.isFinal)])),
      games.table,
    ),
    playersByColumn: byColumn.map((rounds) =>
      rounds.flatMap((round) => round.real).reduce((total, seats) => total + seats, 0),
    ),
  };
}

/** The match format of a round as a ROUNDS-line token, or '' for the default single game. */
function tokenOf(round: UpperLowerRound, form: PersistedSetup): string {
  if (round.isFinal) return '';
  const config = matchFormatConfig(form, 'upper-lower');
  const override = parseMatchFormatToken(parseMatchOverrides(form.matchOverrides)[round.name] ?? '');
  const match = override ?? stageFormat(appWrittenStageOf(round.name, false), config);
  return match.bestOf !== undefined || match.games !== 1 ? matchFormatToken(match) : '';
}

export type UpperLowerByHand = { ok: true; text: string } | { ok: false; message: string };

/**
 * The graph text "Adjust rounds by hand" hands to the Custom bracket: the worked-out rounds, each with the match
 * format the Setup selects and the per-round overrides gave it (the Final carries none, as a graph Final plays the
 * Finals format).
 */
export function upperLowerByHand(form: PersistedSetup, registered: number): UpperLowerByHand {
  const planned = planUpperLowerFor(form, registered);
  if (!planned.ok) return planned;
  const { plan, roomSize } = planned;
  return {
    ok: true,
    text: upperLowerGraphText(
      plan.entry,
      roomSize,
      plan.firstRound,
      plan.source,
      plan.upper,
      (round) => tokenOf(round, form),
      plan.finalWins,
    ),
  };
}
