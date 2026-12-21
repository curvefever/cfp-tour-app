import { describe, expect, it } from 'vitest';
import { answerAbsence } from '../absence-answers';
import { hasPendingTies } from '../advancement';
import { bestPlaceChoice, bestPlaceTieKey } from '../best-place';
import { fairCutResultOf, fairCutTies } from '../fair-cut';
import { raceOutlook, type RaceOutlook } from '../race-outlook';
import { roomTieKey } from '../scoring';
import { resolveTournamentTie } from '../score-edits';
import type { TournamentState } from '../types';
import {
  A,
  B,
  C,
  BY_POOLING_PLACE,
  EXAMPLE,
  ZEROS,
  graphText,
  rooms as roomLines,
  scoreRooms,
  scoreRoomsOfTwo,
  seatOf,
  seeded,
} from './best-place-fixtures';
import { layered31Lower, STRONG_FIFTH, WEAK_FOURTH } from './custom-fair-cut-fixtures';
import { atEntry, indexOf, pressed } from './dependency-play-fixtures';
import {
  SE_2V2V2V2,
  SE_FFA,
  firstEliminationIndex,
  generate,
  mulberry32,
  randomScores,
  scoreRooms as scoreSeated,
  seatRound,
  type Setup,
} from './fair-cut-fixtures';
import { withDependencyPlay } from './qual-waterfall';

/**
 * Who of a race's candidates is certain while the round is played (`race-outlook.ts`): worked examples first, then the
 * property that a unit called through or beaten is never wrong, whatever the rooms still playing bring.
 */

const outlookOf = (
  state: TournamentState,
  roundIndex: number,
  names: string[],
): Array<RaceOutlook | undefined> => {
  const outlook = raceOutlook(state, roundIndex);
  return names.map((name) => outlook.get(name));
};

describe('a best of a place, 2 spots over four rooms', () => {
  // Four rooms of 8, the best 2 of the 6th places go on. The 6th places' shares fall from room A to room C.
  const FOUR_ROOMS = graphText(
    ['R4 = 4x8', 'R5 = 2x7', 'Final = 8 FINAL'],
    [
      'Qual: 1-32->R4',
      ...roomLines('A', 'B', 'C', 'D').map((line) => line.replace('1-5->R5, 6-8', '1-3->R5, 4-8')),
      'R4.BEST: 2 OF 6->R5',
      'R5.A: 1-4->Final, 5-7->eliminated',
      'R5.B: 1-4->Final, 5-7->eliminated',
    ],
  );
  const entry = withDependencyPlay(atEntry(37, FOUR_ROOMS));
  const r4 = indexOf(entry, 'R4');
  const sixth = (score: number) => [80, 70, 60, 50, 40, score, 20, 10];
  const seat = (state: TournamentState, room: number) => seatOf(state, room, 5);

  it('calls the best through, the third out and the second undecided while room D still plays', () => {
    const state = scoreRooms(entry, r4, [sixth(36), sixth(30), sixth(25), []]);
    expect(
      outlookOf(
        state,
        r4,
        [1, 2, 3].map((room) => seat(state, room)),
      ),
    ).toEqual(['through', 'undecided', 'beaten']);
  });

  it('keeps every candidate of the room still playing undecided', () => {
    const state = scoreRooms(entry, r4, [sixth(36), sixth(30), sixth(25), sixth(22).slice(0, 3)]);
    expect(raceOutlook(state, r4).get(seat(state, 4))).toBe('undecided');
  });

  it('is final once room D is in: the two best through, the others out', () => {
    const state = scoreRooms(entry, r4, [sixth(36), sixth(30), sixth(25), sixth(22)]);
    expect(
      outlookOf(
        state,
        r4,
        [1, 2, 3, 4].map((room) => seat(state, room)),
      ),
    ).toEqual(['through', 'through', 'beaten', 'beaten']);
  });
});

