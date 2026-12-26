import { getGameFormat } from './formats';
import { generatedConfig } from './generated-config';
import { groupSettingsOfCfg } from './group-settings';
import { refitPoolingRound } from './pooling';
import { firstRoundLeft } from './redraw';
import { validateRoomCap } from './room-distribution';
import { rosterKeys } from './roster';
import { buildScheduleRounds } from './schedule-generation';
import { typedSemisSize } from './single-elimination';
import type { MaterializedGamemodeConfig, TournamentState } from './types';

/**
 * The Semis size to plan with: the one typed in Setup, else two full rooms; the bracket caps either at who enters it.
 * With a survivors list, in another schedule or without a settings snapshot, the stored size.
 */
function plannedSemisSize(state: TournamentState, config: MaterializedGamemodeConfig): number {
  if (state.scheduleLogic !== 'single-elimination' || !state.settings || config.explicitTargets) {
    return config.semisSize;
  }
  return typedSemisSize(state) ?? 2 * config.roomSize.ideal;
}

/**
 * The rounds not yet reached, planned again for the roster count after a unit leaves or a reserve joins. A round drawn
 * ahead that has scores (Next Round, a score, then Previous) is not one of them: it stays as it is, with every round
 * before it, and the replan starts after it (`firstRoundLeft`). A stored Kings Valley keeps its rounds as drawn: it
 * has no generator left to plan them with.
 */

export function rebuildFutureRounds(state: TournamentState): TournamentState | null {
  const round = state.rounds[state.curRound];
  if (!round?.isNoElim || state.cfg.poolingPhase === 'group-stage') return state;
  if (state.scheduleLogic === 'kings-valley') return state;
  const format = getGameFormat(state.gameFormat);
  if (!format) return null;
  const config = generatedConfig(state);
  if (!config || !config.bracketPhase) return null;
  const progression = buildScheduleRounds({
    bracketPhase: config.bracketPhase,
    poolingPhase: state.cfg.poolingPhase ?? 'none',
    config: {
      n: rosterKeys(state.players).length,
      qualAdv: state.cfg.qualAdv ?? rosterKeys(state.players).length,
      ...groupSettingsOfCfg(state.cfg),
      ...(state.cfg.groupExit ? { groupExit: state.cfg.groupExit } : {}),
    },
    format: { ...config, semisSize: plannedSemisSize(state, config) },
    roster: rosterKeys(state.players),
  });
  // A builder that refuses is not caught here, as before: the message is the builder's own.
  if (!progression.ok) throw new Error(progression.error);
  const first = firstRoundLeft(state);
  const rounds = [...state.rounds.slice(0, first), ...progression.rounds.slice(first)];
  if (validateRoomCap(rounds, format)) return null;
  const emptyTail = Array.from({ length: Math.max(0, rounds.length - first) }, () => [] as string[]);
  return {
    ...state,
    rounds,
    assignments: state.assignments.slice(0, first),
    byes: [...state.byes.slice(0, first), ...emptyTail.map(() => [])],
    luckyLosers: [...state.luckyLosers.slice(0, first), ...emptyTail.map(() => [])],
  };
}

/**
 * A waterfall keeps its graph rounds (they are fitted to the real head count at each advance, and a re-plan would
 * discard live graph edits), but the pooling rounds before them are not part of the graph: reshape the ones not
 * yet reached for the roster count, so the Bracket shows the sizes the draw will use.
 */
export function refitFuturePoolingRounds(state: TournamentState): TournamentState {
  const config = generatedConfig(state);
  if (!config) return state;
  const { roomSize } = config;
  const count = rosterKeys(state.players).length;
  const first = firstRoundLeft(state);
  const rounds = state.rounds.map((round, index) =>
    index >= first && round.isNoElim && !round.isGroupStage && !round.isWaterfall
      ? refitPoolingRound(round, count, roomSize, state.gamemodeConfig.oddCountStrategy)
      : round,
  );
  return { ...state, rounds };
}

/**
 * Re-plans the not-yet-reached rounds for the new headcount after a removal,
 * the way a reserve join does. Skipped for fixed draws (their published rounds
 * were already patched) and waterfall brackets (an exact-headcount graph), whose pooling rounds alone are refitted. A
 * rebuild that fails, or that would leave an elimination round meant to keep
 * more units than reach it (e.g. explicit targets above the new headcount),
 * is dropped: the rounds stay as planned and advancing fits each one when it
 * is reached. A removal is never blocked by it.
 */
export function replanFutureRounds(state: TournamentState): TournamentState {
  if (state.gamemodeConfig.drawPublication === 'fixed') return state;
  if (state.gamemodeConfig.bracketPhase === 'waterfall-bracket') return refitFuturePoolingRounds(state);
  const rebuilt = rebuildFutureRounds(state);
  if (!rebuilt) return state;
  const coherent = rebuilt.rounds.every(
    (round) => round.advPerRoom === null || round.advTotal <= round.players,
  );
  return coherent ? rebuilt : state;
}
