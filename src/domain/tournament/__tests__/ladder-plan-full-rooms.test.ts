import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import { ladderGraphText } from '../ladder-graph';
import { planLadder, type LadderInput, type LadderPlan, type LadderResult } from '../ladder-plan';
import { fullRoomsDestinations, fullRoomsLadderRounds } from '../ladder-plan-full-rooms';
import { endingOf, type LadderRound } from '../ladder-search';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import type { GameFormatKey } from '../types';
import { requireGameFormat } from './test-fixtures';

/**
 * The ladder's plan in full rooms of three to five teams. Every number is the scratch model's
 * (`plans/b2-ladder-model/oracle.ts`, its output in `plans/b2-ladder-model/expected-ladder.txt`).
 */

const ROOM_SIZES = [3, 4, 5] as const;

const FORMAT_OF: Record<number, GameFormatKey> = {
  3: 'team-2v2v2',
  4: 'team-2v2v2v2',
  5: 'team-2v2v2v2v2',
};

const roomSizeOf = (full: number) => deriveRoomSize(requireGameFormat(FORMAT_OF[full]));

type Input = Partial<LadderInput> & { registered: number };

const result = (full: number, input: Input): LadderResult =>
  planLadder({ roomSize: roomSizeOf(full), firstRound: 5, unitPlural: 'teams', ...input });

function planned(full: number, input: Input): LadderPlan {
  const outcome = result(full, input);
  if (!outcome.ok) throw new Error(outcome.message);
  return outcome.plan;
}

function refusal(full: number, input: Input): string {
  const outcome = result(full, input);
  if (outcome.ok) throw new Error(`planned ${outcome.plan.inLadder.value} in the ladder`);
  return outcome.message;
}

const outsOf = (plan: LadderPlan): number[] => plan.rounds.map((round) => round.out);

const sizesOf = (round: LadderRound): number[] => round.rooms.map((room) => room.size);

/** The rounds as the model writes them: a bracket a room, best place first, each digit the room played next, x out. */
const movesText = (plan: LadderPlan): string =>
  plan.rounds
    .map((round) =>
      round.rooms
        .map((move, room) => {
          const groups = [
            [move.upTwo ?? 0, `${room - 1}`],
            [move.up, `${room}`],
            [move.stay, `${room + 1}`],
            [move.down, `${room + 2}`],
            [move.out, 'x'],
          ] as const;
          return `[${groups.map(([count, to]) => to.repeat(count)).join('')}]`;
        })
        .join(''),
    )
    .join(' | ');

