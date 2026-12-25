import { describe, expect, it } from 'vitest';
import { LADDER_SETUP } from '../../../domain/tournament/__tests__/ladder-test-support';
import type { Setup } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup } from '../../../domain/tournament/state-defaults';
import { bracketVersions, type VersionLine } from './bracket-versions';
import { ladderSummary } from './ladder-summary';
import { layeredSummary } from './layered-summary';
import { upperLowerSummary } from './upper-lower-summary';

/** FFA after the usual qualification table, the one form that allows all three brackets the app writes. */
const formOf = (setup: Setup = {}) =>
  createDefaultSetup({ scheduleLogic: 'ladder', ...LADDER_SETUP, ...setup });

function linesOf(count: number, setup: Setup = {}): VersionLine[] {
  const versions = bracketVersions(formOf(setup), count);
  if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
  return versions.lines;
}

function plannedLine(count: number, logic: VersionLine['logic'], setup: Setup = {}) {
  const line = linesOf(count, setup).find((entry) => entry.logic === logic);
  if (!line || line.refused !== null) throw new Error(JSON.stringify(line));
  return line;
}

function readyOf<Summary extends { kind: string }>(summary: Summary): Extract<Summary, { kind: 'ready' }> {
  if (summary.kind !== 'ready') throw new Error(JSON.stringify(summary));
  return summary as Extract<Summary, { kind: 'ready' }>;
}

