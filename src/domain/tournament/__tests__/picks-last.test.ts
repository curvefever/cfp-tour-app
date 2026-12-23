import { describe, expect, it } from 'vitest';
import { bestPlaceChoice, bestPlaceTieKey } from '../best-place';
import { projectFutureRoundSlots, type ProjectedSlotLabel } from '../bracket';
import { drawCustomBracketPool } from '../custom-bracket-draw';
import { storedBeforeRulesVersion } from '../rule-versions';
import { resolveTournamentTie } from '../score-edits';
import type { PendingBracketSeed, TournamentState } from '../types';
import { A, graphText, scoreRooms } from './best-place-fixtures';
import { atBracketEntry, round5Scored } from './best-pick-fixtures';
import { indexOf, playToBracketEntry, pressed, scoreRound } from './dependency-play-fixtures';
import { withRulesVersion1 } from './play-through';
import { generated } from './test-fixtures';

/**
 * Rules version 2 seats the units a BEST line picked after every other arrival in rooms of any size
 * (`seedsPicksLastInEveryDraw`), not only where the seed lines draw the round; the Bracket's preview follows the rule.
 */

/** A pool entry from the source round 0, with a seed. */
const unit = (name: string, tierRank: number, extra: Partial<PendingBracketSeed> = {}) => ({
  name,
  tierRank,
  pct: 1,
  seed: tierRank + 1,
  from: 0,
  ...extra,
});

/** Two units of each of three places, and two picks of a 1st place: their names run against their race order. */
const POOL: PendingBracketSeed[] = [
  unit('Y', 0, { pick: 2 }),
  unit('Z', 0, { pick: 1 }),
  unit('A', 0),
  unit('B', 0),
  unit('C', 1),
  unit('D', 1),
  unit('E', 2),
  unit('F', 2),
];

function draw(
  pool: PendingBracketSeed[],
  picksLast: boolean,
  seedingOverride?: 'random',
): Array<{ name: string; room: number | null }> {
  return drawCustomBracketPool({
    pool,
    roomSizes: [4, 4],
    roomHistory: {},
    rounds: [],
    targetRoundIndex: 1,
    likelyAbsent: new Set(),
    searchWholeDraw: true,
    picksLast,
    seedingOverride,
  });
}

const names = (pool: PendingBracketSeed[], picksLast: boolean) => draw(pool, picksLast).map((u) => u.name);

describe('a Custom bracket pool drawn with its picks last', () => {
  it('seats the picks after every other unit, in their race order, one to a room', () => {
    const seats = draw(POOL, true);
    expect(seats.map((u) => u.name)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'Z', 'Y']);
    expect(new Set(seats.slice(-2).map((u) => u.room)).size).toBe(2);
    expect(names(POOL, false)).toEqual(['A', 'B', 'Y', 'Z', 'C', 'D', 'E', 'F']);
  });

  it('takes the picks of the earlier source round first when two BEST lines feed the round', () => {
    const pool = POOL.map((u) => {
      if (u.name === 'Z') return { ...u, from: 3, pick: 1 };
      return u.name === 'Y' ? { ...u, from: 2, pick: 1 } : u;
    });
    expect(names(pool, true).slice(-2)).toEqual(['Y', 'Z']);
  });

  it('does the same without seeds (no pooling phase)', () => {
    const unseeded = POOL.map(({ seed: _seed, ...rest }) => rest);
    expect(names(unseeded, true)).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'Z', 'Y']);
  });

  it('draws a pool with no pick, or only picks, as before', () => {
    const noPick = POOL.map(({ pick: _pick, ...rest }) => rest);
    const onlyPicks = POOL.map((u, index) => ({ ...u, pick: index + 1 }));
    expect(draw(noPick, true)).toEqual(draw(noPick, false));
    expect(draw(onlyPicks, true)).toEqual(draw(onlyPicks, false));
  });

  it('leaves a random override the same shuffle', () => {
    expect(draw(POOL, true, 'random')).toEqual(draw(POOL, false, 'random'));
  });
});

/** R2 takes places 1 and 3 of three rooms of R1 and the best two 2nd places. */
const TEAM_GRAPH = graphText(
  ['R1 = 3x4', 'R2 = 2x4', 'Final = 4 FINAL'],
  [
    'Qual: 1-12->R1',
    ...['A', 'B', 'C'].map((room) => `R1.${room}: 1->R2, 3->R2`),
    'R1.BEST: 2 OF 2->R2',
    'R2.A: 1-2->Final',
    'R2.B: 1-2->Final',
  ],
);

/** R2 takes places 1-2 and 4-5 of three rooms of R1 and the best two 3rd places. */
const FFA_GRAPH = graphText(
  ['R1 = 3x8', 'R2 = 2x7', 'Final = 8 FINAL'],
  [
    'Qual: 1-24->R1',
    ...['A', 'B', 'C'].map((room) => `R1.${room}: 1-2->R2, 4-5->R2`),
    'R1.BEST: 2 OF 3->R2',
    'R2.A: 1-4->Final',
    'R2.B: 1-4->Final',
  ],
);

const FFA = { gameFormat: 'ffa-individual', qualAdv: '24', waterfallGraph: FFA_GRAPH } as const;
const TEAMS = { gameFormat: 'team-2v2v2v2', qualAdv: '12', waterfallGraph: TEAM_GRAPH } as const;

/** A tournament of the current rules version at its first bracket round, drawn and not scored. */
function atR1(count: number, setup: typeof FFA | typeof TEAMS): TournamentState {
  const state = generated(count, {
    ...setup,
    scheduleLogic: 'waterfall-bracket',
    qualRoundsOverride: '3',
  });
  return playToBracketEntry({ ...state, started: true });
}

