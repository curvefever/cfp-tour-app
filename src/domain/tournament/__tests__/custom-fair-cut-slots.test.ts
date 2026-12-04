import { describe, expect, it } from 'vitest';
import { projectedSlotLabelText, projectFutureRoundSlots, type ProjectedSlotLabel } from '../bracket';
import { routeWaterfallRound } from '../bracket-replay';
import { fairCutRace } from '../fair-cut';
import type { TournamentState } from '../types';
import { parseWaterfallDraft } from '../waterfall-draft';
import { fairCutNote } from '../waterfall-fair-cut';
import {
  atHandRound,
  HAND_GRAPH,
  layered31Lower,
  STRONG_FIFTH,
  unmarked,
  WEAK_FOURTH,
} from './custom-fair-cut-fixtures';
import { indexOf } from './dependency-play-fixtures';
import { scoreRooms } from './fair-cut-fixtures';

/** The projected slots of a round that come from the round labelled `source`, as the Bracket writes them. */
function slotsFrom(state: TournamentState, target: number, source: string): string[] {
  const rooms = projectFutureRoundSlots(state)[target];
  if (!rooms) throw new Error('expected projected slots');
  return rooms
    .flat()
    .filter((slot) => fromSource(slot, source))
    .map(projectedSlotLabelText);
}

function fromSource(slot: ProjectedSlotLabel, source: string): boolean {
  return (slot.kind === 'waterfall-rank' || slot.kind === 'fair-cut-chance') && slot.sourceLabel === source;
}

/** How many units the router sends from a round to each of its destinations. */
function routedCounts(state: TournamentState, roundIndex: number): Map<number, number> {
  const counts = new Map<number, number>();
  for (const [destination, seeds] of routeWaterfallRound(state, roundIndex, state.rounds[roundIndex])) {
    counts.set(destination, seeds.length);
  }
  return counts;
}

const chance = (text: string) => text.startsWith('★');

describe('the projected slots of a round fed by a fair-cut Custom bracket round', () => {
  it('layered 31: Round 5 - Lower takes 7 places of Round 4 - Lower (8+7) and 1 ★ lucky loser', () => {
    const { entered, lower, next } = layered31Lower();
    const slots = slotsFrom(entered, next, 'Round 4 - Lower');
    expect(slots.filter((text) => !chance(text))).toHaveLength(7);
    expect(slots.filter(chance)).toEqual(['★ Round 4 - Lower · lucky loser']);
    const scored = scoreRooms(entered, lower, [STRONG_FIFTH, WEAK_FOURTH]);
    expect(routedCounts(scored, lower).get(next)).toBe(slots.length);
  });

  it('a hand-written 8+8+7 round: three chance places, one lucky loser to X, two ★ units to Y, as the router sends', () => {
    const state = atHandRound(23, HAND_GRAPH);
    const [r1, x, y] = [indexOf(state, 'R1'), indexOf(state, 'X'), indexOf(state, 'Y')];
    const toX = slotsFrom(state, x, 'R1');
    const toY = slotsFrom(state, y, 'R1');
    expect([toX.filter(chance), toY.filter(chance)]).toEqual([
      ['★ R1 · lucky loser'],
      ['★ R1 · not a lucky loser', '★ R1 · not a lucky loser'],
    ]);
    const scored = scoreRooms(state, r1, [
      [80, 70, 60, 50, 40, 30, 20, 10],
      [81, 71, 61, 51, 41, 31, 21, 11],
      [90, 80, 70, 60, 50, 40, 30],
    ]);
    const routed = routedCounts(scored, r1);
    expect([toX.length, toY.length]).toEqual([routed.get(x), routed.get(y)]);
  });

  it('no mark: the 8+7 round projects its fixed places, no ★', () => {
    const { entered, next } = layered31Lower();
    const slots = slotsFrom(unmarked(entered), next, 'Round 4 - Lower');
    expect(slots).toHaveLength(8);
    expect(slots.some(chance)).toBe(false);
  });
});

describe('the lucky-loser race of a fair-cut Custom bracket round', () => {
  it('layered 31, Round 4 - Lower: the 8’s 5th and the 7’s 4th, one per size, the 5th leading', () => {
    const { entered, lower, roomA, roomB } = layered31Lower();
    const race = fairCutRace(scoreRooms(entered, lower, [STRONG_FIFTH, WEAK_FOURTH]), lower);
    expect(
      race?.groups.map((group) => [group.size, group.units.map((unit) => [unit.name, unit.leading])]),
    ).toEqual([
      [8, [[roomA[4], true]]],
      [7, [[roomB[3], false]]],
    ]);
  });

  it('no mark: no race', () => {
    const { entered, lower } = layered31Lower();
    expect(fairCutRace(unmarked(scoreRooms(entered, lower, [STRONG_FIFTH, WEAK_FOURTH])), lower)).toBeNull();
  });
});

const ONE_ROOM_FINAL = `
ROUNDS:
Top = 8
R1 = 2x8
Final = 8 FINAL

ROUTES:
Top: 1-4->Final, 5-8->eliminated
R1.A: 1-2->Final, 3-8->eliminated
R1.B: 1-2->Final, 3-8->eliminated
`;

const TWO_ROUNDS = `
ROUNDS:
R1 = 2x8
X = 2x4
Final = 4 FINAL

ROUTES:
R1.A: 1-4->X, 5-8->eliminated
R1.B: 1-4->X, 5-8->eliminated
X.A: 1-2->Final, 3-4->eliminated
X.B: 1-2->Final, 3-4->eliminated
`;

const ROOM_OF_ITS_OWN = `
ROUNDS:
R1 = 2x8
Final = 6 FINAL

ROUTES:
R1.A: 1-4->Final, 5-8->eliminated
R1.B: 1-2->Final, 3-8->eliminated
`;

function noteOf(text: string): string | null {
  const draft = parseWaterfallDraft(text);
  if (!draft.ok) throw new Error(draft.error);
  return fairCutNote(draft.value);
}

describe('the Setup note under the Custom bracket graph', () => {
  it.each([
    ['one round', ONE_ROOM_FINAL, 'If the rooms of R1 play with different numbers'],
    ['two rounds', TWO_ROUNDS, 'If the rooms of R1 or X play with different numbers'],
    ['three rounds', HAND_GRAPH, 'If the rooms of R1, X or Y play with different numbers'],
  ])('%s', (_label, text, start) => {
    expect(noteOf(text)).toBe(`${start}, the fair cut shares their seats (★).`);
  });

  it('none for a graph with no such round (one room, or a room with its own places)', () => {
    expect(noteOf(ROOM_OF_ITS_OWN)).toBeNull();
  });
});