describe('a best of a place on the example (3 rooms of 8, 1 spot)', () => {
  const entry = withDependencyPlay(atEntry(37, EXAMPLE));
  const r4 = indexOf(entry, 'R4');
  const sixths = (state: TournamentState) => [1, 2, 3].map((room) => seatOf(state, room, 5));

  it('has nothing certain before any room is in, no outlook on a round without a race, and none once the round is sent on', () => {
    expect(outlookOf(entry, r4, sixths(entry))).toEqual(['undecided', 'undecided', 'undecided']);
    expect(raceOutlook(entry, indexOf(entry, 'R5')).size).toBe(0);
    expect(raceOutlook(pressed(scoreRooms(entry, r4, [A, B, C])), r4).size).toBe(0);
  });

  it('calls the one that a better one passed out as soon as it is certain, the others undecided', () => {
    // Room B (76%) beats room A (67%) for the one spot; room C is still to come.
    const state = scoreRooms(entry, r4, [A, B, []]);
    expect(outlookOf(state, r4, sixths(state))).toEqual(['beaten', 'undecided', 'undecided']);
  });

  it('names the chosen one through and the others out once every room is in, and Next Round agrees', () => {
    const state = scoreRooms(entry, r4, [A, B, C]);
    expect(outlookOf(state, r4, sixths(state))).toEqual(['beaten', 'beaten', 'through']);
    const sent = pressed(state);
    expect(sent.assignments[indexOf(sent, 'R5')].map((unit) => unit.name)).toContain(seatOf(sent, 3, 5));
  });

  it('does not wait for a room too small to have the place: the 6th of room B is through with a room of 5 still playing', () => {
    // Rooms of 8, 8 and 5: the room of 5 has no 6th seat, so only A and B bring a candidate.
    const small: TournamentState = {
      ...entry,
      rounds: entry.rounds.map((round, index) => (index === r4 ? { ...round, rooms: [8, 8, 5] } : round)),
      assignments: entry.assignments.map((seats, index) => {
        if (index !== r4) return seats;
        const third = seats.filter((seat) => seat.room === 3);
        return seats.filter((seat) => seat.room !== 3 || third.indexOf(seat) < 5);
      }),
    };
    const state = scoreRooms(small, r4, [A, B, []]);
    expect(state.assignments[r4].filter((seat) => seat.room === 3)).toHaveLength(5);
    expect(outlookOf(state, r4, [seatOf(state, 1, 5), seatOf(state, 2, 5)])).toEqual(['beaten', 'through']);
  });

  it('holds two exactly level candidates at the last spot undecided, before the organiser picks', () => {
    const state = scoreRooms(entry, r4, [A, B, B]);
    // A is behind both; B and C share the one spot. The tie card is open.
    expect(hasPendingTies(state, r4)).toBe(true);
    expect(outlookOf(state, r4, sixths(state))).toEqual(['beaten', 'undecided', 'undecided']);
  });

  it('settles them once the organiser has picked: the pick through, the other out', () => {
    const tied = scoreRooms(entry, r4, [A, B, B]);
    const picked = resolveTournamentTie(tied, bestPlaceTieKey(r4), seatOf(tied, 3, 5));
    expect(hasPendingTies(picked, r4)).toBe(false);
    expect(outlookOf(picked, r4, sixths(picked))).toEqual(['beaten', 'beaten', 'through']);
  });

  it('calls a level pair through when both fit, and out when neither does', () => {
    // Two spots: B and C, level, rank 1st and 2nd; A is 3rd.
    const state = scoreRooms(tiedCount(entry, r4, 2), r4, [A, B, B]);
    expect(outlookOf(state, r4, sixths(state))).toEqual(['beaten', 'through', 'through']);
  });

  it('puts an all-zero room after every scored one, and two of them level with each other', () => {
    // An all-zero room has its 0s answered "played" and, its eight units level, the organiser's order for the room.
    const zeroRoom = (state: TournamentState, room: number): TournamentState => {
      const seats = Array.from({ length: 8 }, (_, position) => position);
      const answered = answerAbsence(
        state,
        seats.map((position) => `r${r4}-rm${room}-p${position}`),
        'played',
      );
      const order = seats.slice(0, 7).map((position) => seatOf(state, room, position));
      const key = roomTieKey(r4, room, { score: 0 });
      return { ...answered, tieResolutions: { ...answered.tieResolutions, [key]: order } };
    };
    const one = zeroRoom(scoreRooms(entry, r4, [A, B, ZEROS]), 3);
    expect(outlookOf(one, r4, sixths(one))).toEqual(['beaten', 'through', 'beaten']);
    // Two all-zero rooms share the last of two spots: nothing separates them, the card is open.
    const two = zeroRoom(zeroRoom(scoreRooms(tiedCount(entry, r4, 2), r4, [A, ZEROS, ZEROS]), 2), 3);
    expect(outlookOf(two, r4, sixths(two))).toEqual(['through', 'undecided', 'undecided']);
  });

  it('holds a room with a 0 nobody has answered about, and settles it once the answer is in', () => {
    // Room C's 6th scored 0: its absence is asked, so the room is not settled and may still bring a better candidate.
    const zero = scoreRooms(entry, r4, [A, B, [85, 70, 60, 50, 40, 0, 15, 8]]);
    // Its 6th is not listed until the question is answered, but the room still counts as one that may bring a candidate.
    expect(outlookOf(zero, r4, sixths(zero))).toEqual(['beaten', 'undecided', undefined]);
    const absent = answerAbsence(zero, [`r${r4}-rm3-p5`], 'absent');
    expect(outlookOf(absent, r4, sixths(absent)).slice(0, 2)).toEqual(['beaten', 'through']);
  });

  it('holds a room with an unresolved tie inside it, and settles it once the organiser has resolved it', () => {
    // Room A's 7th and 8th are level: the room is not settled, so its 6th stays undecided though it is behind, and room A may still bring a better one.
    const level = [80, 70, 60, 50, 40, 30, 15, 15];
    const state = scoreRooms(entry, r4, [level, B, C]);
    expect(outlookOf(state, r4, sixths(state))).toEqual(['undecided', 'beaten', 'undecided']);
    const key = roomTieKey(r4, 1, { score: 15 });
    const resolved = { ...state, tieResolutions: { ...state.tieResolutions, [key]: [seatOf(state, 1, 6)] } };
    expect(outlookOf(resolved, r4, sixths(resolved))).toEqual(['beaten', 'beaten', 'through']);
  });
});

