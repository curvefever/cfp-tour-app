import { describe, expect, it } from 'vitest';
import { ladderGraphFor, planLadderFor } from '../ladder-form';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import { LADDER_ROOM, ladderForm, ladderPlanFor } from './ladder-test-support';
import type { Setup } from './test-fixtures';

/** The graph text of a ladder, as the Custom bracket engine reads it (`plans/2026-11-29-ladder.md`, "The graph"). */

function textFor(registered: number): string {
  const graph = ladderGraphFor(ladderForm(), registered);
  if (!graph.ok) throw new Error(graph.message);
  return graph.text;
}

function checked(registered: number) {
  const parsed = parseWaterfallGraph(textFor(registered));
  if (!parsed.ok) return parsed;
  return validateAndOrderWaterfallGraph(parsed.value, {
    roomSize: LADDER_ROOM,
    entrantCount: registered,
    standingsSource: true,
  });
}

describe('the graph text of a ladder', () => {
  it('31 registered, as drawn and approved: three rounds of three rooms, then the two-room stage with Round 8', () => {
    expect(textFor(31)).toBe(`ROUNDS:
Round 5 - Room 1 = 8
Round 5 - Room 2 = 8
Round 5 - Room 3 = 7
Round 6 - Room 1 = 7
Round 6 - Room 2 = 7
Round 6 - Room 3 = 7
Round 7 - Room 1 = 7
Round 7 - Room 2 = 6
Round 7 - Room 3 = 6
Semi-Final A = 8
Round 8 - Room 2 = 8
Semi-Final B = 8
Final = 8 FINAL

ROUTES:
Qual: 1-8->Round 5 - Room 1, 9-16->Round 5 - Room 2, 17-23->Round 5 - Room 3
Round 5 - Room 1: 1-5->Round 6 - Room 1, 6-8->Round 6 - Room 2
Round 5 - Room 2: 1-2->Round 6 - Room 1, 3-4->Round 6 - Room 2, 5-8->Round 6 - Room 3
Round 5 - Room 3: 1-2->Round 6 - Room 2, 3-5->Round 6 - Room 3
Round 6 - Room 1: 1-5->Round 7 - Room 1, 6-7->Round 7 - Room 2
Round 6 - Room 2: 1-2->Round 7 - Room 1, 3-4->Round 7 - Room 2, 5-7->Round 7 - Room 3
Round 6 - Room 3: 1-2->Round 7 - Room 2, 3-5->Round 7 - Room 3
Round 7 - Room 1: 1-5->Semi-Final A, 6-7->Round 8 - Room 2
Round 7 - Room 2: 1-3->Semi-Final A, 4-6->Round 8 - Room 2
Round 7 - Room 3: 1-3->Round 8 - Room 2
Semi-Final A: 1-4->Final, 5-8->Semi-Final B
Round 8 - Room 2: 1-4->Semi-Final B
Semi-Final B: 1-4->Final
`);
  });

  it.each([22, 24, 27, 29, 31, 33, 37, 41, 43, 47, 53, 61])(
    '%i registered passes the graph check, with as many table ranks routed as are in the ladder',
    (registered) => {
      const result = checked(registered);
      expect(result.ok ? '' : JSON.stringify(result)).toBe('');
      expect(result.ok && result.value.qualRoutes?.length).toBe(ladderPlanFor(registered).inLadder.value);
    },
  );

  it('every field from 21 to 78 registered passes the graph check', () => {
    for (let registered = 21; registered <= 78; registered += 1) {
      expect(checked(registered).ok, `${registered} registered`).toBe(true);
    }
  });

  it('is refused in the plan’s words when there is no ladder', () => {
    expect(ladderGraphFor(ladderForm(), 20)).toMatchObject({
      ok: false,
      message: expect.stringMatching(/^A ladder needs at least 18 in it/),
    });
  });
});

