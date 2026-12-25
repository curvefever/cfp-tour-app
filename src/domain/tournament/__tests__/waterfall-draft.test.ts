import { describe, expect, it } from 'vitest';
import { generateTournament } from '../generation';
import { removeRosterUnit } from '../unit-removal';
import { createTournamentRuntime } from '../runtime';
import { createDefaultSetup, createDefaultTournamentState } from '../state-defaults';
import type { RoomSize } from '../types';
import { parseWaterfallGraph } from '../waterfall-graph-text';
import { validateAndOrderWaterfallGraph } from '../waterfall-graph-check';
import { waterfallBracketPhase } from '../waterfall-bracket';
import { pressNextRound, scoreCurrentRound } from './play-through';
import { buildQualWaterfall, playToQualificationExit } from './qual-waterfall';
import {
  addWaterfallRound,
  assignWaterfallSlots,
  blankWaterfallDraft,
  compressWaterfallRanks,
  defaultNameShift,
  finalsMatchOf,
  groupRoomByDestination,
  parseWaterfallDraft,
  removeWaterfallRound,
  renameWaterfallRound,
  renameWaterfallRounds,
  resizeWaterfallRound,
  serializeWaterfallDraft,
  setWaterfallColumn,
  setWaterfallFinal,
  setWaterfallRanking,
  setWaterfallMatch,
  waterfallColumnChoices,
  waterfallColumnGroups,
  waterfallDraftColumns,
  waterfallDraftFromRounds,
  waterfallFlowEdges,
  waterfallQualAdvance,
  waterfallQualCounts,
  waterfallRoundIntake,
  type WaterfallDraft,
} from '../waterfall-draft';
import { fixedIdSource } from './test-fixtures';

function names(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `P${index + 1}`);
}

const FFA_ROOM_SIZE: RoomSize = { min: 6, max: 8, ideal: 8 };

const SPREADSHEET_GRAPH = `
ROUNDS:
5 = 4x8
6B = 8
6C = 8
7A = 8
SemiA = 8
SemiB = 8
Final = 8 FINAL

ROUTES:
5.A: 1-4->SemiA, 5,8->6B, 6,7->6C
5.B: 1-4->SemiA, 6,7->6B, 5,8->6C
5.C: 1,4->6C, 2,3->6B, 5-8->eliminated
5.D: 1,4->6B, 2,3->6C, 5-8->eliminated
SemiA: 1-4->Final, 5-8->SemiB
6B: 1-4->7A, 5-8->eliminated
6C: 1-4->7A, 5-8->eliminated
7A: 1-4->SemiB, 5-8->eliminated
SemiB: 1-4->Final, 5-8->eliminated
`;

const SECOND_CHANCE_GRAPH = `ROUNDS:
R1 = 2x8
SemiB = 8
Final = 8 FINAL

ROUTES:
R1.A: 1-3->Final, 4-7->SemiB, 8->eliminated
R1.B: 1-3->Final, 4-7->SemiB, 8->eliminated
SemiB: 1-2->Final, 3-8->eliminated`;

/** 43 players, 24 advancing (3x8 entry). */
const THREE_ROOM_ENTRY_GRAPH = `ROUNDS:
R1 = 3x8
SemiA = 8
Final = 8 FINAL

ROUTES:
R1.A: 1-4->SemiA, 5-8->eliminated
R1.B: 1-4->SemiA, 5-8->eliminated
R1.C: 1-8->eliminated
SemiA: 1-8->Final`;

