import { describe, expect, it } from 'vitest';
import { deriveRoomSize, getGameFormat } from '../../../domain/tournament/formats';
import { planLayeredFor } from '../../../domain/tournament/layered-form';
import { planLayered, type LayeredPlan } from '../../../domain/tournament/layered-plan';
import { createDefaultSetup } from '../../../domain/tournament/state-defaults';
import {
  gridOf,
  layeredFlags,
  layeredPlaceholders,
  layeredSummary,
  shortTopRoom,
  topLevelHint,
  type GridColumn,
  type LayeredSummary,
} from './layered-summary';

const form = (setup: Parameters<typeof createDefaultSetup>[0] = {}) =>
  createDefaultSetup({
    scheduleLogic: 'layered',
    gameFormat: 'ffa-individual',
    poolingPhase: 'qual-table',
    ...setup,
  });

const USUAL = {
  qualRoundsOverride: '4',
  nonCountingRounds: '1',
  semisGames: '2',
  finalsGames: '2',
} as const;

function readyOf(summary: LayeredSummary) {
  if (summary.kind !== 'ready')
    throw new Error(`expected ready, got ${summary.kind}: ${JSON.stringify(summary)}`);
  return summary;
}

/** A grid column as one line: each level's rooms as seats/top, and the players waiting and out. */
function lineOf(column: GridColumn): string {
  const cells = column.cells.map((cell) =>
    cell ? `${cell.name} ${cell.rooms.map((room) => `${room.seats}/${room.top}`).join('+')}` : '-',
  );
  return `${column.title}: ${cells.join(' | ')} · wait ${column.waiting} · out ${column.out}`;
}