/** Registered, then after a table "in/bracket rounds/out at the table", then no pooling phase "in/rounds/first rooms". */
const SIZES: Record<number, string> = {
  3:
    '9 - -, 10 - 9/4/333, 11 9/4/1 10/5/3322, 12 9/4/2 11/5/3332, 13 9/4/3 12/5/3333, 14 9/4/4 13/6/33322, ' +
    '15 12/5/2 14/6/33332, 16 12/5/2 14/6/33332, 17 12/5/3 15/6/33333, 18 12/5/4 16/7/333322, ' +
    '19 15/6/2 17/7/333332, 20 15/6/3 18/7/333333, 21 15/6/4 19/8/3333322, 22 15/6/5 20/8/3333332, ' +
    '23 18/7/3 21/8/3333333, 24 18/7/4 22/9/33333322, 25 18/7/5 23/9/33333332, 26 18/7/5 23/9/33333332, ' +
    '27 18/7/6 24/9/33333333, 28 21/8/4 25/10/333333322, 29 21/8/5 26/10/333333332, ' +
    '30 21/8/6 27/10/333333333, 31 21/8/7 27/10/333333333, 32 24/9/5 27/10/333333333, ' +
    '33 24/9/6 27/10/333333333, 34 24/9/7 27/10/333333333, 35 27/10/5 27/10/333333333, ' +
    '36 27/10/5 27/10/333333333, 37 27/10/6 27/10/333333333, 38 27/10/7 27/10/333333333, ' +
    '39 27/10/8 27/10/333333333, 40 27/10/9 27/10/333333333, 41 27/10/10 27/10/333333333, ' +
    '42 27/10/11 27/10/333333333, 43 27/10/12 27/10/333333333, 44 27/10/13 27/10/333333333, ' +
    '45 27/10/14 27/10/333333333, 46 27/10/14 27/10/333333333, 47 27/10/15 27/10/333333333, ' +
    '48 27/10/16 27/10/333333333, 49 27/10/17 27/10/333333333, 50 27/10/18 27/10/333333333, ' +
    '51 27/10/19 27/10/333333333, 52 27/10/20 27/10/333333333, 53 27/10/21 27/10/333333333, ' +
    '54 27/10/22 27/10/333333333, 55 27/10/23 27/10/333333333, 56 27/10/23 27/10/333333333, ' +
    '57 27/10/24 27/10/333333333, 58 27/10/25 27/10/333333333, 59 27/10/26 27/10/333333333, ' +
    '60 27/10/27 27/10/333333333',
  4:
    '12 - -, 13 - 12/4/444, 14 12/4/1 13/5/4333, 15 12/4/2 14/5/4433, 16 12/4/2 14/5/4433, ' +
    '17 12/4/3 15/5/4443, 18 12/4/4 16/5/4444, 19 12/4/5 17/6/44333, 20 16/5/2 18/6/44433, ' +
    '21 16/5/3 19/6/44443, 22 16/5/4 20/6/44444, 23 16/5/5 21/7/444333, 24 16/5/6 22/7/444433, ' +
    '25 20/6/3 23/7/444443, 26 20/6/3 23/7/444443, 27 20/6/4 24/7/444444, 28 20/6/5 25/8/4444333, ' +
    '29 20/6/6 26/8/4444433, 30 20/6/7 27/8/4444443, 31 24/7/4 28/8/4444444, 32 24/7/5 29/9/44444333, ' +
    '33 24/7/6 30/9/44444433, 34 24/7/7 31/9/44444443, 35 24/7/8 32/9/44444444, ' +
    '36 24/7/8 32/9/44444444, 37 28/8/5 33/10/444444333, 38 28/8/6 34/10/444444433, ' +
    '39 28/8/7 35/10/444444443, 40 28/8/8 36/10/444444444, 41 28/8/9 36/10/444444444, ' +
    '42 32/9/6 36/10/444444444, 43 32/9/7 36/10/444444444, 44 32/9/8 36/10/444444444, ' +
    '45 32/9/9 36/10/444444444, 46 32/9/9 36/10/444444444, 47 32/9/10 36/10/444444444, ' +
    '48 36/10/7 36/10/444444444, 49 36/10/8 36/10/444444444, 50 36/10/9 36/10/444444444, ' +
    '51 36/10/10 36/10/444444444, 52 36/10/11 36/10/444444444, 53 36/10/12 36/10/444444444, ' +
    '54 36/10/13 36/10/444444444, 55 36/10/14 36/10/444444444, 56 36/10/14 36/10/444444444, ' +
    '57 36/10/15 36/10/444444444, 58 36/10/16 36/10/444444444, 59 36/10/17 36/10/444444444, ' +
    '60 36/10/18 36/10/444444444',
  5:
    '15 - -, 16 - -, 17 - 15/4/555, 18 15/4/1 16/5/4444, 19 15/4/2 17/5/5444, 20 15/4/3 18/5/5544, ' +
    '21 15/4/4 19/5/5554, 22 15/4/5 20/5/5555, 23 15/4/6 21/6/54444, 24 20/5/2 22/6/55444, ' +
    '25 20/5/3 23/6/55544, 26 20/5/3 23/6/55544, 27 20/5/4 24/6/55554, 28 20/5/5 25/6/55555, ' +
    '29 20/5/6 26/7/554444, 30 20/5/7 27/7/555444, 31 20/5/8 28/7/555544, 32 25/6/4 29/7/555554, ' +
    '33 25/6/5 30/7/555555, 34 25/6/6 31/8/5554444, 35 25/6/7 32/8/5555444, 36 25/6/7 32/8/5555444, ' +
    '37 25/6/8 33/8/5555544, 38 25/6/9 34/8/5555554, 39 30/7/5 35/8/5555555, 40 30/7/6 36/9/55554444, ' +
    '41 30/7/7 37/9/55555444, 42 30/7/8 38/9/55555544, 43 30/7/9 39/9/55555554, ' +
    '44 30/7/10 40/9/55555555, 45 35/8/6 41/10/555554444, 46 35/8/6 41/10/555554444, ' +
    '47 35/8/7 42/10/555555444, 48 35/8/8 43/10/555555544, 49 35/8/9 44/10/555555554, ' +
    '50 35/8/10 45/10/555555555, 51 35/8/11 45/10/555555555, 52 40/9/7 45/10/555555555, ' +
    '53 40/9/8 45/10/555555555, 54 40/9/9 45/10/555555555, 55 40/9/10 45/10/555555555, ' +
    '56 40/9/10 45/10/555555555, 57 40/9/11 45/10/555555555, 58 40/9/12 45/10/555555555, ' +
    '59 40/9/13 45/10/555555555, 60 45/10/9 45/10/555555555',
};