function draftOf(text: string): WaterfallDraft {
  const result = parseWaterfallDraft(text);
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function validated(text: string, entrantCount?: number) {
  const parsed = parseWaterfallGraph(text);
  if (!parsed.ok) throw new Error(parsed.error);
  return validateAndOrderWaterfallGraph(parsed.value, { roomSize: FFA_ROOM_SIZE, entrantCount });
}

describe('parseWaterfallDraft / serializeWaterfallDraft round trip', () => {
  it.each([
    ['the spreadsheet example', SPREADSHEET_GRAPH, 32],
    ['the 16-player second-chance example', SECOND_CHANCE_GRAPH, 16],
  ])('writes %s back out as text the real validator reads identically', (_name, text, entrants) => {
    const original = validated(text, entrants);
    const roundTripped = validated(serializeWaterfallDraft(draftOf(text)), entrants);
    expect(original.ok).toBe(true);
    expect(roundTripped).toEqual(original);
  });

  it('reads ->eliminated bands as out slots, and leaves out slots out of the text', () => {
    const draft = draftOf(SECOND_CHANCE_GRAPH);
    expect(draft.routes.R1[1][7]).toBeNull();
    const text = serializeWaterfallDraft(draft);
    expect(text).toContain('R1.A: 1-3->Final, 4-7->SemiB\n');
    expect(text).toContain('R1.B: 1-3->Final, 4-7->SemiB\n');
    expect(text).not.toContain('R1.B: 1-3->Final, 4-7->SemiB, 8');
    expect(draftOf(text)).toEqual(draft);
  });

  it('reads a rank no band covers as out, and a room with no line as all out', () => {
    const draft = draftOf('ROUNDS:\nR1 = 2x4\nFinal = 4 FINAL\nROUTES:\nR1.A: 1-2->Final');
    expect(draft.routes.R1).toEqual([['Final', 'Final', null, null], Array(4).fill(null)]);
    expect(serializeWaterfallDraft(draft)).toContain('R1.A: 1-2->Final');
    expect(serializeWaterfallDraft(draft)).not.toContain('R1.B');
  });

  it('still refuses a rank routed twice, even when one of the bands is ->eliminated', () => {
    const result = parseWaterfallDraft(
      'ROUNDS:\nR1 = 4\nFinal = 4 FINAL\nROUTES:\nR1: 1-4->eliminated, 2->Final',
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain('routed more than once');
  });

  it('treats empty text as an empty draft, and an empty draft as empty text', () => {
    expect(draftOf('')).toEqual({ rounds: [], routes: {}, qualRoutes: null });
    expect(serializeWaterfallDraft({ rounds: [], routes: {}, qualRoutes: null })).toBe('');
  });

  it('reads rounds with no routes yet, which the strict parser rejects', () => {
    const text = 'ROUNDS:\nR1 = 2x8\nFinal = 8 FINAL\n\nROUTES:';
    expect(parseWaterfallGraph(text).ok).toBe(false);
    const draft = draftOf(text);
    expect(draft.rounds.map((round) => round.label)).toEqual(['R1', 'Final']);
    expect(draft.routes.R1).toEqual([Array(8).fill(null), Array(8).fill(null)]);
    expect(serializeWaterfallDraft(draft)).toBe(text);
  });

  it('writes the 27th room of a round as "AA" and reads it back', () => {
    const text = 'ROUNDS:\nR1 = 27x2\nFinal = 2 FINAL\n\nROUTES:\nR1.Z: 1->Final\nR1.AA: 1->Final';
    const draft = draftOf(text);
    expect(draft.routes.R1[26]).toEqual(['Final', null]);
    expect(serializeWaterfallDraft(draft)).toBe(text);
  });

  it('accepts route lines that use a different letter case for a round name', () => {
    const draft = draftOf('ROUNDS:\nR1 = 8\nFinal = 8 FINAL\nROUTES:\nr1: 1-8->final');
    expect(draft.routes.R1[0]).toEqual(Array(8).fill('Final'));
  });

  it.each([
    ['a route to an undeclared round', 'ROUNDS:\nR1 = 8\nROUTES:\nR1: 1-8->Nowhere', "isn't declared"],
    ['a route line for an undeclared round', 'ROUNDS:\nR1 = 8\nROUTES:\nZ: 1-8->R1', "isn't declared"],
    ['an outgoing route from the Final', 'ROUNDS:\nF = 8 FINAL\nROUTES:\nF: 1-8->eliminated', 'FINAL'],
    ['a rank routed twice', 'ROUNDS:\nR1 = 8\nF = 8 FINAL\nROUTES:\nR1: 1-4->F, 4-8->F', 'more than once'],
    ['a rank outside the room', 'ROUNDS:\nR1 = 8\nF = 8 FINAL\nROUTES:\nR1: 1-9->F', 'out of range'],
    [
      'a multi-room round with no room letter',
      'ROUNDS:\nR1 = 2x8\nF = 8 FINAL\nROUTES:\nR1: 1-8->F',
      'address each one',
    ],
    [
      'a room letter past the last room',
      'ROUNDS:\nR1 = 2x8\nF = 8 FINAL\nROUTES:\nR1.C: 1-8->F',
      'only has 2',
    ],
    [
      'a two-letter room past the last room',
      'ROUNDS:\nR1 = 2x8\nF = 8 FINAL\nROUTES:\nR1.AA: 1-8->F',
      'only has 2',
    ],
  ])('reports %s', (_name, text, message) => {
    const result = parseWaterfallDraft(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });
});

describe('waterfall-bracket parse options', () => {
  it('skips the entrant-count rule only when no count is given', () => {
    expect(validated(SECOND_CHANCE_GRAPH, 16).ok).toBe(true);
    expect(validated(SECOND_CHANCE_GRAPH).ok).toBe(true);
    const mismatch = validated(SECOND_CHANCE_GRAPH, 24);
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) expect(mismatch.error).toContain('must match exactly');
  });
});

describe('compressWaterfallRanks / groupRoomByDestination', () => {
  it('collapses runs and keeps gaps as separate tokens', () => {
    expect(compressWaterfallRanks([5, 1, 2, 3, 8])).toEqual(['1-3', '5', '8']);
    expect(compressWaterfallRanks([6, 7])).toEqual(['6-7']);
    expect(compressWaterfallRanks([])).toEqual([]);
  });

  it('groups a room by destination in order of each destination first appearing, skipping unset slots', () => {
    expect(groupRoomByDestination(['Final', null, 'SemiB', 'Final', 'SemiB', 'eliminated'])).toEqual([
      { destination: 'Final', ranks: [1, 4] },
      { destination: 'SemiB', ranks: [3, 5] },
      { destination: 'eliminated', ranks: [6] },
    ]);
  });
});

describe('waterfallFlowEdges / waterfallRoundIntake', () => {
  it('counts the players on every hop', () => {
    const edges = waterfallFlowEdges(draftOf(SECOND_CHANCE_GRAPH)).map((edge) => [
      edge.from,
      edge.to,
      edge.players,
    ]);
    expect(edges).toEqual([
      ['R1', 'Final', 6],
      ['R1', 'SemiB', 8],
      ['R1', 'eliminated', 2],
      ['SemiB', 'Final', 2],
      ['SemiB', 'eliminated', 6],
    ]);
  });

  it('reports the out ranks of a room as an edge to eliminated', () => {
    const draft = draftOf(SECOND_CHANCE_GRAPH);
    const toOut = waterfallFlowEdges(draft).find((edge) => edge.from === 'R1' && edge.to === 'eliminated');
    expect(toOut).toMatchObject({ players: 2, ranksByRoom: { 0: [8], 1: [8] } });
  });

  it('reports what each round receives, the starting round and the play order', () => {
    const intake = waterfallRoundIntake(draftOf(SECOND_CHANCE_GRAPH));
    expect(intake.incoming).toEqual({ R1: 0, SemiB: 8, Final: 8 });
    expect(intake.startingRound).toBe('R1');
    expect(intake.order).toEqual(['R1', 'SemiB', 'Final']);
  });

  it('puts a skipped-ahead round after every round that feeds it', () => {
    const intake = waterfallRoundIntake(draftOf(SPREADSHEET_GRAPH));
    expect(intake.order.indexOf('SemiA')).toBeLessThan(intake.order.indexOf('SemiB'));
    expect(intake.order.indexOf('7A')).toBeLessThan(intake.order.indexOf('SemiB'));
    expect(intake.order[intake.order.length - 1]).toBe('Final');
    expect(intake.incoming.SemiB).toBe(8);
  });

  it('has no starting round when two rounds have nothing routed in', () => {
    const draft = draftOf('ROUNDS:\nA = 8\nB = 8\nF = 8 FINAL\nROUTES:\nA: 1-4->F');
    const intake = waterfallRoundIntake(draft);
    expect(intake.startingRound).toBeNull();
  });

  it('falls back to the added order when the routing loops', () => {
    const draft = draftOf('ROUNDS:\nA = 8\nB = 8\nROUTES:\nA: 1-8->B\nB: 1-8->A');
    const intake = waterfallRoundIntake(draft);
    expect(intake.startingRound).toBeNull();
    expect(intake.order).toEqual(['A', 'B']);
  });
});

const SHIFT_GRAPH = `
ROUNDS:
Round 4 = 2x8
Round 5 = 8
Round 4 - Upper = 8
Final = 8 FINAL

ROUTES:
Round 4.A: 1-4->Round 5, 5-8->Round 4 - Upper
Round 4.B: 1-4->Round 5, 5-8->eliminated
Round 5: 1-4->Final, 5-8->eliminated
Round 4 - Upper: 1-4->Final, 5-8->eliminated
`;

describe('default round names', () => {
  it('shifts every default name by the change in the first number, all at once, and leaves typed names', () => {
    const draft = draftOf(SHIFT_GRAPH);
    const renames = defaultNameShift(draft, 4, 5);
    expect([...renames]).toEqual([
      ['Round 4', 'Round 5'],
      ['Round 5', 'Round 6'],
    ]);
    const shifted = renameWaterfallRounds(draft, renames);
    expect(shifted.rounds.map((round) => round.label)).toEqual([
      'Round 5',
      'Round 6',
      'Round 4 - Upper',
      'Final',
    ]);
    // The routes follow the new names: no slot points at a name that is gone.
    expect(shifted.routes['Round 5'][0].slice(0, 8)).toEqual([
      'Round 6',
      'Round 6',
      'Round 6',
      'Round 6',
      'Round 4 - Upper',
      'Round 4 - Upper',
      'Round 4 - Upper',
      'Round 4 - Upper',
    ]);
    expect(shifted.routes['Round 6'][0].slice(0, 4)).toEqual(Array(4).fill('Final'));
    // And the text still validates as one graph.
    expect(parseWaterfallDraft(serializeWaterfallDraft(shifted)).ok).toBe(true);
  });

  it('shifts down as well as up, and treats the letter case and spacing of "Round n" as the default', () => {
    const draft = draftOf('ROUNDS:\nround  6 = 8\nROUND 7 = 8\nFinal = 8 FINAL\nROUTES:');
    expect([...defaultNameShift(draft, 6, 4)]).toEqual([
      ['round 6', 'Round 4'],
      ['ROUND 7', 'Round 5'],
    ]);
  });

  it('is empty when the first number did not change', () => {
    expect(defaultNameShift(draftOf(SHIFT_GRAPH), 4, 4).size).toBe(0);
  });

  it('is empty when two defaults would land on one name ("Round 5" and "Round 05"): the shift is skipped whole', () => {
    const clash = draftOf('ROUNDS:\nRound 5 = 8\nRound 05 = 8\nFinal = 8 FINAL\nROUTES:');
    expect(defaultNameShift(clash, 4, 5).size).toBe(0);
    const apart = draftOf('ROUNDS:\nRound 4 = 8\nRound 05 = 8\nFinal = 8 FINAL\nROUTES:');
    expect([...defaultNameShift(apart, 4, 5)]).toEqual([
      ['Round 4', 'Round 5'],
      ['Round 05', 'Round 6'],
    ]);
  });

  it('is empty when a number would fall below 1', () => {
    const draft = draftOf('ROUNDS:\nRound 2 = 8\nFinal = 8 FINAL\nROUTES:');
    expect(defaultNameShift(draft, 6, 3).size).toBe(0);
  });

  it.each(['qual', 'groups'] as const)(
    'renames the destinations of the %s line with the rounds (eliminated ranks stay out)',
    (kind) => {
      const line = kind === 'groups' ? 'Groups' : 'Qual';
      const text = [
        'ROUNDS:',
        'Round 4 = 2x8',
        'Round 5 = 8',
        'Final = 8 FINAL',
        '',
        'ROUTES:',
        `${line}: 1-16->Round 4, 17-20->Round 5`,
        'Round 4.A: 1-4->Final, 5-8->eliminated',
        'Round 4.B: 1-4->Final, 5-8->eliminated',
        'Round 5: 1-4->Final, 5-8->eliminated',
      ].join('\n');
      const parsed = parseWaterfallDraft(text, { standingsSource: true, standingsKind: kind, rankCount: 24 });
      if (!parsed.ok) throw new Error(parsed.error);
      const shifted = renameWaterfallRounds(parsed.value, defaultNameShift(parsed.value, 4, 5));
      expect(shifted.qualRoutes).toEqual([
        ...Array(16).fill('Round 5'),
        ...Array(4).fill('Round 6'),
        ...Array(4).fill(null),
      ]);
      const written = serializeWaterfallDraft(shifted);
      expect(written).toContain(`${line}: 1-16->Round 5, 17-20->Round 6`);
      expect(
        parseWaterfallDraft(written, { standingsSource: true, standingsKind: kind, rankCount: 24 }),
      ).toEqual({
        ok: true,
        value: shifted,
      });
    },
  );

  it('renames in one step: "Round 4" to "Round 5" while "Round 5" goes on to "Round 6"', () => {
    const draft = draftOf('ROUNDS:\nRound 4 = 8\nRound 5 = 8\nFinal = 8 FINAL\nROUTES:\nRound 4: 1->Round 5');
    const shifted = renameWaterfallRounds(
      draft,
      new Map([
        ['Round 4', 'Round 5'],
        ['Round 5', 'Round 6'],
      ]),
    );
    expect(shifted.rounds.map((round) => round.label)).toEqual(['Round 5', 'Round 6', 'Final']);
    expect(shifted.routes['Round 5'][0][0]).toBe('Round 6');
  });
});

describe('waterfall draft edits', () => {
  it('starts blank with an entry round sized to the entrants when they divide into rooms', () => {
    const draft = blankWaterfallDraft(24, FFA_ROOM_SIZE, { firstRoundNumber: 1 });
    expect(draft.rounds).toEqual([
      { label: 'Round 1', roomSizes: [8, 8, 8], isFinal: false, column: null, match: null },
      { label: 'Final', roomSizes: [8], isFinal: true, column: null, match: null },
    ]);
    expect(draft.routes['Round 1']).toEqual(Array.from({ length: 3 }, () => Array(8).fill(null)));
  });

  it('starts with a single room when the entrants are unknown or do not divide evenly', () => {
    expect(blankWaterfallDraft(null, FFA_ROOM_SIZE, { firstRoundNumber: 1 }).rounds[0].roomSizes).toEqual([
      8,
    ]);
    expect(blankWaterfallDraft(21, FFA_ROOM_SIZE, { firstRoundNumber: 1 }).rounds[0].roomSizes).toEqual([8]);
  });

  it('adds a round before the Final, with a name nobody uses yet', () => {
    const base = draftOf(SECOND_CHANCE_GRAPH);
    const added = addWaterfallRound(base, 8, 1);
    expect(added.rounds.map((round) => round.label)).toEqual(['R1', 'SemiB', 'Round 3', 'Final']);
    expect(added.routes['Round 3']).toEqual([Array(8).fill(null)]);
    const typed = addWaterfallRound(draftOf('ROUNDS:\nRound 2 = 8\nF = 8 FINAL\nROUTES:'), 8, 1);
    expect(typed.rounds.map((round) => round.label)).toEqual(['Round 2', 'Round 3', 'F']);
  });

  it('names the rounds on from the pooling rounds: Round 4 after 3 qualification rounds, then Round 5', () => {
    const blank = blankWaterfallDraft(24, FFA_ROOM_SIZE, { firstRoundNumber: 4 });
    expect(blank.rounds.map((round) => round.label)).toEqual(['Round 4', 'Final']);
    const added = addWaterfallRound(blank, 8, 4);
    expect(added.rounds.map((round) => round.label)).toEqual(['Round 4', 'Round 5', 'Final']);
    expect(addWaterfallRound(added, 8, 4).rounds.map((round) => round.label)).toEqual([
      'Round 4',
      'Round 5',
      'Round 6',
      'Final',
    ]);
  });

  it('names the first round "Round 3" when there is no pooling phase (two warm-up rounds come first)', () => {
    expect(blankWaterfallDraft(24, FFA_ROOM_SIZE, { firstRoundNumber: 3 }).rounds[0].label).toBe('Round 3');
  });

  it("bumps an added round's number until its name is free, whatever the letter case", () => {
    const draft = draftOf('ROUNDS:\nRound 4 = 8\nround 5 = 8\nF = 8 FINAL\nROUTES:');
    expect(addWaterfallRound(draft, 8, 4).rounds.map((round) => round.label)).toEqual([
      'Round 4',
      'round 5',
      'Round 6',
      'F',
    ]);
  });

  it('removes a round and makes every slot that pointed at it out', () => {
    const removed = removeWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'SemiB');
    expect(removed.rounds.map((round) => round.label)).toEqual(['R1', 'Final']);
    expect(removed.routes.SemiB).toBeUndefined();
    expect(removed.routes.R1[0]).toEqual(['Final', 'Final', 'Final', null, null, null, null, null]);
  });

  it('renames a round and every route that points at it', () => {
    const result = renameWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', 'Repechage');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds.map((round) => round.label)).toEqual(['R1', 'Repechage', 'Final']);
    expect(result.value.routes.R1[0][3]).toBe('Repechage');
    expect(result.value.routes.Repechage[0][0]).toBe('Final');
    expect(validated(serializeWaterfallDraft(result.value), 16).ok).toBe(true);
  });

  it.each([
    ['a name starting with a dash', '-Semi', 'start and end with a letter or digit'],
    ['a name ending with a dash', 'Semi-', 'start and end with a letter or digit'],
    ['a name with a dot', 'Semi.B', 'letters, digits, spaces and dashes'],
    ['an empty name', '', 'letters, digits, spaces and dashes'],
    ['a blank name', '   ', 'letters, digits, spaces and dashes'],
    ['the qualification table name', ' qual ', 'qualification table'],
    ['the reserved word', 'Eliminated', 'reserved'],
    ['a name another round has, in any letter case', 'final', 'already uses'],
  ])('refuses a rename to %s', (_name, to, message) => {
    const result = renameWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', to);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain(message);
  });

  it('renames a round to a name with spaces and a dash, tidying the spacing, and the text round-trips', () => {
    const result = renameWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', '  Semi   B-2 ');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.rounds.map((round) => round.label)).toEqual(['R1', 'Semi B-2', 'Final']);
    expect(result.value.routes.R1[0][3]).toBe('Semi B-2');
    expect(result.value.routes['Semi B-2'][0][0]).toBe('Final');
    const text = serializeWaterfallDraft(result.value);
    expect(text).toContain('Semi B-2 = 8');
    expect(text).toContain('R1.A: 1-3->Final, 4-7->Semi B-2');
    expect(validated(text, 16).ok).toBe(true);
    expect(draftOf(text)).toEqual(result.value);
  });

  it('rewrites every route and Qual slot when a round gets a spaced name', () => {
    const parsed = parseWaterfallDraft(
      'ROUNDS:\nR1 = 2x4\nSemi = 4\nFinal = 4 FINAL\nROUTES:\nQual: 1-8->R1\nR1.A: 1-2->Semi, 3-4->Final\nR1.B: 1-2->Semi, 3-4->Final\nSemi: 1-4->Final',
      { standingsSource: true },
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const draft = parsed.value;
    const result = renameWaterfallRound(draft, 'R1', 'Round 5 Upper');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.qualRoutes).toEqual(Array(8).fill('Round 5 Upper'));
    expect(Object.keys(result.value.routes)).toEqual(['Round 5 Upper', 'Semi', 'Final']);
    const text = serializeWaterfallDraft(result.value);
    expect(text).toContain('Qual: 1-8->Round 5 Upper');
    expect(text).toContain('Round 5 Upper.A: 1-2->Semi, 3-4->Final');
  });

  it('allows renaming a round to its own name', () => {
    expect(renameWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', 'SemiB').ok).toBe(true);
  });

  it('keeps the slots that still exist when a round is resized, and leaves new ones out', () => {
    const grown = resizeWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'R1', 3, 8);
    expect(grown.routes.R1).toHaveLength(3);
    expect(grown.routes.R1[0]).toEqual(['Final', 'Final', 'Final', 'SemiB', 'SemiB', 'SemiB', 'SemiB', null]);
    expect(grown.routes.R1[2]).toEqual(Array(8).fill(null));
    const shrunk = resizeWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'R1', 1, 6);
    expect(shrunk.routes.R1).toEqual([['Final', 'Final', 'Final', 'SemiB', 'SemiB', 'SemiB']]);
  });

  it('clamps a resize to the room limits', () => {
    const clamped = resizeWaterfallRound(draftOf(SECOND_CHANCE_GRAPH), 'R1', 999, 0);
    expect(clamped.rounds[0]).toMatchObject({ roomSizes: Array(702).fill(1) });
  });

  it('makes a round the only Final, dropping its outgoing routes, and can undo it', () => {
    const moved = setWaterfallFinal(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', true);
    expect(moved.rounds.filter((round) => round.isFinal).map((round) => round.label)).toEqual(['SemiB']);
    expect(moved.routes.SemiB).toEqual([]);
    expect(moved.routes.Final).toEqual(Array(1).fill(Array(8).fill(null)));
    const cleared = setWaterfallFinal(moved, 'SemiB', false);
    expect(cleared.rounds.some((round) => round.isFinal)).toBe(false);
    expect(cleared.routes.SemiB).toEqual([Array(8).fill(null)]);
  });

  it('makes a round a ranking match, setting its ranks out, and can undo it; the Final mark clears it', () => {
    const ranked = setWaterfallRanking(draftOf(SECOND_CHANCE_GRAPH), 'SemiB', true);
    expect(ranked.rounds.find((round) => round.label === 'SemiB')?.isRanking).toBe(true);
    expect(ranked.routes.SemiB).toEqual([Array(8).fill(null)]);
    expect(serializeWaterfallDraft(ranked)).toContain('SemiB = 8 RANKING');
    const cleared = setWaterfallRanking(ranked, 'SemiB', false);
    expect(cleared.rounds.find((round) => round.label === 'SemiB')?.isRanking).toBeUndefined();
    const final = setWaterfallFinal(ranked, 'SemiB', true);
    expect(final.rounds.find((round) => round.label === 'SemiB')).toMatchObject({ isFinal: true });
    expect(final.rounds.find((round) => round.label === 'SemiB')?.isRanking).toBeUndefined();
  });

  describe('assignWaterfallSlots', () => {
    const slots = [
      { room: 0, rank: 8 },
      { room: 1, rank: 8 },
    ];

    it('sends the chosen slots to a round, and stores eliminated as out, leaving the input untouched', () => {
      const base = draftOf(SECOND_CHANCE_GRAPH);
      const sent = assignWaterfallSlots(base, 'R1', slots, 'Final');
      expect(sent.routes.R1[0][7]).toBe('Final');
      expect(sent.routes.R1[1][7]).toBe('Final');
      expect(base.routes.R1[0][7]).toBeNull();
      expect(assignWaterfallSlots(sent, 'R1', slots, 'eliminated').routes.R1[1][7]).toBeNull();
    });

    it('sets slots out when the destination is null', () => {
      const base = draftOf(SECOND_CHANCE_GRAPH);
      const sent = assignWaterfallSlots(base, 'R1', slots, 'Final');
      expect(assignWaterfallSlots(sent, 'R1', slots, null).routes.R1[0][7]).toBeNull();
    });

    it.each([
      ['an undeclared round', 'Nowhere'],
      ['the round itself', 'R1'],
    ])('ignores a destination that is %s', (_name, destination) => {
      const base = draftOf(SECOND_CHANCE_GRAPH);
      expect(assignWaterfallSlots(base, 'R1', slots, destination)).toBe(base);
    });

    it('ignores the Final, an unknown round, and slots outside the room', () => {
      const base = draftOf(SECOND_CHANCE_GRAPH);
      expect(assignWaterfallSlots(base, 'Final', slots, 'R1')).toBe(base);
      expect(assignWaterfallSlots(base, 'Nope', slots, 'Final')).toBe(base);
      const outside = assignWaterfallSlots(
        base,
        'R1',
        [
          { room: 5, rank: 1 },
          { room: 0, rank: 9 },
          { room: 0, rank: 0 },
        ],
        'Final',
      );
      expect(outside.routes).toEqual(base.routes);
    });

    it('lets a rank left unrouted pass the real validator as eliminated', () => {
      const draft = assignWaterfallSlots(draftOf(SECOND_CHANCE_GRAPH), 'R1', slots, null);
      const result = validated(serializeWaterfallDraft(draft), 16);
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.value.routes[0][0][7]).toBe('eliminated');
    });
  });
});

