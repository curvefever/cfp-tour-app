import { describe, expect, it } from 'vitest';
import { computeRankings } from '../rankings';
import { roundsInPlay } from '../round-columns';
import type { RoomSize, TournamentState } from '../types';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { shortRoundsOf } from '../waterfall-bracket';
import { applyWaterfallGraphEdit } from '../waterfall-live-edit';
import { canGoBack, goBack } from '../go-back';
import { isRoundScored } from '../waterfall-steps';
import {
  STRATEGIES,
  atEntry,
  drawsOf,
  indexOf,
  onlyFinalInPlay,
  playColumns,
  playDependency,
  pressed,
  scoreRound,
} from './dependency-play-fixtures';
import { buildQualWaterfall, withDependencyPlay } from './qual-waterfall';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';

/**
 * A round fed only by the Qual (or Groups) line may declare more seats than the line routes, by fewer seats than it has
 * rooms. It is drawn at the sizes that really arrive, from generation on, and the rounds after it follow.
 */

const FFA: RoomSize = { min: 6, ideal: 8, max: 8 };

/** The 8-unit upper and lower graph with the lower half's Qual band cut short: 17-31 instead of 17-32. */
const SHORT_GRAPH = UPPER_LOWER_GRAPH.replace('17-32->R4L', '17-31->R4L');
const COUNT = 31;

const entry = atEntry(COUNT, SHORT_GRAPH);
const sizeOf = (state: TournamentState, label: string) => state.rounds[indexOf(state, label)].rooms;
const declaredOf = (state: TournamentState, label: string) =>
  state.rounds[indexOf(state, label)].declaredRooms;

/** The rounds in play that a press needs scored: everything but the Final, not scored yet. */
const roundsToScore = (state: TournamentState): number[] =>
  roundsInPlay(state).filter((index) => !state.rounds[index].isFinal && !isRoundScored(state, index));

