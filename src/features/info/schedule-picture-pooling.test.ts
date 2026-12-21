import { describe, expect, it } from 'vitest';
import { NO_QUAL_LINE_GRAPH, started } from '../../domain/tournament/__tests__/entry-round-fixtures';
import { buildQualWaterfall } from '../../domain/tournament/__tests__/qual-waterfall';
import { generated } from '../../domain/tournament/__tests__/test-fixtures';
import type { Setup } from '../../domain/tournament/__tests__/test-fixtures';
import type { TournamentState } from '../../domain/tournament/types';
import { poolingBlockOf } from './schedule-picture-pooling';
import { MOCKUP_GRAPH, modelOf } from './schedule-picture-test-support';

const afterLast = (state: TournamentState) =>
  modelOf(state).pooling?.afterLast.map((block) => [block.tones[0], block.lines[0]]);

const GROUPS: Setup = {
  gameFormat: 'individual-1v1',
  poolingPhase: 'group-stage',
  oddCountStrategy: 'bye',
  scheduleLogic: 'single-elimination',
  groupSize: '4',
};

describe('the pooling block of a qualification table', () => {
  it('names the phase, the rounds and games, and which rounds count', () => {
    const pooling = modelOf(generated(37, { scheduleLogic: 'single-elimination', qualAdv: '16' })).pooling;
    expect(pooling?.title).toBe('Qualification table');
    expect(pooling?.lines).toEqual(['Rounds 1–3 · 1 game each', 'Every round counts']);
  });

  it('says which rounds do not count', () => {
    const state = generated(37, {
      scheduleLogic: 'single-elimination',
      qualAdv: '16',
      nonCountingRounds: '1',
    });
    expect(modelOf(state).pooling?.lines).toEqual(['Rounds 1–3 · 1 game each', 'Round 1 not counted']);
  });

  it('a table of 4 rounds with the first not counted', () => {
    const state = generated(37, {
      scheduleLogic: 'single-elimination',
      qualAdv: '16',
      qualRoundsOverride: '4',
      nonCountingRounds: '1',
    });
    expect(modelOf(state).pooling?.lines).toEqual(['Rounds 1–4 · 1 game each', 'Round 1 not counted']);
  });

  it('writes the cut: the first so many go on, the rest are out', () => {
    expect(afterLast(generated(37, { scheduleLogic: 'single-elimination', qualAdv: '16' }))).toEqual([
      ['green', '1st–16th → Semis'],
      ['red', '17th–last out'],
    ]);
  });

  it('never writes a round note, a room size or a match count', () => {
    const state = generated(37, { scheduleLogic: 'single-elimination', qualAdv: '16' });
    const noted = {
      ...state,
      info: { ...state.info!, roundNotes: { 'Round 2': 'Same lobby **settings**\nas round 1' } },
    };
    const pooling = modelOf(noted).pooling;
    expect(pooling?.lines).toEqual(['Rounds 1–3 · 1 game each', 'Every round counts']);
    expect(pooling).not.toHaveProperty('notes');
  });

  it('writes one line per run of rounds with the same games', () => {
    const state = generated(37, { scheduleLogic: 'single-elimination', qualAdv: '16' });
    const rounds = state.rounds.map((round, index) => (index === 2 ? { ...round, bestOf: 3 } : round));
    expect(modelOf({ ...state, rounds }).pooling?.lines).toEqual([
      'Rounds 1–2 · 1 game each',
      'Round 3 · best of 3',
      'Every round counts',
    ]);
  });

  it('leaves out an out band that starts past the last player (37), and keeps one that starts at the last (38) or goes somewhere', () => {
    const outBands = (count: number) =>
      modelOf(buildQualWaterfall(count, MOCKUP_GRAPH, { qualAdv: '37' }, { columns: true }))
        .pooling?.afterLast.map((block) => block.lines[0])
        .filter((line) => line.endsWith('out'));
    expect(outBands(37)).toEqual([]);
    expect(outBands(38)).toEqual(['38th–last out']);
    expect(outBands(43)).toEqual(['38th–last out']);
  });
});