/** The state with the round's best line asking for `count` of the place. */
function tiedCount(state: TournamentState, roundIndex: number, count: number): TournamentState {
  return {
    ...state,
    rounds: state.rounds.map((round, index) =>
      index === roundIndex && round.waterfallBest
        ? { ...round, waterfallBest: { ...round.waterfallBest, count } }
        : round,
    ),
  };
}

describe('a best of a place by pooling place', () => {
  const start = withDependencyPlay(atEntry(31, BY_POOLING_PLACE, { gameFormat: 'individual-1v1' }));
  const r4 = indexOf(start, 'R4');
  const withoutRoom = (state: TournamentState, room: number): TournamentState => ({
    ...state,
    scores: Object.fromEntries(
      Object.entries(state.scores).filter(([key]) => !key.startsWith(`r${r4}-rm${room}-`)),
    ),
  });

  it('ranks by the pooling place whatever the scores: the 4th seed through once every room is in', () => {
    const state = scoreRoomsOfTwo(start);
    expect(
      outlookOf(
        state,
        r4,
        [4, 5, 6].map((seed) => seeded(state, seed)),
      ),
    ).toEqual(['through', 'beaten', 'beaten']);
  });

  it('calls the worse places out while the room of the best-placed loser is still playing', () => {
    // The 4th seed's room (room C) is still to come: seed 6 is behind seed 5 and out; seed 5 may still be passed.
    const state = withoutRoom(scoreRoomsOfTwo(start), 3);
    expect(
      outlookOf(
        state,
        r4,
        [5, 6].map((seed) => seeded(state, seed)),
      ),
    ).toEqual(['undecided', 'beaten']);
  });

  it('gives no tie, so nobody stays undecided with every room in', () => {
    const state = scoreRoomsOfTwo(start);
    expect([...raceOutlook(state, r4).values()]).not.toContain('undecided');
    expect(bestPlaceChoice(state, r4)?.tie).toBeNull();
  });
});

