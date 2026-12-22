import { describe, expect, it } from 'vitest';
import type { RoomSize } from '../types';
import { parseWaterfallGraph, QUAL_LABEL } from '../waterfall-graph-text';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';

/**
 * A refused Custom bracket graph lists every mistake the checks can still tell apart (`problems`), each under the round
 * it is about. Some mistakes stop the list, because what follows them would be a guess.
 */

const ROOM_SIZE: RoomSize = { min: 2, max: 8, ideal: 4 };

type Options = Omit<Parameters<typeof validateAndOrderWaterfallGraph>[1], 'roomSize'> & {
  roomSize?: RoomSize;
};

/** The problems of a refused graph as `[round, message]` pairs, in order; empty for an accepted graph. */
function problemsOf(rounds: string[], routes: string[], options: Options = {}) {
  const parsed = parseWaterfallGraph(`ROUNDS:\n${rounds.join('\n')}\n\nROUTES:\n${routes.join('\n')}\n`, {
    allowIncomplete: true,
  });
  if (!parsed.ok) throw new Error(parsed.error);
  const result = validateAndOrderWaterfallGraph(parsed.value, { roomSize: ROOM_SIZE, ...options });
  if (result.ok) return [];
  expect(result.problems[0].message).toBe(result.error);
  return result.problems.map(({ round, message }) => [round, message]);
}

const says = (round: string | undefined, text: string) => [round, expect.stringContaining(text)];

/** Eight units in two rooms of four, the top two of each into the Final. */
const R1_ROUTES = ['R1.A: 1-2->Final', 'R1.B: 1-2->Final'];
const BEST_ROUNDS = ['R4 = 3x8', 'R5 = 2x8', 'Final = 8 FINAL'];
const BEST_ROUTES = [
  'R4.A: 1-5->R5',
  'R4.B: 1-5->R5',
  'R4.C: 1-5->R5',
  'R5.A: 1-4->Final',
  'R5.B: 1-4->Final',
];

describe('a half-edited graph', () => {
  it('lists its four mistakes, one line each, under their rounds', () => {
    const problems = problemsOf(
      ['R1 = 2x8', 'Lower = 2x6', 'Semi A = 8', 'Semi B = 8', 'Final = 8 FINAL'],
      [
        'Qual: 1-16->R1, 17-24->Lower',
        'R1.A: 1-4->Semi A',
        'R1.B: 1-4->Semi A',
        'Lower.A: 1-2->Final',
        'Lower.B: 1-2->Final',
        'Semi A: 1-3->Final',
      ],
      {
        roomSize: { min: 6, max: 8, ideal: 8, lastResort: [5, 9, 4, 10] },
        standingsSource: true,
        entrantCount: 37,
      },
    );

    expect(problems).toEqual([
      says('Semi B', 'has nothing routing into it'),
      says('Semi B', 'sends nobody on'),
      says('Lower', 'declares 12 places but its routing bands send it only 8'),
      says('Final', 'declares 8 places but its routing bands send it only 7'),
    ]);
  });
});

describe('the checks that report every round, and go on', () => {
  it('lists the first refused room size of every round', () => {
    const problems = problemsOf(
      ['R1 = 2x9', 'R2 = 9', 'Final = 4 FINAL'],
      ['R1.A: 1-5->R2', 'R1.B: 1-4->R2', 'R2: 1-4->Final'],
      { entrantCount: 18 },
    );
    expect(problems).toEqual([says('R1', 'a room of size 9'), says('R2', 'a room of size 9')]);
  });

  it('lists every round nothing feeds, and does not count their places too', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'R3 = 4', 'R4 = 4', 'Final = 8 FINAL'],
      ['Qual: 1-8->R1', ...R1_ROUTES, 'R3: 1-2->Final', 'R4: 1-2->Final'],
      { standingsSource: true },
    );
    expect(problems).toEqual([
      says('R3', 'has nothing routing into it'),
      says('R4', 'has nothing routing into it'),
    ]);
  });

  it('lists every round that routes on as RANKING or sends nobody on', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'R2 = 2', 'R3 = 2', 'R4 = 2 RANKING', 'Final = 4 FINAL'],
      ['R1.A: 1->Final, 2->R4, 3-4->R2', 'R1.B: 1->Final, 2->R4, 3-4->R3', 'R4: 1-2->Final'],
    );
    expect(problems).toEqual([
      says('R2', 'sends nobody on'),
      says('R3', 'sends nobody on'),
      says('R4', 'is marked RANKING but routes ranks on'),
    ]);
  });

  it('lists every round whose places differ from what it receives', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'R2 = 6', 'Final = 8 FINAL'],
      ['R1.A: 1-2->R2', 'R1.B: 1-2->R2', 'R2: 1-4->Final'],
    );
    expect(problems).toEqual([says('R2', 'declares 6 places'), says('Final', 'declares 8 places')]);
  });
});