describe('the Setup panel of a layered bracket', () => {
  it('waits for a roster', () => {
    expect(layeredSummary(form(), null)).toEqual({
      kind: 'waiting',
      message: 'Type a head count, or load the roster, to see the plan.',
    });
  });

  it('is refused in the words of the plan: rooms of five with no pooling phase at 16 who play', () => {
    expect(layeredSummary(form({ gameFormat: 'team-2v2v2v2v2', poolingPhase: 'none' }), 18)).toMatchObject({
      kind: 'refused',
      message: expect.stringMatching(/^No layered bracket fits 16 teams with no pooling phase\./),
    });
  });

  it('is planned with no pooling phase: everyone who plays is in the bracket', () => {
    const ready = readyOf(layeredSummary(form({ poolingPhase: 'none' }), 37));
    expect(ready.numbers.find((number) => number.key === 'inBracket')?.value).toBe('33');
  });

  it('is refused in the words of the plan under 15 registered', () => {
    expect(layeredSummary(form(), 14)).toMatchObject({
      kind: 'refused',
      message: expect.stringMatching(/^A layered bracket needs at least 15 players registered/),
    });
  });

  it('says a typed number that is no number, before anything is planned', () => {
    expect(layeredSummary(form({ layeredExpected: 'many' }), 31)).toMatchObject({
      kind: 'refused',
      message: 'Expected to play must be a whole number — got "many".',
    });
    expect(layeredSummary(form({ layeredLevels: '4' }), 31)).toMatchObject({
      kind: 'refused',
      message: 'Levels must be 2 or 3 — got "4".',
    });
  });

  it('31 registered: the heading, then the numbers with the app as their source', () => {
    const summary = readyOf(layeredSummary(form(), 31));
    expect(summary.heading).toBe(
      '31 registered · 28 expected to play · 23 in the bracket · 5 out at the table · 9 games',
    );
    expect(summary.numbers.map((number) => [number.label, number.value])).toEqual([
      ['Expected to play', '28'],
      ['In the bracket', '23'],
      ['Levels', '2: Upper 8 · Lower 15'],
      ['Top level', '8'],
      ['Bracket rounds', '4'],
    ]);
    expect(summary.numbers[0].source).toBe("the app's: 9 in 10 of the 31 registered");
    expect(summary.numbers.every((number) => number.source.startsWith("the app's: "))).toBe(true);
    expect(summary.flags).toEqual([]);
  });

  it('31 registered, two levels: Semi-Final A takes the top row in the first round, and the others wait', () => {
    const { grid } = readyOf(layeredSummary(form(), 31));
    expect(grid.rows).toEqual(['Upper', 'Lower']);
    expect(grid.columns.map(lineOf)).toEqual([
      'Round 4: Semi-Final A 8/4 | Lower 8/4+7/4 · wait 0 · out 7',
      'Round 5: - | Lower 8/4 · wait 4 · out 4',
      'Semi-Final B: Semi-Final B 8/4 | - · wait 0 · out 4',
      'Final: Final 8/null | - · wait 0 · out 0',
    ]);
    expect(grid.columns[0].cells[0]?.note).toBe('the others wait for Semi-Final B');
    expect(grid.columns[1].cells[1]?.note).toBe('the top 4 go to Semi-Final B');
  });

  it('53 registered, two levels: Upper 2 x 8 above Lower 3 x 8, Semi-Final A in the second round', () => {
    const { grid } = readyOf(layeredSummary(form(), 53));
    expect(grid.columns.map(lineOf)).toEqual([
      'Round 4: Upper 8/4+8/4 | Lower 8/5+8/5+8/5 · wait 0 · out 9',
      'Round 5: Semi-Final A 8/4 | Lower 8/4+8/4+7/4 · wait 0 · out 11',
      'Round 6: - | Lower 8/4+8/4 · wait 0 · out 8',
      'Semi-Final B: Semi-Final B 8/4 | - · wait 0 · out 4',
      'Final: Final 8/null | - · wait 0 · out 0',
    ]);
    expect(grid.columns[1].cells[0]?.note).toBe('the others play on in the level below');
  });

  it('80 registered, three levels: a row each, the players waiting in their round, the flag in words', () => {
    const summary = readyOf(layeredSummary(form(), 80));
    expect(summary.grid.rows).toEqual(['Upper', 'Middle', 'Lower']);
    expect(summary.grid.columns.map(lineOf).slice(0, 2)).toEqual([
      'Round 4: Upper 8/4+8/4 | Middle 6/3+6/3 | Lower 8/4+8/4+8/4+8/4 · wait 0 · out 16',
      'Round 5: Semi-Final A 8/4 | Middle 7/4+7/4 | Lower 8/4+7/4+7/4 · wait 0 · out 10',
    ]);
    expect(lineOf(summary.grid.columns[4])).toBe('Round 8: - | - | Lower 6/3+6/3 · wait 2 · out 6');
    expect(summary.numbers[4].source).toBe(
      "the app's: 7 bracket rounds, one more than the usual 6 for three levels: with 6, only 52 of the 72 who play would be in the bracket (under 75%)",
    );
    expect(summary.flags).toEqual(['1 room where more than half of the players do not stay in their level']);
  });

  it('shows a typed number as yours, and plans around it', () => {
    const summary = readyOf(layeredSummary(form({ layeredExpected: '26' }), 31));
    expect(summary.numbers[0]).toEqual({
      key: 'play',
      label: 'Expected to play',
      value: '26',
      source: 'yours',
    });
    expect(summary.numbers[1].value).toBe('22');
    expect(summary.numbers[1].source.startsWith("the app's: ")).toBe(true);
  });

  it('shows a typed number the plan cannot take as it is: yours, and what the app made of it', () => {
    const summary = readyOf(layeredSummary(form({ layeredRounds: '5' }), 31));
    expect(summary.numbers[4]).toEqual({
      key: 'bracketRounds',
      label: 'Bracket rounds',
      value: '4',
      source: 'yours: you asked for 5 bracket rounds; this bracket takes 4',
    });
    // The numbers the organiser did not type stay the app's.
    expect(summary.numbers.slice(0, 4).every((number) => number.source.startsWith("the app's: "))).toBe(true);
  });

  it('words the bracket rounds the app chose: the usual number, or one fewer because that seats better', () => {
    expect(readyOf(layeredSummary(form(), 53)).numbers[4].source).toBe(
      "the app's: the usual 5 bracket rounds for two levels",
    );
    expect(readyOf(layeredSummary(form(), 31)).numbers[4].source).toBe(
      "the app's: 4 bracket rounds, one fewer than the usual 5 for two levels, because that seats better",
    );
  });

  it('words the through and last-semi notes with the count: of each room, or for a single room', () => {
    const { grid } = readyOf(layeredSummary(form(), 80));
    expect(grid.columns[3].cells[1]?.note).toBe('the top 2 go to Semi-Final B');
    expect(grid.columns[4].cells[2]?.note).toBe('the top 3 of each room go to Semi-Final B');
  });

  it('never words a number as "enter" alone or "4 stay"', () => {
    for (const registered of [24, 31, 37, 43, 53, 80]) {
      const summary = readyOf(layeredSummary(form(), registered));
      const words = [
        summary.heading,
        ...summary.numbers.flatMap((number) => [number.value, number.source]),
        ...summary.flags,
        ...summary.grid.columns.flatMap((column) => column.cells.map((cell) => cell?.note ?? '')),
      ].join(' | ');
      expect(words, `${registered} registered`).not.toMatch(/\benter\b|\d stay\b/);
    }
  });

  it('counts the games from the form: the usual values give 11 at 31 registered, a Best of 3 Semis up to 25', () => {
    expect(readyOf(layeredSummary(form(USUAL), 31)).heading).toContain('11 games');
    const longer = readyOf(layeredSummary(form({ ...USUAL, semisBestOf: '3' }), 31)).heading;
    // A Best of 3 in a room of 8 can need 9 games, the most the format allows: 4 + 1 + 9 + 9 + 2.
    expect(longer).toContain('25 games');
  });

  it('counts the table rounds and the bracket rounds format of the form', () => {
    expect(readyOf(layeredSummary(form({ ...USUAL, bracketGames: '2' }), 31)).heading).toContain('12 games');
    expect(readyOf(layeredSummary(form({ ...USUAL, poolingGames: '2' }), 31)).heading).toContain('15 games');
  });

  it('says whether the form differs from the usual values', () => {
    expect(readyOf(layeredSummary(form(), 31)).differsFromUsual).toBe(true);
    expect(readyOf(layeredSummary(form(USUAL), 31)).differsFromUsual).toBe(false);
    for (const change of [
      { qualRoundsOverride: '3' },
      { nonCountingRounds: '0' },
      { semisGames: '1' },
      { finalsGames: '3' },
      { semisBestOf: '3' },
      { finalsBestOf: '3' },
    ]) {
      expect(
        readyOf(layeredSummary(form({ ...USUAL, ...change }), 31)).differsFromUsual,
        `${JSON.stringify(change)}`,
      ).toBe(true);
    }
  });

  it.each([31, 37, 43, 53])(
    'a field of %i plans, every column of the grid has a cell per row',
    (registered) => {
      const { grid } = readyOf(layeredSummary(form(), registered));
      for (const column of grid.columns) expect(column.cells).toHaveLength(grid.rows.length);
      expect(grid.columns.at(-1)?.title).toBe('Final');
      expect(grid.columns.at(-2)?.title).toBe('Semi-Final B');
    },
  );
});

