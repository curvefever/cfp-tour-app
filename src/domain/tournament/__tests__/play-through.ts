import { storedBeforeRulesVersion } from '../rule-versions';
import { pendingAbsenceQuestions } from '../absences';
import { answerAbsence } from '../absence-answers';
import { getAllColumnTies, isTieResolved } from '../advancement';
import { getGameFormat } from '../formats';
import { generateTournament } from '../generation';
import { applyAdvancementEdit } from '../live-advancement-edit';
import { withoutFullRooms } from '../room-size-policy';
import { removeRosterUnit } from '../unit-removal';
import { resolveTournamentTie } from '../score-edits';
import { createTournamentRuntime } from '../runtime';
import { currentColumn } from '../round-columns';
import { scoreKeysForPosition } from '../scoring';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState, TournamentTeam } from '../types';
import { expectConsistent, expectCorrectionClean } from './consistency';

/**
 * Shared helpers for the play-through tests (removal sweep, real-size runs):
 * build a tournament, score every room of the current round with distinct
 * values, and advance with the real transition code, optionally removing one
 * unit along the way.
 */

type SetupOverrides = Parameters<typeof createDefaultSetup>[0];

export interface SweepConfig {
  label: string;
  count: number;
  setup: SetupOverrides;
  teams: boolean;
}

/** The state as a tournament at rules version 1 plays it: for tests whose literal draws were captured before meetings were counted. A published draw is made at generation, so it keeps the counting it was made with. */
export function withRulesVersion1(state: TournamentState): TournamentState {
  return { ...state, gamemodeConfig: { ...state.gamemodeConfig, rulesVersion: 1 } };
}

/** The state with its bracket planned again from its stored settings, as a live advancement edit does it. Takes a started state still in its pooling rounds. */
export function replanBracket(state: TournamentState): TournamentState {
  const replanned = applyAdvancementEdit(state, {
    kind: 'pooling',
    qualAdv: String(state.cfg.qualAdv ?? ''),
    targetsText: state.gamemodeConfig.explicitTargets?.join(',') ?? '',
  });
  if (!replanned.ok) throw new Error(replanned.error);
  return replanned.state;
}

/** The state as a tournament at rules version 2 plans it, a shared Final in rooms of mixed sizes: for tests of such rounds. Takes a state as `replanBracket` does. */
export function onRulesVersion2(state: TournamentState): TournamentState {
  return replanBracket({ ...state, gamemodeConfig: { ...state.gamemodeConfig, rulesVersion: 2 } });
}

/** The state as a tournament stored before the scaled-points rule scores it (no `pointsVersion`): for tests of the earlier rule, or ones whose expectations were captured under it. */
export function withEarlierPointsRule(state: TournamentState): TournamentState {
  const { pointsVersion: _pointsVersion, ...gamemodeConfig } = storedBeforeRulesVersion(state.gamemodeConfig);
  return { ...state, gamemodeConfig };
}

/** The state as a tournament stored before the fair cut (no `cutVersion`): the app reads it as the stamped one, which the tests that use this check. */
export function withEarlierCutRule(state: TournamentState): TournamentState {
  const { cutVersion: _cutVersion, ...gamemodeConfig } = storedBeforeRulesVersion(state.gamemodeConfig);
  return { ...state, gamemodeConfig };
}

/**
 * The state as a tournament stored before full rooms (no `roomSize.fullRooms`), its bracket planned with short rooms:
 * for tests of rounds that mix room sizes in a team format, whose expectations were captured under that plan. Takes a
 * state still in its pooling rounds and plans the bracket again as a live advancement edit does.
 */
export function withShortRoomPlan(state: TournamentState): TournamentState {
  const { roomSize } = state.gamemodeConfig;
  if (!roomSize?.fullRooms) return state;
  const stored = {
    ...state,
    gamemodeConfig: { ...state.gamemodeConfig, roomSize: withoutFullRooms(roomSize) },
  };
  // Only single elimination and the shared-Final double elimination plan their rounds by the mark.
  const byMark = ['single-elimination', 'double-elimination-shared-final'].includes(state.scheduleLogic);
  return byMark ? replanBracket(stored) : stored;
}

