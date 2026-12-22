import { describe, expect, it } from 'vitest';
import { deriveRoomSize } from '../formats';
import type { GameFormatKey, RoomSize, TournamentState } from '../types';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { lastResortNote, lastResortRoomsOf } from '../waterfall-room-sizes';
import { expectPlaysToTheFinal, indexOf, playToBracketEntry } from './dependency-play-fixtures';
import { buildQualWaterfall } from './qual-waterfall';
import { requireGameFormat } from './test-fixtures';

const roomSizeOf = (key: GameFormatKey): RoomSize => deriveRoomSize(requireGameFormat(key));

const FFA = roomSizeOf('ffa-individual');
/** What a tournament stored before the last resorts were kept with it holds. */
const FFA_STORED_BEFORE: RoomSize = { min: 6, max: 8, ideal: 8 };

const graphText = (rounds: string[], routes: string[]) =>
  `ROUNDS:\n${rounds.join('\n')}\n\nROUTES:\n${routes.join('\n')}`;

function parsed(text: string) {
  const result = parseWaterfallGraph(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

/** One entry round of `size`, sending its top 6 to the Final. */
const oneRoomOf = (size: number) => graphText([`Upper = ${size}`, 'Final = 6 FINAL'], ['Upper: 1-6->Final']);

function check(text: string, roomSize: RoomSize) {
  return validateAndOrderWaterfallGraph(parsed(text), { roomSize });
}

function refusal(text: string, roomSize: RoomSize): string {
  const result = check(text, roomSize);
  if (result.ok) throw new Error('the graph was accepted');
  return result.error;
}

describe('rule 1: the room sizes a graph may declare', () => {
  it.each([6, 7, 8, 9, 10])('FFA accepts a room of %i', (size) => {
    expect(check(oneRoomOf(size), FFA).ok).toBe(true);
  });

  it.each([4, 5])('FFA accepts a room of %i', (size) => {
    const text = graphText([`Upper = ${size}`, 'Final = 6 FINAL'], [`Upper: 1-${size}->Final`]);
    // The Final is declared at what reaches it, which here is the whole room.
    expect(check(text.replace('Final = 6', `Final = ${size}`), FFA).ok).toBe(true);
  });

  it.each([3, 11])('FFA refuses a room of %i, and names the sizes it takes', (size) => {
    expect(refusal(oneRoomOf(size), FFA)).toBe(
      `Round "Upper" declares a room of size ${size}; this format's rooms hold 6 to 8 players, or 4, 5, 9 or 10 as a last resort.`,
    );
  });

  it('names the first size it refuses among the rooms of a round', () => {
    const text = graphText(['Upper = 9+11', 'Final = 6 FINAL'], ['Upper.A: 1-6->Final']);
    expect(refusal(text, FFA)).toContain('Round "Upper" declares a room of size 11;');
  });

  it('keeps the earlier refusal for a format without last resorts', () => {
    expect(refusal(oneRoomOf(2), roomSizeOf('team-2v2v2v2'))).toBe(
      'Round "Upper" declares a room of size 2, outside this format\'s allowed room size (3-4).',
    );
  });

  it('keeps refusing 9 for a tournament stored without the last resorts', () => {
    expect(refusal(oneRoomOf(9), FFA_STORED_BEFORE)).toBe(
      'Round "Upper" declares a room of size 9, outside this format\'s allowed room size (6-8).',
    );
  });

  it('still refuses a rank past the last place of a room of 5', () => {
    const text = graphText(['Upper = 5', 'Final = 6 FINAL'], ['Upper: 1-6->Final']);
    expect(refusal(text, FFA)).toBe('Upper: rank 6 is out of range — this room has only 5 places.');
  });
});

describe('the note on rooms of a last-resort size', () => {
  const graph = parsed(
    graphText(['Semi B = 9', 'Upper = 2x8', 'Lower = 5+5+4+7', 'Final = 8 FINAL'], ['Semi B: 1-8->Final']),
  );

  it('lists each round that has one, with its sizes once each in the order declared', () => {
    expect(lastResortRoomsOf(graph, FFA)).toEqual([
      { label: 'Semi B', sizes: [9] },
      { label: 'Lower', sizes: [5, 4] },
    ]);
    expect(lastResortNote(graph, FFA)).toBe(
      'Rooms of 9 in Semi B, 5 and 4 in Lower: rooms outside 6 to 8 are a last resort.',
    );
  });

  it('is empty for a graph of normal rooms, and ignores a size that is refused', () => {
    const normal = parsed(graphText(['Upper = 8+7+6', 'Odd = 11', 'Final = 8 FINAL'], ['Odd: 1-8->Final']));
    expect(lastResortRoomsOf(normal, FFA)).toEqual([]);
    expect(lastResortNote(normal, FFA)).toBeNull();
  });

  it('has nothing to say for a room size without last resorts', () => {
    expect(lastResortNote(graph, FFA_STORED_BEFORE)).toBeNull();
  });
});

/** 28 of 31 enter: rooms of 10 and 9 above, 5 and 4 below, a Semi of 9 and a Final of 8. */
const rounds = (upper: string) => [upper, 'Low = 5+4', 'Semi = 9', 'Final = 8 FINAL'];
const ROUTES = [
  'Qual: 1-19->R1, 20-28->Low',
  'R1.A: 1-2->Final, 3-6->Semi',
  'R1.B: 1-2->Final, 3-5->Semi',
  'Low.A: 1->Semi',
  'Low.B: 1->Semi',
  'Semi: 1-4->Final',
];
const LARGE_AND_SMALL = graphText(rounds('R1 = 10+9'), ROUTES);

const roundOf = (state: TournamentState, label: string) => state.rounds[indexOf(state, label)];

describe('a hand-made bracket with rooms of 10, 9, 5 and 4 (31 players)', () => {
  const state = buildQualWaterfall(31, LARGE_AND_SMALL, {}, { columns: true });

  it('is generated with the rooms as declared, and keeps the last resorts with the tournament', () => {
    expect(roundOf(state, 'R1').rooms).toEqual([10, 9]);
    expect(roundOf(state, 'Low').rooms).toEqual([5, 4]);
    expect(roundOf(state, 'Semi').rooms).toEqual([9]);
    expect(state.gamemodeConfig.roomSize?.lastResort).toEqual([5, 9, 4, 10]);
  });

  it('draws every room at its size', () => {
    const entered = playToBracketEntry(state);
    const index = indexOf(entered, 'R1');
    const seated = [1, 2].map(
      (room) => entered.assignments[index].filter((entry) => entry.room === room).length,
    );
    expect(seated).toEqual([10, 9]);
  });

  it('plays to the Final in every order, every unit ranked once', () => {
    expectPlaysToTheFinal(state);
  });

  it('gives a Best of 3 the games of its largest room: 11 for 10 players, 10 for 9', () => {
    const bestOf = buildQualWaterfall(
      31,
      LARGE_AND_SMALL.replace('R1 = 10+9', 'R1 = 10+9 BO3').replace('Semi = 9', 'Semi = 9 BO3'),
      {},
      { columns: true },
    );
    expect(roundOf(bestOf, 'R1')).toMatchObject({ bestOf: 3, numGames: 11 });
    expect(roundOf(bestOf, 'Semi')).toMatchObject({ bestOf: 3, numGames: 10 });
  });
});

describe('the best of a place in rooms of different last-resort sizes', () => {
  /** Rooms of 10, 9 and 5: the top 4 of each go on, and the best 6th of the two rooms that have one. */
  const text = (best: string) =>
    graphText(
      ['R1 = 10+9+5', 'R2 = 2x7', 'Final = 8 FINAL'],
      ['R1.A: 1-4->R2', 'R1.B: 1-4->R2', 'R1.C: 1-5->R2', best, 'R2.A: 1-4->Final', 'R2.B: 1-4->Final'],
    );

  it('accepts it where two rooms have the place, the third having none', () => {
    expect(check(text('R1.BEST: 1 OF 6->R2'), FFA).ok).toBe(true);
  });

  it('refuses it where one room alone has the place', () => {
    expect(check(text('R1.BEST: 1 OF 10->R2'), FFA).ok).toBe(false);
  });
});

describe('the live "Edit graph"', () => {
  const NORMAL = graphText(
    ['R1 = 2x8', 'Semi = 8', 'Final = 8 FINAL'],
    ['Qual: 1-16->R1', 'R1.A: 1-4->Semi', 'R1.B: 1-4->Semi', 'Semi: 1-8->Final'],
  );
  /** The same bracket with a Semi of 9. */
  const NINE = NORMAL.replace('Semi = 8', 'Semi = 9').replace('R1.A: 1-4->Semi', 'R1.A: 1-5->Semi');

  it('accepts a room of 9 on a tournament that stores the last resorts', () => {
    const state = buildQualWaterfall(31, NORMAL, {}, { columns: true });
    const edited = applyWaterfallGraphEdit(state, NINE);
    if (!edited.ok) throw new Error(edited.error);
    expect(roundOf(edited.state, 'Semi').rooms).toEqual([9]);
  });

  it('refuses it on a tournament stored without them', () => {
    const built = buildQualWaterfall(31, NORMAL, {}, { columns: true });
    const stored = {
      ...built,
      gamemodeConfig: { ...built.gamemodeConfig, roomSize: FFA_STORED_BEFORE },
    };
    expect(applyWaterfallGraphEdit(stored, NINE)).toMatchObject({
      ok: false,
      error: 'Round "Semi" declares a room of size 9, outside this format\'s allowed room size (6-8).',
    });
  });
});