describe('the placeholders of the typed fields', () => {
  it('are the numbers the app works out', () => {
    expect(layeredPlaceholders(form(), 31)).toEqual({
      play: '28',
      inBracket: '23',
      levels: '2',
      topLevel: '8',
      bracketRounds: '4',
    });
  });

  it('follow what else is typed', () => {
    expect(layeredPlaceholders(form({ layeredExpected: '26' }), 31).inBracket).toBe('22');
  });

  it('read "automatic" with no roster or no plan', () => {
    const automatic = {
      play: 'automatic',
      inBracket: 'automatic',
      levels: 'automatic',
      topLevel: 'automatic',
      bracketRounds: 'automatic',
    };
    expect(layeredPlaceholders(form(), null)).toEqual(automatic);
    expect(layeredPlaceholders(form({ gameFormat: 'team-2v2v2v2v2', poolingPhase: 'none' }), 18)).toEqual(
      automatic,
    );
  });
});

describe('the typed top places of each room and the other half of Semi-Final A', () => {
  it("lists a row per level of every round, each with the plan's number and nothing typed", () => {
    const summary = readyOf(layeredSummary(form(), 53));
    expect(summary.topCounts).toEqual([
      { name: 'Round 4 - Upper', top: 4, typed: '' },
      { name: 'Round 4 - Lower', top: 5, typed: '' },
      { name: 'Round 5 - Lower', top: 4, typed: '' },
      { name: 'Round 6 - Lower', top: 4, typed: '' },
    ]);
    expect(summary.noLongerApply).toEqual([]);
    expect(summary.semiOthers).toEqual({ value: 'play-on', typed: '', noLongerApplies: false });
  });

  it('shows a typed number in its row, and the plan designed around it', () => {
    const summary = readyOf(layeredSummary(form({ layeredTopCounts: 'Round 5 - Lower: 4' }), 53));
    const row = summary.topCounts.find((entry) => entry.name === 'Round 5 - Lower');
    expect(row).toEqual({ name: 'Round 5 - Lower', top: 4, typed: '4' });
    expect(summary.noLongerApply).toEqual([]);
  });

  it('lists a typed number for a level the plan does not have as no longer applying, and a line naming no round', () => {
    const summary = readyOf(
      layeredSummary(form({ layeredTopCounts: 'Round 5 - Middle: 3\nRound 2 - Lower: 4' }), 31),
    );
    expect(summary.noLongerApply).toEqual([
      { name: 'Round 2 - Lower', top: '4' },
      { name: 'Round 5 - Middle', top: '3' },
    ]);
    expect(summary.topCounts.every((row) => row.typed === '')).toBe(true);
  });

  it('refuses a number the plan cannot use, naming the numbers that can, and keeps the typed lines to clear', () => {
    const summary = layeredSummary(form({ layeredTopCounts: 'Round 4 - Lower: 7' }), 53);
    expect(summary).toEqual({
      kind: 'refused',
      message: 'The top 7 of each room cannot be used in Round 4 - Lower; 6 can.',
      typedTopCounts: [{ name: 'Round 4 - Lower', top: '7' }],
    });
  });

  it('reads the other half of Semi-Final A as typed, and as the last round makes it', () => {
    expect(readyOf(layeredSummary(form({ layeredSemiOthers: 'wait' }), 53)).semiOthers).toEqual({
      value: 'wait',
      typed: 'wait',
      noLongerApplies: false,
    });
    expect(readyOf(layeredSummary(form(), 24)).semiOthers.value).toBe('last-semi');
  });

  it('says a typed choice no longer applies where the first semi-final is in the last round: 24 registered', () => {
    expect(readyOf(layeredSummary(form({ layeredSemiOthers: 'play-on' }), 24)).semiOthers).toEqual({
      value: 'last-semi',
      typed: 'play-on',
      noLongerApplies: true,
    });
    expect(readyOf(layeredSummary(form(), 24)).semiOthers.noLongerApplies).toBe(false);
  });
});