/** The state as a tournament stored before absentees (no `absenceVersion`): no questions, no marks, no per-player weighting. */
export function withoutAbsenceRule(state: TournamentState): TournamentState {
  const { absenceVersion: _absenceVersion, ...gamemodeConfig } = storedBeforeRulesVersion(
    state.gamemodeConfig,
  );
  return { ...state, gamemodeConfig };
}

/** Answers every pending score of 0 "played": for tests whose 0s are real scores and should not stop Next Round. */
export function answerZerosPlayed(state: TournamentState): TournamentState {
  const keys = pendingAbsenceQuestions(state).flatMap((room) =>
    room.questions.map((question) => question.key),
  );
  return answerAbsence(state, keys, 'played');
}

export function buildState(config: SweepConfig): TournamentState | null {
  const teamSize = getGameFormat(config.setup?.gameFormat ?? 'team-3v3v3')?.teamSize ?? 3;
  const players = config.teams
    ? Array.from({ length: config.count }, (_, index): TournamentTeam => ({
        teamId: `t${index + 1}`,
        teamName: `Team ${index + 1}`,
        members: Array.from({ length: teamSize }, (_, slot) => ({ name: `${'abc'[slot]}${index}` })),
      }))
    : Array.from({ length: config.count }, (_, index) => `P${index + 1}`);
  const result = generateTournament(
    createDefaultTournamentState({ confirmedCount: config.count, players }),
    createDefaultSetup({ qualAdv: '8', ...config.setup }),
    createTournamentRuntime(),
  );
  // A config the generator itself refuses (e.g. an oversized Final) isn't part of the sweep.
  return result.status === 'generated' ? { ...result.state, started: true } : null;
}

/** Scores every occupied room of the current round; every score is globally distinct. */
export function scoreCurrentRound(state: TournamentState, teamSize: number): TournamentState {
  const round = state.rounds[state.curRound];
  const scores = { ...state.scores };
  const seen = new Map<number, number>();
  let counter = 0;
  for (const entry of state.assignments[state.curRound] ?? []) {
    if (entry.room === null) continue;
    const position = seen.get(entry.room) ?? 0;
    seen.set(entry.room, position + 1);
    counter += 1;
    const keys = scoreKeysForPosition({
      roundIndex: state.curRound,
      room: entry.room,
      position,
      numGames: round.numGames ?? 1,
      teamSize: teamSize || undefined,
    });
    // The first key carries the distinct part, any others a constant, so team
    // totals stay distinct too.
    keys.forEach((key, index) => {
      scores[key] = index === 0 ? 1000 - 10 * counter - state.curRound : 1;
    });
  }
  return { ...state, scores };
}

/**
 * Settles every fair-cut tie card in play, picking its units in the order the card lists them: the organiser's part,
 * for play-throughs whose evenly spaced scores leave units of different rooms exactly level (a room of 3's middle unit
 * is its room's average). Settling a spare cut can bring the next one to a tie, so it repeats until none is open.
 */
export function settleFairCutTies(state: TournamentState): TournamentState {
  let next = state;
  for (let guard = 0; guard < 10; guard += 1) {
    const open = Object.entries(getAllColumnTies(next)).filter(
      ([key, tie]) => 'kind' in tie && tie.kind === 'fair-cut' && !isTieResolved(key, tie, next),
    );
    if (open.length === 0) return next;
    for (const [key, tie] of open) {
      const spots = 'spots' in tie ? tie.spots : 0;
      for (const player of tie.players.slice(0, spots)) next = resolveTournamentTie(next, key, player.name);
    }
  }
  return next;
}

/** Next Round: the next state, and the test fails on a refusal. */
export function pressNextRound(state: TournamentState): TournamentState {
  const result = advanceTournamentRound(state);
  if (result.status !== 'advanced') {
    throw new Error(`could not advance round ${state.curRound}: ${JSON.stringify(result).slice(0, 300)}`);
  }
  return result.state;
}

/** Scores the round in play (`scoreCurrentRound`), then Next Round. */
export function scoreThenPress(state: TournamentState, teamSize = 0): TournamentState {
  return pressNextRound(scoreCurrentRound(state, teamSize));
}