describe('waterfallDraftFromRounds', () => {
  it('shows a round drawn short with the room sizes the graph declared for it', () => {
    const atR1 = playToQualificationExit(buildQualWaterfall(37));
    const r1 = pressNextRound(atR1);
    const r1c = r1.rounds.findIndex((round) => round.customLabel === 'R1C');
    const removed = removeRosterUnit(r1, r1.pendingBracketSeeds[r1c][0].name);
    const atR1c = pressNextRound(scoreCurrentRound(removed, 0));
    expect(atR1c.rounds[r1c]).toMatchObject({ rooms: [7], declaredRooms: [8] });

    const draft = waterfallDraftFromRounds(atR1c.rounds);

    expect(draft.rounds.find((round) => round.label === 'R1C')).toMatchObject({ roomSizes: [8] });
    expect(serializeWaterfallDraft(draft)).toContain('R1C = 8');
  });

  it('turns the eliminated ranks of a generated round into out slots', () => {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 16, players: names(16) }),
      createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'waterfall-bracket',
        waterfallGraph: SECOND_CHANCE_GRAPH,
      }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const r1 = result.state.rounds.find((round) => round.customLabel === 'R1');
    expect(r1?.waterfallRoutes?.[0][7]).toBe('eliminated');
    expect(waterfallDraftFromRounds(result.state.rounds).routes.R1[0][7]).toBeNull();
  });

  it.each([
    ['37 players, qual-table, 32 advancing', 37, 32, SPREADSHEET_GRAPH],
    ['43 players, qual-table, 24 advancing', 43, 24, THREE_ROOM_ENTRY_GRAPH],
  ])(
    'rebuilds a generated tournament -- with pooling rounds ahead of the bracket, so an absolute round index and a position among the waterfall rounds diverge -- as the same graph generation used (%s)',
    (_name, confirmedCount, qualAdv, graph) => {
      const state = createDefaultTournamentState({ confirmedCount, players: names(confirmedCount) });
      const form = createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'waterfall-bracket',
        poolingPhase: 'qual-table',
        qualAdv: String(qualAdv),
        waterfallGraph: graph,
      });
      const result = generateTournament(state, form, createTournamentRuntime({ ids: fixedIdSource() }));
      expect(result.status).toBe('generated');
      if (result.status !== 'generated') return;
      // Sanity check that this fixture actually exercises the divergence the
      // test name promises: the waterfall entry round isn't at index 0.
      expect(result.state.rounds.findIndex((round) => round.isWaterfall)).toBeGreaterThan(0);

      const rebuiltText = serializeWaterfallDraft(waterfallDraftFromRounds(result.state.rounds));
      const rebuiltParsed = parseWaterfallGraph(rebuiltText);
      expect(rebuiltParsed.ok).toBe(true);
      if (!rebuiltParsed.ok) return;
      const rebuiltGraph = validateAndOrderWaterfallGraph(rebuiltParsed.value, {
        roomSize: result.state.gamemodeConfig.roomSize as RoomSize,
        entrantCount: confirmedCount,
        standingsSource: true,
      });
      expect(rebuiltGraph).toEqual({ ok: true, value: result.state.gamemodeConfig.graph });
    },
  );
});