function validated(text: string, entrantCount: number) {
  const parsed = parseWaterfallGraph(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return validateAndOrderWaterfallGraph(parsed.value, { roomSize: FFA, entrantCount, standingsSource: true });
}

describe('a short entry round at generation', () => {
  it('draws the entry round at the sizes that arrive, keeping the declared ones', () => {
    expect(sizeOf(entry, 'R4U')).toEqual([8, 8]);
    expect(declaredOf(entry, 'R4U')).toBeUndefined();
    expect(sizeOf(entry, 'R4L')).toEqual([8, 7]);
    expect(declaredOf(entry, 'R4L')).toEqual([8, 8]);
    expect(entry.rounds[indexOf(entry, 'R4L')].players).toBe(15);
    expect(entry.rounds[indexOf(entry, 'R4L')].advTotal).toBe(15);
  });

  it('is generated with the line as the highest routed rank', () => {
    expect(entry.cfg.qualAdv).toBe(31);
  });

  it('sizes each later round by what really reaches it', () => {
    // R4L's second room has 7 places: a band over rank 8 of it is not there, so R5R receives 4 + 3.
    expect(sizeOf(entry, 'R5L')).toEqual([8, 8]);
    expect(sizeOf(entry, 'R5R')).toEqual([7]);
    expect(declaredOf(entry, 'R5R')).toEqual([8]);
    expect(sizeOf(entry, 'R6L')).toEqual([8]);
    expect(sizeOf(entry, 'R6R')).toEqual([8]);
    expect(sizeOf(entry, 'SemiA')).toEqual([8]);
    expect(sizeOf(entry, 'SemiB')).toEqual([8]);
    expect(sizeOf(entry, 'Final')).toEqual([8]);
  });

  it('draws the rooms of the short round with the units that arrive', () => {
    const lineup = entry.assignments[indexOf(entry, 'R4L')];
    expect(lineup.filter((unit) => unit.room === 1)).toHaveLength(8);
    expect(lineup.filter((unit) => unit.room === 2)).toHaveLength(7);
  });

  it('leaves a graph with no short round exactly as it was', () => {
    const exact = atEntry(32, UPPER_LOWER_GRAPH);
    expect(exact.rounds.every((round) => round.declaredRooms === undefined)).toBe(true);
    expect(
      exact.rounds.every((round) => round.rooms.reduce((sum, size) => sum + size, 0) === round.players),
    ).toBe(true);
    expect(sizeOf(exact, 'R4L')).toEqual([8, 8]);
    expect(sizeOf(exact, 'R5R')).toEqual([8]);
  });
});

describe('what the validation allows', () => {
  const lineOnly = (qual: string) => `
ROUNDS:
A = 2x8
B = 2x8
Final = 8 FINAL

ROUTES:
Qual: ${qual}
A.A: 1-2->Final
A.B: 1-2->Final
B.A: 1-2->Final
B.B: 1-2->Final
`;

  it('accepts the exact graph', () => {
    expect(validated(lineOnly('1-16->A, 17-32->B'), 32).ok).toBe(true);
  });

  it('accepts a round fed only by the line that is one seat short', () => {
    expect(validated(lineOnly('1-16->A, 17-31->B'), 31).ok).toBe(true);
    expect(validated(lineOnly('1-15->A, 16-31->B'), 31).ok).toBe(true);
  });

  it('refuses a round short by as many seats as it has rooms, with the existing message', () => {
    const result = validated(lineOnly('1-16->A, 17-30->B'), 30);
    expect(result.ok ? '' : result.error).toContain(
      'Round "B" declares 16 places but its routing bands send it only 14',
    );
  });

  it('refuses a short round that would leave a room under the format minimum', () => {
    const small = `
ROUNDS:
A = 2x8
B = 2x6
Final = 8 FINAL

ROUTES:
Qual: 1-16->A, 17-27->B
A.A: 1-2->Final
A.B: 1-2->Final
B.A: 1-2->Final
B.B: 1-2->Final
`;
    const result = validated(small, 27);
    expect(result.ok ? '' : result.error).toContain(
      'Round "B" declares 12 places but its routing bands send it only 11',
    );
    expect(validated(small.replace('17-27->B', '17-28->B'), 28).ok).toBe(true);
  });

  it('refuses a short round that another round also feeds', () => {
    const fedByRound = `
ROUNDS:
A = 2x8
B = 2x8
Final = 8 FINAL

ROUTES:
Qual: 1-16->A, 17-23->B
A.A: 1-2->Final, 3-6->B
A.B: 1-2->Final, 3-6->B
B.A: 1-2->Final
B.B: 1-2->Final
`;
    const result = validated(fedByRound, 23);
    expect(result.ok ? '' : result.error).toContain(
      'Round "B" declares 16 places but its routing bands send it only 15',
    );
    expect(validated(fedByRound.replace('17-23->B', '17-24->B'), 24).ok).toBe(true);
  });

  it('keeps refusing a round that is routed more than it declares', () => {
    const result = validated(lineOnly('1-16->A, 17-33->B'), 33);
    expect(result.ok ? '' : result.error).toContain(
      'Round "B" declares 16 places but its routing bands send it only 17',
    );
  });
});

describe('played to the Final', () => {
  const reference = drawsOf(playColumns(entry));

  function rankedOnce(state: TournamentState): void {
    const rankings = computeRankings(state);
    const names = [
      ...(rankings?.stillActive ?? []),
      ...(rankings?.finalists ?? []),
      ...(rankings?.eliminatedList ?? []),
      ...(rankings?.dnfList ?? []),
    ].map((unit) => unit.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toHaveLength(COUNT);
  }

  it('lists every unit once in Rankings in column play, and the Final has 8', () => {
    const played = playColumns(entry, (state) => {
      rankedOnce(state);
      return state;
    });
    rankedOnce(played);
    expect(played.assignments[indexOf(played, 'Final')]).toHaveLength(8);
    expect(played.assignments[indexOf(played, 'R5R')]).toHaveLength(7);
  });

  it.each(Object.entries(STRATEGIES))(
    "%s gives column play's draws and lists every unit once after every press",
    (_name, strategy) => {
      const played = playDependency(entry, strategy, (state) => {
        rankedOnce(state);
        return state;
      });
      expect(drawsOf(played)).toEqual(reference);
    },
  );
});

describe('Previous and the graph save at every press', () => {
  it('Previous returns the state as it was before the press, with the short rounds', () => {
    let state = withDependencyPlay(entry);
    expect(canGoBack(state)).toBe(true);
    let presses = 0;
    for (let guard = 0; guard < 60 && !onlyFinalInPlay(state); guard += 1) {
      for (const index of roundsToScore(state)) state = scoreRound(state, index);
      const before = state;
      state = pressed(before);
      const back = goBack(state);
      expect(back.rounds).toEqual(before.rounds);
      expect(back.assignments).toEqual(before.assignments);
      presses += 1;
    }
    expect(presses).toBeGreaterThan(2);
  });

  it('a save of the unchanged text succeeds at every press and changes no round', () => {
    let state = withDependencyPlay(entry);
    const text = state.settings?.waterfallGraph ?? '';
    expect(text).toContain('17-31->R4L');
    let saves = 0;
    for (let guard = 0; guard < 60 && !onlyFinalInPlay(state); guard += 1) {
      for (const index of roundsToScore(state)) state = scoreRound(state, index);
      state = pressed(state);
      const saved = applyWaterfallGraphEdit(state, text);
      expect(saved.ok ? '' : saved.error).toBe('');
      if (saved.ok) {
        expect(saved.state.rounds.map((round) => round.rooms)).toEqual(
          state.rounds.map((round) => round.rooms),
        );
      }
      saves += 1;
    }
    expect(saves).toBeGreaterThan(2);
  });
});

/** The organiser's FFA rooms with the last resorts: a match of 4 can be declared. */
const LAST_RESORTS: RoomSize = { ...FFA, lastResort: [5, 9, 4, 10] };
const ROOMS = 'ABCDEFG';

/** The Semi of R1's top fours, by the number of R1 rooms, and how many of each of its rooms go on to the Final. */
const SEMIS: Record<number, { size: string; on: number[] }> = {
  4: { size: '2x8', on: [4, 4] },
  5: { size: '7+7+6', on: [3, 3, 2] },
  6: { size: '3x8', on: [3, 3, 2] },
  7: { size: '4x7', on: [2, 2, 2, 2] },
};

/**
 * R1 in rooms of 8 for everyone registered, its top fours to a Semi and the 8th of four of its rooms to a match X:
 * the last four rooms, or the first four. The last rooms are the ones drawn a seat short, so X may get nobody.
 */
function lastPlacesGraph(registered: number, from: 'last' | 'first' = 'last', match = ['X = 4 RANKING']) {
  const rooms = Math.ceil(registered / 8);
  const toMatch = (room: number) => (from === 'last' ? room >= rooms - 4 : room < 4);
  const { size, on } = SEMIS[rooms];
  return [
    'ROUNDS:',
    `R1 = ${rooms}x8`,
    ...match,
    `Semi = ${size}`,
    'Final = 8 FINAL',
    '',
    'ROUTES:',
    `Qual: 1-${registered}->R1`,
    ...Array.from(
      { length: rooms },
      (_, room) => `R1.${ROOMS[room]}: 1-4->Semi${toMatch(room) ? ', 8->X' : ''}`,
    ),
    ...on.map((count, room) => `Semi.${ROOMS[room]}: 1-${count}->Final`),
    '',
  ].join('\n');
}

function checkedWith(text: string, entrantCount: number, roomSize: RoomSize) {
  const parsed = parseWaterfallGraph(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return validateAndOrderWaterfallGraph(parsed.value, { roomSize, entrantCount, standingsSource: true });
}

const nobodyReaches = (label: string) =>
  `Nobody would reach round "${label}" — the rooms that feed it are drawn too small to have the places it takes. Route other places into it, or declare smaller rooms.`;

describe('a round nobody reaches', () => {
  it.each([
    { registered: 31, entry: [8, 8, 8, 7], match: 3 },
    { registered: 37, entry: [8, 8, 7, 7, 7], match: 1 },
    { registered: 53, entry: [8, 8, 8, 8, 7, 7, 7], match: 1 },
  ])(
    'accepts $registered registered, and lists the rounds drawn short',
    ({ registered, entry: rooms, match }) => {
      const result = checkedWith(lastPlacesGraph(registered), registered, LAST_RESORTS);
      if (!result.ok) throw new Error(result.error);
      expect(shortRoundsOf(result.value)).toEqual([
        { label: 'R1', declared: rooms.map(() => 8), rooms },
        { label: 'X', declared: [4], rooms: [match] },
      ]);
    },
  );

  it.each([36, 43])('refuses %i registered, where no room that feeds X has an 8th place', (registered) => {
    const result = checkedWith(lastPlacesGraph(registered), registered, LAST_RESORTS);
    expect(result).toEqual({
      ok: false,
      error: nobodyReaches('X'),
      problems: [{ message: nobodyReaches('X'), round: 'X' }],
    });
  });

  it('names the first unreached round only, not the rounds it feeds', () => {
    const chain = lastPlacesGraph(36, 'last', ['X = 4', 'Y = 4 RANKING']).replace(
      'ROUTES:\n',
      'ROUTES:\nX: 1-4->Y\n',
    );
    const result = checkedWith(chain, 36, LAST_RESORTS);
    expect(result.ok ? [] : result.problems).toEqual([{ message: nobodyReaches('X'), round: 'X' }]);
  });

  it('lists no short round for a full graph', () => {
    const result = checkedWith(lastPlacesGraph(40), 40, LAST_RESORTS);
    expect(result.ok && shortRoundsOf(result.value)).toEqual([]);
  });

  const TEAMS: RoomSize = { min: 3, ideal: 4, max: 4 };
  const teamGraph = (registered: number) => `
ROUNDS:
R1 = 4x4
Semi = 2x4
X = 3
Final = 4 FINAL

ROUTES:
Qual: 1-${registered}->R1
R1.A: 1-2->Semi
R1.B: 1-2->Semi, 4->X
R1.C: 1-2->Semi, 4->X
R1.D: 1-2->Semi, 4->X
Semi.A: 1-2->Final
Semi.B: 1->Final
X: 1->Final
`;

  it('refuses it in rooms of teams: 13 teams leave one room of four only', () => {
    const result = checkedWith(teamGraph(13), 13, TEAMS);
    expect(result.ok ? '' : result.error).toBe(nobodyReaches('X'));
    expect(checkedWith(teamGraph(14), 14, TEAMS).ok).toBe(true);
  });

  it('refuses a Final that only one unit would reach', () => {
    const graph = `
ROUNDS:
R1 = 3x8
Final = 2 FINAL

ROUTES:
Qual: 1-22->R1
R1.A: 8->Final
R1.B: 8->Final
`;
    const result = checkedWith(graph, 22, { min: 2, ideal: 8, max: 8 });
    expect(result.ok ? '' : result.error).toBe(
      'Only 1 would reach the Final "Final", which needs at least 2 — the rooms that feed it are drawn too small to have the places it takes. Route other places into it, or declare smaller rooms.',
    );
  });

  it('refuses a live edit that would make one, with the same message', () => {
    const state = buildQualWaterfall(36, lastPlacesGraph(36, 'first'), {}, { columns: true });
    const unchanged = applyWaterfallGraphEdit(state, lastPlacesGraph(36, 'first'));
    expect(unchanged.ok ? '' : unchanged.error).toBe('');
    const edited = applyWaterfallGraphEdit(state, lastPlacesGraph(36));
    expect(edited.ok ? '' : edited.error).toBe(nobodyReaches('X'));
  });
});
