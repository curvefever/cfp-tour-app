import { describe, expect, it } from 'vitest';
import { LADDER_SETUP } from '../../../domain/tournament/__tests__/ladder-test-support';
import type { Setup } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup, newTournamentSetup } from '../../../domain/tournament/state-defaults';
import type { GameFormatKey, PersistedSetup } from '../../../domain/tournament/types';
import { bracketVersions, type VersionLine } from './bracket-versions';
import { setupAfterFormatChange, setupAfterPoolingChange } from './format-change-rules';
import { ladderSummary } from './ladder-summary';
import { layeredSummary } from './layered-summary';

/** FFA after the usual qualification table, a form that allows both brackets the app writes. */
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
  it('is two lines for FFA after a table, in the order of the schedule logic select', () => {
    expect(linesOf(31).map((line) => [line.logic, line.name])).toEqual([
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
      expect(lines[0].logic).toBe('layered');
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
  ])('compares the layered bracket and the ladder for %s', (_name, setup) => {
    const versions = bracketVersions(formOf(setup), 31);
    if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
    expect([...new Set(versions.lines.map((line) => line.logic))]).toEqual(['layered', 'ladder']);
  });

  it('compares the layered bracket and the ladder for FFA with no pooling phase', () => {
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

  it('compares both for 2v2v2v2 after a table', () => {
    const setup = { gameFormat: 'team-2v2v2v2' } as const;
    expect(linesOf(31, setup).map((line) => line.logic)).toEqual(['layered', 'ladder']);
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
});

describe('out at the table', () => {
  const out = (count: number, setup: Setup = {}) =>
    linesOf(count, setup).map((line) =>
      line.refused === null ? [line.inBracket, line.outAtTable] : line.refused,
    );

  it('is counted from those expected to play on every line: 28 of 31 registered', () => {
    expect(out(31)).toEqual([
      [23, 5],
      [23, 5],
    ]);
  });
});

describe('the games against "Games in all"', () => {
  const notes = (count: number, gamesTarget: string) =>
    linesOf(count, { gamesTarget }).map((line) =>
      line.refused === null ? [line.gamesNote, line.gamesMet] : line.refused,
    );

  it('is the number alone with none typed', () => {
    expect(notes(31, '')).toEqual([
      ['11', null],
      ['13', null],
    ]);
  });

  it('says met, under or over; the brackets that can change their length are planned to it', () => {
    expect(notes(31, '12')).toEqual([
      ['12 ✓', true],
      ['12 ✓', true],
    ]);
    expect(notes(31, '14')).toEqual([
      ['12 · 2 under', false],
      ['13 · 1 under', false],
    ]);
    expect(notes(31, '11')).toEqual([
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
  });
});

describe('a bracket that cannot be planned', () => {
  it('shows its own refusal and keeps its line: a ladder at 20 registered', () => {
    const lines = linesOf(20);
    const ladder = lines.find((line) => line.logic === 'ladder');
    const summary = ladderSummary(formOf(), 20);
    expect(summary.kind).toBe('refused');
    expect(ladder?.refused).toBe(summary.kind === 'refused' ? summary.message : '');
    expect(lines.filter((line) => line.refused === null).map((line) => line.logic)).toEqual(['layered']);
  });
});

describe('the version in use', () => {
  const inUse = (setup: Setup) =>
    linesOf(31, setup)
      .filter((line) => line.inUse)
      .map((line) => line.logic);

  it('follows the schedule logic, and is none with another one', () => {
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
        line.typed?.value,
        line.inUse,
        line.refused === null ? line.inBracket : line.refused,
      ]);

  it('FFA at 53: "Layered, 3 levels" after the layered line, never in use, typing 3 in Levels', () => {
    expect(layeredLines(53)).toEqual([
      ['Layered bracket', undefined, false, 40],
      ['Layered, 3 levels', '3', false, 40],
    ]);
    expect(linesOf(53).map((line) => line.name)).toEqual([
      'Layered bracket',
      'Layered, 3 levels',
      'Ladder',
      'Ladder, 8 bracket rounds',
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

describe('the suggested line', () => {
  const marked = (count: number, setup: Setup = {}) =>
    linesOf(count, setup).filter((line) => line.suggestedBecause !== undefined);

  it.each<[string, Setup]>([
    ['FFA', {}],
    ['2v2v2', { gameFormat: 'team-2v2v2' }],
    ['2v2v2v2', { gameFormat: 'team-2v2v2v2' }],
    ['1v1 after a Swiss', { gameFormat: 'individual-1v1', poolingPhase: 'swiss' }],
  ])('is one line for %s at every awkward count', (_name, setup) => {
    expect([31, 37, 43, 53].map((count) => marked(count, setup).length)).toEqual([1, 1, 1, 1]);
  });

  it('is none where nothing was simulated', () => {
    expect(marked(31, { poolingPhase: 'none' })).toEqual([]);
  });

  it('is a line added under the ladder’s, never in use, that types its "Bracket rounds": FFA at 53', () => {
    const lines = linesOf(53, { scheduleLogic: 'ladder' });
    expect(lines.map((line) => line.suggestedBecause !== undefined)).toEqual([false, false, false, true]);
    const [own, added] = lines.slice(2);
    expect([own.inUse, own.typed]).toEqual([true, undefined]);
    expect([added.logic, added.inUse, added.typed]).toEqual([
      'ladder',
      false,
      { field: 'ladderRounds', value: '8' },
    ]);
    expect(plannedLine(53, 'ladder', { ladderRounds: '8' }).shape).toEqual(
      added.refused === null ? added.shape : added.refused,
    );
  });

  it('stands right under the layered line, before the other number of levels: 1v1 at 43 after a Swiss', () => {
    // A new tournament's pooling numbers: 5 Swiss rounds, so the layered bracket's own 8 make 13.
    const lines = linesOf(43, {
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      poolingDefaultsVersion: '1',
      swissRoundsOverride: '',
    });
    expect(lines.slice(0, 2).map((line) => [line.name, line.typed?.field])).toEqual([
      ['Layered bracket', undefined],
      ['Layered, 7 bracket rounds', 'layeredRounds'],
    ]);
    expect(lines[1].suggestedBecause).toBeDefined();
    expect(lines.at(-1)?.logic).toBe('ladder');
  });

  it('is the ladder’s own line once its "Bracket rounds" are typed, with no added line', () => {
    const lines = linesOf(53, { ladderRounds: '8' });
    expect(lines.map((line) => line.name)).toEqual(['Layered bracket', 'Layered, 3 levels', 'Ladder']);
    expect(marked(53, { ladderRounds: '8' }).map((line) => [line.name, line.inUse])).toEqual([
      ['Ladder', true],
    ]);
  });
});

describe('the rounds in all of each line', () => {
  /** A new tournament's Setup after choosing the format, and the pooling phase where one is named. */
  function newForm(gameFormat: GameFormatKey, poolingPhase?: PersistedSetup['poolingPhase']): PersistedSetup {
    const chosen = setupAfterFormatChange(newTournamentSetup(), gameFormat);
    return poolingPhase ? setupAfterPoolingChange(chosen, poolingPhase) : chosen;
  }

  /** "Layered bracket 8 · Ladder* 10": each line's rounds in all, the suggested one starred. */
  function roundsOf(form: PersistedSetup, count: number): string {
    const versions = bracketVersions(form, count);
    if (versions?.kind !== 'ready') throw new Error(JSON.stringify(versions));
    return versions.lines
      .map((line) => {
        const mark = line.suggestedBecause === undefined ? '' : '*';
        return `${line.name}${mark} ${line.refused === null ? line.roundsInAll : line.refused}`;
      })
      .join(' · ');
  }

  const TABLE = [
    ['FFA', 31, 'Layered bracket 8 · Ladder* 10'],
    ['FFA', 37, 'Layered bracket 9 · Layered, 3 levels 10 · Ladder* 10'],
    ['FFA', 53, 'Layered bracket 9 · Layered, 3 levels 10 · Ladder 13 · Ladder, 8 bracket rounds* 12'],
  ] as const;

  it.each(TABLE)('%s after a qualification table at %i', (_name, count, expected) => {
    expect(roundsOf(newForm('ffa-individual'), count)).toBe(expected);
  });

  it.each<[GameFormatKey, PersistedSetup['poolingPhase'] | undefined, number, string]>([
    ['team-2v2v2', undefined, 43, 'Layered bracket* 10 · Layered, 3 levels 10 · Ladder 14'],
    ['team-2v2v2v2', undefined, 43, 'Layered bracket 10 · Ladder 13 · Ladder, 8 bracket rounds* 12'],
    ['individual-1v1', 'swiss', 31, 'Layered bracket* 12 · Layered, 3 levels 14 · Ladder 17'],
    [
      'individual-1v1',
      'swiss',
      43,
      'Layered bracket 13 · Layered, 7 bracket rounds* 12 · Layered, 3 levels 14 · Ladder 21',
    ],
    ['team-3v3', 'group-stage', 31, 'Layered bracket 10 · Ladder 16'],
    ['ffa-individual', 'none', 37, 'Layered bracket 7 · Layered, 3 levels 8 · Ladder 8'],
  ])('%s, pooling %s, at %i', (gameFormat, poolingPhase, count, expected) => {
    expect(roundsOf(newForm(gameFormat, poolingPhase), count)).toBe(expected);
  });

  it('counts the "Qualification rounds" typed: 2v2v2 at 43 with 5 of them', () => {
    const form = { ...newForm('team-2v2v2'), qualRoundsOverride: '5' };
    expect(roundsOf(form, 43)).toBe('Layered bracket* 11 · Layered, 3 levels 11 · Ladder 15');
  });

  it('is on the suggested line what its sentence says it is: 1v1 at 80 after a Swiss', () => {
    const versions = bracketVersions(newForm('individual-1v1', 'swiss'), 80);
    const lines = versions?.kind === 'ready' ? versions.lines : [];
    const suggested = lines.find((line) => line.suggestedBecause !== undefined);
    if (!suggested || suggested.refused !== null) throw new Error(JSON.stringify(suggested));
    expect(suggested.suggestedBecause).toContain(
      `The layered bracket takes ${suggested.roundsInAll} rounds in all.`,
    );
  });
});
