import { describe, expect, it } from 'vitest';
import { generateTournament } from '../../../domain/tournament/generation';
import { rosterFor, testRuntime } from '../../../domain/tournament/__tests__/test-fixtures';
import { createDefaultSetup, createDefaultTournamentState } from '../../../domain/tournament/state-defaults';
import { upperLowerAutomaticPlaceholder, upperLowerSummary } from './upper-lower-summary';

/** "Advance to bracket" 32 asks for everyone who fits (the automatic entry reads the pooling setting, 24 by default). */
const form = (setup: Parameters<typeof createDefaultSetup>[0] = {}) =>
  createDefaultSetup({ scheduleLogic: 'upper-lower', poolingPhase: 'qual-table', qualAdv: '32', ...setup });

const readyOf = (summary: ReturnType<typeof upperLowerSummary>) => {
  if (summary.kind !== 'ready')
    throw new Error(`expected ready, got ${summary.kind}: ${JSON.stringify(summary)}`);
  return summary;
};

describe('the Setup panel of an upper and lower bracket', () => {
  it('waits for a head count, in the words of the other panels', () => {
    expect(upperLowerSummary(form(), null)).toEqual({
      kind: 'waiting',
      message: 'Type a head count, or load the roster, to see the plan.',
    });
  });

  it('31 in the bracket, more than are expected to play: upper 8, 8 · lower 8, 7, one line per round', () => {
    const summary = readyOf(upperLowerSummary(form(), 31));
    expect([summary.heading, summary.rooms]).toEqual([
      '31 registered · 28 expected to play · 31 in the bracket · 0 out at the table',
      'upper 8, 8 · lower 8, 7',
    ]);
    expect(summary.rounds.map((round) => round.name)).toEqual([
      'Round 4 - Upper',
      'Round 4 - Lower',
      'Semi-Final A',
      'Round 5 - Lower',
      'Round 5 - Ranking',
      'Round 6 - Lower',
      'Round 6 - Ranking',
      'Semi-Final B',
      'Final',
    ]);
    expect(summary.rounds[0]).toEqual({
      name: 'Round 4 - Upper',
      rooms: '2 rooms: 8, 8',
      goes: '1–4 → Semi-Final A · 5–8 → Round 5 - Lower',
    });
    expect(summary.rounds[1].rooms).toBe('2 rooms: 8, 7');
    expect(summary.rounds[4]).toEqual({
      name: 'Round 5 - Ranking',
      rooms: '1 room of 7',
      goes: 'placement match: everyone is out after it',
    });
    expect(summary.rounds.at(-1)?.goes).toBe('the title is decided here');
  });

  it('counts those out at the table from those expected to play: 37 registered, and a Swiss of 11', () => {
    expect(readyOf(upperLowerSummary(form(), 37)).heading).toBe(
      '37 registered · 33 expected to play · 32 in the bracket · 1 out at the table',
    );
    const swissForm = form({ poolingPhase: 'swiss', gameFormat: 'individual-1v1' });
    const swiss = readyOf(upperLowerSummary(swissForm, 11));
    expect([swiss.heading, swiss.rooms]).toEqual([
      '11 registered · 10 expected to play · 8 in the bracket · 2 out at the table',
      'upper 2, 2 · lower 2, 2',
    ]);
  });

  it('names the ranks of a lower round whose ranking room is left out as out', () => {
    const summary = readyOf(upperLowerSummary(form(), 24));
    expect(summary.rounds.find((round) => round.name === 'Round 4 - Lower')?.goes).toBe(
      '1–4 → Round 5 - Lower · 5–6 out',
    );
  });

  it('the refusals read as generation words them', () => {
    expect(upperLowerSummary(form({ poolingPhase: 'none' }), 31)).toEqual({
      kind: 'refused',
      message:
        'An upper and lower bracket splits the qualifiers by their pooling place: choose a Qualification Table, a Swiss or a Group Stage.',
    });
    expect(upperLowerSummary(form(), 11)).toEqual({
      kind: 'refused',
      message: 'This format needs at least 12 registered players. Registered: 11.',
    });
    expect(upperLowerSummary(form({ upperLowerAdvance: '20' }), 30)).toEqual({
      kind: 'refused',
      message: 'Advance to bracket (20) has no upper and lower bracket: use 16 or 24.',
    });
    expect(
      upperLowerSummary(form({ poolingPhase: 'group-stage', gameFormat: 'team-4v4', groupSize: '4' }), 11),
    ).toEqual({
      kind: 'refused',
      message:
        '2 per group from 3 groups gives 6 teams: an upper and lower bracket takes 4 or 8. Choose Even split or Fair cut with 4 or 8, or type Advance to bracket.',
    });
  });

  it('follows "Upper rooms", and refuses a number that cannot be seated in the words of generation', () => {
    const chosen = readyOf(upperLowerSummary(form({ upperLowerUpper: '16' }), 29));
    expect(chosen.rooms).toBe('upper 8, 8 · lower 7, 6');
    expect(upperLowerSummary(form({ upperLowerUpper: '20' }), 29)).toEqual({
      kind: 'refused',
      message: "Upper rooms (20) can't be seated: with 29 entering, use 13 to 16.",
    });
  });

  it('the default Advance to bracket (24) takes 24 of 31, and the placeholder names the number behind it', () => {
    const defaults = form({ qualAdv: '24' });
    const summary = readyOf(upperLowerSummary(defaults, 31));
    expect([summary.heading, summary.rooms]).toEqual([
      '31 registered · 28 expected to play · 24 in the bracket · 4 out at the table',
      'upper 6, 6 · lower 6, 6',
    ]);
    expect(upperLowerAutomaticPlaceholder(defaults, 31)).toBe('automatic: 24');
    expect(upperLowerAutomaticPlaceholder(form({ qualAdv: '32' }), 31)).toBe('automatic: 32');
  });

  it('the placeholder after a group stage: groups times qualifiers per group, or the total', () => {
    const groups = form({ poolingPhase: 'group-stage', gameFormat: 'team-4v4', groupSize: '4' });
    expect(upperLowerAutomaticPlaceholder({ ...groups, groupExit: 'per-group' }, 8)).toBe('automatic: 4');
    expect(upperLowerAutomaticPlaceholder({ ...groups, groupExit: 'per-group' }, 12)).toBe('automatic: 6');
    expect(upperLowerAutomaticPlaceholder({ ...groups, groupExit: 'fair-cut', qualAdv: '8' }, 12)).toBe(
      'automatic: 8',
    );
    expect(upperLowerAutomaticPlaceholder({ ...groups, groupExit: 'per-group' }, null)).toBe('automatic');
  });

  it('the placeholder of an empty Flex 1v1 form names the number that enters: the odd-count strategy adds no rooms', () => {
    // An upper and lower bracket is seated by the format's own rooms of 2 (4 or 8 enter), never by Flex rooms of 3.
    const flex = form({
      gameFormat: 'individual-1v1',
      poolingPhase: 'swiss',
      oddCountStrategy: 'flex',
      qualAdv: '',
    });
    expect(upperLowerAutomaticPlaceholder(flex, 13)).toBe('automatic: 8');
    expect(readyOf(upperLowerSummary(flex, 13)).heading).toContain('· 8 in the bracket ·');
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 13, players: rosterFor('individual-1v1', 13) }),
      flex,
      testRuntime(),
    );
    expect(result.status === 'generated' ? result.state.cfg.qualAdv : result).toBe(8);
  });

  it('follows "Advance to bracket"', () => {
    const typed = readyOf(upperLowerSummary(form({ upperLowerAdvance: '28' }), 31));
    expect(typed.rooms).toBe('upper 7, 7 · lower 7, 7');
  });
});