describe('the Qual source in a draft', () => {
  const QUAL_DRAFT_GRAPH = `ROUNDS:
R1 = 2x8
R1C = 8
R2 = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->R1, 17-24->R1C
R1.A: 1-4->R2, 5-8->eliminated
R1.B: 1-4->R2, 5-8->eliminated
R1C: 1-4->Final, 5-8->eliminated
R2: 1-4->Final, 5-8->eliminated`;

  const qualOptions = { standingsSource: true as const };

  function qualDraft(text: string, rankCount?: number): WaterfallDraft {
    const parsed = parseWaterfallDraft(text, { ...qualOptions, rankCount });
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.value;
  }

  function validatedQualRoutes(text: string, registered: number) {
    const raw = parseWaterfallGraph(text);
    if (!raw.ok) throw new Error(raw.error);
    const result = validateAndOrderWaterfallGraph(raw.value, {
      roomSize: FFA_ROOM_SIZE,
      entrantCount: registered,
      standingsSource: true,
    });
    if (!result.ok) throw new Error(result.error);
    return result.value.qualRoutes;
  }

  it('reads the Qual line into one slot per rank, padded to the ranks shown', () => {
    const draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    expect(draft.qualRoutes).toHaveLength(37);
    expect(draft.qualRoutes?.slice(0, 16)).toEqual(Array(16).fill('R1'));
    expect(draft.qualRoutes?.slice(16, 24)).toEqual(Array(8).fill('R1C'));
    expect(draft.qualRoutes?.slice(24)).toEqual(Array(13).fill(null));
  });

  it('writes the Qual line first in ROUTES and leaves eliminated ranks out, and the text round-trips', () => {
    const draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    const text = serializeWaterfallDraft(draft);
    expect(text).toContain('ROUTES:\nQual: 1-16->R1, 17-24->R1C\nR1.A:');
    expect(qualDraft(text, 37)).toEqual(draft);
    expect(validatedQualRoutes(text, 37)).toEqual(validatedQualRoutes(QUAL_DRAFT_GRAPH, 37));
  });

  it('round-trips a gap: ranks 17-19 stay eliminated and 20-27 reach R1C', () => {
    const gapText = QUAL_DRAFT_GRAPH.replace(
      'Qual: 1-16->R1, 17-24->R1C',
      'Qual: 1-16->R1, 17-19->eliminated, 20-27->R1C',
    );
    const draft = qualDraft(gapText, 31);
    expect(draft.qualRoutes?.slice(16, 19)).toEqual([null, null, null]);
    expect(waterfallQualAdvance(draft)).toBe(27);
    const text = serializeWaterfallDraft(draft);
    expect(text).toContain('Qual: 1-16->R1, 20-27->R1C');
    expect(validatedQualRoutes(text, 31)).toEqual(validatedQualRoutes(gapText, 31));
  });

  it('reads a qualification-table graph with no Qual line as every rank going to the entry round', () => {
    const draft = qualDraft(SPREADSHEET_GRAPH, 37);
    expect(draft.qualRoutes).toHaveLength(37);
    expect(draft.qualRoutes?.slice(0, 32)).toEqual(Array(32).fill('5'));
    expect(draft.qualRoutes?.slice(32)).toEqual(Array(5).fill(null));
    // Writing it back adds the explicit line, and it validates to the same routing.
    const text = serializeWaterfallDraft(draft);
    expect(text).toContain('Qual: 1-32->5');
    expect(validatedQualRoutes(text, 37)).toEqual(validatedQualRoutes(SPREADSHEET_GRAPH, 37));
  });

  it('has no Qual source when the pooling phase is not a qualification table, and ignores a leftover Qual line', () => {
    const parsed = parseWaterfallDraft(QUAL_DRAFT_GRAPH);
    expect(parsed.ok && parsed.value.qualRoutes).toBeNull();
    if (parsed.ok) expect(serializeWaterfallDraft(parsed.value)).not.toContain('Qual');
  });

  it('writes an all-eliminated Qual routing as an explicit line, so it is never read as "no Qual line"', () => {
    const blank = blankWaterfallDraft(37, FFA_ROOM_SIZE, { ...qualOptions, firstRoundNumber: 1 });
    expect(blank.qualRoutes).toEqual(Array(37).fill(null));
    const text = serializeWaterfallDraft(blank);
    expect(text).toContain('Qual: 1-37->eliminated');
    expect(qualDraft(text, 37).qualRoutes).toEqual(Array(37).fill(null));
  });

  it('sends Qual slots with assignWaterfallSlots (label Qual): eliminated and unset are the same', () => {
    let draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    draft = assignWaterfallSlots(
      draft,
      'Qual',
      [
        { room: 0, rank: 30 },
        { room: 0, rank: 31 },
      ],
      'R1C',
    );
    expect(draft.qualRoutes?.slice(29, 31)).toEqual(['R1C', 'R1C']);
    draft = assignWaterfallSlots(draft, 'Qual', [{ room: 0, rank: 30 }], 'eliminated');
    expect(draft.qualRoutes?.[29]).toBeNull();
    // An unknown destination, or a rank past the last slot, leaves the draft as it was.
    expect(assignWaterfallSlots(draft, 'Qual', [{ room: 0, rank: 1 }], 'Nowhere')).toBe(draft);
    expect(assignWaterfallSlots(draft, 'Qual', [{ room: 0, rank: 99 }], 'R1').qualRoutes).toEqual(
      draft.qualRoutes,
    );
  });

  it('counts the Qual source in the flow edges and the round intake', () => {
    const draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    const edges = waterfallFlowEdges(draft);
    expect(edges.slice(0, 2)).toEqual([
      {
        from: 'Qual',
        to: 'R1',
        players: 16,
        ranksByRoom: { 0: Array.from({ length: 16 }, (_, i) => i + 1) },
      },
      {
        from: 'Qual',
        to: 'R1C',
        players: 8,
        ranksByRoom: { 0: Array.from({ length: 8 }, (_, i) => i + 17) },
      },
    ]);
    // The Qual source's open tail (ranks past the highest routed one) is not an edge.
    expect(edges.some((edge) => edge.from === 'Qual' && edge.to === 'eliminated')).toBe(false);
    const intake = waterfallRoundIntake(draft);
    expect(intake.incoming).toEqual({ R1: 16, R1C: 8, R2: 8, Final: 8 });
    expect(intake.startingRound).toBeNull();
    expect(intake.order).toEqual(['R1', 'R1C', 'R2', 'Final']);
  });

  it('counts the ranks sent on and eliminated against the registered head count', () => {
    const draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    expect(waterfallQualCounts(draft.qualRoutes ?? [], 37)).toEqual({ sentOn: 24, eliminated: 13 });
    expect(waterfallQualCounts(draft.qualRoutes ?? [], null)).toEqual({ sentOn: 24, eliminated: null });
  });

  it('un-sets Qual slots that pointed at a removed round, and follows a rename', () => {
    const draft = qualDraft(QUAL_DRAFT_GRAPH, 37);
    expect(removeWaterfallRound(draft, 'R1C').qualRoutes?.slice(16, 24)).toEqual(Array(8).fill(null));
    const renamed = renameWaterfallRound(draft, 'R1C', 'Repechage');
    expect(renamed.ok && renamed.value.qualRoutes?.slice(16, 24)).toEqual(Array(8).fill('Repechage'));
  });

  it('rebuilds the Qual routing of a generated tournament from its last qualification round', () => {
    const result = generateTournament(
      createDefaultTournamentState({ confirmedCount: 37, players: names(37) }),
      createDefaultSetup({
        gameFormat: 'ffa-individual',
        scheduleLogic: 'waterfall-bracket',
        poolingPhase: 'qual-table',
        waterfallGraph: QUAL_DRAFT_GRAPH,
      }),
      createTournamentRuntime({ ids: fixedIdSource() }),
    );
    expect(result.status).toBe('generated');
    if (result.status !== 'generated') return;
    const draft = waterfallDraftFromRounds(result.state.rounds, { rankCount: 37 });
    expect(draft.qualRoutes).toEqual(qualDraft(QUAL_DRAFT_GRAPH, 37).qualRoutes);
    expect(serializeWaterfallDraft(draft)).toBe(serializeWaterfallDraft(qualDraft(QUAL_DRAFT_GRAPH, 37)));
  });
});