describe('when there are versions to compare', () => {
  it('is three lines for FFA after a table, in the order of the schedule logic select', () => {
    expect(linesOf(31).map((line) => [line.logic, line.name])).toEqual([
      ['upper-lower', 'Upper and lower bracket'],
      ['layered', 'Layered bracket'],
      ['ladder', 'Ladder'],
    ]);
  });

  it.each([
    ['team-2v2v2', 27],
    ['team-3v3v3', 27],
    ['team-2v2v2v2v2', 25],
  ] as const)(
    'lists the layered bracket for %s after a table, %i in the bracket at 37',
    (gameFormat, inBracket) => {
      const lines = linesOf(37, { gameFormat });
      expect(lines[0].logic).toBe('upper-lower');
      const layered = lines.find((line) => line.logic === 'layered');
      expect(layered && 'inBracket' in layered ? layered.inBracket : layered).toBe(inBracket);
    },
  );

  it('adds the layered bracket in three levels for rooms of three, where three levels seat, and not for rooms of five', () => {
    const names = (gameFormat: 'team-2v2v2' | 'team-2v2v2v2v2') =>
      linesOf(37, { gameFormat })
        .filter((line) => line.logic === 'layered')
        .map((line) => line.name);
    expect(names('team-2v2v2')).toEqual(['Layered bracket', 'Layered, 3 levels']);
    expect(names('team-2v2v2v2v2')).toEqual(['Layered bracket']);
  });

  it('is nothing where at most one bracket the app writes is allowed: a format neither recipe is written for', () => {
    expect(bracketVersions(formOf({ gameFormat: 'team-6v6', poolingPhase: 'none' }), 31)).toBeNull();
  });

  it.each<[string, Setup]>([
    ['1v1 after a Swiss', { gameFormat: 'individual-1v1', poolingPhase: 'swiss' }],
    ['1v1 after groups', { gameFormat: 'individual-1v1', poolingPhase: 'group-stage' }],
  ])('compares the upper and lower bracket, the layered bracket and the ladder for %s', (_name, setup) => {
    const versions = bracketVersions(formOf(setup), 31);
    if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
    expect([...new Set(versions.lines.map((line) => line.logic))]).toEqual([
      'upper-lower',
      'layered',
      'ladder',
    ]);
  });

  it('compares the layered bracket and the ladder for FFA with no pooling phase, which has no upper and lower bracket', () => {
    const versions = bracketVersions(formOf({ poolingPhase: 'none' }), 31);
    if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
    expect(versions.lines.map((line) => line.logic)).toEqual(['layered', 'ladder']);
  });

  it('compares the layered bracket and the ladder for 1v1 with no pooling phase', () => {
    const versions = bracketVersions(formOf({ gameFormat: 'individual-1v1', poolingPhase: 'none' }), 31);
    if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
    expect([...new Set(versions.lines.map((line) => line.logic))]).toEqual(['layered', 'ladder']);
  });

  it('gives the head-to-head ladder at 1v1 31 after a table: 22 in, 6 out at the table, matches by round', () => {
    const line = plannedLine(31, 'ladder', { gameFormat: 'individual-1v1' });
    expect([line.inBracket, line.outAtTable, line.games, line.flags]).toEqual([22, 6, 19, []]);
    expect(line.shape).toEqual([22, 20, 18, 16, 14, 12, 10, 8, 6, 4, 2, 2]);
  });

  it('compares the layered bracket and the ladder for 2v2v2v2 with no pooling phase', () => {
    const lines = linesOf(31, { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' });
    expect(lines.map((line) => line.logic)).toEqual(['layered', 'ladder']);
    const ladder = plannedLine(31, 'ladder', { gameFormat: 'team-2v2v2v2', poolingPhase: 'none' });
    expect([ladder.inBracket, ladder.outAtTable, ladder.flags]).toEqual([28, 0, []]);
    expect(ladder.shape).toEqual([28, 24, 20, 16, 12, 8, 4, 4]);
  });

  it('compares all three for 2v2v2v2 after a table', () => {
    const setup = { gameFormat: 'team-2v2v2v2' } as const;
    expect(linesOf(31, setup).map((line) => line.logic)).toEqual(['upper-lower', 'layered', 'ladder']);
    expect(plannedLine(31, 'layered', setup).inBracket).toBe(24);
    expect(plannedLine(31, 'ladder', setup).shape).toEqual([24, 20, 16, 12, 8, 4, 4]);
  });

  it('waits for a head count in the words of the panels', () => {
    expect(bracketVersions(formOf(), null)).toEqual({
      kind: 'waiting',
      message: 'Type a head count, or load the roster, to see the plan.',
      gamesRefusal: null,
    });
  });
});

describe.each([31, 37, 43, 53])('the lines at %i registered', (count) => {
  it('give the ladder’s numbers as its own panel does', () => {
    const line = plannedLine(count, 'ladder');
    const summary = readyOf(ladderSummary(formOf(), count));
    expect(summary.heading).toContain(
      `${line.inBracket} in the ladder · ${line.outAtTable} out at the table · ${line.games} games`,
    );
    expect(line.flags).toEqual(summary.flags);
    const playing = summary.grid.columns.map((column) =>
      column.boxes.reduce((total, box) => total + (box?.seats ?? 0), 0),
    );
    expect(line.shape).toEqual(playing);
    expect(line.shape[0]).toBe(line.inBracket);
  });

  it('give the layered bracket’s numbers as its own panel does', () => {
    const line = plannedLine(count, 'layered');
    const summary = readyOf(layeredSummary(formOf({ scheduleLogic: 'layered' }), count));
    expect(summary.heading).toContain(
      `${line.inBracket} in the bracket · ${line.outAtTable} out at the table · ${line.games} games`,
    );
    expect(line.flags).toEqual(summary.flags);
    expect(line.shape).toHaveLength(summary.grid.columns.length);
    // Everyone in the bracket plays its first round, but those who wait.
    expect(line.shape[0]).toBe(line.inBracket - summary.grid.columns[0].waiting);
  });

  it('give the upper and lower bracket’s numbers as its own panel does', () => {
    const line = plannedLine(count, 'upper-lower');
    const summary = readyOf(upperLowerSummary(formOf({ scheduleLogic: 'upper-lower' }), count));
    expect(summary.heading).toContain(
      `${line.inBracket} in the bracket · ${line.outAtTable} out at the table`,
    );
    expect(line.shape[0]).toBe(line.inBracket);
    expect(line.flags).toEqual([]);
  });
});

describe('the games and the rounds of an upper and lower bracket', () => {
  it('31 registered, four rooms: five bracket rounds, each as long as its longest stage', () => {
    const line = plannedLine(31, 'upper-lower');
    // 24 in four rooms of 6. Round 6 is Semi-Final A beside two lower rooms; too few are left for a ranking room.
    // 4 table games; one for Round 5, two beside Semi-Final A, one for Round 7, two each for Semi-Final B and the Final.
    expect([line.inBracket, line.games, line.shape]).toEqual([24, 12, [24, 20, 8, 8, 8]]);
  });

  it('13 registered, two rooms: three bracket rounds', () => {
    const line = plannedLine(13, 'upper-lower');
    // Upper 7 and lower 6; then the Semi-Final of 7 (too few are left for a ranking room); then the Final.
    expect([line.games, line.shape]).toEqual([4 + 1 + 2 + 2, [13, 7, 8]]);
  });

  it('counts the formats the selects give each stage, a Best of N at its most games', () => {
    expect(plannedLine(31, 'upper-lower', { bracketGames: '2' }).games).toBe(4 + 2 + 2 + 2 + 2 + 2);
    expect(plannedLine(31, 'upper-lower', { finalsBestOf: '3' }).games).toBe(4 + 1 + 2 + 1 + 2 + 9);
  });
});

describe('out at the table', () => {
  const out = (count: number, setup: Setup = {}) =>
    linesOf(count, setup).map((line) =>
      line.refused === null ? [line.inBracket, line.outAtTable] : line.refused,
    );

  it('is counted from those expected to play on every line: 28 of 31 registered', () => {
    expect(out(31)).toEqual([
      [24, 4],
      [23, 5],
      [23, 5],
    ]);
  });

  it('is nobody where a typed "Advance to bracket" takes everyone registered', () => {
    expect(out(31, { upperLowerAdvance: '31' })[0]).toEqual([31, 0]);
  });
});

describe('the games against "Games in all"', () => {
  const notes = (count: number, gamesTarget: string) =>
    linesOf(count, { gamesTarget }).map((line) =>
      line.refused === null ? [line.gamesNote, line.gamesMet] : line.refused,
    );

  it('is the number alone with none typed', () => {
    expect(notes(31, '')).toEqual([
      ['12', null],
      ['11', null],
      ['13', null],
    ]);
  });

  it('says met, under or over; the brackets that can change their length are planned to it', () => {
    expect(notes(31, '12')).toEqual([
      ['12 ✓', true],
      ['12 ✓', true],
      ['12 ✓', true],
    ]);
    expect(notes(31, '14')).toEqual([
      ['12 · 2 under', false],
      ['12 · 2 under', false],
      ['13 · 1 under', false],
    ]);
    expect(notes(31, '11')).toEqual([
      ['12 · 1 over', false],
      ['11 ✓', true],
      ['11 ✓', true],
    ]);
  });

  it('shows the lines without it, and why, when it cannot be read', () => {
    const versions = bracketVersions(formOf({ gamesTarget: '99' }), 31);
    expect(versions?.gamesRefusal).toBe('Games in all must be a whole number from 1 to 60 — got "99".');
    expect(versions).toMatchObject({ kind: 'ready', lines: linesOf(31) });
  });

  it('reads each bracket’s own typed fields', () => {
    expect(plannedLine(31, 'ladder', { ladderInLadder: '22' }).inBracket).toBe(22);
    expect(plannedLine(31, 'layered', { layeredInBracket: '20' }).inBracket).toBe(20);
    expect(plannedLine(31, 'upper-lower', { upperLowerAdvance: '24' }).inBracket).toBe(24);
  });
});

describe('a bracket that cannot be planned', () => {
  it('shows its own refusal and keeps its line: a ladder at 20 registered', () => {
    const lines = linesOf(20);
    const ladder = lines.find((line) => line.logic === 'ladder');
    const summary = ladderSummary(formOf(), 20);
    expect(summary.kind).toBe('refused');
    expect(ladder?.refused).toBe(summary.kind === 'refused' ? summary.message : '');
    expect(lines.filter((line) => line.refused === null).map((line) => line.logic)).toEqual([
      'upper-lower',
      'layered',
    ]);
  });
});

describe('the version in use', () => {
  const inUse = (setup: Setup) =>
    linesOf(31, setup)
      .filter((line) => line.inUse)
      .map((line) => line.logic);

  it('follows the schedule logic, and is none with another one', () => {
    expect(inUse({ scheduleLogic: 'upper-lower' })).toEqual(['upper-lower']);
    expect(inUse({ scheduleLogic: 'layered' })).toEqual(['layered']);
    expect(inUse({ scheduleLogic: 'ladder' })).toEqual(['ladder']);
    expect(inUse({ scheduleLogic: 'single-elimination' })).toEqual([]);
  });
});

describe('the layered bracket with the other number of levels', () => {
  const layeredLines = (count: number, setup: Setup = {}) =>
    linesOf(count, setup)
      .filter((line) => line.logic === 'layered')
      .map((line) => [
        line.name,
        line.levels,
        line.inUse,
        line.refused === null ? line.inBracket : line.refused,
      ]);

  it('FFA at 53: "Layered, 3 levels" after the layered line, never in use, typing 3 in Levels', () => {
    expect(layeredLines(53)).toEqual([
      ['Layered bracket', undefined, false, 40],
      ['Layered, 3 levels', '3', false, 40],
    ]);
    expect(linesOf(53).map((line) => line.name)).toEqual([
      'Upper and lower bracket',
      'Layered bracket',
      'Layered, 3 levels',
      'Ladder',
    ]);
  });

  it('FFA at 80, whose plan has three levels: "Layered, 2 levels"', () => {
    expect(layeredLines(80)).toEqual([
      ['Layered bracket', undefined, false, 60],
      ['Layered, 2 levels', '2', false, 61],
    ]);
  });

  it('FFA at 31, where three levels make no plan: no second line', () => {
    expect(layeredLines(31)).toHaveLength(1);
  });

  it('3v3 at 31 after a Swiss (head to head): 24 in two levels, 22 in three', () => {
    expect(layeredLines(31, { gameFormat: 'team-3v3', poolingPhase: 'swiss' })).toEqual([
      ['Layered bracket', undefined, false, 24],
      ['Layered, 3 levels', '3', false, 22],
    ]);
  });
});

describe('the layered line of a head-to-head bracket that rests its top level', () => {
  it('counts who plays in each round: the resting level is left out', () => {
    const line = plannedLine(16, 'layered', {
      gameFormat: 'team-2v2',
      poolingPhase: 'swiss',
      swissRoundsOverride: '4',
      layeredExpected: '16',
      layeredInBracket: '16',
      layeredRounds: '7',
    });
    expect(line.shape).toEqual([16, 12, 4, 6, 2, 2, 2]);
  });
});

describe('a short layered bracket', () => {
  it('has no line in three levels', () => {
    const names = linesOf(18)
      .filter((line) => line.logic === 'layered')
      .map((line) => line.name);
    expect(names).toEqual(['Layered bracket']);
  });
});
