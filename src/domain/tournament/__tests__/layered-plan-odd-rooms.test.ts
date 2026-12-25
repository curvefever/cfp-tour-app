import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import {
  minInBracket,
  minRegistered,
  planLayered,
  usualMinInBracket,
  type LayeredInput,
  type LayeredPlan,
  type LayeredResult,
} from '../layered-plan';
import type { RoomSize } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The layered plan for full rooms of three teams (2v2v2, 3v3v3) and of five (2v2v2v2v2). Every number is the scratch
 * model's (`plans/b2-35/layered-odd.mjs`, its output in `plans/b2-35/expected.txt` and `plans/b2-35/awkward.txt`).
 */

interface Format {
  label: string;
  roomSize: RoomSize;
}

const THREE: Format = { label: '2v2v2', roomSize: deriveRoomSize(requireGameFormat('team-2v2v2')) };
const FIVE: Format = { label: '2v2v2v2v2', roomSize: deriveRoomSize(requireGameFormat('team-2v2v2v2v2')) };

type Input = Partial<LayeredInput> & { registered: number };

function result(format: Format, input: Input): LayeredResult {
  return planLayered({ roomSize: format.roomSize, unitPlural: 'teams', formatLabel: format.label, ...input });
}

const planOf = (outcome: LayeredResult): LayeredPlan => {
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
};

const planned = (format: Format, input: Input): LayeredPlan => planOf(result(format, input));

/** After a table, for a typed number who play. */
const afterTable = (format: Format, play: number): LayeredResult =>
  result(format, { registered: 60, typed: { play } });
/** No pooling phase: everyone who plays is in the bracket. */
const everyoneIn = (format: Format, play: number): LayeredResult =>
  result(format, { registered: 60, typed: { play }, everyoneIn: true });

/** The levels of a round, over the whole bracket, that use the best of a place: the model's "best". */
const bestLevels = (plan: LayeredPlan): number =>
  plan.rounds.reduce((total, round) => total + round.levels.filter((level) => level.best > 0).length, 0);

/** "in the bracket:levels:bracket rounds:levels using the best of a place", as the model prints them. */
const shapeOf = (plan: LayeredPlan): string =>
  `${plan.inBracket.value}:${plan.levels.map((level) => level.players).join('/')}:${plan.bracketRounds.value}:${bestLevels(plan)}`;

const shapeOrNone = (outcome: LayeredResult): string => (outcome.ok ? shapeOf(outcome.plan) : 'none');

const roomsOf = (plan: LayeredPlan): number[][] =>
  plan.rounds.map((round) => round.levels.flatMap((level) => level.rooms));

