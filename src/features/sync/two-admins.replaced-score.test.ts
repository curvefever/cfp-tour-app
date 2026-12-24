import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { answerAbsence, clearAbsenceAnswer } from '../../domain/tournament/absence-answers';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { resolveTournamentTie } from '../../domain/tournament/score-edits';
import { parseScoreKey } from '../../domain/tournament/scoring';
import type { AbsenceAnswer, TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storeTournament } from '../../test-support/two-admins';
import {
  entered,
  ffa,
  nextRound,
  retitled,
  twoScoresMissing,
  without,
} from '../../test-support/two-admins-fixtures';
import { seatOfPath } from './score-seats';

/**
 * A score another admin replaced is forgotten whole: no Next Round is drawn from it, and what it did to an answer or a
 * tie decision goes with it.
 */

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('./firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => Promise.resolve(),
}));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Admin = ReturnType<typeof createAdmin>;

const COUNTS = [31, 37, 43, 53];

const answered = (key: string, answer: AbsenceAnswer) => (state: TournamentState) =>
  answerAbsence(state, [key], answer);
const unanswered = (key: string) => (state: TournamentState) => clearAbsenceAnswer(state, key);

const told = (admin: Admin) => admin.reports.flatMap((report) => report.lateScores);
const toldOfAChange = (admin: Admin) => admin.reports.some((report) => report.changeDropped);

/** What A is told about `value`, typed into the box of `key` and not saved. */
const replaced = (state: TournamentState, key: string, value: number) => ({
  key,
  value,
  reason: 'replaced',
  unit: seatOfPath(state, `scores/${key}`)!.unit,
});

/** Another admin gets the newest tournament, types, and saves. */
async function saves(admin: Admin, ...changes: Parameters<Admin['change']>[0][]) {
  admin.deliver();
  changes.forEach((change) => admin.change(change));
  await admin.send();
}

/** Everything still waiting goes out. */
async function settle(admin: Admin) {
  for (let round = 0; round < 3; round += 1) {
    admin.deliver();
    await admin.send();
  }
}

/** Who sits where in the round after the first, as `state` has drawn it. */
const drawn = (state: TournamentState) =>
  (state.assignments[1] ?? []).map((seat) => `${seat.name} ${seat.room}`).sort();

/** A qualification round with one score still missing: A types `mine` there, B types `theirs`. */
function lastScoreMissing(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [key] = Object.keys(scored.scores);
  storeTournament({ ...without(scored, key), title: 'Cup' });
  const [a, b] = [createAdmin(), createAdmin()];
  const start = a.shown();
  const drawnFrom = (value: number) => {
    const entry = entered(key, value)(start);
    return drawn(nextRound(entry)(entry));
  };
  return { key, a, b, drawnFrom };
}

const MOMENTS = ['before the press', 'after the press', 'before the press, with two snapshots'] as const;

const SCORES = [
  [9999, 1],
  [1, 9999],
];

describe.each(COUNTS)('%i players: Next Round follows the stored scores', (count) => {
  it.each(MOMENTS)('after a score was replaced whose send failed %s', async (moment) => {
    for (const [mine, theirs] of SCORES) {
      const { key, a, b, drawnFrom } = lastScoreMissing(count);
      expect(drawnFrom(mine)).not.toEqual(drawnFrom(theirs));

      a.loseNextWrite();
      a.change(entered(key, mine));
      if (moment !== 'after the press') await a.send();
      a.change(nextRound(a.shown()));
      if (moment === 'after the press') await a.send();
      await saves(b, entered(key, theirs));
      if (moment === 'before the press, with two snapshots') {
        a.deliver();
        await saves(b, retitled('Theirs'));
      }
      await settle(a);
      b.deliver();

      expect(storedTournament().scores[key]).toBe(theirs);
      expect(storedTournament().curRound).toBe(1);
      expect(drawn(storedTournament())).toEqual(drawnFrom(theirs));
      expect(drawn(a.shown())).toEqual(drawnFrom(theirs));
      expect(drawn(b.shown())).toEqual(drawnFrom(theirs));
      expect(told(a)).toEqual([replaced(storedTournament(), key, mine)]);
      expect(toldOfAChange(a)).toBe(false);
    }
  });
});

/** A box holding a 0 answered "absent", which both admins see. */
function answeredZero(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [key] = Object.keys(scored.scores);
  storeTournament({ ...entered(key, 0)(scored), absences: { [key]: 'absent' } });
  return { key, a: createAdmin(), b: createAdmin() };
}

describe.each(COUNTS)('%i players: an answer goes with its score', (count) => {
  it.each([
    ['changed to played', ['taken back', 'played']],
    ['taken back', ['taken back']],
  ])('saves a score typed over an answer another admin %s, without a notice', async (_, steps) => {
    const { key, a, b } = answeredZero(count);
    a.loseNextWrite();
    a.change(entered(key, 5));
    await a.send();
    await saves(b, ...steps.map((step) => (step === 'played' ? answered(key, 'played') : unanswered(key))));
    await settle(a);
    b.deliver();

    expect(storedTournament().scores[key]).toBe(5);
    expect(storedTournament().absences?.[key]).toBeUndefined();
    expect(a.shown().absences?.[key]).toBeUndefined();
    expect(b.shown().absences?.[key]).toBeUndefined();
    expect(a.reports).toEqual([]);
  });
});