describe('the lucky-loser race with two room sizes (2v2v2v2 at 31: 7 rooms of 4 and 1 of 3)', () => {
  const base = generate('2v2v2v2 31', 31, SE_2V2V2V2);
  const index = firstEliminationIndex(base);
  const seated = { ...seatRound(base, index), curRound: index };
  // Each room of 4 has its own 4th-place share; the room of 3 comes last.
  const FOURS = [
    [40, 30, 20, 10],
    [35, 30, 25, 10],
    [32, 28, 22, 18],
    [45, 25, 18, 12],
    [38, 27, 21, 14],
    [33, 29, 22, 16],
    [60, 20, 12, 8],
  ];
  const THREE = [50, 30, 20];
  const fourths = (state: TournamentState) => {
    const group = fairCutResultOf(state, index)?.groups.find((entry) => entry.size === 4);
    return (group?.candidates ?? []).map((unit) => unit.name);
  };

  it('shares 2 to 3 spots over the seven 4ths: the best through, the rest by what the last room can bring', () => {
    const six = scoreSeated(seated, index, [...FOURS.slice(0, 6), [], []]);
    const names = fourths(six);
    const outlook = raceOutlook(six, index);
    // Six rooms of 4 are in, the seventh is still to come; the 4ths of the scored rooms best first.
    const listed = names.map((name) => outlook.get(name));
    const scoredFirst = listed.filter((value) => value !== undefined);
    expect(scoredFirst.slice(0, 1)).toEqual(['through']);
    expect(scoredFirst).toContain('beaten');
    expect(scoredFirst).toContain('undecided');
  });

  it('has the same result as the cut with every room in', () => {
    const all = scoreSeated(seated, index, [...FOURS, THREE]);
    const outlook = raceOutlook(all, index);
    const lucky = new Set(fairCutResultOf(all, index)?.luckyNames);
    expect(outlook.size).toBeGreaterThan(0);
    for (const [name, value] of outlook) expect(value).toBe(lucky.has(name) ? 'through' : 'beaten');
  });

  it('holds seven exactly level 4ths undecided while the card is open, then settles them once the organiser has picked', () => {
    const level = scoreSeated(seated, index, [...FOURS.map(() => [40, 30, 20, 10]), [50, 30, 20]]);
    const [card] = fairCutTies(level, index);
    expect(card.players).toHaveLength(7);
    expect(card.spots).toBe(2);
    const open = raceOutlook(level, index);
    expect(fourths(level).map((name) => open.get(name))).toEqual(Array(7).fill('undecided'));
    // The organiser picks one of the seven, then a second: the two are through and the five out.
    const onePick = resolveTournamentTie(level, card.key, card.players[0].name);
    expect(hasPendingTies(onePick, index)).toBe(true);
    const picked = resolveTournamentTie(onePick, card.key, card.players[1].name);
    expect(hasPendingTies(picked, index)).toBe(false);
    const settled = raceOutlook(picked, index);
    const through = fourths(picked).filter((name) => settled.get(name) === 'through');
    expect(through.sort()).toEqual([card.players[0].name, card.players[1].name].sort());
    expect(fourths(picked).filter((name) => settled.get(name) === 'beaten')).toHaveLength(5);
  });

  it('holds the 3-room’s candidate undecided while its room plays, whatever the 4s do', () => {
    const four = scoreSeated(seated, index, [...FOURS, []]);
    const three = fairCutResultOf(four, index)?.groups.find((entry) => entry.size === 3);
    for (const unit of three?.candidates ?? [])
      expect(raceOutlook(four, index).get(unit.name)).toBe('undecided');
  });
});

/**
 * The property the outlook exists for: a unit called through or beaten stays so as rooms come in, and is what every way
 * the rooms still playing can end gives. `score` writes a list of per-room scores (an empty list leaves the room unscored).
 */
interface Race {
  label: string;
  base: TournamentState;
  roundIndex: number;
  sizes: number[];
  score: (state: TournamentState, perRoom: number[][]) => TournamentState;
}

const chosenOf = (state: TournamentState, roundIndex: number): Set<string> =>
  new Set(
    state.rounds[roundIndex].waterfallBest
      ? bestPlaceChoice(state, roundIndex)?.chosen
      : fairCutResultOf(state, roundIndex)?.luckyNames,
  );