/** The model's results: "who play:in the bracket:levels:bracket rounds:best", or "who play:none". */
const MODEL = {
  threeAfterTable:
    '5:none 6:6:3/3:3:0 7:6:3/3:3:0 8:6:3/3:3:0 9:9:3/6:3:0 10:9:3/6:3:0 11:9:3/6:3:0 12:12:6/6:5:3 13:12:6/6:5:3 14:12:6/6:5:3 15:12:6/6:5:3 16:12:6/6:5:3 ' +
    '17:15:6/9:5:1 18:15:6/9:5:1 19:15:6/9:5:1 20:15:6/9:5:1 21:18:9/9:6:1 22:18:9/9:6:1 23:18:9/9:6:1 ' +
    '24:18:9/9:6:1 25:21:9/12:6:2 26:21:9/12:6:2 27:21:9/12:6:2 28:21:9/12:6:2 29:24:9/15:6:2 30:24:9/15:6:2 ' +
    '31:24:9/15:6:2 32:24:9/15:6:2 33:27:9/18:6:2 34:27:9/18:6:2 35:27:9/18:6:2 36:27:9/18:6:2 37:30:6/24:6:3 ' +
    '38:30:6/24:6:3 39:33:6/27:6:3 40:33:6/27:6:3 41:33:6/27:6:3 42:33:6/27:6:3 43:33:6/27:6:3 44:33:6/27:6:3 ' +
    '45:36:9/27:6:2 46:36:9/27:6:2 47:36:9/27:6:2 48:36:9/27:6:2 49:39:9/30:6:3 50:42:6/36:6:4 51:42:6/36:6:4 ' +
    '52:42:6/36:6:4 53:45:9/36:6:2 54:45:9/36:6:2 55:45:9/36:6:2 56:45:9/36:6:2 57:45:9/36:6:2 58:45:9/36:6:2 ' +
    '59:45:9/36:6:2 60:45:9/36:6:2',
  threeEveryoneIn:
    '5:none 6:6:3/3:3:0 7:7:3/4:3:0 8:8:3/5:3:0 9:9:3/6:3:0 10:10:3/7:4:0 11:11:6/5:5:3 12:12:6/6:5:3 13:13:6/7:5:2 14:14:6/8:5:2 ' +
    '15:15:6/9:5:1 16:16:6/10:5:2 17:17:6/11:5:2 18:18:9/9:6:1 19:19:9/10:6:2 20:20:9/11:6:2 21:21:9/12:6:2 ' +
    '22:22:9/13:6:2 23:23:9/14:6:2 24:24:9/15:6:2 25:25:9/16:6:1 26:26:9/17:6:1 27:27:9/18:6:2 28:28:6/22:6:3 ' +
    '29:29:6/23:6:3 30:30:6/24:6:3 31:31:6/25:6:2 32:32:6/26:6:2 33:33:6/27:6:3 34:34:9/25:6:2 35:35:9/26:6:2 ' +
    '36:36:9/27:7:3 37:37:9/28:6:3 38:38:9/29:6:3 39:39:9/30:6:3 40:40:9/31:6:3 41:41:9/32:6:3 42:42:6/36:6:4 ' +
    '43:43:9/34:6:2 44:44:9/35:6:2 45:45:9/36:7:3 46:46:9/37:6:3 47:47:9/38:6:3 48:48:9/39:6:3 49:49:9/40:6:3 ' +
    '50:50:9/41:6:3 51:51:6/45:6:3 52:52:9/43:6:2 53:53:9/44:6:2 54:54:9/45:6:3 55:55:9/46:7:4 56:56:9/47:7:4 ' +
    '57:57:9/48:7:4 58:58:9/49:8:3 59:59:9/50:8:3 60:60:6/54:8:3',
  fiveAfterTable:
    '9:none 10:10:5/5:3:0 11:10:5/5:3:0 12:10:5/5:3:0 13:10:5/5:3:0 14:10:5/5:3:0 15:15:5/10:4:1 16:15:5/10:4:1 17:15:5/10:4:1 18:15:5/10:4:1 19:15:5/10:4:1 ' +
    '20:15:5/10:4:1 21:15:5/10:4:1 22:20:10/10:5:3 23:20:10/10:5:3 24:20:10/10:5:3 25:20:10/10:5:3 26:20:10/10:5:3 ' +
    '27:20:10/10:5:3 28:20:10/10:5:3 29:25:10/15:5:4 30:25:10/15:5:4 31:25:10/15:5:4 32:25:10/15:5:4 ' +
    '33:25:10/15:5:4 34:25:10/15:5:4 35:30:10/20:5:3 36:30:10/20:5:3 37:30:10/20:5:3 38:30:10/20:5:3 ' +
    '39:30:10/20:5:3 40:30:10/20:5:3 41:35:10/25:5:2 42:35:10/25:5:2 43:35:10/25:5:2 44:35:10/25:5:2 ' +
    '45:35:10/25:5:2 46:35:10/25:5:2 47:35:10/25:5:2 48:40:10/30:5:3 49:40:10/30:5:3 50:40:10/30:5:3 ' +
    '51:40:10/30:5:3 52:40:10/30:5:3 53:40:10/30:5:3 54:45:10/35:5:3 55:45:10/35:5:3 56:45:10/35:5:3 ' +
    '57:45:10/35:5:3 58:45:10/35:5:3 59:45:10/35:5:3 60:45:10/35:5:3',
  fiveEveryoneIn:
    '9:none 10:10:5/5:3:0 11:10:5/5:3:0 12:10:5/5:3:0 13:13:5/8:4:1 14:14:5/9:4:1 15:15:5/10:4:1 16:none 17:17:5/12:4:2 18:18:10/8:5:3 ' +
    '19:19:10/9:5:3 20:20:10/10:5:3 21:21:5/16:4:1 22:none 23:none 24:none 25:25:10/15:5:4 26:26:10/16:5:4 ' +
    '27:27:10/17:5:4 28:28:10/18:5:4 29:29:10/19:5:4 30:30:10/20:6:5 31:31:10/21:5:3 32:32:10/22:5:3 ' +
    '33:33:10/23:5:3 34:34:10/24:5:3 35:35:10/25:6:4 36:36:10/26:6:5 37:37:10/27:6:5 38:38:10/28:6:5 ' +
    '39:39:10/29:6:5 40:40:10/30:7:6 41:41:10/31:6:5 42:42:10/32:6:5 43:43:10/33:6:5 44:44:10/34:6:5 ' +
    '45:45:10/35:7:5 46:46:10/36:7:6 47:47:10/37:7:6 48:48:10/38:7:6 49:49:10/39:7:6 50:50:10/40:7:5 ' +
    '51:51:25/26:8:7 52:52:25/27:8:7 53:53:25/28:8:7 54:54:25/29:8:7 55:55:10/45:7:5 56:56:25/31:8:7 ' +
    '57:57:25/32:8:7 58:58:25/33:8:7 59:59:25/34:8:7 60:60:10/50:7:4',
};