describe('the pooling block of the other phases', () => {
  it('a warm-up: not counted, and everyone goes on', () => {
    const pooling = modelOf(
      generated(20, { poolingPhase: 'none', scheduleLogic: 'single-elimination' }),
    ).pooling;
    expect(pooling?.title).toBe('Warm-up');
    expect(pooling?.lines).toEqual(['Rounds 1–2 · 1 game each', 'Not counted']);
    expect(pooling?.afterLast).toEqual([{ tones: ['green'], lines: ['Everyone → Round 3'] }]);
  });

  it('a Swiss', () => {
    const state = generated(11, { ...GROUPS, poolingPhase: 'swiss', qualAdv: '4' });
    const pooling = modelOf(state).pooling;
    expect(pooling?.title).toBe('Swiss');
    expect(pooling?.lines).toEqual(['Rounds 1–4 · 1 game each', 'Every round counts']);
    expect(afterLast(state)).toEqual([
      ['green', '1st–4th → Semis'],
      ['red', '5th–last out'],
    ]);
  });

  it('a group stage that sends so many per group: its groups, then each group and the others', () => {
    const state = generated(13, { ...GROUPS, qualAdv: '4', qualifiersPerGroup: '2', groupExit: 'per-group' });
    const pooling = modelOf(state).pooling;
    expect(pooling?.title).toBe('Group stage');
    expect(pooling?.lines).toEqual(['Rounds 1–5 · 1 game each', '3 groups', 'Every round counts']);
    expect(afterLast(state)).toEqual([
      ['green', '1st–2nd of each group → Round 6'],
      ['red', 'the others out'],
    ]);
  });

  it('a group stage that sends a total: the wording of the group exit lines', () => {
    const state = generated(13, { ...GROUPS, qualAdv: '6', groupExit: 'fair-cut' });
    const blocks = modelOf(state).pooling?.afterLast ?? [];
    expect(blocks.length).toBeGreaterThanOrEqual(2);
    expect(blocks[0]).toMatchObject({ tones: ['green'] });
    expect(blocks.map((block) => block.lines[0])).toEqual([
      '1–2 (group of 5) → Round 6',
      '1 (each group of 4) → Round 6',
      '3rd (group of 5) 0–1 spot',
      '2nd (each group of 4) 1–2 spots',
      'rest out',
    ]);
    expect(blocks.map((block) => block.tones.join('/'))).toEqual([
      'green',
      'green',
      'green/red',
      'green/red',
      'red',
    ]);
  });

  it('a group stage that sends an even split: one line for the direct places', () => {
    const blocks = modelOf(generated(13, { ...GROUPS, qualAdv: '6', groupExit: 'even-split' })).pooling
      ?.afterLast;
    expect(blocks?.map((block) => block.lines[0])).toEqual(['1–2 (each group) → Round 6', 'rest out']);
  });

  it('a group stage with no groups yet has no groups line, and one group reads "1 group"', () => {
    const state = generated(13, { ...GROUPS, qualAdv: '4' });
    expect(modelOf({ ...state, groups: [] }).pooling?.lines).toEqual([
      'Rounds 1–5 · 1 game each',
      'Every round counts',
    ]);
    expect(modelOf({ ...state, groups: state.groups.slice(0, 1) }).pooling?.lines[1]).toBe('1 group');
  });

  it('an entry round: its title, the warm-up not counted', () => {
    const pooling = modelOf(started(37, NO_QUAL_LINE_GRAPH)).pooling;
    expect(pooling?.title).toBe('Warm-up and entry round');
    expect(pooling?.lines).toEqual(['Rounds 1–2 · 1 game each', 'Round 1 not counted']);
  });
});

describe('poolingBlockOf, the block the Bracket shows', () => {
  it("is the picture model's block, with the index of the last pooling round", () => {
    const state = generated(37, { poolingPhase: 'qual-table', qualAdv: '24' });
    const found = poolingBlockOf(state);

    expect(found?.block).toEqual(modelOf(state).pooling);
    expect(found?.lastRoundIndex).toBe(2);
  });

  it('does not depend on the draw: a state without its line-up, or with some units removed from a room, gives the same block', () => {
    const state = generated(13, { ...GROUPS, qualAdv: '6', groupExit: 'fair-cut' });
    const undrawn = { ...state, assignments: state.assignments.map(() => []) };
    const fewerSeated = { ...state, assignments: state.assignments.map((round) => round.slice(3)) };

    expect(poolingBlockOf(undrawn)).toEqual(poolingBlockOf(state));
    expect(poolingBlockOf(fewerSeated)).toEqual(poolingBlockOf(state));
  });

  it('is null without pooling rounds', () => {
    const state = generated(16, {
      gameFormat: 'ffa-individual',
      poolingPhase: 'none',
      scheduleLogic: 'single-elimination',
    });

    expect(poolingBlockOf({ ...state, rounds: state.rounds.slice(2) })).toBeNull();
  });
});
