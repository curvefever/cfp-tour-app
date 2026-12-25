import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { planLayered, type LayeredInput, type LayeredPlan, type LayeredResult } from '../layered-plan';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered plan for rooms of four teams (2v2v2v2: full rooms). Every number is the scratch model's
 * (`plans/b2-model/layered-teams-b2.mjs`, its output in `plans/b2-model/expected.txt`).
 */

const TEAMS: RoomSize = deriveRoomSize(requireGameFormat('team-2v2v2v2'));
const WORDS = { unitPlural: 'teams', formatLabel: '2v2v2v2' } as const;

function result(input: Partial<LayeredInput> & { registered: number }): LayeredResult {
  return planLayered({ roomSize: TEAMS, ...WORDS, ...input });
}

function planned(input: Partial<LayeredInput> & { registered: number }): LayeredPlan {
  const outcome = result(input);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
}

/** After a table, for a typed number who play. */
const afterTable = (play: number): LayeredResult => result({ registered: 60, typed: { play } });
/** No pooling phase: everyone who plays is in the bracket. */
const everyoneIn = (play: number): LayeredResult =>
  result({ registered: 60, typed: { play }, everyoneIn: true });

const planOf = (outcome: LayeredResult): LayeredPlan => {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
};

/** "in the bracket:levels:bracket rounds", as the model prints them. */
const shapeOf = (plan: LayeredPlan): string =>
  `${plan.inBracket.value}:${plan.levels.map((level) => level.players).join('/')}:${plan.bracketRounds.value}`;

const bestLevels = (plan: LayeredPlan): number =>
  plan.rounds.reduce((total, round) => total + round.levels.filter((level) => level.best > 0).length, 0);

/** The model's results: "who play:in the bracket:levels:bracket rounds", or "who play:none". */
const MODEL_AFTER_TABLE =
  '7:none 8:8:4/4:3 9:8:4/4:3 10:8:4/4:3 11:8:4/4:3 12:12:4/8:4 13:12:4/8:4 14:12:4/8:4 15:12:4/8:4 16:12:4/8:4 17:12:4/8:4 18:16:8/8:5 19:16:8/8:5 ' +
  '20:16:8/8:5 21:16:8/8:5 22:16:8/8:5 23:20:8/12:5 24:20:8/12:5 25:20:8/12:5 26:20:8/12:5 27:20:8/12:5 28:24:8/16:5 ' +
  '29:24:8/16:5 30:24:8/16:5 31:24:8/16:5 32:24:8/16:5 33:28:8/20:6 34:28:8/20:6 35:28:8/20:6 36:28:8/20:6 ' +
  '37:28:8/20:6 38:32:16/16:6 39:32:16/16:6 40:32:16/16:6 41:32:16/16:6 42:32:16/16:6 43:36:8/28:6 44:36:8/28:6 ' +
  '45:36:8/28:6 46:36:8/28:6 47:36:8/28:6 48:40:8/32:6 49:40:8/32:6 50:40:8/32:6 51:40:8/32:6 52:40:8/32:6 ' +
  '53:40:8/32:6';
const MODEL_EVERYONE_IN =
  '6:none 7:7:4/3:3 8:8:4/4:3 9:8:4/4:3 10:10:4/6:4 11:11:4/7:4 12:12:4/8:4 13:13:4/9:4 14:14:8/6:5 15:15:8/7:5 16:16:8/8:5 17:17:8/9:5 ' +
  '18:18:8/10:5 19:19:8/11:5 20:20:8/12:5 21:21:8/13:5 22:22:8/14:5 23:23:8/15:5 24:24:8/16:5 25:25:8/17:6 ' +
  '26:26:8/18:6 27:27:8/19:6 28:28:8/20:6 29:29:8/21:6 30:30:8/22:6 31:31:8/23:6 32:32:16/16:6 33:33:8/25:6 ' +
  '34:34:8/26:6 35:35:8/27:6 36:36:8/28:6 37:37:8/29:6 38:38:8/30:6 39:39:8/31:6 40:40:8/32:6 41:41:8/33:6 ' +
  '42:42:8/34:6 43:43:8/35:6 44:44:8/36:6 45:45:8/37:6 46:46:8/38:6 47:47:8/39:6 48:48:8/40:6 49:49:8/41:6 ' +
  '50:50:8/42:6 51:51:8/43:6 52:52:8/44:6 53:53:8/45:6';