const modelRows = (table: string): Array<[number, string]> =>
  table.split(' ').map((row) => {
    const [play, ...rest] = row.split(':');
    return [Number(play), rest.join(':')];
  });

/** The counts the model seats: the rows that are not "none". */
const seatedCounts = (table: string): number[] =>
  modelRows(table)
    .filter(([, shape]) => shape !== 'none')
    .map(([play]) => play);

const gapRefusal = (play: number): string =>
  `No layered bracket fits ${play} teams with no pooling phase. Pick a qualification table as the pooling phase, or build the bracket by hand with the Custom bracket.`;

describe.each([
  ['rooms of three', THREE, MODEL.threeAfterTable, MODEL.threeEveryoneIn],
  ['rooms of five', FIVE, MODEL.fiveAfterTable, MODEL.fiveEveryoneIn],
])('the layered plan for %s', (_name, format, tableModel, everyoneModel) => {
  const full = format.roomSize.ideal;

  it.each(modelRows(tableModel))('after a table, %i who play give the model’s %s', (play, shape) => {
    expect(shapeOrNone(afterTable(format, play))).toBe(shape);
  });

  it.each(modelRows(everyoneModel))(
    'with no pooling phase, %i who play give the model’s %s',
    (play, shape) => {
      expect(shapeOrNone(everyoneIn(format, play))).toBe(shape);
    },
  );

  it('after a table seats every room full, in every round', () => {
    for (const play of seatedCounts(tableModel)) {
      const rooms = roomsOf(planOf(afterTable(format, play))).flat();
      expect(
        rooms.every((size) => size === full),
        `${play} who play`,
      ).toBe(true);
    }
  });

  it('with no pooling phase has rooms one short only in the Lower level of the first round', () => {
    for (const play of seatedCounts(everyoneModel)) {
      planOf(everyoneIn(format, play)).rounds.forEach((round, index) =>
        round.levels.forEach((level) => {
          expect(level.rooms.every((size) => size === full || size === full - 1)).toBe(true);
          const short = level.rooms.some((size) => size < full);
          expect(short && (index > 0 || level.level !== 'Lower'), `${play} who play`).toBe(false);
        }),
      );
    }
  });

  it('sends the larger half of Semi-Final A and the smaller half of Semi-Final B to a full Final, in every plan', () => {
    const plans = [
      ...seatedCounts(tableModel).map((play) => planOf(afterTable(format, play))),
      ...seatedCounts(everyoneModel).map((play) => planOf(everyoneIn(format, play))),
    ];
    for (const plan of plans) {
      expect(plan.firstSemiFinal.toFinal).toBe(Math.ceil(full / 2));
      expect(plan.lastSemiFinal).toEqual({ players: full, toFinal: Math.floor(full / 2) });
      expect(plan.finalPlayers).toBe(full);
    }
  });
});