describe('the size and the bracket rounds', () => {
  const afterTable = (full: number, registered: number): string => {
    const outcome = result(full, { registered });
    if (!outcome.ok) return '-';
    const { inLadder, bracketRounds, outAtTable } = outcome.plan;
    return `${inLadder.value}/${bracketRounds.value}/${outAtTable}`;
  };

  const noPooling = (full: number, registered: number): string => {
    const outcome = result(full, { registered, everyoneIn: true });
    if (!outcome.ok) return '-';
    const { inLadder, bracketRounds, rounds } = outcome.plan;
    return `${inLadder.value}/${bracketRounds.value}/${sizesOf(rounds[0]).join('')}`;
  };

  it.each(ROOM_SIZES)(
    'rooms of %i, at every registered count to 60, after a table and with no pooling',
    (full) => {
      const rows = Array.from({ length: 61 - 3 * full }, (_, index) => 3 * full + index);
      const made = rows.map((each) => `${each} ${afterTable(full, each)} ${noPooling(full, each)}`);
      expect(made.join(', ')).toBe(SIZES[full]);
    },
  );
});

describe('who moves where', () => {
  const sized = (full: number, size: number) => planned(full, { registered: 60, typed: { inLadder: size } });

  it.each([
    [4, 12, '[1122][12xx][12xx]'],
    [4, 20, '[1122][1233][1344][24xx][34xx] | [1122][1233][13xx][23xx] | [1122][12xx][12xx]'],
    [
      4,
      28,
      '[1122][1233][1344][2455][3566][46xx][56xx] | [1122][1233][1344][2455][35xx][45xx] | ' +
        '[1122][1233][1344][24xx][34xx] | [1122][1233][13xx][23xx] | [1122][12xx][12xx]',
    ],
    [3, 12, '[122][133][13x][2xx] | [122][12x][1xx]'],
    [
      3,
      21,
      '[122][133][144][255][366][46x][5xx] | [122][133][144][255][35x][4xx] | ' +
        '[122][133][144][24x][3xx] | [122][133][13x][2xx] | [122][12x][1xx]',
    ],
    [5, 15, '[11222][112xx][12xxx]'],
    [5, 25, '[11222][11333][12444][234xx][34xxx] | [11222][11333][123xx][23xxx] | [11222][112xx][12xxx]'],
  ])('rooms of %i, %i in the ladder', (full, size, moves) => {
    expect(movesText(sized(full, size))).toBe(moves);
  });

  it('leaves `upTwo` out of a room that sends nobody two rooms up', () => {
    expect(sized(4, 12).rounds[0].rooms[0]).toEqual({ size: 4, up: 0, stay: 2, down: 2, out: 0 });
  });

  it.each([
    [17, '[1122][1233][134][244][34x] | [1122][1233][13xx][23xx] | [1122][12xx][12xx]'],
    [19, '[1122][1233][1344][244x][3xx] | [1122][1233][13xx][23xx] | [1122][12xx][12xx]'],
  ])('rooms of 4 with no pooling phase, %i who play: the short rooms of the first round', (play, moves) => {
    const plan = planned(4, { registered: 24, everyoneIn: true, typed: { play } });
    expect(movesText(plan)).toBe(moves);
    expect(outsOf(plan)[0]).toBe(play % 4);
  });

  it.each([
    [
      3,
      15,
      '[122][133][144][245][355] | [122][133][144][245][355] | [122][133][144][24x][3xx] | [122][133][13x][2xx] | [122][12x][1xx]',
    ],
    [
      4,
      20,
      '[1122][1233][1344][2455][3455] | [1122][1233][1344][2455][3455] | [1122][1233][1344][24xx][34xx] | [1122][1233][13xx][23xx] | [1122][12xx][12xx]',
    ],
    [
      5,
      25,
      '[11222][11333][12444][23455][34555] | [11222][11333][12444][23455][34555] | [11222][11333][12444][234xx][34xxx] | [11222][11333][123xx][23xxx] | [11222][112xx][12xxx]',
    ],
  ])('rooms of %i, %i in the ladder with two rounds with nobody out', (full, size, moves) => {
    const bracketRounds = size / full + 3;
    const plan = planned(full, { registered: 60, typed: { inLadder: size, bracketRounds } });
    expect(outsOf(plan).slice(0, 2)).toEqual([0, 0]);
    expect(movesText(plan)).toBe(moves);
  });
});