describe('the Setup panel and generation agree on a group stage', () => {
  const groupForm = (setup: Parameters<typeof createDefaultSetup>[0]) =>
    form({ poolingPhase: 'group-stage', groupSize: '4', oddCountStrategy: 'bye', ...setup });
  const generated = (setup: ReturnType<typeof groupForm>, count: number) => {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: count, players: rosterFor(setup.gameFormat, count) }),
      setup,
      testRuntime(),
    );
    return result.status === 'generated' ? null : result.message;
  };
  const cases = (['team-4v4', 'individual-1v1'] as const).flatMap((gameFormat) =>
    (['per-group', 'even-split', 'fair-cut'] as const).flatMap((groupExit) =>
      Array.from({ length: 14 }, (_, index) => ({ gameFormat, groupExit, count: index + 4 })),
    ),
  );

  it.each(cases)(
    '$gameFormat, $groupExit, $count teams: ready exactly when generation generates, the same words when not',
    ({ gameFormat, groupExit, count }) => {
      const setup = groupForm({ gameFormat, groupExit });
      const summary = upperLowerSummary(setup, count);
      const refusal = generated(setup, count);
      expect(summary.kind === 'ready', String(refusal)).toBe(refusal === null);
      if (summary.kind === 'refused') expect(summary.message).toBe(refusal);
    },
  );

  it('8 of 8 teams enter with a fair cut, as 8 do from 9', () => {
    for (const count of [8, 9]) {
      const summary = upperLowerSummary(groupForm({ gameFormat: 'team-4v4', groupExit: 'fair-cut' }), count);
      expect(summary.kind).toBe('ready');
      if (summary.kind === 'ready') expect(summary.heading).toContain('· 8 in the bracket ·');
    }
  });
});
