import { describe, expect, it } from 'vitest';
import { answerAbsence, markStillAbsent, stillAbsentRounds } from '../absence-answers';
import { absentInRoom, seatScoreKeys } from '../absences';
import { ONE_SCORE_PER_TEAM } from '../formats';
import { declareAbsent } from '../declared-absences';
import { likelyAbsentInRound } from '../likely-absentees';
import { setRoundScore } from '../score-edits';
import { roomMatch } from '../match-format';
import { isRoomScored } from '../scoring';
import type { TournamentState } from '../types';
import { afterRoundOne, pickAbsent } from './absentee-fixtures';
import { atEntry, indexOf, pressed, scoreRound } from './dependency-play-fixtures';
import { buildState } from './play-through';
import { withDependencyPlay } from './qual-waterfall';
import { swiss } from './swiss-source-fixtures';
import { UPPER_LOWER_GRAPH } from './upper-lower-graph';

/**
 * "Still absent": the units expected missing from a round in play are marked absent in one click, which writes the 0s
 * and the answers the organiser would have typed by hand.
 */

type Setup = NonNullable<Parameters<typeof buildState>[0]['setup']>;

const QUAL_FOUR: Setup = {
  poolingPhase: 'qual-table',
  qualRoundsOverride: '4',
  nonCountingRounds: '0',
  qualAdv: '24',
};

const started = (count: number, teams: boolean, setup: Setup): TournamentState =>
  buildState({ label: 'still-absent', count, teams, setup }) as TournamentState;

/** Round 1 scored with `count` units answered absent, then Next Round: those units are expected missing from round 2. */
function expectedAbsentees(start: TournamentState, count: number) {
  const absent = pickAbsent(start, count);
  const state = pressed(afterRoundOne(start, absent));
  return { state, absent };
}

/** The seat of a unit in round 2 (index 1): its room and place. */
function seatInRoundTwo(state: TournamentState, unit: string) {
  const seated = (state.assignments[1] ?? []).filter((entry) => entry.room !== null);
  const entry = seated.find((candidate) => candidate.name === unit) as { room: number };
  const position = seated
    .filter((other) => other.room === entry.room)
    .findIndex((other) => other.name === unit);
  return { room: entry.room, position };
}

/** What the organiser would do by hand: a 0 under every key of the seat, answered absent. */
function byHand(state: TournamentState, units: string[]): TournamentState {
  return units.reduce((current, unit) => {
    const { room, position } = seatInRoundTwo(current, unit);
    const keys = seatScoreKeys(current, 1, room, position);
    // Typed as the score boxes do (`setRoundScore`), then answered.
    const zeroed = keys.reduce((typed, key) => setRoundScore(typed, key, 0, 1, room), current);
    return answerAbsence(zeroed, keys, 'absent');
  }, state);
}

describe.each([
  ['FFA 37, three rooms', () => started(37, false, QUAL_FOUR), 3],
  ['1v1 Swiss 31', () => swiss(31, { gameFormat: 'individual-1v1' }), 2],
  [
    '2v2v2v2 sum of members, 13 teams',
    () => started(13, true, { gameFormat: 'team-2v2v2v2', ...QUAL_FOUR, qualAdv: '8' }),
    2,
  ],
  [
    '4v4 sum of members, 12 teams',
    () => started(12, true, { gameFormat: 'team-4v4', ...QUAL_FOUR, qualAdv: '8' }),
    2,
  ],
])('%s', (_label, build, count) => {
  const { state, absent } = expectedAbsentees(build(), count);

  it('the expected absentees are seated and can be marked', () => {
    const marked = stillAbsentRounds(state);
    for (const unit of absent) expect(marked.get(unit)).toBe(1);
    expect(likelyAbsentInRound(state, 1).size).toBeGreaterThanOrEqual(count);
  });

  it('marks them absent exactly as typing their 0s and answering by hand would', () => {
    const result = markStillAbsent(state, absent);
    expect(result).toEqual(byHand(state, absent));
    for (const unit of absent) {
      const { room } = seatInRoundTwo(state, unit);
      expect(absentInRoom(result, 1, room)).toContain(unit);
    }
  });

  it('a second press changes nothing', () => {
    const once = markStillAbsent(state, absent);
    expect(markStillAbsent(once, absent)).toBe(once);
    expect(stillAbsentRounds(once).size).toBe(0);
  });

  it('marks only the units it is given', () => {
    const [first, ...rest] = absent;
    const result = markStillAbsent(state, [first]);
    const { room, position } = seatInRoundTwo(result, rest[0]);
    expect(seatScoreKeys(result, 1, room, position).every((key) => result.scores[key] === undefined)).toBe(
      true,
    );
  });
});

