import { describe, expect, it } from 'vitest';
import { NOT_REPLANNABLE } from '../app-plan-replan';
import { generateTournament } from '../generation';
import { addWalkUpIndividual } from '../reserves';
import { rosterKeys } from '../roster';
import { upperLowerKeptPlayOf, upperLowerPlayOf, withUpperLowerKept } from '../rule-versions';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import { advanceTournamentRound } from '../transitions';
import type { TournamentState } from '../types';
import { removeRosterUnit } from '../unit-removal';
import {
  acceptUpperLowerPlan,
  applyUpperLowerFields,
  checkUpperLowerPlan,
  keepUpperLowerPlan,
  upperLowerShortfall,
  upperLowerUpperFallback,
} from '../upper-lower-replan';
import { finalsMatchOf, serializeWaterfallDraft, waterfallDraftFromRounds } from '../waterfall-draft';
import { applyHandGraphEdit } from '../waterfall-live-edit';
import {
  expectPlaysToTheFinal,
  playToBracketEntry,
  pressed,
  resolveEveryTie,
  scoreRound,
} from './dependency-play-fixtures';
import { rosterFor, startedState, testRuntime, type Setup } from './test-fixtures';
import { throughTheDatabase } from './through-the-database';
import { storedAtVersionOne } from './upper-lower-stored';

/**
 * An upper and lower bracket asks first (version 2): when the head count changes during pooling the rounds stay as they
 * are until the new plan is used.
 */

/** FFA: "Advance to bracket" 32 asks for everyone who fits. */
const QUAL = { gameFormat: 'ffa-individual', poolingPhase: 'qual-table', qualAdv: '32' } as const;
const GROUPS = {
  gameFormat: 'team-2v2',
  poolingPhase: 'group-stage',
  groupSize: '4',
  groupExit: 'fair-cut',
  oddCountStrategy: 'bye',
} as const;

function built(count: number, setup: Setup = QUAL): TournamentState {
  const form = createDefaultSetup({ scheduleLogic: 'upper-lower', ...setup });
  return startedState(
    generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(form.gameFormat, count) }),
      form,
      testRuntime(),
    ),
  );
}

/** `count` units removed from the front of the roster. */
function without(state: TournamentState, count = 1): TournamentState {
  let current = state;
  for (let index = 0; index < count; index += 1)
    current = removeRosterUnit(current, rosterKeys(current.players)[0]);
  return current;
}

function joined(state: TournamentState, name = 'Newcomer'): TournamentState {
  const result = addWalkUpIndividual(state, name, { allowLateJoin: true });
  if (result.status !== 'added') throw new Error(JSON.stringify(result));
  return result.state;
}

const bracketOf = (state: TournamentState) => state.rounds.filter((round) => round.isWaterfall);
const roomsOf = (state: TournamentState, label: string) =>
  state.rounds.find((round) => round.customLabel === label)?.rooms;
const shapeOf = (state: TournamentState) =>
  bracketOf(state).map((round) => [round.customLabel, round.rooms, round.waterfallRoutes]);

function newPlan(state: TournamentState) {
  const check = checkUpperLowerPlan(state);
  if (check.kind !== 'new') throw new Error(JSON.stringify(check));
  return check;
}

function accepted(state: TournamentState): TournamentState {
  const result = acceptUpperLowerPlan(state);
  if (!result.ok) throw new Error(result.message);
  return result.state;
}

describe('a new tournament', () => {
  it.each([31, 37])('asks first, and its plan is made for the %i units of the roster', (count) => {
    const state = built(count);
    expect(state.gamemodeConfig.upperLowerVersion).toBe(2);
    expect(upperLowerPlayOf(state)).toBe(count);
    expect(checkUpperLowerPlan(state)).toEqual({ kind: 'current', playNow: count });
  });
});

