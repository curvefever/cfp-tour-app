import { isAppWrittenLogic } from './app-written-bracket';
import { entryRoundForm, formHasEntryRound } from './entry-round';
import { getGameFormat, deriveRoomSize } from './formats';
import { groupExitRefusal } from './group-exit';
import { GROUP_SIZE_BOUNDS, groupSettingsOf } from './group-settings';
import { ladderGateRefusal } from './ladder-form';
import { layeredGateRefusal } from './layered-form';
import { QUALIFICATION_ROUNDS, computeSwissRoundCount } from './pooling';
import {
  MAX_POOLING_ROUNDS_OVERRIDE,
  parseNonCountingRounds,
  parsePoolingRoundsOverride,
  poolingRoundsOf,
} from './pooling-rounds';
import { rosterFitsFormat, rosterKeys } from './roster';
import { retiredLogicRefusal } from './retired-brackets';
import { matchFormatConfig } from './round-match-formats';
import {
  planEliminationOverrides,
  planFinalTargets,
  planSizeOverrides,
  planStoredSettings,
} from './generation-plan-bracket';
import { checkFormatGates } from './generation-plan-gates';
import { planScoring } from './generation-plan-scoring';
import { planBracketEntry, planBracketShape } from './generation-plan-shape';
import { getMinimumBracketUnits } from './schedule-generation';
import {
  type GenerationConfig,
  type GenerationForm,
  type PlanAfterBracketShape,
  type PlanAfterPoolingRounds,
  type PlanAfterPoolingSettings,
  type PlanAfterRoster,
  type Planned,
  refuse,
  type TournamentPlan,
} from './generation-plan-types';
import type { RoomSize, ScheduleLogicKey, TournamentState } from './types';

/** Why too few units are registered for a schedule logic (its floor, `getMinimumBracketUnits`), or null. */
export function registeredBelowFloorMessage(
  schedule: ScheduleLogicKey,
  roomSize: RoomSize,
  unitPlural: string,
  unitCount: number,
): string | null {
  const floorMin = getMinimumBracketUnits(schedule, roomSize);
  if (unitCount >= floorMin) return null;
  const reason =
    schedule === 'single-elimination' ? ` (Semis needs 2 rooms of at least ${roomSize.min})` : '';
  return `This format needs at least ${floorMin} registered ${unitPlural}${reason}. Registered: ${unitCount}.`;
}

/** Why a typed round count override can't be played, or null. */
function roundsOverrideRefusal(raw: string, label: string): string | null {
  if (parsePoolingRoundsOverride(raw) !== null) return null;
  return `${label} round count override must be a whole number from 1 to ${MAX_POOLING_ROUNDS_OVERRIDE} — got "${raw}".`;
}

/** Why the bracket chosen is not written for this game format and pooling phase, for the two that have a gate. */
function gateRefusalOf(chosen: ScheduleLogicKey, form: GenerationForm): string | null {
  if (chosen === 'ladder') return ladderGateRefusal(form);
  return chosen === 'layered' ? layeredGateRefusal(form) : null;
}

/** The roster, the game format, the minimum head count and the gate of a layered bracket or a ladder. */
function planRoster(form: GenerationForm, current: TournamentState): Planned<PlanAfterRoster> {
  if (current.confirmedCount === null || current.confirmedCount === undefined) {
    return refuse('Load a roster first — click "Load roster & reserves" before generating a schedule.');
  }
  // The roster is the count of record: `confirmedCount` is only set when a roster is loaded, so a unit
  // added or removed since then makes it stale.
  const unitCount = rosterKeys(current.players).length;
  const format = getGameFormat(form.gameFormat);
  if (!format) return refuse('This game format is not available yet.');
  if (!rosterFitsFormat(current, form.gameFormat)) {
    return refuse(
      'The roster was loaded for a different game format — click "Load roster & reserves" again before generating.',
    );
  }
  // A bracket the app writes (layered, ladder) is generated as a Custom bracket over a graph the app
  // derives; the choice is kept in the form (and so in the settings snapshot) and on the config (its mark), never in
  // `state.scheduleLogic`.
  const chosen = form.scheduleLogic;
  const schedule = isAppWrittenLogic(chosen) ? 'waterfall-bracket' : chosen;
  if (!format.defaultRoomSize && !format.idealRoomSize) {
    return refuse('This game format has no room size.');
  }
  const formatRoomSize = deriveRoomSize(format);
  const floorMin = getMinimumBracketUnits(chosen, formatRoomSize);
  const unitPlural = format.unitLabelPlural.toLowerCase();
  const belowFloor = registeredBelowFloorMessage(chosen, formatRoomSize, unitPlural, unitCount);
  if (belowFloor) return refuse(belowFloor);
  const gate = gateRefusalOf(chosen, form);
  if (gate) return refuse(gate);

  return {
    ok: true,
    plan: {
      unitCount,
      format,
      chosen,
      schedule,
      formatRoomSize,
      entryRound: formHasEntryRound(form),
      floorMin,
      unitPlural,
    },
  };
}