const modelRows = (table: string): Array<[number, string]> =>
  table.split(' ').map((row) => {
    const [play, ...rest] = row.split(':');
    return [Number(play), rest.join(':')];
  });

const TABLE_REFUSAL =
  'A layered bracket for 2v2v2v2 needs at least 8 teams who play after a qualification table, or 7 with no pooling phase, so that its rooms are full. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.';
const NONE_REFUSAL =
  'A layered bracket for 2v2v2v2 needs at least 7 teams who play with no pooling phase, or 8 after a qualification table, so that its rooms are full. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.';

describe('large fields of rooms of four teams: more bracket rounds until a size seats', () => {
  it('keeps one round more than usual at 82 registered', () => {
    expect(planned({ registered: 82 }).bracketRounds.value).toBe(6);
  });

  it.each([83, 97, 109])('%i registered: at most 8 bracket rounds, every room full', (registered) => {
    const plan = planned({ registered });
    expect(plan.bracketRounds.value).toBe(7);
    expect(plan.bracketRounds.reason).toContain('two more than the usual 5');
    const rooms = plan.rounds.flatMap((round) => round.levels.flatMap((level) => level.rooms));
    expect(rooms.every((seats) => seats === 4)).toBe(true);
  });

  it('takes a typed 64 in the bracket at 83 registered', () => {
    const plan = planned({ registered: 83, typed: { inBracket: 64 } });
    expect([plan.inBracket.value, plan.bracketRounds.value]).toEqual([64, 7]);
  });

  it('still refuses a typed 6 bracket rounds at 97 registered', () => {
    expect(result({ registered: 97, typed: { bracketRounds: 6 } }).ok).toBe(false);
  });
});

