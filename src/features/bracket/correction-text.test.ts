import { describe, expect, it } from 'vitest';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import {
  corrected,
  placesOf,
  seatOf,
  swapPlaces,
} from '../../domain/tournament/__tests__/past-room-fixtures';
import {
  buildState,
  pressNextRound,
  scoreCurrentRound,
} from '../../domain/tournament/__tests__/play-through';
import { setPointsByHand } from '../../domain/tournament/points-by-hand';
import { SHARED_TIE_MARK } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { wentOnBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import {
  correctionDetails,
  correctionsOfRoom,
  correctRoomLabel,
  replacedByBox,
  wentOnLine,
} from './correction-text';

const entry = atEntry(43, UPPER_LOWER_GRAPH);
const [r4u, r4l] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
const sent = pressNextRound(scoreRound(scoreRound(entry, r4u), r4l));
const result = corrected(sent, swapPlaces(sent, r4u, 1, 4, 5));
const order = placesOf(sent, r4u, 1);

describe('correctRoomLabel', () => {
  it('names the room and the round', () => {
    expect(correctRoomLabel(result, r4u, 1, bracketRoundLabels(result))).toBe('Correct Room B of R4U');
  });

  it('names only the round for a round of one room', () => {
    const single = indexOf(entry, 'SemiA');
    expect(result.rounds[single].rooms).toHaveLength(1);
    expect(correctRoomLabel(result, single, 0, bracketRoundLabels(result))).toBe('Correct SemiA');
  });
});

describe('correctionDetails', () => {
  it('lists each changed score with the unit it belongs to, before and after', () => {
    const [record] = correctionsOfRoom(result, r4u, 1);
    const text = correctionDetails(result, record, 'UTC');
    expect(text).toMatch(/^Corrected \d+ \w+, \d\d:\d\d: /);
    const [fourth, fifth] = [seatOf(sent, r4u, order[3]), seatOf(sent, r4u, order[4])];
    expect(text).toContain(`${order[3]} ${sent.scores[fourth]} → ${sent.scores[fifth]}`);
    expect(text).toContain(`${order[4]} ${sent.scores[fifth]} → ${sent.scores[fourth]}`);
  });

  it('says a tie was decided again, alone and after the changes', () => {
    const record = { round: r4u, room: 1, at: 0, ties: [120] };
    expect(correctionDetails(sent, record, 'UTC')).toBe('Corrected 1 Jan, 00:00: tie on 120 decided again');
    const changes = [{ key: seatOf(sent, r4u, order[0]), before: 7, after: 5 }];
    expect(correctionDetails(sent, { ...record, changes }, 'UTC')).toBe(
      `Corrected 1 Jan, 00:00: ${order[0]} 7 → 5, tie on 120 decided again`,
    );
  });

  it('shows a score that was cleared or newly typed as a dash', () => {
    const [first, second] = [order[0], order[1]];
    const record = {
      round: r4u,
      room: 1,
      at: 0,
      changes: [
        { key: seatOf(sent, r4u, first), after: 5 },
        { key: seatOf(sent, r4u, second), before: 7 },
      ],
    };
    expect(correctionDetails(sent, record, 'UTC')).toBe(
      `Corrected 1 Jan, 00:00: ${first} – → 5, ${second} 7 → –`,
    );
  });
});

describe('wentOnLine', () => {
  it('says where each unit was sent as the round went on, or that it was out', () => {
    const line = wentOnLine(wentOnBeforeCorrection(result, r4u, 1), result);
    expect(line).toMatch(/^As sent before this correction: .+\.$/);
    expect(line).toContain(`${order[3]} to SemiA`);
    expect(line).toContain(`${order[4]} to R5L`);
  });

  it('is nothing when no unit went elsewhere', () => {
    expect(wentOnLine([], result)).toBeNull();
  });

  it('writes a unit that was out as out', () => {
    expect(wentOnLine([{ unit: order[0], sentTo: null }], result)).toBe(
      `As sent before this correction: ${order[0]} out.`,
    );
  });
});

describe('correctionDetails of an answer', () => {
  const base = scoreRound(entry, r4u);
  const zeroKey = seatOf(base, r4u, placesOf(base, r4u, 1)[7]);
  const zeroed = pressNextRound(
    scoreRound(
      {
        ...base,
        scores: { ...base.scores, [zeroKey]: 0 },
        absences: { ...base.absences, [zeroKey]: 'played' },
      },
      r4l,
    ),
  );

  it('says "P22 absent" for a first answer and "P22 played → absent" for a changed one, with no score change', () => {
    const answered = corrected(zeroed, {
      roundIndex: r4u,
      room: 1,
      scores: {},
      answers: { [zeroKey]: 'absent' },
    });
    const [record] = correctionsOfRoom(answered, r4u, 1);
    expect(record.changes).toBeUndefined();
    expect(correctionDetails(answered, record, 'UTC')).toMatch(/: \S+ played → absent$/);
    const first = { ...record, answers: [{ key: zeroKey, after: 'absent' as const }] };
    expect(correctionDetails(answered, first, 'UTC')).toMatch(/: \S+ absent$/);
  });
});

describe('what the open box says when the room changed under it', () => {
  const ffa = (() => {
    const built = buildState({
      label: 'FFA 37',
      count: 37,
      teams: false,
      setup: { poolingPhase: 'qual-table', qualRoundsOverride: '4', nonCountingRounds: '0', qualAdv: '24' },
    }) as TournamentState;
    return pressNextRound(scoreCurrentRound(built, 0));
  })();
  const teams = (() => {
    const built = buildState({
      label: 'Teams 31',
      count: 31,
      teams: true,
      setup: { gameFormat: 'team-3v3v3', scheduleLogic: 'single-elimination', poolingPhase: 'qual-table' },
    }) as TournamentState;
    return pressNextRound(scoreCurrentRound(built, 3));
  })();
  const key = 'r0-rm1-p1';
  const withScore = (state: TournamentState, scoreKey: string, value: number | null): TournamentState => ({
    ...state,
    scores: { ...state.scores, [scoreKey]: value },
  });
  const nameAt = (state: TournamentState, position: number) =>
    state.assignments[0].filter((entry) => entry.room === 1)[position].name;

  it('says nothing while the room is as the box opened on it', () => {
    expect(replacedByBox(ffa, ffa, withScore(ffa, key, 7), 0, 1)).toBeNull();
  });

  it('does not list what the other admin left alone, nor points by hand Save would not change', () => {
    const theirs = withScore(ffa, key, 150);
    const name = nameAt(ffa, 2);
    const hand = (points: number) => setPointsByHand(ffa, 0, name, { points, reason: 'late' });
    expect(replacedByBox(ffa, theirs, withScore(theirs, 'r0-rm1-p3', 160), 0, 1)).toEqual([]);
    const mine = setPointsByHand(theirs, 0, name, { points: 3, reason: 'late' });
    expect(replacedByBox(ffa, theirs, mine, 0, 1)).toEqual([]);
    expect(replacedByBox(ffa, hand(2), hand(2), 0, 1)).toEqual([]);
  });

  it('lists no score when Save would replace none', () => {
    const theirs = withScore(ffa, key, 150);
    expect(replacedByBox(ffa, theirs, theirs, 0, 1)).toEqual([]);
  });

  it('names a score both changed, and one of them emptied', () => {
    const theirs = withScore(ffa, key, 150);
    const name = nameAt(ffa, 1);
    expect(replacedByBox(ffa, theirs, withScore(ffa, key, 160), 0, 1)).toEqual([
      `${name} is now 150: Save replaces it with your 160.`,
    ]);
    expect(replacedByBox(ffa, withScore(ffa, key, null), withScore(ffa, key, 160), 0, 1)).toEqual([
      `${name} now has no score: Save stores your 160.`,
    ]);
    expect(replacedByBox(ffa, theirs, withScore(ffa, key, null), 0, 1)).toEqual([
      `${name} is now 150: Save clears it.`,
    ]);
  });

  it('names a tie both decided, with the order or the share Save stores', () => {
    const [a, b, c] = [0, 1, 2].map((position) => nameAt(ffa, position));
    /** The first `count` seats level on 90000, decided as stored in `list` (null: open). */
    const tied = (count: number, list: string[] | null): TournamentState => {
      const keys = [...Array(count).keys()].map((position) => [`r0-rm1-p${position}`, 90000]);
      const tieResolutions: TournamentState['tieResolutions'] = { ...ffa.tieResolutions };
      if (list) tieResolutions['r0-rm1-s90000'] = list;
      return { ...ffa, scores: { ...ffa.scores, ...Object.fromEntries(keys) }, tieResolutions };
    };
    const line = (theirs: string[], mine: string[], count = 2) =>
      replacedByBox(tied(count, null), tied(count, theirs), tied(count, mine), 0, 1);

    expect(line([b], [a])).toEqual([
      `The tie on 90000 is now ${b} > ${a}: Save replaces it with your ${a} > ${b}.`,
    ]);
    expect(line([b], [SHARED_TIE_MARK, a, b])).toEqual([
      `The tie on 90000 is now ${b} > ${a}: Save replaces it with your ${a} = ${b} shared.`,
    ]);
    // The same order by one pick or by both is replaced by nothing, and a half-picked tie of three is not saved.
    expect(line([b], [b, a])).toEqual([]);
    expect(line([b, c], [a], 3)).toEqual([]);
  });

  it('says only that the room changed for an answer of a 0', () => {
    const zeroed = withScore(ffa, key, 0);
    const answered = { ...zeroed, absences: { ...zeroed.absences, [key]: 'absent' as const } };
    expect(replacedByBox(zeroed, answered, answered, 0, 1)).toEqual([]);
  });

  it('adds the member’s name in a member’s box', () => {
    const memberKey = 'r0-rm1-p0-m1';
    const [line] = replacedByBox(
      teams,
      withScore(teams, memberKey, 150),
      withScore(teams, memberKey, 160),
      0,
      1,
    ) as string[];
    expect(line).toMatch(/^Team \d+, b\d+ is now 150: Save replaces it with your 160\.$/);
  });

  it('adds the game in a round of several games', () => {
    const games: TournamentState = {
      ...ffa,
      rounds: ffa.rounds.map((round, index) => (index === 0 ? { ...round, numGames: 3 } : round)),
    };
    const gameKey = `${key}-g2`;
    expect(
      replacedByBox(games, withScore(games, gameKey, 150), withScore(games, gameKey, 160), 0, 1),
    ).toEqual([`${nameAt(ffa, 1)} G2 is now 150: Save replaces it with your 160.`]);
  });

  it('names points by hand both set, by none where there are none', () => {
    const name = nameAt(ffa, 2);
    const hand = (points: number) => setPointsByHand(ffa, 0, name, { points, reason: 'late' });
    expect(replacedByBox(ffa, hand(2), hand(0), 0, 1)).toEqual([
      `${name}'s points by hand are now 2: Save replaces them with your 0.`,
    ]);
    expect(replacedByBox(hand(2), ffa, hand(2), 0, 1)).toEqual([
      `${name} now has no points by hand: Save stores your 2.`,
    ]);
    expect(replacedByBox(ffa, hand(2), ffa, 0, 1)).toEqual([
      `${name}'s points by hand are now 2: Save clears them.`,
    ]);
  });
});
