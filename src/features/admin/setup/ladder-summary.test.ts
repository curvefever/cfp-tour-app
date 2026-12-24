import { describe, expect, it } from 'vitest';
import { ladderForm } from '../../../domain/tournament/__tests__/ladder-test-support';
import type { Setup } from '../../../domain/tournament/__tests__/test-fixtures';
import { ladderPlaceholders, ladderSummary, type LadderBox, type LadderSummary } from './ladder-summary';

type Ready = Extract<LadderSummary, { kind: 'ready' }>;

function ready(count: number, setup: Setup = {}): Ready {
  const summary = ladderSummary(ladderForm(setup), count);
  if (summary.kind !== 'ready') throw new Error(JSON.stringify(summary));
  return summary;
}

/** A box as one line: its name, seats, moves, and "ends" when the room is gone after it. */
const boxText = (box: LadderBox | null): string =>
  box ? `${box.name} ${box.seats}: ${box.goes}${box.ends ? ' (ends)' : ''}` : '';

const columnsText = (summary: Ready) =>
  summary.grid.columns.map((column) => [column.title, column.boxes.map(boxText), column.out]);

const numbers = (summary: Ready) =>
  summary.numbers.map((number) => [number.label, number.value, number.source]);

describe('the summary of a ladder', () => {
  it('waits for a roster', () => {
    expect(ladderSummary(ladderForm(), null)).toEqual({
      kind: 'waiting',
      message: 'Type a head count, or load the roster, to see the plan.',
    });
  });

  it('is refused in the words of generation, with the numbers typed out of a round to clear', () => {
    expect(ladderSummary(ladderForm({ ladderOutCounts: 'Round 6: 7' }), 31)).toEqual({
      kind: 'refused',
      message: '7 out cannot be used in Round 6; 4 can.',
      typedOutCounts: [{ name: 'Round 6', value: '7' }],
    });
  });

  it('sends one more on from the two-room stage of an odd room, and one fewer from Semi-Final B', () => {
    const summary = ready(31, { gameFormat: 'team-2v2v2' });
    expect(numbers(summary)[1]).toEqual([
      'In the ladder',
      '21',
      "the app's: the full rooms nearest 80% of the 28 who play",
    ]);
    expect(columnsText(summary).slice(-3)).toEqual([
      [
        'Round 10',
        [
          'Semi-Final A 3: 2 to the Final · 1 to Semi-Final B',
          'Round 10 - Room 2 3: 2 to Semi-Final B · 1 out',
          ...Array.from({ length: 5 }, () => ''),
        ],
        1,
      ],
      ['Semi-Final B', ['Semi-Final B 3: 1 to the Final · 2 out', ...Array.from({ length: 6 }, () => '')], 2],
      ['Final', ['Final 3: the title is decided here', ...Array.from({ length: 6 }, () => '')], 0],
    ]);
  });

  it('with no pooling phase, counts the warm-up and the entry round in the games, not the table', () => {
    const summary = ready(37, { poolingPhase: 'none' });
    expect(numbers(summary).find(([label]) => label === 'Games')?.[2]).toBe(
      'the whole tournament, the warm-up and the entry round included, as the formats count them',
    );
  });

  it('31 registered: the heading and the five numbers, each with who set it and why', () => {
    const summary = ready(31);
    expect(summary.heading).toBe(
      '31 registered · 28 expected to play · 23 in the ladder · 5 out at the table · 13 games',
    );
    expect(numbers(summary)).toEqual([
      ['Expected to play', '28', "the app's: 9 in 10 of the 31 registered"],
      ['In the ladder', '23', "the app's: the best fit between 75% and 85% of the 28 who play"],
      ['Out at the table', '5', 'the 28 who play less the 23 in the ladder'],
      ['Bracket rounds', '6', "the app's: the usual 6 bracket rounds"],
      ['Games', '13', 'the whole tournament, the table included, as the formats count them'],
    ]);
    expect(summary.flags).toEqual([]);
    expect(summary.noLongerApply).toEqual([]);
    expect(summary.differsFromUsual).toBe(false);
  });

  it('31 registered: a column per round, with the rooms and moves as drawn and approved', () => {
    const summary = ready(31);
    expect(summary.grid.rows).toEqual(['Room 1', 'Room 2', 'Room 3']);
    expect(columnsText(summary)).toEqual([
      [
        'Round 5',
        ['Room 1 8: 5 stay · 3 down', 'Room 2 8: 2 up · 2 stay · 4 down', 'Room 3 7: 2 up · 3 stay · 2 out'],
        2,
      ],
      [
        'Round 6',
        ['Room 1 7: 5 stay · 2 down', 'Room 2 7: 2 up · 2 stay · 3 down', 'Room 3 7: 2 up · 3 stay · 2 out'],
        2,
      ],
      [
        'Round 7',
        ['Room 1 7: 5 stay · 2 down', 'Room 2 6: 3 up · 3 stay', 'Room 3 6: 3 up · 3 out (ends)'],
        3,
      ],
      [
        'Round 8',
        [
          'Semi-Final A 8: 4 to the Final · 4 to Semi-Final B',
          'Round 8 - Room 2 8: 4 to Semi-Final B · 4 out',
          '',
        ],
        4,
      ],
      ['Semi-Final B', ['Semi-Final B 8: 4 to the Final · 4 out', '', ''], 4],
      ['Final', ['Final 8: the title is decided here', '', ''], 0],
    ]);
  });

  it('43 registered: seven bracket rounds, and a fourth room that ends after Round 6', () => {
    const summary = ready(43);
    expect(summary.grid.columns.map((column) => column.title)).toEqual([
      'Round 5',
      'Round 6',
      'Round 7',
      'Round 8',
      'Round 9',
      'Semi-Final B',
      'Final',
    ]);
    expect(summary.grid.rows).toHaveLength(4);
    expect(boxText(summary.grid.columns[1].boxes[3])).toBe('Room 4 6: 3 up · 3 out (ends)');
    expect(boxText(summary.grid.columns[3].boxes[2])).toBe('Room 3 6: 3 up · 3 out (ends)');
    expect(summary.grid.columns.slice(0, 4).map((column) => column.out)).toEqual([4, 3, 4, 3]);
  });

  it('puts the number out of each ladder round in its bottom room, with what is typed', () => {
    const outs = (summary: Ready) =>
      summary.grid.columns.flatMap((column) => column.boxes.flatMap((box) => (box?.out ? [box.out] : [])));
    expect(outs(ready(31))).toEqual([
      { round: 'Round 5', planned: 2, typed: '', least: 1 },
      { round: 'Round 6', planned: 2, typed: '', least: 1 },
      { round: 'Round 7', planned: 3, typed: '', least: 1 },
    ]);
    expect(outs(ready(31, { ladderOutCounts: 'Round 6: 4' }))[1]).toEqual({
      round: 'Round 6',
      planned: 4,
      typed: '4',
      least: 1,
    });
  });

  it('shows a typed number as yours', () => {
    const summary = ready(31, { ladderInLadder: '22' });
    expect(numbers(summary)[1]).toEqual(['In the ladder', '22', 'yours']);
    expect(ready(31, { ladderRounds: '10' }).numbers[3].source).toBe(
      'yours: you asked for 10 bracket rounds; this ladder takes 6',
    );
  });

  it('lists the lines for rounds the plan does not have, a name no round can have first', () => {
    const summary = ready(31, { ladderOutCounts: 'Semi-Final A: 2\nRound 9: 3' });
    expect(summary.noLongerApply).toEqual([
      { name: 'Semi-Final A', value: '2' },
      { name: 'Round 9', value: '3' },
    ]);
  });

  it('flags the rounds whose bottom room loses more than half', () => {
    expect(ready(43, { ladderRounds: '6' }).flags).toEqual([
      '3 rounds where the bottom room loses more than half of its players',
    ]);
    expect(ready(61).flags).toEqual(['1 round where the bottom room loses more than half of its players']);
  });

  it('says when the form differs from the usual values', () => {
    expect(ready(31, { semisGames: '1' }).differsFromUsual).toBe(true);
    expect(ready(31, { qualRoundsOverride: '3' }).differsFromUsual).toBe(true);
  });
});