describe('the other mistakes that do not stop the list', () => {
  it('names a missing Final once, without the rounds that send nobody on', () => {
    const problems = problemsOf(['R1 = 2x4', 'R2 = 6'], ['R1.A: 1-2->R2', 'R1.B: 1-2->R2']);
    expect(problems).toEqual([says(undefined, 'No round is marked FINAL'), says('R2', 'declares 6 places')]);
  });

  it('goes on after two Finals', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'F1 = 2 FINAL', 'F2 = 4 FINAL'],
      ['R1.A: 1->F1, 2->F2', 'R1.B: 1->F1, 2->F2'],
    );
    expect(problems).toEqual([
      says(undefined, 'More than one round is marked FINAL'),
      says('F2', 'declares 4 places'),
    ]);
  });

  it('goes on after several starting rounds, which are not reported for their places', () => {
    const problems = problemsOf(
      ['R1 = 4', 'R2 = 4', 'Final = 8 FINAL'],
      ['R1: 1-4->Final', 'R2: 1-2->Final'],
    );
    expect(problems).toEqual([
      says(undefined, 'More than one round has no incoming routes (R1, R2)'),
      says('Final', 'declares 8 places but its routing bands send it only 6'),
    ]);
  });

  it('goes on after a cycle, leaving the columns out', () => {
    const problems = problemsOf(
      ['R1 = 4', 'R2 = 4', 'R3 = 4', 'Final = 8 FINAL COLUMN 1'],
      ['R1: 1-4->R2', 'R2: 1-2->R3, 3-4->Final', 'R3: 1-4->R2'],
    );
    expect(problems).toEqual([
      says(undefined, 'has a cycle involving'),
      says('R2', 'declares 4 places'),
      says('R3', 'declares 4 places'),
      says('Final', 'declares 8 places'),
    ]);
  });

  it('goes on after a WINS mistake', () => {
    const problems = problemsOf(['R1 = 2x4', 'Final = 4 FINAL WINS'], R1_ROUTES);
    expect(problems).toEqual([says('Final', 'plays WINS, which needs one room of two')]);
    expect(problemsOf(['R1 = 2x4', 'Final = 8 FINAL WINS'], R1_ROUTES)).toEqual([
      says('Final', 'plays WINS'),
      says('Final', 'declares 8 places'),
    ]);
  });

  it('does not list a WINS round that nothing feeds a second time for its two units', () => {
    const withQual = { standingsSource: true };
    expect(problemsOf(['R1 = 2x4', 'Final = 2 FINAL WINS'], ['Qual: 1-8->R1'], withQual)).toEqual([
      says('Final', 'has nothing routing into it'),
      says('R1', 'sends nobody on'),
    ]);
    const severalStarts = problemsOf(
      ['R1 = 4', 'R2 = 2 WINS', 'Final = 8 FINAL'],
      ['R1: 1-4->Final', 'R2: 1-2->Final'],
    );
    expect(severalStarts).toEqual([
      says(undefined, 'More than one round has no incoming routes (R1, R2)'),
      says('Final', 'declares 8 places'),
    ]);
  });

  it('still lists a WINS mistake of another round beside an unfed one', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'Semi = 2 WINS', 'Final = 2 FINAL WINS'],
      ['Qual: 1-8->R1', 'R1.A: 1->Final'],
      { standingsSource: true },
    );
    expect(problems).toEqual([
      says('Semi', 'has nothing routing into it'),
      says('Final', 'plays WINS, so its two units must each come by a band (it has 1)'),
      says('Semi', 'sends nobody on'),
      says('Final', 'declares 2 places'),
    ]);
  });

  it('lists the head count under the starting round, then the columns', () => {
    const problems = problemsOf(['R1 = 2x4', 'Final = 4 FINAL COLUMN 1'], R1_ROUTES, { entrantCount: 10 });
    expect(problems).toEqual([
      says('R1', '10 come into this bracket phase'),
      says('Final', "can't be in column 1"),
    ]);
  });

  it('lists the head count of a Qual source under the Qual line', () => {
    const problems = problemsOf(['R1 = 2x4', 'Final = 4 FINAL'], ['Qual: 1-8->R1', ...R1_ROUTES], {
      standingsSource: true,
      entrantCount: 7,
    });
    expect(problems).toEqual([says(QUAL_LABEL, 'only 7 players are registered')]);
  });
});