function shuffled(count: number, seed: number): number[] {
  const random = mulberry32(seed);
  const order = Array.from({ length: count }, (_, index) => index);
  for (let index = count - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [order[index], order[other]] = [order[other], order[index]];
  }
  return order;
}

function expectNeverWrong({ base, roundIndex, sizes, score }: Race, seed: number): void {
  const finalScores = randomScores(sizes, seed);
  const known = new Map<string, RaceOutlook>();
  const scored: number[][] = sizes.map(() => []);
  for (const room of shuffled(sizes.length, seed)) {
    scored[room] = finalScores[room];
    const outlook = raceOutlook(score(base, scored), roundIndex);
    for (const [name, value] of known) expect(outlook.get(name)).toBe(value);
    for (const [name, value] of outlook) if (value !== 'undecided') known.set(name, value);
    // Every way the rooms still playing can end.
    for (const completion of [1, 2, 3]) {
      const rest = randomScores(sizes, seed * 100 + completion);
      const ended = score(
        base,
        scored.map((list, index) => (list.length > 0 ? list : rest[index])),
      );
      const chosen = chosenOf(ended, roundIndex);
      for (const [name, value] of outlook) {
        if (value === 'through') expect(chosen.has(name)).toBe(true);
        if (value === 'beaten') expect(chosen.has(name)).toBe(false);
      }
    }
  }
  // Every room in: the result is Next Round's, and nobody is undecided unless a tie card is open.
  const last = score(base, finalScores);
  const chosen = chosenOf(last, roundIndex);
  const outlook = raceOutlook(last, roundIndex);
  const open = hasPendingTies(last, roundIndex);
  for (const [name, value] of outlook) {
    if (value === 'undecided') expect(open).toBe(true);
    else expect(value === 'through').toBe(chosen.has(name));
  }
}

const generated = (label: string, count: number, setup: Setup): Race => {
  const state = generate(label, count, setup);
  const roundIndex = firstEliminationIndex(state);
  const seated = { ...seatRound(state, roundIndex), curRound: roundIndex };
  return {
    label,
    base: seated,
    roundIndex,
    sizes: state.rounds[roundIndex].rooms,
    score: (current, perRoom) => scoreSeated(current, roundIndex, perRoom),
  };
};

const SHARED_FINAL_FFA: Setup = {
  gameFormat: 'ffa-individual',
  scheduleLogic: 'double-elimination-shared-final',
  poolingPhase: 'none',
};

const layered = ((): Race => {
  const { entered, lower, roomA, roomB } = layered31Lower();
  return {
    label: 'a Custom bracket round the fair cut shares (layered 31, Round 4 - Lower)',
    base: entered,
    roundIndex: lower,
    sizes: [roomA.length, roomB.length],
    score: (current, perRoom) => scoreSeated(current, lower, perRoom),
  };
})();

const withBest = ((): Race => {
  const entered = withDependencyPlay(atEntry(37, EXAMPLE));
  const r4 = indexOf(entered, 'R4');
  return {
    label: 'a Custom bracket round with a BEST line (R4 of the example)',
    base: entered,
    roundIndex: r4,
    sizes: [8, 8, 8],
    score: (current, perRoom) => scoreRooms(current, r4, perRoom),
  };
})();

describe('a unit once through or beaten never changes, and is what Next Round gives', () => {
  const races: Race[] = [
    ...[31, 37, 43, 53].map((count) => generated(`FFA ${count}`, count, SE_FFA)),
    ...[31, 37].map((count) => generated(`2v2v2v2 ${count}`, count, SE_2V2V2V2)),
    generated('FFA 37 double elimination winners round', 37, SHARED_FINAL_FFA),
    layered,
    withBest,
  ];

  it.each(races.map((race) => [race.label, race] as const))('%s', (_label, race) => {
    for (const seed of [1, 2, 3, 4]) expectNeverWrong(race, seed);
  });

  it('is no luckier on a hard case: the layered bracket with a strong 5th and a weak 4th', () => {
    const state = layered.score(layered.base, [STRONG_FIFTH, WEAK_FOURTH]);
    expect(raceOutlook(state, layered.roundIndex).size).toBe(2);
    expect([...raceOutlook(state, layered.roundIndex).values()]).not.toContain('undecided');
  });
});