/** Every size from 3 full rooms to 60, with its ladder rounds as the app cuts them and with two rounds with nobody out. */
function everyLadder() {
  return ROOM_SIZES.flatMap((full) =>
    Array.from({ length: 61 - 3 * full }, (_, index) => 3 * full + index).flatMap((size) => {
      const over = size % full;
      const cuts = Array.from({ length: Math.floor(size / full) - 2 }, () => full);
      const lead = over > 0 ? [over] : [];
      return [
        [...lead, ...cuts],
        [...lead, 0, 0, ...cuts],
      ].map((outs) => ({ full, size, outs, rounds: fullRoomsLadderRounds(size, outs, full) }));
    }),
  );
}

describe('every ladder from three full rooms to 60 teams', () => {
  const ladders = everyLadder();

  /** Each ladder round with where its places go, the next round after the last being two full rooms. */
  const rounds = ladders.flatMap(({ full, size, rounds: all }) =>
    all.map((round, index) => {
      const next = all[index + 1] ? sizesOf(all[index + 1]) : [full, full];
      const destinations = fullRoomsDestinations(sizesOf(round), next, full);
      return { full, label: `${size} in rooms of ${full}, round ${index + 1}`, index, round, destinations };
    }),
  );

  const failing = (holds: (each: (typeof rounds)[number]) => boolean): string[] =>
    rounds.filter((each) => !holds(each)).map((each) => each.label);

  /** A place out comes below every room. */
  const rank = (to: number | 'out') => (to === 'out' ? 99 : to);

  it('has full rooms from the second ladder round on', () => {
    expect(
      failing((each) => each.index === 0 || sizesOf(each.round).every((size) => size === each.full)),
    ).toEqual([]);
  });

  it('sends nobody out above the two lowest rooms, and the number out of the round in all', () => {
    expect(
      failing(({ round, destinations }) => {
        const out = destinations.map((room) => room.filter((to) => to === 'out').length);
        return out.slice(0, -2).every((count) => count === 0) && out.reduce((a, b) => a + b, 0) === round.out;
      }),
    ).toEqual([]);
  });

  it('never sends a better place of a room to a lower room than a worse one', () => {
    expect(
      failing((each) =>
        each.destinations.every((room) =>
          room.every((to, place) => place === 0 || rank(to) >= rank(room[place - 1])),
        ),
      ),
    ).toEqual([]);
  });

  it('never sends the same place of a higher room of the same size lower', () => {
    expect(
      failing(({ destinations }) =>
        destinations.every(
          (room, index) =>
            index === 0 ||
            destinations[index - 1].length !== room.length ||
            room.every((to, place) => rank(to) >= rank(destinations[index - 1][place])),
        ),
      ),
    ).toEqual([]);
  });

  it('moves nobody up more than two rooms or down more than one', () => {
    expect(
      failing(({ destinations }) =>
        destinations.every((room, index) =>
          room.every((to) => to === 'out' || (to >= index - 2 && to <= index + 1)),
        ),
      ),
    ).toEqual([]);
  });

  it('is a graph the Custom bracket engine plays', () => {
    const refused = ladders.filter(({ full, size, rounds: all }) => {
      const base = planned(full, { registered: 60, typed: { inLadder: 3 * full } });
      const plan = { ...base, rounds: all, ending: endingOf(roomSizeOf(full)) };
      const parsed = parseWaterfallGraph(ladderGraphText(plan, 5));
      if (!parsed.ok) return true;
      return !validateAndOrderWaterfallGraph(parsed.value, {
        roomSize: roomSizeOf(full),
        entrantCount: size,
        standingsSource: true,
      }).ok;
    });
    expect(refused.map(({ full, size, outs }) => `${size} in rooms of ${full}: ${outs.join()}`)).toEqual([]);
  });
});

