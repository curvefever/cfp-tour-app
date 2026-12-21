import { storedBeforeRulesVersion } from '../../domain/tournament/rule-versions';
import { describe, expect, it } from 'vitest';
import { absentInRoom, absenteeLeavesCustomBracket } from '../../domain/tournament/absences';
import { answerAbsence } from '../../domain/tournament/absence-answers';
import { bestPlaceChoice } from '../../domain/tournament/best-place';
import { bracketFollowStatus, bracketRoundLabels } from '../../domain/tournament/bracket';
import { raceOutlook } from '../../domain/tournament/race-outlook';
import { computeRankings } from '../../domain/tournament/rankings';
import { roundExitRule, type RoomExitBand } from '../../domain/tournament/room-exits';
import { scoreKeysForPosition } from '../../domain/tournament/scoring';
import { describeStandings } from '../../domain/tournament/standings-display';
import type { TournamentState } from '../../domain/tournament/types';
import {
  A,
  B,
  C,
  BY_POOLING_PLACE,
  EXAMPLE,
  WITH_LOWER,
  scoreRooms,
  seatOf,
} from '../../domain/tournament/__tests__/best-place-fixtures';
import { atEntry, indexOf, pressed } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import { bracketLegend } from './bracket-legend';
import { roomExitLines } from '../tournament/components/exit-lines';
import { placeInRoom } from '../tournament/components/folded-round';
import { followBannerText } from '../tournament/components/follow-text';
import { luckyLoserNames } from './room-row-inputs';
import { absenteeFate, advanceResult, roomRowResult } from '../../domain/tournament/room-row-result';

/** What the Bracket draws for a best place: the row stripe and star, the exit pop-up, the follow banner and the legend. */

/** R4 with the given rooms scored, best first by seat: all three by default, fewer to leave rooms still playing. */
const scoredExample = (graph = EXAMPLE, rooms = [A, B, C]) => {
  const entry = withDependencyPlay(atEntry(37, graph));
  return scoreRooms(entry, indexOf(entry, 'R4'), rooms);
};

function bandsOfRoom(state: TournamentState, room: number): RoomExitBand[] {
  const rule = roundExitRule(state, indexOf(state, 'R4'));
  if (rule.kind !== 'per-room') throw new Error('not a per-room round');
  return rule.rooms[room - 1];
}

/** The row of the unit at a seat of R4, as the room card draws it. */
function rowOf(state: TournamentState, room: number, position: number, decided: boolean) {
  const roundIndex = indexOf(state, 'R4');
  const name = seatOf(state, room, position);
  const rule = roundExitRule(state, roundIndex);
  return roomRowResult({
    rule,
    bands: rule.kind === 'per-room' ? rule.rooms[room - 1] : [],
    rank: placeInRoom(state, roundIndex, room, name)?.place ?? 1,
    lucky: luckyLoserNames(state, roundIndex).includes(name),
    outlook: raceOutlook(state, roundIndex).get(name),
    pendingTie: false,
    roomComplete: true,
    roundDecided: decided,
  });
}

describe('the units a best place names, for the star', () => {
  it('are the chosen ones of the round', () => {
    const state = scoredExample();
    const r4 = indexOf(state, 'R4');
    expect(luckyLoserNames(state, r4)).toEqual(bestPlaceChoice(state, r4)?.chosen);
    expect(luckyLoserNames(state, r4)).toEqual([seatOf(state, 3, 5)]);
  });
});

describe('the rows of a room with a best place', () => {
  it('shows the 6ths as candidates, with an outline star, while their race is open', () => {
    // Rooms B and C are still playing: room A's 6th may still make it.
    const state = scoredExample(EXAMPLE, [A]);
    expect(rowOf(state, 1, 5, false)).toEqual({ result: 'candidate', star: 'candidate' });
  });

  it('shows a 6th out as soon as a better one fills the spot, and the others still candidates', () => {
    // Room B's 6th (76%) beats room A's (67%) for the one spot: A is out, B waits for room C.
    const state = scoredExample(EXAMPLE, [A, B]);
    expect(rowOf(state, 1, 5, false)).toEqual({ result: 'eliminate', star: null });
    expect(rowOf(state, 2, 5, false)).toEqual({ result: 'candidate', star: 'candidate' });
  });

  it('shows the chosen 6th through and the others out once every room is in, before the round is sent on', () => {
    const state = scoredExample();
    expect(rowOf(state, 3, 5, false)).toEqual({ result: advanceResult({}), star: 'lucky' });
    expect(rowOf(state, 1, 5, false)).toEqual({ result: 'eliminate', star: null });
    expect(rowOf(state, 2, 5, false)).toEqual({ result: 'eliminate', star: null });
  });

  it('shows the chosen one in its destination colour with the decided star, the others out', () => {
    const state = pressed(scoredExample());
    expect(rowOf(state, 3, 5, true)).toEqual({ result: advanceResult({}), star: 'lucky' });
    expect(rowOf(state, 1, 5, true)).toEqual({ result: 'eliminate', star: null });
    expect(rowOf(state, 2, 5, true)).toEqual({ result: 'eliminate', star: null });
  });

  it('shows the others in the colour of the round that takes them when a Lower round does', () => {
    const state = pressed(scoredExample(WITH_LOWER));
    expect(rowOf(state, 1, 5, true)).toEqual({ result: advanceResult({ group: 1 }), star: null });
    expect(rowOf(state, 3, 5, true).star).toBe('lucky');
  });

  it('leaves the places around it as they were', () => {
    const state = pressed(scoredExample());
    expect(rowOf(state, 1, 4, true)).toEqual({ result: advanceResult({}), star: null });
    expect(rowOf(state, 1, 6, true)).toEqual({ result: 'eliminate', star: null });
  });
});