describe('a withdrawal during pooling: nothing changes until the new plan is used', () => {
  it('32 to 31 offers 31 in the bracket and leaves the bracket rounds as they were', () => {
    const start = built(32);
    const removed = without(start);
    expect(bracketOf(removed)).toEqual(bracketOf(start));
    const check = newPlan(removed);
    expect([check.playNow, check.firstRound]).toEqual([31, 4]);
    expect([check.inUse?.units, check.inUse?.entry]).toEqual([32, 32]);
    expect([check.next.units, check.next.entry]).toEqual([31, 31]);
  });

  it('used, it gives the rooms generation gives 31: upper 8, 8 and lower 8, 7', () => {
    const used = accepted(without(built(32)));
    expect(roomsOf(used, 'Round 4 - Upper')).toEqual([8, 8]);
    expect(roomsOf(used, 'Round 4 - Lower')).toEqual([8, 7]);
    expect(used.cfg.qualAdv).toBe(31);
    expect(shapeOf(used)).toEqual(shapeOf(built(31)));
    expect(upperLowerPlayOf(used)).toBe(31);
    expect(checkUpperLowerPlan(used)).toEqual({ kind: 'current', playNow: 31 });
    expectPlaysToTheFinal(used);
  });

  it.each([17, 37])('%i less one changes nothing in the bracket: no card', (count) => {
    expect(checkUpperLowerPlan(without(built(count)))).toEqual({ kind: 'current', playNow: count - 1 });
  });

  it('reads the same once the tournament has been through the database', () => {
    const removed = without(throughTheDatabase(built(32)));
    expect(newPlan(throughTheDatabase(removed)).next.entry).toBe(31);
    expect(checkUpperLowerPlan(without(throughTheDatabase(built(37))))).toMatchObject({ kind: 'current' });
  });

  it('a group stage offers its new plan too: 9 teams of 2v2 down to 7', () => {
    const start = built(9, GROUPS);
    const removed = without(start, 2);
    expect(bracketOf(removed)).toEqual(bracketOf(start));
    const check = newPlan(removed);
    expect([check.inUse?.entry, check.next.entry]).toEqual([8, 4]);
    expect(accepted(removed).cfg.qualAdv).toBe(4);
  });
});

describe('a late joiner', () => {
  it('31 to 32 offers 32 in the bracket, and using it gives the rooms of 32', () => {
    const state = joined(built(31));
    expect(shapeOf(state)).toEqual(shapeOf(built(31)));
    expect(newPlan(state).next.entry).toBe(32);
    expect(shapeOf(accepted(state))).toEqual(shapeOf(built(32)));
  });

  it('16 to 17 changes nothing in the bracket: no card', () => {
    expect(checkUpperLowerPlan(joined(built(16)))).toEqual({ kind: 'current', playNow: 17 });
  });
});

describe('"Keep the current plan"', () => {
  it('hides the card until the number of units moves again', () => {
    const kept = keepUpperLowerPlan(joined(built(31)));
    expect(upperLowerKeptPlayOf(kept)).toBe(32);
    expect(checkUpperLowerPlan(kept)).toEqual({ kind: 'kept', playNow: 32 });
    expect(newPlan(joined(kept, 'Second')).playNow).toBe(33);
    expect(checkUpperLowerPlan(without(kept))).toEqual({ kind: 'current', playNow: 31 });
  });

  it('is gone once a new plan is used', () => {
    const used = accepted(joined(keepUpperLowerPlan(joined(built(30))), 'Second'));
    expect([upperLowerPlayOf(used), upperLowerKeptPlayOf(used)]).toEqual([32, undefined]);
  });
});

describe('a plan in use that cannot start the bracket: fewer units left than it takes', () => {
  const short = () => without(built(32));

  it('names both numbers, and Next Round is refused until the new plan is used', () => {
    const state = playPoolingToItsLastRound(short());
    expect(upperLowerShortfall(state)).toEqual({ takes: 32, units: 31 });
    expect(advanceTournamentRound(state)).toMatchObject({
      status: 'blocked',
      reason: 'too-few-units',
    });
    expect(upperLowerShortfall(accepted(state))).toBeNull();
    expect(pressed(accepted(state)).curRound).toBe(state.curRound + 1);
  });

  it('cannot be kept: the card stays, whatever number was kept before', () => {
    const state = short();
    expect(keepUpperLowerPlan(state)).toBe(state);
    const earlier = { ...state, gamemodeConfig: withUpperLowerKept(state.gamemodeConfig, 31) };
    expect(checkUpperLowerPlan(earlier).kind).toBe('new');
  });

  it('is not met where the bracket takes fewer than are left: 24 of 31 with one gone', () => {
    const state = without(built(31, { ...QUAL, qualAdv: '' }));
    expect([upperLowerShortfall(state), checkUpperLowerPlan(state).kind]).toEqual([null, 'current']);
    expectPlaysToTheFinal(state);
  });
});

/** The pooling rounds before the last one scored and sent on, then the last one scored. */
function playPoolingToItsLastRound(state: TournamentState): TournamentState {
  const first = state.rounds.findIndex((round) => round.isWaterfall);
  let current = state;
  while (current.curRound < first - 1)
    current = pressed(resolveEveryTie(scoreRound(current, current.curRound), current.curRound));
  return resolveEveryTie(scoreRound(current, current.curRound), current.curRound);
}