describe('the games of a layered bracket against "Games in all"', () => {
  const games = (count: number, gamesTarget: string) =>
    readyOf(layeredSummary(form({ ...USUAL, gamesTarget }), count)).numbers.filter(
      (number) => number.label === 'Games',
    );

  it('reads settings stored without the field as no condition, as a plan card passes them', () => {
    const { gamesTarget: _absent, ...stored } = form(USUAL);
    expect(layeredSummary(stored as ReturnType<typeof form>, 31)).toEqual(layeredSummary(form(USUAL), 31));
  });

  it('adds the games to the numbers only when they are asked for, with where they stand', () => {
    expect(games(31, '')).toEqual([]);
    expect(games(43, '14')).toEqual([
      { key: 'games', label: 'Games', value: '14', source: '14, your games in all' },
    ]);
    expect(games(31, '14').map((number) => number.source)).toEqual(['12 · 2 under your 14']);
    expect(games(43, '6').map((number) => number.source)).toEqual(['11 · 5 over your 6']);
  });
});

describe('the Setup panel of a layered bracket for 2v2v2v2 (rooms of four teams)', () => {
  const teams = (setup: Parameters<typeof createDefaultSetup>[0] = {}) =>
    form({ gameFormat: 'team-2v2v2v2', ...setup });
  const format = getGameFormat('team-2v2v2v2');
  if (!format) throw new Error('no 2v2v2v2 format');
  const roomSize = deriveRoomSize(format);
  /** 29 registered after a table: 26 play, 20 in the bracket, the 2 best 3rd places of round 1 Lower go on. */
  const planned = planLayered({ roomSize, registered: 29, unitPlural: 'teams', formatLabel: '2v2v2v2' });
  if (!planned.ok) throw new Error(planned.message);
  const plan: LayeredPlan = planned.plan;

  it('flags the rooms of three of the first round under None in teams, one short of a full room', () => {
    expect(readyOf(layeredSummary(teams({ poolingPhase: 'none' }), 26)).flags).toEqual([
      '1 room of 3 teams, one short of a full room, so that everyone who plays is in the bracket',
    ]);
  });

  it('notes the best of a place that goes on with the top of each room', () => {
    const { grid } = readyOf(layeredSummary(teams(), 29));
    expect(grid.columns[0].cells[1]?.note).toBe('the 2 best 3rd places go on with the top 2');
  });

  it('notes the best of a place that goes to Semi-Final B with the top of each room', () => {
    const first = plan.rounds[0];
    const lower = first.levels.find((level) => level.level === 'Lower');
    if (!lower || lower.best === 0) throw new Error('expected the best 3rd places in round 1 Lower');
    const through = {
      ...plan,
      rounds: [
        {
          ...first,
          levels: first.levels.map((level) =>
            level === lower ? { ...level, topGoes: 'through' as const } : level,
          ),
        },
        ...plan.rounds.slice(1),
      ],
    };
    const cell = gridOf(through, 5).columns[0].cells[1];
    expect(cell?.note).toBe('the top 2 of each room and the 2 best 3rd places go to Semi-Final B');
  });

  it('words the rooms where more than half do not stay in teams', () => {
    expect(layeredFlags({ ...plan, longShotRooms: 1 }, roomSize, 'teams')).toEqual([
      '1 room where more than half of the teams do not stay in their level',
    ]);
  });
});