describe('the ending', () => {
  it.each([
    [3, { room: 3, fromSemiFinalA: 2, fromRoom2: 2, fromSemiFinalB: 1 }],
    [4, { room: 4, fromSemiFinalA: 2, fromRoom2: 2, fromSemiFinalB: 2 }],
    [5, { room: 5, fromSemiFinalA: 3, fromRoom2: 3, fromSemiFinalB: 2 }],
  ])('of rooms of %i fills the Semi-Final and the Final', (full, ending) => {
    expect(planned(full, { registered: 31 }).ending).toEqual(ending);
  });

  it('routes an odd room’s two-room stage and Semi-Final B', () => {
    const text = ladderGraphText(planned(5, { registered: 31 }), 5);
    expect(text).toContain('Semi-Final A: 1-3->Final, 4-5->Semi-Final B\n');
    expect(text).toContain('Round 7 - Room 2: 1-3->Semi-Final B\n');
    expect(text).toContain('Semi-Final B: 1-2->Final\n');
  });
});

describe('the reasons', () => {
  it('name the size nearest 80% and the cuts of each round', () => {
    const plan = planned(4, { registered: 31 });
    expect(plan.inLadder.reason).toBe('the full rooms nearest 80% of the 28 who play');
    expect(plan.bracketRounds.reason).toBe(
      'a ladder of 24 has 7 bracket rounds in rooms of 4: 4 go out each ladder round',
    );
  });

  it('name the cap of 10 bracket rounds, after a table and with no pooling phase', () => {
    expect(planned(3, { registered: 53 }).inLadder.reason).toBe(
      "27 at most: a ladder of 27 is 10 bracket rounds, as many as the app's own takes, so more go out at the table",
    );
    expect(planned(4, { registered: 53, everyoneIn: true }).inLadder.reason).toBe(
      'the best 36 of the entry round go on: 10 bracket rounds at most',
    );
  });

  it('name the uneven first round', () => {
    const plan = planned(4, { registered: 37, everyoneIn: true });
    expect(plan.inLadder.reason).toBe('everyone who plays goes on after the entry round');
    expect(plan.bracketRounds.reason).toBe(
      'a ladder of 33 has 10 bracket rounds in rooms of 4: 1 goes out in the first ladder round and 4 in each one after',
    );
  });
});

