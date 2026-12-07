import { describe, expect, it } from 'vitest';
import { layeredGraphFor } from '../layered-form';
import { createDefaultSetup } from '../state-defaults';

/** The graph text of a layered bracket, as the Custom bracket engine reads it: pinned for the counts of the organiser's practice. */

const form = createDefaultSetup({
  scheduleLogic: 'layered',
  gameFormat: 'ffa-individual',
  poolingPhase: 'qual-table',
});

function textFor(registered: number): string {
  const graph = layeredGraphFor(form, registered);
  if (!graph.ok) throw new Error(graph.message);
  return graph.text;
}

describe('the graph text of a layered bracket', () => {
  it('31 registered: Semi-Final A first, its other half waits for Semi-Final B, the Lower level 8 + 7 then 8', () => {
    expect(textFor(31)).toBe(`ROUNDS:
Semi-Final A = 8
Round 4 - Lower = 8+7
Round 5 - Lower = 8
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-8->Semi-Final A, 9-23->Round 4 - Lower
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 4 - Lower.A: 1-4->Round 5 - Lower
Round 4 - Lower.B: 1-4->Round 5 - Lower
Round 5 - Lower: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`);
  });

  it('53 registered: two levels, the first semi-final plays its other half on in the Lower level, rooms of 8 + 8 + 7', () => {
    expect(textFor(53)).toBe(`ROUNDS:
Round 4 - Upper = 2x8
Round 4 - Lower = 3x8
Semi-Final A = 8
Round 5 - Lower = 8+8+7
Round 6 - Lower = 2x8
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->Round 4 - Upper, 17-40->Round 4 - Lower
Round 4 - Upper.A: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Upper.B: 1-4->Semi-Final A, 5-8->Round 5 - Lower
Round 4 - Lower.A: 1-5->Round 5 - Lower
Round 4 - Lower.B: 1-5->Round 5 - Lower
Round 4 - Lower.C: 1-5->Round 5 - Lower
Semi-Final A: 1-4->Final, 5-8->Round 6 - Lower
Round 5 - Lower.A: 1-4->Round 6 - Lower
Round 5 - Lower.B: 1-4->Round 6 - Lower
Round 5 - Lower.C: 1-4->Round 6 - Lower
Round 6 - Lower.A: 1-4->Semi-Final B
Round 6 - Lower.B: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`);
  });

  it('three levels (80 registered): the Middle level goes through to Semi-Final B and the rounds follow their levels', () => {
    const text = textFor(80);
    expect(text).toContain('Qual: 1-16->Round 4 - Upper, 17-28->Round 4 - Middle, 29-60->Round 4 - Lower');
    expect(text).toContain('Semi-Final A: 1-4->Final, 5-8->Round 6 - Middle');
    expect(text).toContain('Round 5 - Lower = 8+7+7');
    expect(text).toContain('Round 7 - Middle: 1-2->Semi-Final B, 3-6->Round 8 - Lower');
    expect(text).toContain('Round 8 - Lower.A: 1-3->Semi-Final B');
  });
});

describe('the graph text of a layered bracket for 2v2v2v2', () => {
  const teams = createDefaultSetup({
    scheduleLogic: 'layered',
    gameFormat: 'team-2v2v2v2',
    poolingPhase: 'qual-table',
  });

  it('26 registered (23 play, 20 in the bracket): rooms of four, place 3 routed with the rest, one BEST line', () => {
    const graph = layeredGraphFor(teams, 26);
    expect(graph.ok && graph.text).toBe(`ROUNDS:
Round 4 - Upper = 2x4
Round 4 - Lower = 3x4
Semi-Final A = 4
Round 5 - Lower = 3x4
Round 6 - Lower = 2x4
Semi-Final B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-8->Round 4 - Upper, 9-20->Round 4 - Lower
Round 4 - Upper.A: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Upper.B: 1-2->Semi-Final A, 3-4->Round 5 - Lower
Round 4 - Lower.A: 1-2->Round 5 - Lower
Round 4 - Lower.B: 1-2->Round 5 - Lower
Round 4 - Lower.C: 1-2->Round 5 - Lower
Round 4 - Lower.BEST: 2 OF 3->Round 5 - Lower
Semi-Final A: 1-2->Final, 3-4->Round 6 - Lower
Round 5 - Lower.A: 1-2->Round 6 - Lower
Round 5 - Lower.B: 1-2->Round 6 - Lower
Round 5 - Lower.C: 1-2->Round 6 - Lower
Round 6 - Lower.A: 1-2->Semi-Final B
Round 6 - Lower.B: 1-2->Semi-Final B
Semi-Final B: 1-2->Final
`);
  });
});

describe('the graph text of a layered bracket for head to head', () => {
  const graphOf = (registered: number, setup: Parameters<typeof createDefaultSetup>[0]): string => {
    const graph = layeredGraphFor(createDefaultSetup({ scheduleLogic: 'layered', ...setup }), registered);
    if (!graph.ok) throw new Error(graph.message);
    return graph.text;
  };

  it('4v4 at 16 after groups of 4: the Groups line feeds rooms of two, the winners stay and the Upper losers drop', () => {
    expect(
      graphOf(16, {
        gameFormat: 'team-4v4',
        poolingPhase: 'group-stage',
        groupSize: '4',
        groupExit: 'per-group',
      }),
    ).toBe(`ROUNDS:
Round 4 - Upper = 2x2
Round 4 - Lower = 4x2
Semi-Final A = 2
Round 5 - Lower = 3x2
Round 6 - Lower = 2x2
Semi-Final B = 2
Final = 2 FINAL

ROUTES:
Groups: 1-4->Round 4 - Upper, 5-12->Round 4 - Lower
Round 4 - Upper.A: 1->Semi-Final A, 2->Round 5 - Lower
Round 4 - Upper.B: 1->Semi-Final A, 2->Round 5 - Lower
Round 4 - Lower.A: 1->Round 5 - Lower
Round 4 - Lower.B: 1->Round 5 - Lower
Round 4 - Lower.C: 1->Round 5 - Lower
Round 4 - Lower.D: 1->Round 5 - Lower
Semi-Final A: 1->Final, 2->Round 6 - Lower
Round 5 - Lower.A: 1->Round 6 - Lower
Round 5 - Lower.B: 1->Round 6 - Lower
Round 5 - Lower.C: 1->Round 6 - Lower
Round 6 - Lower.A: 1->Semi-Final B
Round 6 - Lower.B: 1->Semi-Final B
Semi-Final B: 1->Final
`);
  });

  it('1v1 at 53 after a table: the 4 best losers of Round 4 - Lower go on by pooling place, after a Swiss from Qual', () => {
    const text = graphOf(53, { gameFormat: 'individual-1v1', poolingPhase: 'qual-table' });
    expect(text).toContain('Round 4 - Lower = 16x2');
    expect(text).toContain('Round 4 - Lower.P: 1->Round 5 - Lower');
    expect(text).toContain('Round 4 - Lower.BEST: 4 OF 2 BY POOLING PLACE->Round 5 - Lower');
    const afterSwiss = graphOf(53, { gameFormat: 'individual-1v1', poolingPhase: 'swiss' });
    expect(afterSwiss).toMatch(/^Qual: 1-8->Round \d+ - Upper, 9-40->Round \d+ - Lower$/m);
  });
});
