import { describe, expect, it } from 'vitest';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { buildState } from '../../domain/tournament/__tests__/play-through';
import { liveTournament } from '../../domain/tournament/__tests__/qual-waterfall';
import { unscoredRooms } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import {
  afterSevenJoined,
  afterThreeAbsent,
  built,
  playRound,
  players,
  withLateJoiners,
} from '../../domain/tournament/__tests__/layered-test-support';
import { ladderAt } from '../../domain/tournament/__tests__/ladder-test-support';
import { keepLadderPlan } from '../../domain/tournament/ladder-replan';
import { checkLayeredPlan, keepLayeredPlan } from '../../domain/tournament/layered-replan';
import { addWalkUpIndividual } from '../../domain/tournament/reserves';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { keepUpperLowerPlan } from '../../domain/tournament/upper-lower-replan';
import { newPlanWarning, unscoredRoomsMessage } from './next-round-warning';

describe('unscoredRoomsMessage', () => {
  it('names a room of a single round plainly, and lists several with commas', () => {
    const start = buildState({
      label: 'ffa 37',
      count: 37,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'qual-table',
        qualAdv: '24',
      },
    });
    if (!start) throw new Error('generation failed');
    const scored = scoreCurrentRound(start, 0);
    const withoutRooms = (rooms: number[]): TournamentState => ({
      ...scored,
      scores: Object.fromEntries(
        Object.entries(scored.scores).filter(
          ([key]) => !rooms.some((room) => key.startsWith(`r0-rm${room}-`)),
        ),
      ),
    });
    expect(unscoredRoomsMessage(withoutRooms([2]), unscoredRooms(withoutRooms([2])))).toBe(
      'No score yet in Room B. Go to the next round anyway?',
    );
    expect(unscoredRoomsMessage(withoutRooms([2, 4]), unscoredRooms(withoutRooms([2, 4])))).toBe(
      'No score yet in Room B, Room D. Go to the next round anyway?',
    );
  });

  it('names each room with its round in a column of several rounds', () => {
    let state = liveTournament(19);
    for (let guard = 0; guard < 20 && !state.rounds[state.curRound].isWaterfall; guard += 1) {
      const result = advanceTournamentRound(scoreCurrentRound(state, 2));
      if (result.status !== 'advanced') throw new Error('could not advance');
      state = result.state;
    }
    const lower = state.rounds.findIndex((round) => round.customLabel === 'Round 5 Lower');
    const scored = scoreCurrentRound(state, 2);
    const message = unscoredRoomsMessage(scored, [{ roundIndex: lower, room: 2 }]);
    expect(message).toBe('No score yet in Round 5 Lower · Room B. Go to the next round anyway?');
  });
});

describe('newPlanWarning', () => {
  /** 31 registered, three absent, seven late joiners (35 play): round 3, the last table round, in play. */
  const atLastTableRound = () => afterSevenJoined();

  it('names a waiting new plan on the last table round, and says Next Round plays the plan in use', () => {
    const state = atLastTableRound();
    expect(state.curRound).toBe(state.rounds.findIndex((round) => round.isWaterfall) - 1);
    expect(newPlanWarning(state)).toBe(
      'A new plan for the bracket is waiting in Admin: 35 play now. Next Round plays the plan in use.',
    );
  });

  it('is silent on an earlier table round even while a new plan waits, and speaks on the last one', () => {
    // Seven late joiners in round 2: 35 play already, with round 3 still to come.
    const early = withLateJoiners(afterThreeAbsent(), 7);
    expect(early.curRound).toBe(early.rounds.findIndex((round) => round.isWaterfall) - 2);
    expect(checkLayeredPlan(early).kind).toBe('new');
    expect(newPlanWarning(early)).toBeNull();
    const last = playRound(early, players(early).slice(0, 3));
    expect(checkLayeredPlan(last).kind).toBe('new');
    expect(newPlanWarning(last)).toMatch(/^A new plan for the bracket is waiting in Admin: 35 play now/);
  });

  it('is silent while the table has rounds to go, when no plan waits, and once the plan is kept', () => {
    expect(newPlanWarning(afterThreeAbsent())).toBeNull();
    // The same three stay absent in round 2: 28 play, as planned.
    const three = afterThreeAbsent();
    const noChange = playRound(three, players(three).slice(0, 3));
    expect(newPlanWarning(noChange)).toBeNull();
    expect(newPlanWarning(keepLayeredPlan(atLastTableRound()))).toBeNull();
  });

  it('speaks for a ladder too: 27 of 31 play on its last table round, until the plan is kept', () => {
    const second = ladderAt(4);
    expect(newPlanWarning(second)).toBeNull();
    const third = playRound(second, players(second).slice(0, 4));
    const last = playRound(third, players(third).slice(0, 4));
    expect(last.curRound).toBe(last.rounds.findIndex((round) => round.isWaterfall) - 1);
    expect(newPlanWarning(last)).toBe(
      'A new plan for the bracket is waiting in Admin: 27 play now. Next Round plays the plan in use.',
    );
    expect(newPlanWarning(keepLadderPlan(last))).toBeNull();
  });

  it('is silent for a tournament that is not a layered bracket', () => {
    const start = buildState({
      label: 'ffa 37',
      count: 37,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        scheduleLogic: 'single-elimination',
        poolingPhase: 'qual-table',
        qualAdv: '24',
      },
    });
    if (!start) throw new Error('no state');
    expect(newPlanWarning(start)).toBeNull();
    expect(newPlanWarning(built(31))).toBeNull();
    expect(players(built(31))).toHaveLength(31);
  });
});

describe('newPlanWarning for an upper and lower bracket', () => {
  /** 31 registered with everyone in the bracket, on the last table round. */
  function onTheLastTableRound(): TournamentState {
    let state = built(31, {
      gameFormat: 'ffa-individual',
      poolingPhase: 'qual-table',
      scheduleLogic: 'upper-lower',
      qualAdv: '32',
    });
    const first = state.rounds.findIndex((round) => round.isWaterfall);
    while (state.curRound < first - 1) state = playRound(state, []);
    return state;
  }

  it('says a new plan is waiting after a late joiner, until the plan in use is kept', () => {
    const joined = addWalkUpIndividual(onTheLastTableRound(), 'Late', { allowLateJoin: true });
    if (joined.status !== 'added') throw new Error(JSON.stringify(joined));
    expect(newPlanWarning(joined.state)).toBe(
      'A new plan for the bracket is waiting in Admin: 32 play now. Next Round plays the plan in use.',
    );
    expect(newPlanWarning(keepUpperLowerPlan(joined.state))).toBeNull();
  });

  it('says the plan in use cannot start the bracket after a withdrawal, kept or not', () => {
    const state = onTheLastTableRound();
    const removed = removeRosterUnit(state, players(state)[0]);
    const warning =
      "The plan in use can't start the bracket: use the new plan waiting in Admin (A NEW PLAN FOR THE BRACKET) first.";
    expect(newPlanWarning(removed)).toBe(warning);
    expect(newPlanWarning(keepUpperLowerPlan(removed))).toBe(warning);
  });
});