describe('typed bracket rounds', () => {
  it('beyond the size’s need are rounds with nobody out, the first ladder rounds', () => {
    const plan = planned(4, { registered: 31, typed: { bracketRounds: 10 } });
    expect(plan.inLadder.value).toBe(24);
    expect(outsOf(plan)).toEqual([0, 0, 0, 4, 4, 4, 4]);
    expect(plan.bracketRounds).toEqual({
      value: 10,
      setBy: 'organiser',
      reason: 'your 10 bracket rounds: the first 3 ladder rounds send nobody out',
    });
  });

  it('come after the uneven first round', () => {
    const plan = planned(4, { registered: 37, everyoneIn: true, typed: { bracketRounds: 12 } });
    expect(outsOf(plan)).toEqual([1, 0, 0, 4, 4, 4, 4, 4, 4]);
    expect(plan.bracketRounds.reason).toBe(
      'your 12 bracket rounds: the 2 ladder rounds after the first send nobody out',
    );
  });

  it('above 10 let the size grow to what they take', () => {
    const plan = planned(3, { registered: 53, typed: { bracketRounds: 13 } });
    expect([plan.inLadder.value, plan.bracketRounds.value, plan.outAtTable]).toEqual([36, 13, 12]);
    expect(plan.inLadder.reason).toBe('the largest ladder of 13 bracket rounds');
    expect(plan.bracketRounds).toEqual({ value: 13, setBy: 'organiser', reason: '' });
  });

  it.each([
    [43, 7, 24, 'the largest ladder of 7 bracket rounds'],
    [43, 4, 12, 'the largest ladder of 4 bracket rounds'],
  ])(
    'below the app’s own at %i registered, %i, take the largest ladder of them',
    (registered, rounds, size, reason) => {
      const plan = planned(4, { registered, typed: { bracketRounds: rounds } });
      expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([size, rounds]);
      expect(plan.inLadder.reason).toBe(reason);
    },
  );

  it('with no pooling phase cut the entry round to what they take', () => {
    const plan = planned(4, { registered: 53, everyoneIn: true, typed: { bracketRounds: 8 } });
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([28, 8]);
    expect(plan.inLadder.reason).toBe('the best 28 of the entry round go on: 8 bracket rounds at most');
  });

  it('too few for the typed size are refused with the nearest', () => {
    expect(refusal(4, { registered: 53, typed: { inLadder: 32, bracketRounds: 7 } })).toBe(
      'A ladder of rooms of 4 with 32 teams has at least 9 bracket rounds; 9 can.',
    );
  });

  it('with a typed 0 leave the size one round less', () => {
    const typed = { bracketRounds: 7, outCounts: [{ round: 1, out: 0 }] };
    const plan = planned(4, { registered: 43, typed });
    expect([plan.inLadder.value, plan.bracketRounds.value]).toEqual([20, 7]);
    expect(outsOf(plan)).toEqual([4, 0, 4, 4]);
  });

  it('count a typed 0 among what the typed size needs', () => {
    const typed = { inLadder: 32, bracketRounds: 9, outCounts: [{ round: 1, out: 0 }] };
    expect(refusal(4, { registered: 53, typed })).toBe(
      'A ladder of rooms of 4 with 32 teams has at least 10 bracket rounds; 10 can.',
    );
  });

  it.each([3, 17])('%i are outside what a ladder has', (bracketRounds) => {
    expect(refusal(4, { registered: 31, typed: { bracketRounds } })).toMatch(/^A ladder has from 4 to 16/);
  });
});

describe('the typed number in the ladder', () => {
  it.each([
    [53, 30, '28 or 32'],
    [53, 8, '12'],
    [53, 52, '48'],
    [80, 64, '60'],
  ])('at %i registered, %i is refused with the nearest full rooms', (registered, inLadder, nearest) => {
    expect(refusal(4, { registered, typed: { inLadder } })).toBe(
      `A ladder of rooms of 4 takes full rooms: not ${inLadder} teams in it; ${nearest} can.`,
    );
  });

  it('may be everyone who plays, and go past 10 bracket rounds', () => {
    const all = planned(4, { registered: 31, typed: { inLadder: 28 } });
    expect([all.inLadder.setBy, all.outAtTable, all.bracketRounds.value]).toEqual(['organiser', 0, 8]);
    expect(planned(4, { registered: 70, typed: { inLadder: 60 } }).bracketRounds.value).toBe(16);
  });

  it('after a pooling phase may not be exactly those who play when they leave a room short', () => {
    expect(refusal(4, { registered: 37, typed: { inLadder: 33 } })).toContain('not 33 teams in it; 32 can.');
  });

  it('with no pooling phase may also be exactly those who play, up to 15 rooms', () => {
    const everyone = { registered: 37, everyoneIn: true } as const;
    expect(planned(4, { ...everyone, typed: { inLadder: 33 } }).outAtTable).toBe(0);
    expect(planned(4, { ...everyone, typed: { inLadder: 28 } }).outAtTable).toBe(5);
    expect(refusal(4, { ...everyone, typed: { inLadder: 31 } })).toContain(
      'not 31 teams in it; 28 or 32 can.',
    );
    expect(refusal(4, { ...everyone, typed: { inLadder: 34 } })).toContain('not 34 teams in it; 33 can.');
    expect(refusal(4, { registered: 70, everyoneIn: true, typed: { inLadder: 63 } })).toContain('; 60 can.');
  });
});