/** A room where two share a score and the tie is decided; A's third score would join it. */
function decidedTie(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [key] = Object.keys(scored.scores);
  const { roundIndex, room } = parseScoreKey(key)!;
  const [first, second] = Object.keys(scored.scores).filter((other) => {
    const seat = parseScoreKey(other)!;
    return other !== key && seat.roundIndex === roundIndex && seat.room === room;
  });
  const shared = [entered(first, 50), entered(second, 50), entered(key, 3)].reduce(
    (state, change) => change(state),
    scored,
  );
  const ties = detectTieBreaks(roundIndex, shared.rounds[roundIndex], shared);
  const [name, tie] = Object.entries(ties).find(([, found]) => found.rm === room && found.score === 50)!;
  storeTournament(resolveTournamentTie(shared, name, tie.players[0].name));
  const decision = storedTournament().tieResolutions[name];
  return { key, name, decision, a: createAdmin(), b: createAdmin() };
}

describe.each(COUNTS)('%i players: a tie decision goes with its score', (count) => {
  it('keeps the decision when the score that would have undone it is replaced', async () => {
    const { key, name, decision, a, b } = decidedTie(count);
    a.loseNextWrite();
    a.change(entered(key, 50));
    await a.send();
    await saves(b, entered(key, 4));
    await settle(a);
    b.deliver();

    expect(storedTournament().scores[key]).toBe(4);
    expect(storedTournament().tieResolutions[name]).toEqual(decision);
    expect(a.shown().tieResolutions[name]).toEqual(decision);
    expect(b.shown().tieResolutions[name]).toEqual(decision);
    expect(told(a)).toEqual([replaced(storedTournament(), key, 50)]);
    expect(toldOfAChange(a)).toBe(false);
  });
});

/** A types 7, which is stored but not answered, and then 8, whose send never arrives. */
async function sevenStoredEightLost(count: number) {
  const { first, second, a, b } = twoScoresMissing(count);
  const [key] = first;
  a.change(entered(key, 7));
  a.loseNextAnswer();
  await a.send();
  a.change(entered(key, 8));
  a.loseNextWrite();
  await a.send();
  return { key, second, a, b };
}

/** Everything goes out: the 8 is stored and shown, and A has been told nothing. */
async function expectSaved(a: Admin, key: string) {
  await settle(a);
  expect(a.reports).toEqual([]);
  expect(storedTournament().scores[key]).toBe(8);
  expect(a.shown().scores[key]).toBe(8);
}

describe.each(COUNTS)("%i players: an admin's own earlier send", (count) => {
  it('is not taken for another admin when a later one never arrived', async () => {
    const { key, second, a, b } = await sevenStoredEightLost(count);
    // Another admin's score takes over the stamp that would have shown the stored 7 to be this admin's own.
    await saves(b, entered(...second));

    await expectSaved(a, key);
  });

  it('is not taken for another admin when a snapshot comes again before the retry', async () => {
    const { key, a } = await sevenStoredEightLost(count);
    a.deliver();

    await expectSaved(a, key);
  });

  it('is not taken for another admin who saves elsewhere after it was heard', async () => {
    const { key, a, b } = await sevenStoredEightLost(count);
    a.deliver();
    await saves(b, retitled('Theirs'));

    await expectSaved(a, key);
  });

  it('is not taken for another admin who saves elsewhere before and after it was heard', async () => {
    const { key, second, a, b } = await sevenStoredEightLost(count);
    await saves(b, entered(...second));
    a.deliver();
    await saves(b, retitled('Theirs'));

    await expectSaved(a, key);
  });

  it('is not taken for another admin when it is heard while the later send is on its way', async () => {
    const { first, a } = twoScoresMissing(count);
    const [key] = first;
    a.change(entered(key, 7));
    a.loseNextAnswer();
    await a.send();
    a.change(entered(key, 8));
    a.loseNextWrite();
    const sending = a.send();
    a.deliver();
    await sending;

    await expectSaved(a, key);
  });

  it.each(['before', 'after'])(
    "leaves another admin's newer score, saved %s it was heard, and says so",
    async (when) => {
      const { key, a, b } = await sevenStoredEightLost(count);
      if (when === 'after') a.deliver();
      await saves(b, entered(key, 9));

      await settle(a);

      expect(storedTournament().scores[key]).toBe(9);
      expect(a.shown().scores[key]).toBe(9);
      expect(told(a)).toEqual([replaced(storedTournament(), key, 8)]);
    },
  );
});

/** Two boxes holding a 0 answered "played", the other scores of the round all there. */
function twoAnsweredZeros(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [first, second] = Object.keys(scored.scores);
  const zeros = entered(second, 0)(entered(first, 0)(scored));
  storeTournament({ ...zeros, absences: { [first]: 'played', [second]: 'played' } });
  return { first, second, a: createAdmin(), b: createAdmin() };
}

describe.each(COUNTS)('%i players: one of two answers is replaced', (count) => {
  it('draws no Next Round while the stored tournament still asks about that 0', async () => {
    const { first, second, a, b } = twoAnsweredZeros(count);
    a.loseNextWrite();
    a.change((state) => answerAbsence(state, [first, second], 'absent'));
    a.change(nextRound(a.shown()));
    await a.send();
    await saves(b, unanswered(first));
    await settle(a);

    expect(storedTournament().curRound).toBe(0);
    expect(a.shown().curRound).toBe(0);
    expect(storedTournament().absences?.[first]).toBeUndefined();
    expect(storedTournament().absences?.[second]).toBe('absent');
    expect(toldOfAChange(a)).toBe(true);
  });
});
