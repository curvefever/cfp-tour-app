import { describe, expect, it } from 'vitest';
import type { RoomSize } from '../types';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { parseWaterfallDraft } from '../waterfall-draft';
import { parseWaterfallGraph } from '../waterfall-graph-text';

/**
 * The Custom bracket editor reads the graph text again (`parseWaterfallDraft`) and repeats eight checks of the
 * validator that generation runs. Each mistake below is written once, and the editor and the validator must say the
 * same thing about it: both build the message in `waterfall-graph-messages.ts`.
 */

const ROOM_SIZE: RoomSize = { min: 2, max: 8, ideal: 4 };

function validatorSays(text: string, standingsKind?: 'qual' | 'groups'): string {
  const parsed = parseWaterfallGraph(text, { allowIncomplete: true });
  if (!parsed.ok) return `PARSE: ${parsed.error}`;
  const result = validateAndOrderWaterfallGraph(parsed.value, {
    roomSize: ROOM_SIZE,
    entrantCount: 8,
    ...(standingsKind === undefined ? {} : { standingsSource: true, standingsKind }),
  });
  return result.ok ? 'no refusal' : result.error;
}

function editorSays(text: string, options: Parameters<typeof parseWaterfallDraft>[1] = {}): string {
  const result = parseWaterfallDraft(text, options);
  return result.ok ? 'no refusal' : result.error;
}

const graph = (rounds: string[], routes: string[]) =>
  `ROUNDS:\n${rounds.join('\n')}\n\nROUTES:\n${routes.join('\n')}\n`;

describe('the editor says what the validator says', () => {
  it.each([
    [
      'a route from an undeclared round',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['Nope: 1->Final']),
      'ROUTES references round "Nope"',
    ],
    [
      'a route out of the Final',
      graph(
        ['R1 = 2x4', 'Final = 4 FINAL'],
        ['R1.A: 1-2->Final', 'R1.B: 1-2->Final', 'Final: 1->eliminated'],
      ),
      'is marked FINAL but has an outgoing ROUTES line — nothing routes out of the Final.',
    ],
    [
      'a missing room letter',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['R1: 1-2->Final']),
      'Round "R1" has 2 rooms — address each one as "R1.A", "R1.B", etc.',
    ],
    [
      'a room out of range',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['R1.C: 1-2->Final']),
      'Round "R1" only has 2 rooms — "R1.C" is out of range.',
    ],
    [
      'a destination that is not declared',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['R1.A: 1-2->Nope', 'R1.B: 1-2->Final']),
      'routes to "Nope", which isn\'t declared in ROUNDS.',
    ],
    [
      'a rank out of range, in a round of several rooms',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['R1.A: 1-5->Final', 'R1.B: 1-2->Final']),
      'R1.A: rank 5 is out of range — this room has only 4 places.',
    ],
    [
      'a rank out of range, in a round of one room',
      graph(['R1 = 4', 'Final = 4 FINAL'], ['R1: 1-5->Final']),
      'R1: rank 5 is out of range — this room has only 4 places.',
    ],
    [
      'a rank routed twice',
      graph(['R1 = 2x4', 'Final = 4 FINAL'], ['R1.A: 1-3->Final, 3-4->Final', 'R1.B: 1-2->Final']),
      'R1.A: rank 3 is routed more than once — bands must not overlap.',
    ],
  ])('%s', (_name, text, fragment) => {
    const validator = validatorSays(text);
    expect(validator).toContain(fragment);
    expect(editorSays(text)).toBe(validator);
  });

  it.each([
    [
      'a Qual line under a group stage',
      graph(['R1 = 8', 'Final = 4 FINAL'], ['Qual: 1-8->R1', 'R1: 1-4->Final']),
      'groups' as const,
      'The Qual line routes a qualification table, but this tournament has a group stage — use a Groups line instead.',
    ],
    [
      'a Groups line under a qualification table',
      graph(['R1 = 8', 'Final = 4 FINAL'], ['Groups: 1-8->R1', 'R1: 1-4->Final']),
      'qual' as const,
      'The Groups line routes a group stage, but this tournament has a qualification table — use a Qual line instead.',
    ],
  ])('%s', (_name, text, kind, message) => {
    expect(validatorSays(text, kind)).toBe(message);
    expect(editorSays(text, { standingsSource: true, standingsKind: kind })).toBe(message);
  });

  it('names a rank below 1 of the Qual line with the words of its kind', () => {
    const text = graph(['R1 = 8', 'Final = 4 FINAL'], ['Qual: 0-8->R1', 'R1: 1-4->Final']);
    const message = 'Qual: rank 0 is out of range — qualification ranks start at 1.';
    expect(validatorSays(text, 'qual')).toBe(message);
    expect(editorSays(text, { standingsSource: true, standingsKind: 'qual' })).toBe(message);
  });
});