describe('waterfall columns in a draft', () => {
  // 5, 6B, 6C, 7A, SemiA, SemiB, Final are declared in this order; 6C is held back to column 3.
  const NUMBERED_GRAPH = SPREADSHEET_GRAPH.replace('6C = 8', '6C = 8 COLUMN 3').replace(
    'Final = 8 FINAL',
    'Final = 8 FINAL COLUMN 6',
  );
  const NUMBERED_COLUMNS = [null, null, 3, null, null, null, 6];

  it('reads a COLUMN number into the draft and writes it back, with none for an automatic round', () => {
    const draft = draftOf(NUMBERED_GRAPH);
    expect(draft.rounds.map((round) => round.column)).toEqual(NUMBERED_COLUMNS);
    const text = serializeWaterfallDraft(draft);
    expect(text).toContain('6B = 8\n');
    expect(text).toContain('6C = 8 COLUMN 3\n');
    expect(text).toContain('Final = 8 FINAL COLUMN 6\n');
    expect(draftOf(text)).toEqual(draft);
  });

  it('numbers the second-chance example [R1], [SemiB], [Final]', () => {
    const result = validated(SECOND_CHANCE_GRAPH, 16);
    expect(result.ok && result.value.columns).toEqual([1, 2, 3]);
  });

  it('writes the numbered graph as text the real validator reads identically', () => {
    const original = validated(NUMBERED_GRAPH, 32);
    expect(original.ok && original.value.columns).toEqual([1, 2, 2, 3, 4, 5, 6]);
    expect(validated(serializeWaterfallDraft(draftOf(NUMBERED_GRAPH)), 32)).toEqual(original);
  });

  it('keeps a round’s number through a rename, a resize and a change of Final', () => {
    const renamed = renameWaterfallRound(draftOf(NUMBERED_GRAPH), '6C', 'Six C');
    expect(renamed.ok && renamed.value.rounds[2]).toMatchObject({ label: 'Six C', column: 3 });
    const draft = draftOf(NUMBERED_GRAPH);
    expect(resizeWaterfallRound(draft, '6C', 1, 8).rounds[2].column).toBe(3);
    expect(setWaterfallFinal(draft, '6C', true).rounds.map((round) => round.column)).toEqual(
      NUMBERED_COLUMNS,
    );
  });

  it('gives an added round an automatic column', () => {
    const added = addWaterfallRound(draftOf(NUMBERED_GRAPH), 8, 1);
    expect(added.rounds.map((round) => round.column)).toEqual([null, null, 3, null, null, null, null, 6]);
  });

  describe('of a running tournament', () => {
    function rounds(text: string, entrants: number) {
      const result = validated(text, entrants);
      if (!result.ok) throw new Error(result.error);
      const built = waterfallBracketPhase(entrants, 1, { graph: result.value, finalsGames: 1 });
      return { built, columns: result.value.columns };
    }
    /** A state as the column engine will store it: every column, and the flag on the numbered rounds. */
    const stamped = (text: string, entrants: number) => {
      const { built, columns } = rounds(text, entrants);
      const graph = validated(text, entrants);
      const set = Object.fromEntries(
        graph.ok ? graph.value.rounds.map((round) => [round.label, round.columnSet === true]) : [],
      );
      return built.map((round, index) => ({
        ...round,
        waterfallColumn: columns[index],
        ...(set[round.customLabel as string] ? { waterfallColumnSet: true as const } : {}),
      }));
    };

    it('leaves a column the routing gives automatically out of the text, so a later edit can move it', () => {
      const draft = waterfallDraftFromRounds(stamped(SPREADSHEET_GRAPH, 32));
      expect(draft.rounds.map((round) => round.column)).toEqual(Array(7).fill(null));
    });

    it('writes only the columns the organiser numbered; the rounds after a held-back one follow it', () => {
      const draft = waterfallDraftFromRounds(stamped(NUMBERED_GRAPH, 32));
      expect(draft.rounds.map((round) => [round.label, round.column])).toEqual([
        ['5', null],
        ['SemiA', null],
        ['6B', null],
        ['6C', 3],
        ['7A', null],
        ['SemiB', null],
        ['Final', 6],
      ]);
    });

    it('keeps a number the organiser set equal to the automatic column, through a re-save', () => {
      const pinned = SPREADSHEET_GRAPH.replace('SemiA = 8', 'SemiA = 8 COLUMN 2');
      const draft = waterfallDraftFromRounds(stamped(pinned, 32));
      expect(draft.rounds.find((round) => round.label === 'SemiA')?.column).toBe(2);
      expect(draft.rounds.filter((round) => round.column !== null)).toHaveLength(1);
      const text = serializeWaterfallDraft(draft);
      expect(text).toContain('SemiA = 8 COLUMN 2\n');
      expect(validated(text, 32)).toEqual(validated(pinned, 32));
    });

    it('treats a tournament with no stored columns as all automatic', () => {
      const draft = waterfallDraftFromRounds(rounds(SPREADSHEET_GRAPH, 32).built);
      expect(draft.rounds.map((round) => round.column)).toEqual(Array(7).fill(null));
    });
  });
});