describe('the graph text of a head-to-head ladder', () => {
  const ONE_V_ONE = { gameFormat: 'individual-1v1' } as const;
  const ROOMS_OF_TWO = { min: 2, max: 2, ideal: 2, fullRooms: true } as const;

  function headToHeadText(registered: number, setup: Setup = ONE_V_ONE): string {
    const graph = ladderGraphFor(ladderForm(setup), registered);
    if (!graph.ok) throw new Error(graph.message);
    return graph.text;
  }

  it('6 in the ladder (9 registered): one ladder round of 3 matches, then the two-room stage', () => {
    expect(headToHeadText(9)).toBe(`ROUNDS:
Round 5 - Room 1 = 2
Round 5 - Room 2 = 2
Round 5 - Room 3 = 2
Semi-Final A = 2
Round 6 - Room 2 = 2
Semi-Final B = 2
Final = 2 FINAL

ROUTES:
Qual: 1-2->Round 5 - Room 1, 3-4->Round 5 - Room 2, 5-6->Round 5 - Room 3
Round 5 - Room 1: 1->Semi-Final A, 2->Round 6 - Room 2
Round 5 - Room 2: 1->Semi-Final A
Round 5 - Room 3: 1->Round 6 - Room 2
Semi-Final A: 1->Final, 2->Semi-Final B
Round 6 - Room 2: 1->Semi-Final B
Semi-Final B: 1->Final
`);
  });

  it('22 in the ladder (31 registered): 11 matches down to 3, the winner up and the loser down, the two lowest losers out', () => {
    const lines = headToHeadText(31).split('\n');
    const roundLines = lines.slice(1, lines.indexOf(''));
    expect(roundLines).toHaveLength(63 + 4);
    expect(roundLines.every((line) => line.endsWith(' = 2') || line === 'Final = 2 FINAL')).toBe(true);
    expect(lines).toContain(
      'Qual: ' +
        Array.from(
          { length: 11 },
          (_, room) => `${2 * room + 1}-${2 * room + 2}->Round 5 - Room ${room + 1}`,
        ).join(', '),
    );
    expect(lines.filter((line) => line.startsWith('Round 5 - Room ') && line.includes(': '))).toEqual([
      'Round 5 - Room 1: 1->Round 6 - Room 1, 2->Round 6 - Room 2',
      ...Array.from(
        { length: 8 },
        (_, index) =>
          `Round 5 - Room ${index + 2}: 1->Round 6 - Room ${index + 1}, 2->Round 6 - Room ${index + 3}`,
      ),
      'Round 5 - Room 10: 1->Round 6 - Room 9',
      'Round 5 - Room 11: 1->Round 6 - Room 10',
    ]);
    expect(lines.filter((line) => line.startsWith('Round 13 - Room ') && line.includes(': '))).toEqual([
      'Round 13 - Room 1: 1->Semi-Final A, 2->Round 14 - Room 2',
      'Round 13 - Room 2: 1->Semi-Final A',
      'Round 13 - Room 3: 1->Round 14 - Room 2',
    ]);
  });

  it('a round with nobody out routes the lowest match’s loser to the lowest room of the next round', () => {
    const lines = headToHeadText(10, { ...ONE_V_ONE, ladderRounds: '7' }).split('\n');
    expect(lines).toContain('Round 5 - Room 4: 1->Round 6 - Room 3, 2->Round 6 - Room 4');
    expect(lines).toContain('Round 7 - Room 4: 1->Round 8 - Room 3');
  });

  it('after a group stage, the Groups line fills the first rooms top first', () => {
    const text = headToHeadText(24, {
      gameFormat: 'team-4v4',
      poolingPhase: 'group-stage',
      groupSize: '4',
      groupExit: 'per-group',
    });
    expect(text).toContain(
      'Groups: ' +
        Array.from(
          { length: 9 },
          (_, room) => `${2 * room + 1}-${2 * room + 2}->Round 4 - Room ${room + 1}`,
        ).join(', '),
    );
    expect(text).not.toContain('Qual:');
  });

  it('every 1v1 field from 9 to 80 registered passes the graph check, with as many table ranks routed as are in the ladder', () => {
    for (let registered = 9; registered <= 80; registered += 1) {
      const parsed = parseWaterfallGraph(headToHeadText(registered));
      const result = parsed.ok
        ? validateAndOrderWaterfallGraph(parsed.value, {
            roomSize: ROOMS_OF_TWO,
            entrantCount: registered,
            standingsSource: true,
          })
        : parsed;
      expect(result.ok ? '' : JSON.stringify(result), `${registered} registered`).toBe('');
      const routed = result.ok ? result.value.qualRoutes?.length : 0;
      expect(routed, `${registered} registered`).toBe(ladderSizeAt(registered));
    }
  });
});

/** The plan's size after a table for 1v1. */
function ladderSizeAt(registered: number): number {
  const planned = planLadderFor(ladderForm({ gameFormat: 'individual-1v1' }), registered);
  if (!planned.ok) throw new Error(planned.message);
  return planned.plan.inLadder.value;
}