describe('the exit pop-up of a room with a best place', () => {
  it('names the rule: how many of the rooms, where they go and where the others go', () => {
    const state = scoredExample();
    const lines = roomExitLines(bandsOfRoom(state, 1), bracketRoundLabels(state));
    expect(lines.map((line) => [line.places, line.where])).toEqual([
      ['1–5', '→ R5'],
      ['6 ★', 'best 1 of 3 → R5, else out'],
      ['7–8', 'out'],
    ]);
    expect(lines[1].tone).toBe('dashed');
  });

  it('says where the others go when a Lower round takes them', () => {
    const state = scoredExample(WITH_LOWER);
    const lines = roomExitLines(bandsOfRoom(state, 1), bracketRoundLabels(state));
    expect(lines[1].where).toBe('best 1 of 3 → R5, else → R5L');
  });
});

describe('the follow banner on a best place', () => {
  const followed = (state: TournamentState, key: string) =>
    followBannerText(state, bracketFollowStatus(state, key), describeStandings(state), key).detail;

  it('says the place is a chance while its race is open', () => {
    const state = scoredExample(EXAMPLE, [A]);
    expect(followed(state, seatOf(state, 1, 5))).toBe('R4 · Room A · 6th · best 6th? → R5');
  });

  it('says through or out as soon as the race is certain, before the round is sent on', () => {
    const state = scoredExample();
    expect(followed(state, seatOf(state, 3, 5))).toBe('R4 · Room C · 6th → R5');
    expect(followed(state, seatOf(state, 1, 5))).toBe('R4 · Room A · 6th out');
    const lower = scoredExample(WITH_LOWER);
    expect(followed(lower, seatOf(lower, 1, 5))).toBe('R4 · Room A · 6th → R5L');
  });

  it('says where each 6th goes once the round is sent on', () => {
    const lower = pressed(scoredExample(WITH_LOWER));
    expect(followed(lower, seatOf(lower, 1, 5))).toContain('6th → R5L');
    const out = pressed(scoredExample());
    expect(followed(out, seatOf(out, 1, 5))).toBe('Out in R4 · Room A · 6th');
  });
});

describe('the colour key with a best place', () => {
  it('has a Best of a place row with the star, and its rule in place of the fair cut text', () => {
    const legend = bracketLegend(scoredExample());
    expect(legend.rows.find((row) => row.name === 'Best of a place')).toMatchObject({
      tone: 'green',
      star: true,
    });
    expect(legend.luckyLosers).toBe(true);
    expect(legend.luckyText).toBe("The best of a place is chosen by score relative to the room's average.");
  });

  it('names each round ranked by pooling place, in words, in place of the score rule', () => {
    const state = withDependencyPlay(atEntry(31, BY_POOLING_PLACE, { gameFormat: 'individual-1v1' }));
    expect(bracketLegend(state).luckyText).toBe('R4: the best-placed loser goes on (by pooling place).');
  });
});

/** C7-1: the rows the Bracket draws red are the units Rankings counts out of the round, before and after it is sent on. */
describe.each([
  ['the rest out', EXAMPLE],
  ['the rest to a Lower round', WITH_LOWER],
])('the Bracket and Rankings agree on every unit of R4, %s', (_label, graph) => {
  const sets = (state: TournamentState, decided: boolean) => {
    const r4 = indexOf(state, 'R4');
    const redInBracket = new Set<string>();
    for (const room of [1, 2, 3]) {
      for (let position = 0; position < 8; position += 1) {
        const name = seatOf(state, room, position);
        if (rowOf(state, room, position, decided).result === 'eliminate') redInBracket.add(name);
      }
    }
    const outInRankings = new Set(
      (computeRankings(state)?.eliminatedList ?? [])
        .filter((entry) => entry.ri === r4)
        .map((entry) => entry.name),
    );
    return { redInBracket, outInRankings };
  };

  it('before the round is sent on', () => {
    // The 6ths not chosen are red (and out) as soon as the race is certain, which it is with every room in.
    const { redInBracket, outInRankings } = sets(scoredExample(graph), false);
    expect(redInBracket.size).toBe(graph === EXAMPLE ? 8 : 6);
    expect(outInRankings).toEqual(redInBracket);
  });

  it('after it is sent on', () => {
    const { redInBracket, outInRankings } = sets(pressed(scoredExample(graph)), true);
    expect(redInBracket.size).toBe(graph === EXAMPLE ? 8 : 6);
    expect(outInRankings).toEqual(redInBracket);
  });
});