describe('the Setup panel of a layered bracket for rooms of three and of five teams', () => {
  const semiOf = (grid: { columns: GridColumn[] }, name: string) => {
    const cell = grid.columns.flatMap((column) => column.cells).find((entry) => entry?.name === name);
    if (!cell) throw new Error(`no ${name}`);
    return cell;
  };

  it('2v2v2 at 37 registered: 27 in the bracket, Upper 9 / Lower 18, 6 bracket rounds', () => {
    const summary = readyOf(layeredSummary(form({ gameFormat: 'team-2v2v2' }), 37));
    expect(summary.numbers.map((number) => [number.label, number.value])).toEqual([
      ['Expected to play', '33'],
      ['In the bracket', '27'],
      ['Levels', '2: Upper 9 · Lower 18'],
      ['Top level', '9'],
      ['Bracket rounds', '6'],
    ]);
  });

  it('2v2v2: Semi-Final A sends its top 2 to the Final, Semi-Final B its top 1, the Final is a room of 3', () => {
    const { grid } = readyOf(layeredSummary(form({ gameFormat: 'team-2v2v2' }), 37));
    expect(semiOf(grid, 'Semi-Final A').rooms).toEqual([{ seats: 3, top: 2 }]);
    expect(semiOf(grid, 'Semi-Final B').rooms).toEqual([{ seats: 3, top: 1 }]);
    expect(grid.columns.find((column) => column.title === 'Semi-Final B')?.out).toBe(2);
    expect(semiOf(grid, 'Final').rooms).toEqual([{ seats: 3, top: null }]);
  });

  it('2v2v2v2v2 at 31 registered: 20 in the bracket, the best 3rd of the Upper goes on with its top 2', () => {
    const { grid, numbers } = readyOf(layeredSummary(form({ gameFormat: 'team-2v2v2v2v2' }), 31));
    expect(numbers.find((number) => number.key === 'inBracket')?.value).toBe('20');
    expect(grid.columns[0].cells[0]?.rooms).toEqual([
      { seats: 5, top: 2 },
      { seats: 5, top: 2 },
    ]);
    expect(grid.columns[0].cells[0]?.note).toBe('the best 3rd place goes on with the top 2');
    expect(semiOf(grid, 'Semi-Final A').rooms).toEqual([{ seats: 5, top: 3 }]);
    expect(semiOf(grid, 'Semi-Final B').rooms).toEqual([{ seats: 5, top: 2 }]);
  });

  it('hints the top levels as one, two or as many full rooms as a room holds', () => {
    expect(topLevelHint({ gameFormat: 'team-2v2v2' })).toBe(
      'One, two or three full rooms (3, 6 or 9 teams).',
    );
    expect(topLevelHint({ gameFormat: 'team-3v3v3' })).toBe(
      'One, two or three full rooms (3, 6 or 9 teams).',
    );
    expect(topLevelHint({ gameFormat: 'team-2v2v2v2v2' })).toBe(
      'One, two or five full rooms (5, 10 or 25 teams).',
    );
    expect(topLevelHint({ gameFormat: 'team-2v2v2v2' })).toBe(
      'One, two or four full rooms (4, 8 or 16 teams).',
    );
  });
});