/** R1 scored and sent on: R2's seats in the order they were drawn, and the units R1's BEST line chose. */
function sendOnR1(scored: TournamentState) {
  const chosen = bestPlaceChoice(scored, indexOf(scored, 'R1'))?.chosen ?? [];
  const sent = pressed(scored);
  return { chosen, seats: sent.assignments[indexOf(sent, 'R2')] };
}

describe.each([
  { format: 'FFA', setup: FFA },
  { format: '2v2v2v2', setup: TEAMS },
])('$format: a round fed by room places and a BEST line', ({ setup }) => {
  it.each([31, 37, 43, 53])('at %i registered draws the 2 picks last, one to a room', (registered) => {
    const entry = atR1(registered, setup);
    const { chosen, seats } = sendOnR1(scoreRound(entry, indexOf(entry, 'R1')));
    expect(chosen).toHaveLength(2);
    expect(seats.slice(-2).map((u) => u.name)).toEqual(chosen);
    expect(new Set(seats.slice(-2).map((u) => u.room)).size).toBe(2);
    expect(seats.filter((u) => u.room === 1)).toHaveLength(seats.length / 2);
  });
});

describe('the organiser’s tie card', () => {
  it('draws its first choice before its second', () => {
    const entry = atR1(37, FFA);
    const r1 = indexOf(entry, 'R1');
    // Every room scored alike: the three 3rd places are level and two go on.
    const level = scoreRooms(entry, r1, [A, A, A]);
    const third = (room: number) => level.assignments[r1].filter((u) => u.room === room)[2].name;
    const key = bestPlaceTieKey(r1);
    const decided = resolveTournamentTie(resolveTournamentTie(level, key, third(3)), key, third(2));
    const { chosen, seats } = sendOnR1(decided);
    expect(chosen).toEqual([third(3), third(2)]);
    expect(seats.slice(-2).map((u) => u.name)).toEqual(chosen);
  });
});

describe('rules version 1', () => {
  it('draws the FFA round as before: each pick with the units of its place', () => {
    const entry = withRulesVersion1(atR1(37, FFA));
    const { seats } = sendOnR1(scoreRound(entry, indexOf(entry, 'R1')));
    expect(seats.map((u) => [u.name, u.room, u.pick ?? null])).toEqual([
      ['P13', 1, null],
      ['P17', 2, null],
      ['P18', 2, null],
      ['P16', 1, null],
      ['P15', 1, null],
      ['P2', 2, null],
      ['P11', 2, 1],
      ['P14', 1, 2],
      ['P10', 2, null],
      ['P27', 1, null],
      ['P12', 1, null],
      ['P21', 2, null],
      ['P8', 2, null],
      ['P7', 1, null],
    ]);
  });

  it('draws rooms of two as version 2 does', () => {
    const scored = round5Scored(atBracketEntry());
    const r6 = indexOf(scored, 'Round 6 Lower');
    expect(pressed(withRulesVersion1(scored)).assignments[r6]).toEqual(pressed(scored).assignments[r6]);
  });
});

/** A projected slot as a short tag: `R1.A4` a room's place, `BEST2` the second pick. */
function tag(slot: ProjectedSlotLabel): string {
  if (slot.kind === 'best-place') return `BEST${slot.pick}`;
  if (slot.kind !== 'waterfall-rank') throw new Error(`unexpected slot ${slot.kind}`);
  return `${slot.sourceLabel}.${String.fromCharCode(64 + slot.room)}${slot.rank}`;
}

const preview = (state: TournamentState, label: string): string[][] =>
  (projectFutureRoundSlots(state)[indexOf(state, label)] ?? []).map((room) => room.map(tag));

/** Rooms of two previewed without the picks' rank: no seed lines, each pick beside a Lower winner. */
const WITHOUT_PICK_RANK = [
  ['Round 5 Upper.A2', 'Round 5 Lower.A1'],
  ['Round 5 Upper.B2', 'Round 5 Lower.B1'],
  ['BEST1', 'Round 5 Lower.C1'],
  ['BEST2', 'Round 5 Lower.D1'],
];

describe('the Bracket’s preview', () => {
  it('previews the picks of Round 6 Lower as its last two seeds, where the draw then puts them', () => {
    const entry = atBracketEntry();
    const rooms = preview(entry, 'Round 6 Lower');
    expect(rooms).toEqual([
      ['Round 5 Upper.A2', 'BEST2'],
      ['Round 5 Upper.B2', 'BEST1'],
      ['Round 5 Lower.A1', 'Round 5 Lower.D1'],
      ['Round 5 Lower.B1', 'Round 5 Lower.C1'],
    ]);
    const sent = pressed(round5Scored(entry));
    for (const unit of sent.assignments[indexOf(sent, 'Round 6 Lower')]) {
      if (unit.pick !== undefined) expect(rooms[(unit.room ?? 0) - 1]).toContain(`BEST${unit.pick}`);
    }
  });

  it('previews a tournament without the best-pick mark as before', () => {
    const entry = atBracketEntry();
    const { bestPickSeedVersion: _mark, ...gamemodeConfig } = storedBeforeRulesVersion(entry.gamemodeConfig);
    expect(preview({ ...entry, gamemodeConfig }, 'Round 6 Lower')).toEqual(WITHOUT_PICK_RANK);
  });

  it('previews a version 1 round of larger rooms as before', () => {
    expect(preview(withRulesVersion1(atR1(37, FFA)), 'R2')).toEqual([
      ['BEST1', 'R1.A1', 'R1.C1', 'R1.B2', 'R1.A4', 'R1.A5', 'R1.B5'],
      ['BEST2', 'R1.B1', 'R1.A2', 'R1.C2', 'R1.B4', 'R1.C4', 'R1.C5'],
    ]);
  });
});