/**
 * An absentee ranks after every present unit of its room, so in a room with absentees it can fall on the best
 * place. It then follows its room's own line, never the best place's: the Bracket and Rankings must agree.
 */
describe('an absentee that falls on the best place', () => {
  /** The graph with its BEST line and every room's line for R4 replaced. */
  const graphOf = (base: string, best: string, roomLine: string) =>
    base
      .replace(/R4.BEST: .*/u, `R4.BEST: ${best}`)
      .replace(/R4.([ABC]): .*/gu, (_line, room: string) => `R4.${room}: ${roomLine}`);

  /** R4 scored with the given absentees (seats of room A scored 0 and answered absent) and the other rooms as B and C. */
  const withAbsentees = (graph: string, roomA: number[], absentSeats: number[]) => {
    const entry = withDependencyPlay(atEntry(37, graph));
    const r4 = indexOf(entry, 'R4');
    const scored = scoreRooms(entry, r4, [roomA, B, C]);
    const keys = absentSeats.map(
      (position) => scoreKeysForPosition({ roundIndex: r4, room: 1, position })[0],
    );
    return answerAbsence(scored, keys, 'absent');
  };

  /** The row of an absentee as the room card draws it (`RoomCard`): ranked after the present units of its room. */
  function absenteeRow(state: TournamentState, name: string) {
    const roundIndex = indexOf(state, 'R4');
    const round = state.rounds[roundIndex];
    const rule = roundExitRule(state, roundIndex);
    const absent = absentInRoom(state, roundIndex, 1);
    const rank = 8 - absent.length + absent.indexOf(name);
    const leaves = absenteeLeavesCustomBracket(state, round, 1, 8, rank);
    return roomRowResult({
      rule,
      bands: rule.kind === 'per-room' ? rule.rooms[0] : [],
      rank: rank + 1,
      absentee: absenteeFate(round, leaves),
      lucky: false,
      pendingTie: false,
      roomComplete: true,
      roundDecided: false,
    });
  }

  const rankedOut = (state: TournamentState) =>
    new Set(
      (computeRankings(state)?.eliminatedList ?? [])
        .filter((entry) => entry.ri === indexOf(state, 'R4'))
        .map((entry) => entry.name),
    );

  it('is out in the Bracket and in Rankings, with no star, when the rest of the place go out', () => {
    // Room A has two absentees: the first falls on rank 7, the best place of 1 OF 7; a present 7th (room B's) goes.
    const state = withAbsentees(
      graphOf(EXAMPLE, '1 OF 7->R5', '1-5->R5, 6-8->eliminated'),
      [80, 70, 60, 50, 40, 30, 0, 0],
      [6, 7],
    );
    const [onBest, last] = absentInRoom(state, indexOf(state, 'R4'), 1);
    expect(bestPlaceChoice(state, indexOf(state, 'R4'))?.chosen).toEqual([seatOf(state, 2, 6)]);
    expect(absenteeRow(state, onBest)).toEqual({ result: 'eliminate', star: null });
    expect(absenteeRow(state, last)).toEqual({ result: 'eliminate', star: null });
    expect(rankedOut(state).has(onBest)).toBe(true);
    expect(rankedOut(state).has(last)).toBe(true);
  });

  it('is out in both when the tournament routes absentees by their own rank (absence version 1)', () => {
    // Before version 2 an absentee is routed by its bare rank: on the best place it follows its room's line, out.
    const v2 = withAbsentees(
      graphOf(EXAMPLE, '1 OF 7->R5', '1-5->R5, 6-8->eliminated'),
      [80, 70, 60, 50, 40, 30, 0, 0],
      [6, 7],
    );
    const state = {
      ...v2,
      gamemodeConfig: { ...storedBeforeRulesVersion(v2.gamemodeConfig), absenceVersion: 1 as const },
    };
    const [onBest] = absentInRoom(state, indexOf(state, 'R4'), 1);
    expect(absenteeRow(state, onBest)).toEqual({ result: 'eliminate', star: null });
    expect(rankedOut(state).has(onBest)).toBe(true);
  });

  it('is in the colour of the round that takes the rest of the place, and not out, when it is the last place', () => {
    // One absentee in room A falls on rank 8: the best place of 1 OF 8, and the room's last place, which goes to R5L.
    const state = withAbsentees(
      graphOf(WITH_LOWER, '1 OF 8->R5', '1-5->R5, 6-7->eliminated, 8->R5L'),
      [80, 70, 60, 50, 40, 30, 20, 0],
      [7],
    );
    const [absentee] = absentInRoom(state, indexOf(state, 'R4'), 1);
    expect(bestPlaceChoice(state, indexOf(state, 'R4'))?.chosen).toEqual([seatOf(state, 2, 7)]);
    expect(absenteeRow(state, absentee)).toEqual({ result: advanceResult({ group: 1 }), star: null });
    expect(rankedOut(state).has(absentee)).toBe(false);
  });
});