describe('the column choices of a draft', () => {
  const LIVE_GRAPH = `ROUNDS:
Round 5 Upper = 2x4
Round 5 Lower = 2x4
Semi A = 4
Round 6 = 2x4
Round 7 = 4
Semi-B = 4
Final = 4 FINAL

ROUTES:
Qual: 1-8->Round 5 Upper, 9-16->Round 5 Lower
Round 5 Upper.A: 1-2->Semi A, 3-4->Round 6
Round 5 Upper.B: 1-2->Semi A, 3-4->Round 6
Round 5 Lower.A: 1-2->Round 6
Round 5 Lower.B: 1-2->Round 6
Semi A: 1-2->Final, 3-4->Semi-B
Round 6.A: 1-2->Round 7
Round 6.B: 1-2->Round 7
Round 7: 1-2->Semi-B
Semi-B: 1-2->Final`;

  function liveDraft(text = LIVE_GRAPH): WaterfallDraft {
    const result = parseWaterfallDraft(text, { standingsSource: true });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }

  it('sets a round’s column, and clears it back to automatic', () => {
    const set = setWaterfallColumn(liveDraft(), 'Semi A', 3);
    expect(serializeWaterfallDraft(set)).toContain('Semi A = 4 COLUMN 3\n');
    const cleared = setWaterfallColumn(set, 'Semi A', null);
    expect(serializeWaterfallDraft(cleared)).toBe(serializeWaterfallDraft(liveDraft()));
  });

  it('numbers the rounds and groups them by column in play order', () => {
    expect(waterfallColumnGroups(liveDraft())).toEqual([
      { column: 1, labels: ['Round 5 Upper', 'Round 5 Lower'] },
      { column: 2, labels: ['Semi A', 'Round 6'] },
      { column: 3, labels: ['Round 7'] },
      { column: 4, labels: ['Semi-B'] },
      { column: 5, labels: ['Final'] },
    ]);
    const moved = setWaterfallColumn(liveDraft(), 'Semi A', 3);
    expect(waterfallColumnGroups(moved)?.map((group) => group.labels)).toEqual([
      ['Round 5 Upper', 'Round 5 Lower'],
      ['Round 6'],
      ['Semi A', 'Round 7'],
      ['Semi-B'],
      ['Final'],
    ]);
  });

  it('offers Semi A automatic (column 2) and the columns 2 to 6: from the earliest its feeders allow to one past the last', () => {
    expect(waterfallColumnChoices(liveDraft(), 'Semi A')).toEqual({ automatic: 2, numbers: [2, 3, 4, 5, 6] });
    expect(waterfallColumnChoices(liveDraft(), 'Round 5 Upper')).toEqual({
      automatic: 1,
      numbers: [1, 2, 3, 4, 5, 6],
    });
    expect(waterfallColumnChoices(liveDraft(), 'Final')).toEqual({ automatic: 5, numbers: [5, 6] });
  });

  it('keeps the automatic column of a round whatever number it holds now', () => {
    const moved = setWaterfallColumn(liveDraft(), 'Semi A', 4);
    expect(waterfallColumnChoices(moved, 'Semi A')?.automatic).toBe(2);
  });

  it('has no columns to show while the numbers can’t work or the routing loops', () => {
    const impossible = setWaterfallColumn(liveDraft(), 'Round 6', 1);
    expect(waterfallDraftColumns(impossible)).toBeNull();
    expect(waterfallColumnGroups(impossible)).toBeNull();
    expect(waterfallColumnChoices(impossible, 'Semi A')).toBeNull();
    const looping = draftOf('ROUNDS:\nA = 4\nB = 4\nFinal = 4 FINAL\nROUTES:\nA: 1-4->B\nB: 1-4->A');
    expect(waterfallDraftColumns(looping)).toBeNull();
  });
});