describe('the summary of a ladder of full rooms of teams', () => {
  const outs = (summary: Ready) =>
    summary.grid.columns.flatMap((column) => column.boxes.flatMap((box) => (box?.out ? [box.out] : [])));

  it('2v2v2v2 at 31: the winner two rooms up, the two lowest rooms sending teams out, the bottom one ending', () => {
    const summary = ready(31, { gameFormat: 'team-2v2v2v2' });
    expect(summary.heading).toBe(
      '31 registered · 28 expected to play · 24 in the ladder · 4 out at the table · 14 games',
    );
    expect(columnsText(summary)[0]).toEqual([
      'Round 5',
      [
        'Room 1 4: 2 stay · 2 down',
        'Room 2 4: 1 up · 1 stay · 2 down',
        'Room 3 4: 1 up two rooms · 1 stay · 2 down',
        'Room 4 4: 1 up two rooms · 1 stay · 2 down',
        'Room 5 4: 1 up two rooms · 1 stay · 2 out',
        'Room 6 4: 1 up two rooms · 1 up · 2 out (ends)',
      ],
      4,
    ]);
    expect(outs(summary).map((out) => [out.round, out.planned, out.least, out.from])).toEqual([
      ['Round 5', 4, 0, 'Rooms 5 and 6'],
      ['Round 6', 4, 0, 'Rooms 4 and 5'],
      ['Round 7', 4, 0, 'Rooms 3 and 4'],
      ['Round 8', 4, 0, 'Rooms 2 and 3'],
    ]);
  });

  it('2v2v2v2v2 at 31: rooms of five send one of their top two up one room and one two', () => {
    expect(columnsText(ready(31, { gameFormat: 'team-2v2v2v2v2' }))[0][1]).toEqual([
      'Room 1 5: 2 stay · 3 down',
      'Room 2 5: 2 up · 3 down',
      'Room 3 5: 1 up two rooms · 1 up · 1 stay · 2 out',
      'Room 4 5: 1 up two rooms · 1 up · 3 out (ends)',
    ]);
  });

  it('names no rooms where one room alone loses teams: the uneven first round at 37 with no pooling phase', () => {
    const summary = ready(37, { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' });
    expect(outs(summary)[0]).toEqual({ round: 'Round 3', planned: 1, typed: '', least: 0 });
    expect(outs(summary)[1].from).toBe('Rooms 7 and 8');
  });

  it('takes 0 out of a round, and names no rooms where nobody is out', () => {
    const summary = ready(31, { gameFormat: 'team-2v2v2v2', ladderOutCounts: 'Round 5: 0' });
    expect(outs(summary)[0]).toEqual({ round: 'Round 5', planned: 0, typed: '0', least: 0 });
    expect(columnsText(summary)[0][2]).toBe(0);
  });

  it.each(['team-2v2v2', 'team-3v3v3', 'team-2v2v2v2', 'team-2v2v2v2v2'] as const)(
    'never flags a round that cuts over half of a bottom room: %s',
    (gameFormat) => {
      for (const count of [31, 37, 43, 53]) {
        expect(ready(count, { gameFormat }).flags).toEqual([]);
        expect(ready(count, { gameFormat, poolingPhase: 'none' }).flags).toEqual([]);
      }
    },
  );
});

describe('the summary of a head-to-head ladder', () => {
  const oneVOne = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;

  it('1v1 at 31 after a table: a box of matches per ladder round, then the ending as for FFA', () => {
    const summary = ready(31, oneVOne);
    expect(summary.heading).toBe(
      '31 registered · 28 expected to play · 22 in the ladder · 6 out at the table · 19 games',
    );
    expect(summary.grid.rows).toEqual(['Matches', 'Room 2']);
    const columns = columnsText(summary);
    expect(columns[0]).toEqual(['Round 5', ['11 matches 22: the losers of Rooms 10 and 11 go out', ''], 2]);
    expect(columns[8]).toEqual(['Round 13', ['3 matches 6: the losers of Rooms 2 and 3 go out', ''], 2]);
    expect(columns.slice(9)).toEqual([
      [
        'Round 14',
        [
          'Semi-Final A 2: 1 to the Final · 1 to Semi-Final B',
          'Round 14 - Room 2 2: 1 to Semi-Final B · 1 out',
        ],
        1,
      ],
      ['Semi-Final B', ['Semi-Final B 2: 1 to the Final · 1 out', ''], 1],
      ['Final', ['Final 2: the title is decided here', ''], 0],
    ]);
    expect(summary.flags).toEqual([]);
  });

  it('says "nobody out" in the rounds a typed "Bracket rounds" adds, where 0 can be typed', () => {
    const summary = ready(31, { ...oneVOne, ladderRounds: '14' });
    const columns = columnsText(summary);
    expect(columns.slice(0, 3)).toEqual([
      ['Round 5', ['11 matches 22: nobody out', ''], 0],
      ['Round 6', ['11 matches 22: nobody out', ''], 0],
      ['Round 7', ['11 matches 22: the losers of Rooms 10 and 11 go out', ''], 2],
    ]);
    expect(summary.grid.columns[0].boxes[0]?.out).toEqual({
      round: 'Round 5',
      planned: 0,
      typed: '',
      least: 0,
    });
  });

  it('3v3 at 37 after a Swiss and 2v2 at 53 after a table (capped at 30): the first round of matches', () => {
    expect(columnsText(ready(37, { gameFormat: 'team-3v3', poolingPhase: 'swiss' }))[0]).toEqual([
      'Round 7',
      ['13 matches 26: the losers of Rooms 12 and 13 go out', ''],
      2,
    ]);
    expect(columnsText(ready(53, { gameFormat: 'team-2v2', poolingPhase: 'qual-table' }))[0]).toEqual([
      'Round 5',
      ['15 matches 30: the losers of Rooms 14 and 15 go out', ''],
      2,
    ]);
  });
});

describe('the placeholders of the ladder fields', () => {
  it('are the numbers the app works out, given what else is typed', () => {
    expect(ladderPlaceholders(ladderForm(), 31)).toEqual({ play: '28', inLadder: '23', bracketRounds: '6' });
    expect(ladderPlaceholders(ladderForm({ ladderExpected: '36' }), 37)).toEqual({
      play: '36',
      inLadder: '28',
      bracketRounds: '7',
    });
  });

  it('say "automatic" without a roster or without a ladder', () => {
    const none = { play: 'automatic', inLadder: 'automatic', bracketRounds: 'automatic' };
    expect(ladderPlaceholders(ladderForm(), null)).toEqual(none);
    expect(ladderPlaceholders(ladderForm(), 20)).toEqual(none);
  });
});

describe('the games of a ladder against "Games in all"', () => {
  const games = (count: number, gamesTarget: string) =>
    numbers(ready(count, { gamesTarget }))
      .find(([label]) => label === 'Games')
      ?.slice(1);

  it('says where the games stand: met, under or over', () => {
    expect(games(43, '14')).toEqual(['14', '14, your games in all']);
    expect(games(31, '14')).toEqual(['13', '13 · 1 under your 14']);
    expect(games(53, '12')).toEqual(['14', '14 · 2 over your 12']);
    expect(games(31, '')).toEqual([
      '13',
      'the whole tournament, the table included, as the formats count them',
    ]);
  });

  it('reads settings stored without the field as no condition, as a plan card passes them', () => {
    const { gamesTarget: _absent, ...stored } = ladderForm();
    expect(ladderSummary(stored as ReturnType<typeof ladderForm>, 31)).toEqual(
      ladderSummary(ladderForm(), 31),
    );
  });

  it('shows the gap beside typed bracket rounds', () => {
    const summary = ready(43, { ladderRounds: '6', gamesTarget: '14' });
    expect(numbers(summary).slice(3)).toEqual([
      ['Bracket rounds', '6', 'yours'],
      ['Games', '13', '13 · 1 under your 14'],
    ]);
  });

  it('is refused in the words of generation', () => {
    expect(ladderSummary(ladderForm({ gamesTarget: '99' }), 31)).toMatchObject({
      kind: 'refused',
      message: 'Games in all must be a whole number from 1 to 60 — got "99".',
    });
  });
});