describe('"Upper rooms" that no longer seats', () => {
  /** 16 of 29 start above; with 27 left, 12 to 15 can. */
  const unseated = (state: TournamentState) => without(state, 2);
  const typed = () => unseated(built(29, { ...QUAL, upperLowerUpper: '16' }));

  it('is offered as an even split, with the note saying the new plan does it', () => {
    const state = typed();
    const { next } = newPlan(state);
    expect([next.entry, next.upper, next.unseatedUpper]).toEqual([27, null, '16']);
    expect(upperLowerUpperFallback(state)).toBe(
      "Upper rooms (16) can't be seated: with 27 entering, use 12 to 15. The new plan splits the rooms evenly.",
    );
  });

  it('used, it saves the even split the card shows and clears the number', () => {
    const used = accepted(typed());
    expect(roomsOf(used, 'Round 4 - Upper')).toEqual([7, 7]);
    expect(roomsOf(used, 'Round 4 - Lower')).toEqual([7, 6]);
    expect(used.settings?.upperLowerUpper).toBe('');
    expect(upperLowerUpperFallback(used)).toBeNull();
    // A joiner later does not bring the number back.
    expect(newPlan(joined(used)).next.unseatedUpper).toBeNull();
  });

  it('keeps a number that still seats', () => {
    const state = without(built(29, { ...QUAL, upperLowerUpper: '16' }));
    expect(accepted(state).settings?.upperLowerUpper).toBe('16');
  });

  it('version 1 splits evenly by itself and keeps the number, as before', () => {
    const state = unseated(storedAtVersionOne(built(29, { ...QUAL, upperLowerUpper: '16' })));
    expect(roomsOf(state, 'Round 4 - Upper')).toEqual([7, 7]);
    expect(state.settings?.upperLowerUpper).toBe('16');
    expect(upperLowerUpperFallback(state)).toMatch(/use 12 to 15\. The rooms are split evenly instead\.$/);
  });
});

describe('where there is no new plan to offer', () => {
  it('a count no bracket exists for is refused, in the words using it would give', () => {
    const state = without(built(12));
    const check = checkUpperLowerPlan(state);
    expect(check).toEqual({
      kind: 'refused',
      message: 'An upper and lower bracket needs at least 12 to enter, and only 11 can.',
    });
    expect(acceptUpperLowerPlan(state)).toEqual({
      ok: false,
      message: check.kind === 'refused' ? check.message : '',
    });
  });

  it('once a bracket round is drawn: nothing is planned again', () => {
    const entered = playToBracketEntry(built(31));
    const removed = without(entered);
    expect(checkUpperLowerPlan(removed)).toEqual({ kind: 'none' });
    expect(upperLowerShortfall(removed)).toBeNull();
    expect(acceptUpperLowerPlan(removed)).toEqual({ ok: false, message: NOT_REPLANNABLE });
    expect(keepUpperLowerPlan(removed)).toBe(removed);
  });

  it('a stored tournament of version 1 works its rooms out again by itself, with no card', () => {
    const removed = without(storedAtVersionOne(built(32)));
    expect(roomsOf(removed, 'Round 4 - Lower')).toEqual([8, 7]);
    expect(checkUpperLowerPlan(removed)).toEqual({ kind: 'none' });
    expect(removed.gamemodeConfig.upperLowerPlay).toBeUndefined();
  });

  it('a hand edit ends it, and drops the numbers the plans were made for', () => {
    const state = keepUpperLowerPlan(joined(built(31)));
    const { finalsGames, finalsBestOf } = state.gamemodeConfig;
    const text = serializeWaterfallDraft(
      waterfallDraftFromRounds(state.rounds, {
        rankCount: rosterKeys(state.players).length,
        finalsMatch: finalsMatchOf(finalsGames, finalsBestOf),
      }),
    );
    const edited = applyHandGraphEdit(state, text);
    if (!edited.ok) throw new Error(edited.error);
    expect(checkUpperLowerPlan(edited.state)).toEqual({ kind: 'none' });
    expect(edited.state.gamemodeConfig).not.toHaveProperty('upperLowerPlay');
    expect(edited.state.gamemodeConfig).not.toHaveProperty('upperLowerKeptPlay');
  });
});

describe('the Save of the live fields', () => {
  const saved = (state: TournamentState) => {
    const result = applyUpperLowerFields(state, { advance: '32', upper: '' });
    if (!result.ok) throw new Error(result.message);
    return result.state;
  };

  it('works the rooms out for the units now in the roster, which the plan in use is then made for', () => {
    const state = saved(without(built(32)));
    expect(roomsOf(state, 'Round 4 - Lower')).toEqual([8, 7]);
    expect(upperLowerPlayOf(state)).toBe(31);
    expect(checkUpperLowerPlan(state)).toEqual({ kind: 'current', playNow: 31 });
  });

  it('adds no number to a tournament of version 1', () => {
    expect(saved(storedAtVersionOne(built(32))).gamemodeConfig.upperLowerPlay).toBeUndefined();
  });
});