describe('the Setup panel of a layered bracket in head to head', () => {
  const ONE_V_ONE = { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' } as const;

  it('1v1 at 53: a line per round with best losers, by pooling place, and the same words in the grid', () => {
    const summary = readyOf(layeredSummary(form(ONE_V_ONE), 53));
    expect(summary.bestLosers).toEqual([
      'Round 4 - Lower: the 4 best-placed losers go on (by pooling place)',
    ]);
    const lower = summary.grid.columns[0].cells[1];
    expect(lower?.note).toBe('the 4 best-placed losers go on (by pooling place)');
  });

  it('3v3 at 31 after a Swiss: no best losers, and no note where the winners stay', () => {
    const summary = readyOf(layeredSummary(form({ gameFormat: 'team-3v3', poolingPhase: 'swiss' }), 31));
    expect(summary.bestLosers).toEqual([]);
    expect(summary.grid.columns[0].cells.map((cell) => cell?.note)).toEqual(['', '']);
  });

  it('the level that sends its winners to Semi-Final B says so', () => {
    const summary = readyOf(layeredSummary(form(ONE_V_ONE), 53));
    const notes = summary.grid.columns.flatMap((column) => column.cells.map((cell) => cell?.note ?? ''));
    expect(notes).toContain('the winners go to Semi-Final B');
  });

  it('Semi-Final A names its one loser: plays on (1v1 at 53) or waits (3v3 at 31 after a Swiss)', () => {
    const semiNote = (summary: ReturnType<typeof readyOf>) =>
      summary.grid.columns.flatMap((column) => column.cells).find((cell) => cell?.name === 'Semi-Final A')
        ?.note;
    expect(semiNote(readyOf(layeredSummary(form(ONE_V_ONE), 53)))).toBe(
      'the loser plays on in the level below',
    );
    expect(
      semiNote(readyOf(layeredSummary(form({ gameFormat: 'team-3v3', poolingPhase: 'swiss' }), 31))),
    ).toBe('the loser waits for Semi-Final B');
  });

  it('has no best-loser lines in rooms of more than two: the top places are typed there', () => {
    expect(readyOf(layeredSummary(form(), 53)).bestLosers).toBeNull();
  });

  it('hints the top levels of head to head, in players for 1v1 and teams otherwise', () => {
    expect(topLevelHint({ gameFormat: 'individual-1v1' })).toBe('4, 8 or 16 players.');
    expect(topLevelHint({ gameFormat: 'team-3v3' })).toBe('4, 8 or 16 teams.');
  });
});

describe('a head-to-head layered bracket that rests its top level', () => {
  const SIXTEEN_WITH_REST = {
    gameFormat: 'team-2v2',
    poolingPhase: 'swiss',
    swissRoundsOverride: '4',
    layeredExpected: '16',
    layeredInBracket: '16',
    layeredRounds: '7',
  } as const;

  it('16 in the bracket, 7 rounds typed: the Upper has a resting cell with no rooms, and no best losers', () => {
    const summary = readyOf(layeredSummary(form(SIXTEEN_WITH_REST), 16));
    expect(summary.grid.columns[2].title).toBe('Round 7');
    expect(summary.grid.columns[2].cells[0]).toEqual({ name: 'Upper', rooms: [], note: 'rests this round' });
    expect([summary.bestLosers, summary.lastResort]).toEqual([[], null]);
  });

  it('says whose losers join the level below after the rest, and that Semi-Final A can start during it', () => {
    expect(readyOf(layeredSummary(form(SIXTEEN_WITH_REST), 16)).rests).toEqual([
      'Round 7: the Upper rests. The losers of Round 6 - Upper join Round 8 - Lower; Semi-Final A can start as soon as Round 6 - Upper is done.',
    ]);
  });

  it('has a line per rest, naming the next Upper round when that is not Semi-Final A', () => {
    const typed = { gameFormat: 'individual-1v1', layeredInBracket: '16', layeredRounds: '9' } as const;
    expect(readyOf(layeredSummary(form(typed), 60)).rests).toEqual([
      'Round 5: the Upper rests. The losers of Round 4 - Upper join Round 6 - Lower; Round 6 - Upper can start as soon as Round 4 - Upper is done.',
      'Round 7: the Upper rests. The losers of Round 6 - Upper join Round 8 - Lower; Semi-Final A can start as soon as Round 6 - Upper is done.',
    ]);
  });
});

describe('the warning of a head-to-head layered bracket with best losers', () => {
  const ONE_V_ONE = { gameFormat: 'individual-1v1' } as const;
  const warningAt = (count: number, setup: Parameters<typeof form>[0] = {}) =>
    readyOf(layeredSummary(form({ ...ONE_V_ONE, ...setup }), count)).lastResort;

  it.each([
    ['30 registered, 20 typed', 30, { layeredInBracket: '20' }, '16 or 24'],
    ['53 after a table', 53, {}, '32 or 48'],
    ['31 with no pooling phase', 31, { poolingPhase: 'none' }, '24'],
    ['43 with no pooling phase', 43, { poolingPhase: 'none' }, '32'],
    // After a table 16 would run too, but no group stage of 25 sends it.
    ['25 after a group stage', 25, { poolingPhase: 'group-stage' }, '12'],
  ] as const)('%s: names the sizes that run without them', (_name, count, setup, sizes) => {
    expect(warningAt(count, setup)).toBe(
      `Best losers are the last resort. Without them: ${sizes} in the bracket.`,
    );
  });

  it('with Bracket rounds typed, names the lengths that run clean at this size first', () => {
    expect(warningAt(60, { layeredInBracket: '16', layeredRounds: '9' })).toBe(
      'Best losers are the last resort. Without them: 6 or 7 bracket rounds at this size, or 48 in the bracket.',
    );
  });

  it('says so when no size runs without them', () => {
    expect(warningAt(40, { poolingPhase: 'group-stage' })).toBe(
      'Best losers are the last resort: no size near this one runs without them.',
    );
  });

  it('names lengths for this size only: at 31 with 9 rounds typed, none and no size', () => {
    // Left to choose its size, 7 bracket rounds would run clean: at the size in the plan no other length does.
    expect(warningAt(31, { layeredRounds: '9' })).toBe(
      'Best losers are the last resort: no size near this one runs without them.',
    );
  });

  it('with three levels only says they are the last resort: no other plan is tried', () => {
    expect(warningAt(53, { layeredLevels: '3' })).toBe('Best losers are the last resort.');
  });

  it('is not there for a plan without them: 43 registered with 7 rounds typed rests instead', () => {
    const summary = readyOf(layeredSummary(form({ ...ONE_V_ONE, layeredRounds: '7' }), 43));
    expect(summary.rests).toHaveLength(1);
    expect(summary.lastResort).toBeNull();
  });

  it.each(['ffa-individual', 'team-2v2v2v2', 'team-2v2v2v2v2'] as const)(
    '%s has neither a rest line nor the warning, best places or not',
    (gameFormat) => {
      const summary = readyOf(layeredSummary(form({ gameFormat }), 31));
      expect([summary.rests, summary.lastResort]).toEqual([[], null]);
    },
  );

  it('plans the other sizes and lengths without pushing out the kept plans', () => {
    const typed = form({ ...ONE_V_ONE, layeredInBracket: '16', layeredRounds: '9' });
    // 61 registered in no other test: the alternatives are not yet kept when the summary asks for them.
    const kept = planLayeredFor(typed, 61);
    expect(readyOf(layeredSummary(typed, 61)).lastResort).not.toBeNull();
    expect(planLayeredFor(typed, 61)).toBe(kept);
  });
});

describe('a short bracket', () => {
  it('shows Semi-Final A on top, the Lower level under it, and the one top level in the hint', () => {
    const summary = readyOf(layeredSummary(form(), 18));
    expect(summary.grid.columns.map((column) => column.title)).toEqual(['Round 4', 'Semi-Final B', 'Final']);
    expect(lineOf(summary.grid.columns[0])).toBe('Round 4: Semi-Final A 8/4 | Lower 6/4 · wait 0 · out 2');
    expect(topLevelHint(form(), shortTopRoom(form(), 18))).toBe(
      'One full room (8 players): a short bracket.',
    );
    expect(shortTopRoom(form(), 31)).toBeUndefined();
  });

  it('is still short while the plan is refused', () => {
    const refused = form({ layeredTop: '16' });
    expect(layeredSummary(refused, 18).kind).toBe('refused');
    expect(shortTopRoom(refused, 18)).toBe(8);
    expect(shortTopRoom(refused, 31)).toBeUndefined();
    expect(shortTopRoom(form({ layeredInBracket: '14' }), 31)).toBe(8);
    expect(shortTopRoom(form({ layeredInBracket: 'x' }), 18)).toBeUndefined();
  });

  it('is read from "Expected to play" and from the phase as the plan reads them', () => {
    expect(shortTopRoom(form({ layeredExpected: '14', layeredTop: '16' }), 31)).toBe(8);
    expect(shortTopRoom(form({ gameFormat: 'team-2v2v2', poolingPhase: 'none' }), 12)).toBeUndefined();
  });
});
