import { describe, expect, it } from 'vitest';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import {
  corrected,
  placesOf,
  seatOf,
  swapPlaces,
} from '../../domain/tournament/__tests__/past-room-fixtures';
import { pressNextRound } from '../../domain/tournament/__tests__/play-through';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { bracketRoundLabels } from '../../domain/tournament/bracket';
import { wentOnBeforeCorrection } from '../../domain/tournament/past-room-corrections';
import { correctionDetails, correctionsOfRoom, correctRoomLabel, wentOnLine } from './correction-text';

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