describe('a seat that is not touched', () => {
  const { state, absent } = expectedAbsentees(started(37, false, QUAL_FOUR), 3);
  const keyOf = (unit: string) => {
    const { room, position } = seatInRoundTwo(state, unit);
    return seatScoreKeys(state, 1, room, position)[0];
  };

  it('a seat with a score above 0', () => {
    const typed = { ...state, scores: { ...state.scores, [keyOf(absent[0])]: 12 } };
    const result = markStillAbsent(typed, absent);
    expect(result.scores[keyOf(absent[0])]).toBe(12);
    expect(result.absences[keyOf(absent[0])]).toBeUndefined();
    expect(result.absences[keyOf(absent[1])]).toBe('absent');
  });

  it('a seat answered played', () => {
    const key = keyOf(absent[0]);
    const played = answerAbsence({ ...state, scores: { ...state.scores, [key]: 0 } }, [key], 'played');
    const result = markStillAbsent(played, absent);
    expect(result.absences[key]).toBe('played');
    expect(result.absences[keyOf(absent[2])]).toBe('absent');
  });

  it('a unit that is not expected missing', () => {
    const present = (state.assignments[1] ?? []).find(
      (entry) => entry.room !== null && !absent.includes(entry.name),
    ) as { name: string };
    expect(markStillAbsent(state, [present.name])).toBe(state);
  });
});

describe('two expected absentees who meet (1v1 Swiss 31)', () => {
  it('both marked: the room is scored with nobody ahead', () => {
    const { state } = expectedAbsentees(swiss(31, { gameFormat: 'individual-1v1' }), 2);
    const meeting = (state.assignments[1] ?? []).find(
      (entry) => entry.room !== null && likelyAbsentInRound(state, 1, entry.room).size === 2,
    );
    expect(meeting?.room).toBeDefined();
    const room = meeting?.room as number;
    const both = [...likelyAbsentInRound(state, 1, room)];
    const result = markStillAbsent(state, both);
    expect(absentInRoom(result, 1, room).sort()).toEqual(both.sort());
    expect(isRoomScored(result, 1, room)).toBe(true);
  });
});

describe('dependency play with two rounds in play (Custom bracket of 43)', () => {
  const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
  const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
  const seated = (roundIndex: number) =>
    (entry.assignments[roundIndex] ?? []).filter((candidate) => candidate.room !== null)[3].name;
  const declared = declareAbsent(declareAbsent(entry, seated(r4u)), seated(r4l));

  it('marks a unit in each round in play, each in its own seat', () => {
    const rounds = stillAbsentRounds(declared);
    const result = markStillAbsent(declared, [seated(r4u), seated(r4l)]);
    for (const [unit, roundIndex] of rounds) {
      const room = (declared.assignments[roundIndex] ?? []).find((candidate) => candidate.name === unit)
        ?.room as number;
      if ([seated(r4u), seated(r4l)].includes(unit))
        expect(absentInRoom(result, roundIndex, room)).toContain(unit);
    }
    expect(rounds.get(seated(r4u))).toBe(r4u);
    expect(rounds.get(seated(r4l))).toBe(r4l);
  });
});

describe('One score per team (2v2v2v2, 13 teams)', () => {
  const setup: Setup = {
    gameFormat: 'team-2v2v2v2',
    teamScoringRule: ONE_SCORE_PER_TEAM,
    ...QUAL_FOUR,
    qualAdv: '8',
  };
  const { state, absent } = expectedAbsentees(started(13, true, setup), 2);

  it('marks the team with one 0, as typing it would', () => {
    const result = markStillAbsent(state, absent);
    expect(result).toEqual(byHand(state, absent));
    const { room, position } = seatInRoundTwo(state, absent[0]);
    expect(seatScoreKeys(state, 1, room, position)).toHaveLength(1);
    expect(absentInRoom(result, 1, room)).toContain(absent[0]);
  });
});