describe('the typed number out of a round', () => {
  const out = (round: number, count: number) => ({ outCounts: [{ round, out: count }] });

  it('0 adds a round with nobody out in its place', () => {
    const plan = planned(4, { registered: 31, typed: out(1, 0) });
    expect(outsOf(plan)).toEqual([4, 0, 4, 4, 4]);
    expect(plan.bracketRounds.reason).toBe(
      'a ladder of 24 has 8 bracket rounds in rooms of 4: 4 go out each ladder round but the one you typed 0 for',
    );
  });

  it('may be a room’s worth, and the uneven first round its own number', () => {
    expect(outsOf(planned(4, { registered: 31, typed: out(2, 4) }))).toEqual([4, 4, 4, 4]);
    expect(outsOf(planned(4, { registered: 37, everyoneIn: true, typed: out(0, 1) }))[0]).toBe(1);
  });

  it.each([
    [1, 2],
    [1, 5],
    [0, 5],
  ])('in round %i + 5, %i is refused: a room would be short', (round, count) => {
    expect(refusal(4, { registered: 31, typed: out(round, count) })).toBe(
      `A ladder of rooms of 4 sends out 4 teams or nobody in a round: ${count} would leave a room short.`,
    );
  });

  it.each([
    [
      'of a full field, part of a room',
      { registered: 31, typed: out(0, 2) },
      '2 out cannot be used in Round 5; 0 or 4 can.',
    ],
    [
      'of the uneven first round, a room',
      { registered: 37, everyoneIn: true, typed: out(0, 4) },
      '4 out cannot be used in Round 5; 1 can.',
    ],
    [
      'of the uneven first round, nobody',
      { registered: 37, everyoneIn: true, typed: out(0, 0) },
      '0 out cannot be used in Round 5; 1 can.',
    ],
    [
      'of the last ladder round of typed bracket rounds, nobody',
      { registered: 31, typed: { bracketRounds: 7, ...out(3, 0) } },
      '0 out cannot be used in Round 8; 4 can.',
    ],
  ])('%s, is refused with what that round can send', (_case, input, message) => {
    expect(refusal(4, input)).toBe(message);
  });

  it('0 in the app’s own last ladder round adds a round after it, never ending on one', () => {
    expect(outsOf(planned(4, { registered: 31, typed: out(3, 0) }))).toEqual([4, 4, 4, 0, 4]);
  });

  it('0 typed for a later round before an earlier one counts both', () => {
    const outCounts = [
      { round: 4, out: 0 },
      { round: 0, out: 0 },
    ];
    expect(outsOf(planned(4, { registered: 31, typed: { outCounts } }))).toEqual([0, 4, 4, 4, 0, 4]);
  });

  it('for a round no ladder of the plan has no longer applies', () => {
    const plan = planned(4, { registered: 31, typed: out(8, 4) });
    expect(plan.outCounts).toEqual([{ round: 8, out: 4, applies: false }]);
  });
});

describe('too small a field', () => {
  it.each([
    [3, false, 11],
    [4, false, 14],
    [5, false, 18],
    [3, true, 10],
    [4, true, 13],
    [5, true, 17],
  ])('rooms of %i, no pooling %s: needs %i registered', (full, everyoneIn, least) => {
    expect(refusal(full, { registered: least - 1, everyoneIn })).toBe(
      `A ladder needs at least ${least} teams registered. For a smaller field use the layered bracket.`,
    );
    expect(planned(full, { registered: least, everyoneIn }).inLadder.value).toBeGreaterThanOrEqual(3 * full);
  });

  it('takes a typed expected to play whatever the registered count', () => {
    expect(planned(4, { registered: 13, typed: { play: 13 } }).inLadder.value).toBe(12);
  });

  it('refuses too few typed as expected to play, unless a typed size takes all of them', () => {
    expect(refusal(4, { registered: 31, typed: { play: 12 } })).toBe(
      'A ladder needs at least 13 teams who play. For a smaller field use the layered bracket.',
    );
    expect(planned(4, { registered: 31, typed: { play: 12, inLadder: 12 } }).outAtTable).toBe(0);
  });
});