describe('the awkward counts (9 in 10 of the registered play)', () => {
  it.each([
    [THREE, false, 31, '21:9/12:6:2'],
    [THREE, false, 37, '27:9/18:6:2'],
    [THREE, false, 43, '33:6/27:6:3'],
    [THREE, false, 53, '36:9/27:6:2'],
    [THREE, true, 31, '28:6/22:6:3'],
    [THREE, true, 37, '33:6/27:6:3'],
    [THREE, true, 43, '39:9/30:6:3'],
    [THREE, true, 53, '48:9/39:6:3'],
    [FIVE, false, 31, '20:10/10:5:3'],
    [FIVE, false, 37, '25:10/15:5:4'],
    [FIVE, false, 43, '30:10/20:5:3'],
    [FIVE, false, 53, '40:10/30:5:3'],
    [FIVE, true, 31, '28:10/18:5:4'],
    [FIVE, true, 37, '33:10/23:5:3'],
    [FIVE, true, 43, '39:10/29:6:5'],
    [FIVE, true, 53, '48:10/38:7:6'],
  ])('%#: %j, no pooling phase %s, %i registered: %s', (format, none, registered, shape) => {
    expect(shapeOf(planned(format, { registered, everyoneIn: none }))).toBe(shape);
  });

  it('31 registered with rooms of three and no pooling phase: first Lower rooms 3 × 6 and 2, 2', () => {
    const plan = planned(THREE, { registered: 31, everyoneIn: true });
    expect(plan.rounds[0].levels[1].rooms).toEqual([3, 3, 3, 3, 3, 3, 2, 2]);
  });

  it('31 registered with rooms of five after a table: 20 in the bracket, widened one size each way', () => {
    expect(planned(FIVE, { registered: 31 }).inBracket.reason).toBe(
      'the best fit between 75% and 85% of the 28 who play, looked at 1 size wider each way because none seats in full rooms',
    );
  });

  it('31 registered with rooms of five and no pooling phase: first Lower rooms 5, 5, 4, 4', () => {
    const plan = planned(FIVE, { registered: 31, everyoneIn: true });
    expect(plan.rounds[0].levels[1].rooms).toEqual([5, 5, 4, 4]);
  });
});