describe('Best of 3 (2v2 Swiss, 13 teams)', () => {
  const setup: Setup = {
    gameFormat: 'team-2v2',
    poolingPhase: 'swiss',
    poolingBestOf: '3',
    oddCountStrategy: 'bye',
  };
  // The round has three games: the 0s of round 1 are typed in every game.
  const start = started(13, true, setup);
  const absent = pickAbsent(start, 2);
  const state = pressed(
    absent.reduce(
      (current, unit) => {
        const seated = (current.assignments[0] ?? []).filter((entry) => entry.room !== null);
        const room = seated.find((entry) => entry.name === unit)?.room as number;
        const position = seated
          .filter((entry) => entry.room === room)
          .findIndex((entry) => entry.name === unit);
        const keys = seatScoreKeys(current, 0, room, position);
        const zeroed = {
          ...current,
          scores: { ...current.scores, ...Object.fromEntries(keys.map((key) => [key, 0])) },
        };
        return answerAbsence(zeroed, keys, 'absent');
      },
      scoreRound(start, 0),
    ),
  );

  it('writes a 0 under every member of every game of the round, as the match may need any of them', () => {
    const { room, position } = seatInRoundTwo(state, absent[0]);
    const keys = seatScoreKeys(state, 1, room, position);
    expect(keys).toHaveLength(2 * 3);
    const result = markStillAbsent(state, absent);
    for (const key of keys) {
      expect(result.scores[key]).toBe(0);
      expect(result.absences[key]).toBe('absent');
    }
  });

  /** The room of the first absentee: the two of them meet, so the room has two seats. */
  const roomOf = (unit: string) => seatInRoundTwo(state, unit).room;

  it('both absent: the room is scored with no winner', () => {
    const result = markStillAbsent(state, absent);
    const room = roomOf(absent[0]);
    expect(roomOf(absent[1])).toBe(room);
    expect(isRoomScored(result, 1, room)).toBe(true);
    const match = roomMatch(result, 1, room);
    expect(match?.units.every((unit) => unit.perGame.every((score) => score === 0))).toBe(true);
    expect(match?.units.some((unit) => (unit.wins ?? 0) > 0)).toBe(false);
  });

  it('the present side typing its scores later reads as if only the games played had been marked', () => {
    const [unit, other] = absent;
    const room = roomOf(unit);
    const otherSeat = seatInRoundTwo(state, other);
    const present = seatScoreKeys(state, 1, otherSeat.room, otherSeat.position);
    const typed = (base: TournamentState) => ({
      ...base,
      scores: {
        ...base.scores,
        ...Object.fromEntries(present.slice(0, 4).map((key) => [key, 10])),
      },
    });
    const spare = typed(markStillAbsent(state, [unit]));
    // The same match with a 0 typed only under the games the present side played (games 1 and 2, both members).
    const { position } = seatInRoundTwo(state, unit);
    const absentKeys = seatScoreKeys(state, 1, room, position);
    const asked = absentKeys.filter((key) => !key.includes('g3'));
    const hand = typed(
      answerAbsence(
        { ...state, scores: { ...state.scores, ...Object.fromEntries(asked.map((key) => [key, 0])) } },
        asked,
        'absent',
      ),
    );
    // Only the unused game 3 differs: the match is read up to the deciding game.
    const read = (state: TournamentState) => {
      const match = roomMatch(state, 1, room);
      return {
        ...match,
        units: match?.units.map((unit) => ({ ...unit, perGame: unit.perGame.slice(0, match.countedGames) })),
      };
    };
    expect(read(spare)).toEqual(read(hand));
    expect(roomMatch(spare, 1, room)?.decidingGame).toBe(2);
  });

  it('the opponent of one absent team wins by walkover with nothing typed', () => {
    const [unit] = absent;
    const { room } = seatInRoundTwo(state, unit);
    const result = markStillAbsent(state, [unit]);
    expect(absentInRoom(result, 1, room)).toContain(unit);
    expect(isRoomScored(result, 1, room)).toBe(true);
  });
});