describe('the round a refusal is about', () => {
  /** Two semi-finals of one column whose winners meet in a Final that plays WINS. */
  const SEMIS = ['R1 = 2x2', 'Semi A = 2', 'Semi B = 2', 'Final = 2 FINAL WINS'];
  const SEMI_ROUTES = ['R1.A: 1->Semi A, 2->Semi B', 'R1.B: 1->Semi A, 2->Semi B', 'Semi B: 1->Final'];

  it('names the round given a WINS value out of range', () => {
    const problems = problemsOf(SEMIS, [...SEMI_ROUTES, 'Semi A: 1->Final WINS 10']);
    expect(problems).toEqual([says('Final', 'WINS 10 is out of range')]);
  });

  it('names the WINS round a BEST line sends into', () => {
    const problems = problemsOf(
      ['R1 = 2x2', 'Semi A = 2', 'Final = 2 FINAL WINS'],
      [
        'R1.A: 1->Semi A, 2->eliminated',
        'R1.B: 1->Semi A, 2->eliminated',
        'R1.BEST: 1 OF 2->Final',
        'Semi A: 1->Final',
      ],
    );
    expect(problems).toEqual([says('Final', 'A BEST line sends units into "Final"')]);
  });

  it('names the WINS round that is not fed by two bands', () => {
    const problems = problemsOf(['R1 = 2 WINS', 'Final = 2 FINAL'], ['R1: 1->Final']);
    expect(problems).toEqual([says('R1', 'it has 0'), says('Final', 'declares 2 places')]);
  });

  it('names the round whose two finalists qualify in the same column', () => {
    const problems = problemsOf(SEMIS, [...SEMI_ROUTES, 'Semi A: 1->Final']);
    expect(problems).toEqual([says('Final', 'both finalists qualify in the same column')]);
  });

  it('names the round given another column than the one it has started in', () => {
    const problems = problemsOf(['R1 = 2x4 COLUMN 2', 'Final = 4 FINAL'], R1_ROUTES, {
      fixedPrefix: ['R1'],
      fixedColumns: [1],
    });
    expect(problems).toEqual([says('R1', 'has already started in column 1')]);
  });
});

describe('the mistakes that stop the list', () => {
  /** A Final that declares more than it gets: a mistake the later checks would report. */
  const SHORT_FINAL = ['R1 = 2x4', 'Final = 8 FINAL'];

  it('stops at a Qual line the tournament does not want', () => {
    const problems = problemsOf(['R1 = 2x9', 'Final = 8 FINAL'], ['Qual: 1-8->R1', ...R1_ROUTES]);
    expect(problems).toEqual([says(QUAL_LABEL, 'no qualification table')]);
  });

  it('stops at routes of an undeclared round, after the room sizes', () => {
    const problems = problemsOf(['R1 = 2x9', 'Final = 8 FINAL'], [...R1_ROUTES, 'Nope: 1->Final']);
    expect(problems).toEqual([says('R1', 'a room of size 9'), says(undefined, 'round "Nope"')]);
  });

  it('stops at the first routes that cannot be read', () => {
    const problems = problemsOf(SHORT_FINAL, ['R1.A: 1-9->Final', 'R1.B: 1-9->Final']);
    expect(problems).toEqual([says('R1', 'R1.A: rank 5 is out of range')]);
  });

  it('lists every refused BEST line, then stops', () => {
    const problems = problemsOf(
      [...BEST_ROUNDS.slice(0, 2), 'Final = 6 FINAL'],
      [...BEST_ROUTES, 'Qual.BEST: 1 OF 6->R5', 'R4.BEST: 1 OF 9->R5', 'Nope.BEST: 1 OF 6->R5'],
    );
    expect(problems).toEqual([
      says(QUAL_LABEL, '"Qual" can\'t have a BEST line'),
      says('R4', 'names place 9'),
      says(undefined, 'BEST line references round "Nope"'),
    ]);
  });

  it('names two BEST lines of one round once', () => {
    const problems = problemsOf(BEST_ROUNDS, [...BEST_ROUTES, 'R4.BEST: 1 OF 6->R5', 'R4.BEST: 1 OF 7->R5']);
    expect(problems).toEqual([says('R4', 'has more than one BEST line')]);
  });

  it('stops at a Qual line that cannot be read', () => {
    const problems = problemsOf(SHORT_FINAL, ['Qual: 1-8->Nope', ...R1_ROUTES], { standingsSource: true });
    expect(problems).toEqual([says(QUAL_LABEL, 'Qual routes to "Nope"')]);
  });

  it('stops when every round has something routing into it and there is no Qual line', () => {
    const problems = problemsOf(
      ['R1 = 4', 'R2 = 4', 'Final = 8 FINAL'],
      ['R1: 1-2->R2', 'R2: 1-2->R1, 3-4->Final'],
    );
    expect(problems).toEqual([says(undefined, 'no round has zero incoming routes')]);
  });

  it("stops at a live edit's played rounds", () => {
    const problems = problemsOf(SHORT_FINAL, R1_ROUTES, { fixedPrefix: ['Gone'] });
    expect(problems).toEqual([says(undefined, 'already been played')]);
  });

  it('names the first column mistake only', () => {
    const problems = problemsOf(
      ['R1 = 2x4', 'R2 = 4 COLUMN 1', 'Final = 4 FINAL COLUMN 1'],
      ['R1.A: 1-2->R2', 'R1.B: 1-2->R2', 'R2: 1-4->Final'],
    );
    expect(problems).toEqual([says('R2', "can't be in column 1")]);
  });
});