/** The settings of the pooling phase (`config`) and the match formats, with the Swiss and group-stage checks. */
function planPoolingSettings(form: GenerationForm, plan: PlanAfterRoster): Planned<PlanAfterPoolingSettings> {
  const { unitCount, format, chosen, schedule, unitPlural } = plan;

  // A setting whose Setup field is hidden is ignored: the form keeps its stale
  // value (so switching back restores it) but generation uses the default.
  const scoringVisible = form.poolingPhase !== 'none';
  const drawPublicationVisible = form.poolingPhase === 'qual-table' || form.poolingPhase === 'swiss';
  const matchConfig = matchFormatConfig(form, chosen);
  const settings = groupSettingsOf(form);
  const config: GenerationConfig = {
    n: unitCount,
    poolingPhase: form.poolingPhase,
    qualAdv: unitCount, // placeholder; `planBracketShape` validates and overwrites it when poolingPhase !== 'none'
    groupSize: settings.groupSize,
    roundRobinMode: form.roundRobinMode,
    qualifiersPerGroup: settings.qualifiersPerGroup,
    ...(form.poolingPhase === 'group-stage' && form.groupExit && form.groupExit !== 'per-group'
      ? { groupExit: form.groupExit }
      : {}),
    scoring: scoringVisible ? form.scoring || 'fairpoints' : 'fairpoints',
    drawPublication: drawPublicationVisible ? form.drawPublication || 'adaptive' : 'adaptive',
    finalsGames: matchConfig.finalsGames,
    semisGames: matchConfig.semisGames,
    // Hidden along with their selects: the Final of a race double elimination has its own win targets, only single elimination has a Semis format.
    finalsBestOf: matchConfig.finalsBestOf,
    semisBestOf: matchConfig.semisBestOf,
  };
  if (config.poolingPhase === 'swiss' && format.idealRoomSize !== 2) {
    return refuse(
      `Swiss isn't available for ${format.label} — Swiss pairing only works for head-to-head formats (exactly 2 units per room), not ${unitPlural} sharing a room.`,
    );
  }
  if (config.poolingPhase === 'group-stage') {
    if (format.idealRoomSize !== 2) {
      return refuse(
        `Group Stage isn't available for ${format.label} — round-robin scheduling only works for head-to-head formats (exactly 2 units per room), not ${unitPlural} sharing a room.`,
      );
    }
    if (config.groupSize < GROUP_SIZE_BOUNDS.min) {
      return refuse(
        `Group size must be at least ${GROUP_SIZE_BOUNDS.min} — round-robin below that is degenerate. Got ${config.groupSize}.`,
      );
    }
    if (config.groupSize > GROUP_SIZE_BOUNDS.max) {
      return refuse(
        `Group size can't exceed ${GROUP_SIZE_BOUNDS.max} — round-robin above that produces too many rounds. Got ${config.groupSize}.`,
      );
    }
    // A Groups line decides how many go through, so the form's qualifiers per group wait for it (`planBracketShape`).
    if (config.groupExit === undefined && schedule !== 'waterfall-bracket') {
      const refusal = groupExitRefusal(
        config.n,
        config.groupSize,
        'per-group',
        config.qualifiersPerGroup,
        unitPlural,
      );
      if (refusal) return refuse(refusal);
    }
  }

  return { ok: true, plan: { ...plan, matchConfig, config } };
}