describe('the layered plan for rooms of four teams, after a table', () => {
  it.each([
    [12, '12:4/8:4'],
    [13, '12:4/8:4'],
    [20, '16:8/8:5'],
  ])('%i who play: %s', (play, shape) => {
    expect(shapeOf(planOf(afterTable(play)))).toBe(shape);
  });

  it('26 who play: 20 (8/12) with one best 3rd place', () => {
    const plan = planOf(afterTable(26));
    expect(shapeOf(plan)).toBe('20:8/12:5');
    expect(bestLevels(plan)).toBe(1);
    expect(plan.rounds[0].levels[1]).toMatchObject({ level: 'Lower', rooms: [4, 4, 4], top: 2, best: 2 });
  });

  it.each([
    [31, '24:8/16:5', 0],
    [37, '28:8/20:6', 3],
    [43, '32:16/16:6', 0],
    [53, '40:8/32:6', 1],
  ])('%i registered (9 in 10 play): %s, best of a place in %i levels', (registered, shape, best) => {
    const plan = planned({ registered });
    expect(shapeOf(plan)).toBe(shape);
    expect(bestLevels(plan)).toBe(best);
  });

  it('37 registered: one more round than the usual 5', () => {
    expect(planned({ registered: 37 }).bracketRounds.reason).toContain('one more than the usual 5');
  });

  it('43 registered: a top level of four full rooms, the one-more-round reason when 5 rounds seat no size', () => {
    const plan = planned({ registered: 43 });
    expect(plan.topLevel.reason).toContain('four full rooms of 4');
    expect(plan.bracketRounds.reason).toContain('one more than the usual 5');
  });

  it('says "teams" and two levels', () => {
    const plan = planned({ registered: 31 });
    expect(plan.levelCount.reason).toBe('two levels: three never seat in full rooms');
    expect(plan.topLevel.reason).toBe('two full rooms of 4');
    expect(plan.inBracket.reason).toBe(
      'the best fit between 75% and 85% of the 28 who play, looked at 1 size wider each way because none seats in full rooms',
    );
  });

  it.each([6, 7])('refuses %i who play', (play) => {
    expect(afterTable(play)).toEqual({ ok: false, message: TABLE_REFUSAL });
  });

  it('refuses 8 registered (7.2 expected to play) and takes 9', () => {
    expect(result({ registered: 8 })).toEqual({
      ok: false,
      message:
        'A layered bracket needs at least 9 teams registered. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    });
    expect(shapeOf(planned({ registered: 9 }))).toBe('8:4/4:3');
  });

  it('plans 8 registered when 8 are typed as playing: the registered floor is not checked then', () => {
    expect(shapeOf(planned({ registered: 8, typed: { play: 8 } }))).toBe('8:4/4:3');
  });

  it.each(modelRows(MODEL_AFTER_TABLE))('%i who play give the model’s %s', (play, shape) => {
    const outcome = afterTable(play);
    expect(outcome.ok ? shapeOf(outcome.plan) : 'none').toBe(shape);
  });

  it('seats no room under 4 in any round, from 12 to 53 who play', () => {
    for (let play = 12; play <= 53; play += 1) {
      const rooms = planOf(afterTable(play)).rounds.flatMap((round) =>
        round.levels.flatMap((level) => level.rooms),
      );
      expect(
        rooms.every((size) => size === 4),
        `${play} who play`,
      ).toBe(true);
    }
  });

  it('never puts more in the bracket than play', () => {
    for (let play = 12; play <= 20; play += 1) {
      expect(planOf(afterTable(play)).inBracket.value).toBeLessThanOrEqual(play);
    }
  });
});

describe('the layered plan for rooms of four teams, with no pooling phase', () => {
  it('10 who play: everyone in, Lower 3,3 in round 1', () => {
    const plan = planOf(everyoneIn(10));
    expect(shapeOf(plan)).toBe('10:4/6:4');
    expect(plan.rounds[0].levels).toMatchObject([{ level: 'Lower', rooms: [3, 3] }]);
  });

  it.each([
    [13, '13:4/9:4'],
    [26, '26:8/18:6'],
    [39, '39:8/31:6'],
  ])('%i who play: %s', (play, shape) => {
    expect(shapeOf(planOf(everyoneIn(play)))).toBe(shape);
  });

  it('26 who play: rooms of three in round 1 only, six rounds so that everyone seats in full rooms', () => {
    const plan = planOf(everyoneIn(26));
    expect(plan.rounds[0].levels[1].rooms).toEqual([4, 4, 4, 3, 3]);
    expect(plan.lastResortRooms).toBe(2);
    expect(plan.bracketRounds.reason).toContain('so that everyone who plays seats in full rooms');
  });

  it.each([5, 6])('refuses %i who play', (play) => {
    expect(everyoneIn(play)).toEqual({ ok: false, message: NONE_REFUSAL });
  });

  it.each(modelRows(MODEL_EVERYONE_IN))('%i who play give the model’s %s', (play, shape) => {
    const outcome = everyoneIn(play);
    expect(outcome.ok ? shapeOf(outcome.plan) : 'none').toBe(shape);
  });

  it('has rooms of three only in the Lower level of the first round, from 10 to 53 who play', () => {
    for (let play = 10; play <= 53; play += 1) {
      planOf(everyoneIn(play)).rounds.forEach((round, index) =>
        round.levels.forEach((level) => {
          const short = level.rooms.some((size) => size < 4);
          expect(short && (index > 0 || level.level !== 'Lower'), `${play} who play`).toBe(false);
        }),
      );
    }
  });
});

describe('typed numbers with rooms of four teams', () => {
  it('uses a typed top level of 16 at 40 in the bracket (6 bracket rounds typed)', () => {
    const plan = planned({ registered: 53, typed: { inBracket: 40, topLevel: 16, bracketRounds: 6 } });
    expect(plan.levels.map((level) => level.players)).toEqual([16, 24]);
    expect(plan.topLevel.setBy).toBe('organiser');
  });

  it('plans a typed 40 with no typed rounds in one more round: 8/32 in 6 bracket rounds', () => {
    const plan = planned({ registered: 53, typed: { inBracket: 40 } });
    expect(shapeOf(plan)).toBe('40:8/32:6');
    expect(plan.bracketRounds.reason).toBe(
      '6 bracket rounds, one more than the usual 5 for two levels: with 5, 40 in the bracket does not seat in full rooms',
    );
  });

  it('refuses a typed size that seats in neither the usual rounds nor longer ones, naming sizes that do', () => {
    expect(result({ registered: 53, typed: { inBracket: 42 } })).toEqual({
      ok: false,
      message:
        'No layered bracket seats 42 in the bracket in 4 to 8 bracket rounds. 40 or 44 in the bracket can be seated; or try another number of bracket rounds.',
    });
  });

  it('refuses a typed 3 levels at 32 in the bracket', () => {
    const outcome = result({ registered: 43, typed: { inBracket: 32, levels: 3 } });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.message).toContain(
      'No layered bracket seats 32 in the bracket with three levels',
    );
  });

  it('refuses a top level that is not one, two or four full rooms', () => {
    expect(result({ registered: 43, typed: { topLevel: 6 } })).toEqual({
      ok: false,
      message: 'The top level is one, two or four full rooms: 4, 8, 16 teams.',
    });
  });
});
