import type { TournamentState } from './types';

/** The parts of a tournament that a drawn schedule fills, and that play adds to. */
export type ScheduleParts = Pick<
  TournamentState,
  | 'rounds'
  | 'curRound'
  | 'started'
  | 'gamemodeConfig'
  | 'groups'
  | 'groupStandings'
  | 'qualTable'
  | 'assignments'
  | 'luckyLosers'
  | 'byes'
  | 'poolingByeCounts'
  | 'roomHistory'
  | 'pendingBracketSeeds'
  | 'scores'
  | 'finalScores'
  | 'tieResolutions'
  | 'absences'
  | 'backFromAbsence'
  | 'declaredAbsent'
  | 'waterfallSteps'
  | 'roundsAsSent'
  | 'scoreCorrections'
  | 'pointsByHand'
  | 'defenderChanges'
  | 'memberChanges'
  | 'anonymousFinalists'
  | 'returnedUnits'
  | 'missedGroupMatches'
  | 'cfg'
  | 'reserveOpen'
>;

/**
 * "An empty schedule": every part a drawn schedule sets, with the value it has before anything is drawn. A new
 * object each call, because the generator writes into the draw of round 1 afterwards.
 *
 * Every path that starts a schedule over clears all of them: a generation, a refused redraw before the start, Back
 * to draft and Clear roster (`tournament-resets.ts`). What Generate writes besides these (`settings`, the snapshot of
 * the form, which `withoutDrawnSchedule` also drops, and the line-up of round 1) is written by the generation alone.
 * Kept by every caller: the roster, the reserves, the confirmations, the withdrawals (the units that came back,
 * `returnedUnits`, go with the schedule: they name the rounds it drew them into), the Setup choices
 * `scheduleLogic` and `gameFormat`, the lifecycle and the info. Clear roster also clears the withdrawals, the
 * roster and the confirmations; no other path does.
 */
export function emptySchedule(): ScheduleParts {
  return {
    rounds: [],
    curRound: 0,
    started: false,
    gamemodeConfig: {},
    groups: [],
    groupStandings: {},
    qualTable: [],
    assignments: [],
    luckyLosers: [],
    byes: [],
    poolingByeCounts: {},
    roomHistory: {},
    pendingBracketSeeds: {},
    scores: {},
    finalScores: {},
    tieResolutions: {},
    absences: {},
    backFromAbsence: {},
    declaredAbsent: {},
    waterfallSteps: [],
    roundsAsSent: {},
    scoreCorrections: [],
    pointsByHand: {},
    defenderChanges: {},
    memberChanges: {},
    anonymousFinalists: [],
    returnedUnits: [],
    missedGroupMatches: {},
    cfg: {},
    reserveOpen: true,
  };
}