/** The round counts of a qualification table and a Swiss, and the leading rounds that don't count. */
function planPoolingRounds(
  form: GenerationForm,
  plan: PlanAfterBracketShape,
): Planned<PlanAfterPoolingRounds> {
  const { config } = plan;

  // The round count and the uncounted rounds of the chosen phase: typed, else the app's.
  const resolved = poolingRoundsOf(form, config.n);

  // The phase not chosen keeps the engine's own count in the stored settings.
  let qualRounds = QUALIFICATION_ROUNDS;
  if (config.poolingPhase === 'qual-table') {
    const refusal = roundsOverrideRefusal(form.qualRoundsOverride, 'Qualification Table');
    if (refusal) return refuse(refusal);
    qualRounds = resolved.rounds.value;
  }
  let swissRounds = computeSwissRoundCount(config.n);
  if (config.poolingPhase === 'swiss') {
    const refusal = roundsOverrideRefusal(form.swissRoundsOverride, 'Swiss');
    if (refusal) return refuse(refusal);
    swissRounds = resolved.rounds.value;
  }

  // "Non-counting" leading rounds are only meaningful where a cumulative
  // standings table exists at all -- Qualification Table and Swiss (they
  // share computeQualificationStandings). Group Stage has its own separate
  // per-group standings/qualification mechanism and was deliberately left
  // out of this feature's scope.
  let nonCountingRounds = 0;
  if (config.poolingPhase === 'qual-table' || config.poolingPhase === 'swiss') {
    if (parseNonCountingRounds(form.nonCountingRounds) === null) {
      return refuse(
        `Non-counting rounds must be a non-negative whole number — got "${form.nonCountingRounds}".`,
      );
    }
    nonCountingRounds = resolved.nonCounting.value;
    const totalPoolingRounds = resolved.rounds.value;
    if (nonCountingRounds >= totalPoolingRounds) {
      const phaseName = config.poolingPhase === 'qual-table' ? 'Qualification Table' : 'Swiss';
      return refuse(
        `Non-counting rounds (${nonCountingRounds}) must leave at least one round that counts — this ${phaseName} phase has ${totalPoolingRounds} round${totalPoolingRounds === 1 ? '' : 's'} total.`,
      );
    }
  }

  return { ok: true, plan: { ...plan, qualRounds, swissRounds, nonCountingRounds } };
}

/** Everything a tournament is worked out as before a round is built, or why it can't be. No side effect. */
export function planTournament(form: GenerationForm, current: TournamentState): Planned<TournamentPlan> {
  const retired = retiredLogicRefusal(form.scheduleLogic);
  if (retired) return refuse(retired);
  const roster = planRoster(form, current);
  if (!roster.ok) return roster;
  // "None" before a Custom bracket, a layered bracket or a ladder plays as the qualification table it is the entry round of.
  const planForm = entryRoundForm(form);
  const pooling = planPoolingSettings(planForm, roster.plan);
  if (!pooling.ok) return pooling;
  const shape = planBracketShape(planForm, pooling.plan);
  if (!shape.ok) return shape;
  const poolingRounds = planPoolingRounds(planForm, shape.plan);
  if (!poolingRounds.ok) return poolingRounds;
  const entry = planBracketEntry(poolingRounds.plan);
  if (!entry.ok) return entry;
  const scoring = planScoring(planForm, entry.plan);
  if (!scoring.ok) return scoring;
  const gates = checkFormatGates(scoring.plan);
  if (!gates.ok) return gates;
  const sizes = planSizeOverrides(planForm, gates.plan);
  if (!sizes.ok) return sizes;
  const finals = planFinalTargets(planForm, sizes.plan);
  if (!finals.ok) return finals;
  const eliminations = planEliminationOverrides(planForm, finals.plan);
  if (!eliminations.ok) return eliminations;
  return planStoredSettings(planForm, eliminations.plan);
}