describe('the column choices of a running tournament', () => {
  const RUNNING_GRAPH = `ROUNDS:
R1 = 2x8
R1C = 8
R2 = 8
Final = 8 FINAL

ROUTES:
Qual: 1-16->R1, 17-24->R1C
R1.A: 1-4->R2, 5-8->eliminated
R1.B: 1-4->R2, 5-8->eliminated
R1C: 1-4->Final, 5-8->eliminated
R2: 1-4->Final, 5-8->eliminated`;
  const started = { R1: 1, R1C: 1 };

  function runningDraft(text: string): WaterfallDraft {
    const result = parseWaterfallDraft(text, { standingsSource: true });
    if (!result.ok) throw new Error(result.error);
    return result.value;
  }

  it('shows a round added after the bracket started, fed only by Qual, in the first open column', () => {
    const added = runningDraft(
      RUNNING_GRAPH.replace('R1C = 8', 'R1C = 8\nR1D = 6').replace('17-24->R1C', '17-24->R1C, 25-30->R1D'),
    );
    expect(waterfallDraftColumns(added)?.R1D).toBe(1);
    expect(waterfallDraftColumns(added, started)?.R1D).toBe(2);
    expect(waterfallColumnChoices(added, 'R1D', started)).toEqual({ automatic: 2, numbers: [2, 3, 4] });
    expect(waterfallColumnGroups(added, started)?.map((group) => group.labels)).toEqual([
      ['R1', 'R1C'],
      ['R1D', 'R2'],
      ['Final'],
    ]);
  });

  it('keeps the started columns where they are and offers no earlier column to the others', () => {
    const draft = runningDraft(RUNNING_GRAPH);
    expect(waterfallDraftColumns(draft, started)).toEqual({ R1: 1, R1C: 1, R2: 2, Final: 3 });
    expect(waterfallColumnChoices(draft, 'R2', started)).toEqual({ automatic: 2, numbers: [2, 3, 4] });
  });

  it('has no columns when a started round is given another number', () => {
    const moved = setWaterfallColumn(runningDraft(RUNNING_GRAPH), 'R1C', 2);
    expect(waterfallDraftColumns(moved, started)).toBeNull();
  });
});