/** Scores every round of the column in play, every score distinct; `curRound` stays where it was. */
export function scoreColumn(state: TournamentState, teamSize = 0): TournamentState {
  const { start, end } = currentColumn(state);
  let scored = state;
  for (let index = start; index <= end; index += 1) {
    scored = { ...scoreCurrentRound({ ...scored, curRound: index }, teamSize), curRound: state.curRound };
  }
  return scored;
}

export type Outcome =
  { kind: 'ok' } | { kind: 'blocked'; reason: string; message: string } | { kind: 'threw'; message: string };

/** Removes a unit and checks the tournament still agrees with itself and that no other unit's record moved. */
function removedWithChecks(state: TournamentState, victim: string): TournamentState {
  const removed = removeRosterUnit(state, victim);
  expectCorrectionClean(state, removed, { changed: [victim] });
  return removed;
}

/** Advances to the Final (or the end of what can be advanced), removing one unit at `removeAt` if given. */
export function playThrough(
  start: TournamentState,
  teamSize: number,
  removeAt: 'first' | 'elimination' | null,
): Outcome {
  let state = start;
  let removed = removeAt === null;
  try {
    for (let guard = 0; guard < 30; guard += 1) {
      const round = state.rounds[state.curRound];
      const isFirstElimination = !round.isNoElim && !round.isQual && !round.isSwiss && !round.isFinal;
      const removalDue = removeAt === 'first' ? state.curRound === 0 : isFirstElimination;
      if (!removed && removalDue) {
        const victim = (state.assignments[state.curRound] ?? []).find((entry) => entry.room !== null);
        if (victim) state = removedWithChecks(state, victim.name);
        removed = true;
      }
      if (round.isFinal) return { kind: 'ok' };
      const result = advanceTournamentRound(settleFairCutTies(scoreCurrentRound(state, teamSize)));
      if (result.status === 'blocked')
        return { kind: 'blocked', reason: result.reason, message: result.message };
      if (result.status === 'noop') return { kind: 'ok' };
      state = result.state;
      expectConsistent(state);
    }
    return { kind: 'threw', message: 'did not finish within 30 rounds' };
  } catch (error) {
    return { kind: 'threw', message: error instanceof Error ? error.message : String(error) };
  }
}

export interface RemovalPlay {
  outcome: Outcome;
  /** The state when play stopped: on the Final if it got there, else the round that blocked. */
  state: TournamentState;
}

/**
 * Plays to the Final (or the end of what can be advanced), removing one unit
 * on arrival at each round index listed in `removalRounds` (a repeated index
 * removes that many units from the same round). `victimFor` picks the unit,
 * by default the first one seated in a room.
 */
export function playWithRemovals(
  start: TournamentState,
  teamSize: number,
  removalRounds: number[],
  victimFor: (state: TournamentState) => string | undefined = firstSeatedUnit,
): RemovalPlay {
  let state = start;
  const pending = [...removalRounds];
  try {
    for (let guard = 0; guard < 40; guard += 1) {
      while (pending.includes(state.curRound)) {
        pending.splice(pending.indexOf(state.curRound), 1);
        const victim = victimFor(state);
        if (victim !== undefined) state = removedWithChecks(state, victim);
      }
      if (state.rounds[state.curRound].isFinal) return { outcome: { kind: 'ok' }, state };
      const result = advanceTournamentRound(settleFairCutTies(scoreCurrentRound(state, teamSize)));
      if (result.status === 'blocked') {
        return { outcome: { kind: 'blocked', reason: result.reason, message: result.message }, state };
      }
      if (result.status === 'noop') return { outcome: { kind: 'ok' }, state };
      state = result.state;
      expectConsistent(state);
    }
    return { outcome: { kind: 'threw', message: 'did not finish within 40 rounds' }, state };
  } catch (error) {
    return {
      outcome: { kind: 'threw', message: error instanceof Error ? error.message : String(error) },
      state,
    };
  }
}

export function firstSeatedUnit(state: TournamentState): string | undefined {
  return (state.assignments[state.curRound] ?? []).find((entry) => entry.room !== null)?.name;
}