describe('the floors and the gaps', () => {
  const floors = (of: typeof minInBracket, format: Format) => [
    of(format.roomSize, false),
    of(format.roomSize, true),
  ];

  it('computes the usual floor from the smallest bracket the usual rounds seat', () => {
    expect(floors(usualMinInBracket, THREE)).toEqual([12, 11]);
    expect(floors(usualMinInBracket, FIVE)).toEqual([15, 13]);
  });

  it('computes the fewest in the bracket from the sizes a short bracket seats', () => {
    expect(floors(minInBracket, THREE)).toEqual([6, 6]);
    expect(floors(minInBracket, FIVE)).toEqual([10, 10]);
  });

  it('works out the fewest registered from them', () => {
    expect(floors(minRegistered, THREE)).toEqual([7, 7]);
    expect(floors(minRegistered, FIVE)).toEqual([11, 11]);
  });

  it('refuses rooms of three under the floor, after a table and with no pooling phase', () => {
    const refusal = {
      ok: false,
      message:
        'A layered bracket for 2v2v2 needs at least 6 teams who play, so that its rooms are full. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    };
    expect(afterTable(THREE, 5)).toEqual(refusal);
    expect(everyoneIn(THREE, 5)).toEqual(refusal);
  });

  it('refuses rooms of five under the floor', () => {
    expect(afterTable(FIVE, 9)).toEqual({
      ok: false,
      message:
        'A layered bracket for 2v2v2v2v2 needs at least 10 teams who play, so that its rooms are full. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    });
  });

  it('refuses too few registered for rooms of three', () => {
    expect(result(THREE, { registered: 6 })).toEqual({
      ok: false,
      message:
        'A layered bracket needs at least 7 teams registered. For a smaller field use a single elimination, or build the bracket by hand with the Custom bracket.',
    });
  });

  it.each([16, 22, 23, 24])(
    'refuses rooms of five at %i who play with no pooling phase, naming a qualification table',
    (play) => {
      expect(everyoneIn(FIVE, play)).toEqual({ ok: false, message: gapRefusal(play) });
    },
  );

  it('names the rounds tried after a table: 5 to 8 for rooms of three', () => {
    const outcome = result(THREE, { registered: 60, typed: { inBracket: 13 } });
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.message).toContain(
      'No layered bracket seats 13 in the bracket in 5 to 8 bracket rounds.',
    );
  });
});

describe('typed numbers and reasons with rooms of three and five', () => {
  it('uses a typed top level of 9 for rooms of three at 36 in the bracket', () => {
    const plan = planned(THREE, { registered: 53, typed: { inBracket: 36, topLevel: 9 } });
    expect(plan.levels.map((level) => level.players)).toEqual([9, 27]);
    expect(plan.topLevel.setBy).toBe('organiser');
  });

  it('refuses a typed top level of 8 for rooms of three', () => {
    expect(result(THREE, { registered: 43, typed: { topLevel: 8 } })).toEqual({
      ok: false,
      message: 'The top level is one, two or three full rooms: 3, 6, 9 teams.',
    });
  });

  it('refuses a typed top level of 15 for rooms of five', () => {
    expect(result(FIVE, { registered: 43, typed: { topLevel: 15 } })).toEqual({
      ok: false,
      message: 'The top level is one, two or five full rooms: 5, 10, 25 teams.',
    });
  });

  it('says "three full rooms of 3" where the plan puts 9 on top, and the usual 6 rounds', () => {
    const plan = planOf(afterTable(THREE, 21));
    expect(plan.levels.map((level) => level.players)).toEqual([9, 9]);
    expect(plan.topLevel.reason).toBe('three full rooms of 3: this bracket seats better than with two');
    expect(plan.bracketRounds.reason).toBe('the usual 6 bracket rounds for two levels');
  });

  it('says "five full rooms of 5" where the plan puts 25 on top', () => {
    const plan = planOf(everyoneIn(FIVE, 51));
    expect(plan.topLevel.reason).toBe('five full rooms of 5: this bracket seats better than with two');
  });

  it('says three levels never give a better bracket where they seat (rooms of three, 18 or more)', () => {
    expect(planned(THREE, { registered: 37 }).levelCount.reason).toBe(
      'two levels: three never give a better bracket in full rooms',
    );
  });

  it('says three levels never seat where they do not', () => {
    expect(planOf(afterTable(THREE, 12)).levelCount.reason).toBe(
      'two levels: three never seat in full rooms',
    );
    expect(planned(FIVE, { registered: 37 }).levelCount.reason).toBe(
      'two levels: three never seat in full rooms',
    );
  });

  it('plans a typed Levels 3 at 18 who play with rooms of three: 6/6/6 in 6 bracket rounds', () => {
    const plan = planOf(result(THREE, { registered: 60, typed: { play: 18, levels: 3 } }));
    expect(plan.inBracket.value).toBe(18);
    expect(plan.levels.map((level) => level.players)).toEqual([6, 6, 6]);
    expect(plan.bracketRounds.value).toBe(6);
    expect(plan.lastResortRooms).toBe(0);
  });
});