describe('match formats in the draft', () => {
  const FORMAT_GRAPH = `ROUNDS:
R1 = 2x4 BO3 COLUMN 1
Semi = 4 GAMES 2
Final = 4 FINAL BO5
ROUTES:
R1.A: 1-2->Semi
R1.B: 1-2->Semi
Semi: 1-4->Final`;

  it('reads each format into the round', () => {
    expect(draftOf(FORMAT_GRAPH).rounds.map((round) => round.match)).toEqual([
      { kind: 'best-of', bestOf: 3 },
      { kind: 'games', games: 2 },
      { kind: 'best-of', bestOf: 5 },
    ]);
    const plain = draftOf('ROUNDS:\nR1 = 4\nFinal = 4 FINAL\nROUTES:');
    expect(plain.rounds.map((round) => round.match)).toEqual([null, null]);
  });

  it('writes the format after FINAL and before COLUMN, and reads its own text back', () => {
    const text = serializeWaterfallDraft(draftOf(FORMAT_GRAPH));
    expect(text).toContain('R1 = 2x4 BO3 COLUMN 1');
    expect(text).toContain('Semi = 4 GAMES 2');
    expect(text).toContain('Final = 4 FINAL BO5');
    const reordered = serializeWaterfallDraft(draftOf('ROUNDS:\nF = 4 COLUMN 2 BO3 FINAL\nROUTES:'));
    expect(reordered).toContain('F = 4 FINAL BO3 COLUMN 2');
    expect(validated(text, 8)).toEqual(validated(FORMAT_GRAPH, 8));
  });

  it("sets and clears a round's format", () => {
    const draft = draftOf(FORMAT_GRAPH);
    const cleared = setWaterfallMatch(draft, 'R1', null);
    expect(cleared.rounds[0].match).toBeNull();
    expect(cleared.rounds[1].match).toEqual({ kind: 'games', games: 2 });
    expect(setWaterfallMatch(cleared, 'R1', { kind: 'best-of', bestOf: 7 }).rounds[0].match).toEqual({
      kind: 'best-of',
      bestOf: 7,
    });
  });

  it('keeps the format through a rename and a resize', () => {
    const renamed = renameWaterfallRound(draftOf(FORMAT_GRAPH), 'R1', 'Heat');
    expect(renamed.ok && renamed.value.rounds[0].match).toEqual({ kind: 'best-of', bestOf: 3 });
    expect(resizeWaterfallRound(draftOf(FORMAT_GRAPH), 'R1', 2, 4).rounds[0].match).toEqual({
      kind: 'best-of',
      bestOf: 3,
    });
  });

  function drawn(text: string, finalsGames: number, entrants = 8, finalsBestOf?: number) {
    const parsed = parseWaterfallGraph(text);
    if (!parsed.ok) throw new Error(parsed.error);
    const graph = validateAndOrderWaterfallGraph(parsed.value, {
      roomSize: { min: 1, max: 20, ideal: 8 },
      entrantCount: entrants,
    });
    if (!graph.ok) throw new Error(graph.error);
    return waterfallBracketPhase(entrants, 1, { graph: graph.value, finalsGames, finalsBestOf });
  }

  it('reads the formats back from the drawn rounds', () => {
    const rounds = drawn(FORMAT_GRAPH, 3);
    const draft = waterfallDraftFromRounds(rounds, { finalsMatch: { kind: 'games', games: 3 } });
    expect(draft.rounds.map((round) => round.match)).toEqual([
      { kind: 'best-of', bestOf: 3 },
      { kind: 'games', games: 2 },
      { kind: 'best-of', bestOf: 5 },
    ]);
    expect(serializeWaterfallDraft(draft)).toContain('Final = 4 FINAL BO5');
  });

  it('shows no format on a Final that follows the Finals format, and a games count when it differs', () => {
    const plain = 'ROUNDS:\nR1 = 4\nFinal = 4 FINAL\nROUTES:\nR1: 1-4->Final';
    const followed = waterfallDraftFromRounds(drawn(plain, 3, 4), {
      finalsMatch: { kind: 'games', games: 3 },
    });
    expect(followed.rounds.map((round) => round.match)).toEqual([null, null]);
    const own = 'ROUNDS:\nR1 = 4\nFinal = 4 FINAL GAMES 2\nROUTES:\nR1: 1-4->Final';
    const differs = waterfallDraftFromRounds(drawn(own, 3, 4), { finalsMatch: { kind: 'games', games: 3 } });
    expect(differs.rounds[1].match).toEqual({ kind: 'games', games: 2 });
  });

  it('shows no format on a Final that follows a Finals format of Best of 3, and its own format when it differs', () => {
    const finalsMatch = finalsMatchOf(3, 3);
    const graphWith = (finalToken: string) =>
      ['ROUNDS:', 'R1 = 4', `Final = 4 FINAL${finalToken}`, 'ROUTES:', 'R1: 1-4->Final'].join('\n');
    const followed = drawn(graphWith(''), 3, 4, 3);
    expect(followed.at(-1)).toMatchObject({ bestOf: 3, numGames: 5 });
    expect(waterfallDraftFromRounds(followed, { finalsMatch }).rounds[1].match).toBeNull();
    const own = drawn(graphWith(' BO5'), 3, 4, 3);
    expect(waterfallDraftFromRounds(own, { finalsMatch }).rounds[1].match).toEqual({
      kind: 'best-of',
      bestOf: 5,
    });
    const summed = drawn(graphWith(' GAMES 3'), 3, 4, 3);
    expect(waterfallDraftFromRounds(summed, { finalsMatch }).rounds[1].match).toEqual({
      kind: 'games',
      games: 3,
    });
  });
});
