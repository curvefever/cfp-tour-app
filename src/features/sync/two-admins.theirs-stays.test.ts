import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { answerAbsence } from '../../domain/tournament/absence-answers';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storedValue, storeTournament } from '../../test-support/two-admins';
import {
  entered,
  ffa,
  retitled,
  setBackScore,
  twoScoresMissing,
  without,
} from '../../test-support/two-admins-fixtures';
import { seatOfPath } from './score-seats';

/**
 * What another admin saved in a box stays: an admin who clears or changes back what was never stored takes back only
 * their own, and after a failed send what another admin has saved meanwhile is not replaced.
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

const played = (key: string) => (state: TournamentState) => answerAbsence(state, [key], 'played');

const scoreIn = (state: TournamentState, key: string) => state.scores[key] ?? null;

/** What a notice about `key` holds, for a score that was not saved. */
const notSaved = (state: TournamentState, key: string, value: number | null, reason: string) => ({
  key,
  value,
  reason,
  unit: seatOfPath(state, `scores/${key}`)!.unit,
});

const told = (admin: Admin) => admin.reports.flatMap((report) => report.lateScores);
const toldOfAChange = (admin: Admin) => admin.reports.some((report) => report.changeDropped);

/** Another admin gets the newest tournament, types, and saves. */
async function saves(admin: Admin, ...changes: Parameters<Admin['change']>[0][]) {
  admin.deliver();
  changes.forEach((change) => admin.change(change));
  await admin.send();
}

/** Everything still waiting goes out. */
async function settle(admin: Admin) {
  for (let round = 0; round < 2; round += 1) {
    admin.deliver();
    await admin.send();
  }
}

/** `twoScoresMissing` with `score` already in the first box, unless null; both admins have seen it. */
function firstBoxHolds(count: number, score: number | null) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [[key], [other]] = Object.entries(scored.scores);
  const emptied = without(without(scored, key), other);
  const stored = score === null ? emptied : entered(key, score)(emptied);
  storeTournament({ ...stored, title: 'Cup' });
  return { key, other, stored, a: createAdmin(), b: createAdmin() };
}

/** The stored score, what both admins see, and that A has nothing more to send. */
async function expectBoth(a: Admin, b: Admin, key: string, value: number | null) {
  expect(scoreIn(storedTournament(), key)).toBe(value);
  expect(scoreIn(a.shown(), key)).toBe(value);
  const sent = a.stored.length;
  await settle(a);
  b.deliver();
  expect(a.stored).toHaveLength(sent);
  expect(scoreIn(storedTournament(), key)).toBe(value);
  expect(scoreIn(b.shown(), key)).toBe(value);
}

describe.each(COUNTS)('%i players: what was never stored is taken back alone', (count) => {
  it("keeps their score when an unsent one of one's own is cleared over it", async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    a.change(entered(key, 5));
    await saves(b, entered(key, 9));
    a.deliver();

    a.change(entered(key, null));
    await a.send();

    await expectBoth(a, b, key, 9);
    expect(a.stored).toHaveLength(0);
    expect(a.reports).toEqual([]);
  });

  it('keeps their score when an unsent change is changed back', async () => {
    const { key, a, b } = firstBoxHolds(count, 4);
    a.change(entered(key, 7));
    await saves(b, entered(key, 9));
    a.deliver();

    a.change(entered(key, 4));
    await a.send();

    await expectBoth(a, b, key, 9);
    expect(a.stored).toHaveLength(0);
    expect(a.reports).toEqual([]);
  });

  it('keeps their score and their answer', async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    a.change(entered(key, 5));
    await saves(b, entered(key, 0), played(key));
    a.deliver();

    a.change(entered(key, null));
    await settle(a);

    await expectBoth(a, b, key, 0);
    expect(storedTournament().absences?.[key]).toBe('played');
    expect(a.reports).toEqual([]);
  });

  it('keeps their title when an unsent one is changed back', async () => {
    const { a, b } = firstBoxHolds(count, null);
    a.change(retitled('Mine'));
    await saves(b, retitled('Theirs'));
    a.deliver();

    a.change(retitled('Cup'));
    await settle(a);

    expect(storedTournament().title).toBe('Theirs');
    expect(a.shown().title).toBe('Theirs');
    expect(a.stored).toHaveLength(0);
  });

  it('lets their score be cleared once it has appeared', async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    a.loseNextWrite();
    a.change(retitled('Mine'));
    await a.send();
    a.change(entered(key, 5));
    await saves(b, entered(key, 9));
    a.deliver();
    a.change(entered(key, null));
    a.deliver();
    expect(scoreIn(a.shown(), key)).toBe(9);

    a.change(entered(key, null));
    await a.send();

    await expectBoth(a, b, key, null);
    expect(a.reports).toEqual([]);
  });
});

describe.each(COUNTS)('%i players: their score saved while a send is out that fails', (count) => {
  for (const theirs of [5, 9])
    for (const heard of ['during the send', 'after it']) {
      it(`keeps their ${theirs} under one's cleared 5, heard ${heard}`, async () => {
        const { key, stored, a, b } = firstBoxHolds(count, null);
        await saves(b, entered(key, theirs));
        a.loseNextWrite();
        a.change(entered(key, 5));
        const sending = a.send();
        a.change(entered(key, null));
        if (heard === 'during the send') a.deliver();
        await sending;

        await settle(a);

        await expectBoth(a, b, key, theirs);
        expect(a.stored).toHaveLength(0);
        expect(told(a)).toEqual(theirs === 5 ? [setBackScore(stored, key, null)] : []);
      });
    }

  it('keeps their score under one changed back', async () => {
    const { key, a, b } = firstBoxHolds(count, 4);
    await saves(b, entered(key, 9));
    a.loseNextWrite();
    a.change(entered(key, 7));
    const sending = a.send();
    a.change(entered(key, 4));
    a.deliver();
    await sending;

    await settle(a);

    await expectBoth(a, b, key, 9);
    expect(a.reports).toEqual([]);
  });

  it('keeps their score although no snapshot comes between the failure and the next send', async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    await saves(b, entered(key, 9));
    a.loseNextWrite();
    a.change(entered(key, 5));
    const sending = a.send();
    a.change(entered(key, null));
    a.deliver();
    await sending;

    await a.send();

    await expectBoth(a, b, key, 9);
  });

  it('sends the change back after a send that was saved although their equal score had arrived first', async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    await saves(b, entered(key, 5));
    a.change(entered(key, 5));
    const sending = a.send();
    a.change(entered(key, null));
    a.deliver();
    await sending;

    await settle(a);

    await expectBoth(a, b, key, null);
    expect(a.reports).toEqual([]);
  });

  it('does not send a saved score again over a newer one that had arrived before the answer', async () => {
    const { key, a, b } = firstBoxHolds(count, null);
    await saves(b, entered(key, 5));
    const theirFirst = storedValue();
    await saves(b, entered(key, 7));
    const theirSecond = storedValue();
    a.change(entered(key, 5));
    const sending = a.send();
    a.deliver(theirFirst);
    a.deliver(theirSecond);

    await sending;

    expect(a.stored).toHaveLength(1);
    expect(scoreIn(a.shown(), key)).toBe(7);
    a.deliver();
    expect(scoreIn(a.shown(), key)).toBe(5);
  });
});

/** What A does with the first box when the send fails, from what it held. */
const FAILED = [
  { does: 'types 7 over 5', from: 5, to: 7 },
  { does: 'clears 5', from: 5, to: null },
  { does: 'types 7 into the empty box', from: null, to: 7 },
];

describe.each(COUNTS)('%i players: after a failed send theirs stays', (count) => {
  for (const { does, from, to } of FAILED)
    for (const how of ['the answer was lost', 'the send never arrived']) {
      it(`and A is told: A ${does}, ${how}`, async () => {
        const { key, stored, a, b } = firstBoxHolds(count, from);
        if (how === 'the answer was lost') a.loseNextAnswer();
        else a.loseNextWrite();
        a.change(entered(key, to));
        await a.send();
        await saves(b, entered(key, 9));

        await settle(a);

        await expectBoth(a, b, key, 9);
        expect(a.stored).toHaveLength(how === 'the answer was lost' ? 1 : 0);
        expect(told(a)).toEqual([notSaved(stored, key, to, 'replaced')]);
        expect(toldOfAChange(a)).toBe(false);
      });
    }

  it('and A is told, when it arrived while the send was still out', async () => {
    const { key, stored, a, b } = firstBoxHolds(count, 5);
    await saves(b, entered(key, 9));
    a.loseNextWrite();
    a.change(entered(key, 7));
    const sending = a.send();
    a.deliver();
    await sending;

    await a.send();

    await expectBoth(a, b, key, 9);
    expect(a.stored).toHaveLength(0);
    expect(told(a)).toEqual([notSaved(stored, key, 7, 'replaced')]);
  });

  it.each(['stored but not answered', 'never stored'])(
    'and A is told, when it arrived while a second send of the box was out, the first %s',
    async (first) => {
      const { key, stored, a, b } = firstBoxHolds(count, null);
      if (first === 'never stored') a.loseNextWrite();
      else a.loseNextAnswer();
      a.change(entered(key, 7));
      await a.send();
      await saves(b, entered(key, 9));
      a.loseNextWrite();
      a.change(entered(key, 8));
      const sending = a.send();
      a.deliver();
      await sending;

      await a.send();

      await expectBoth(a, b, key, 9);
      expect(a.stored).toHaveLength(first === 'never stored' ? 0 : 1);
      expect(told(a)).toEqual([notSaved(stored, key, 8, 'replaced')]);
      expect(toldOfAChange(a)).toBe(false);
    },
  );

  it('and A is told, when their equal score had arrived first and a newer one followed', async () => {
    const { key, stored, a, b } = firstBoxHolds(count, null);
    await saves(b, entered(key, 7));
    const theirFirst = storedValue();
    await saves(b, entered(key, 9));
    a.loseNextWrite();
    a.change(entered(key, 7));
    const sending = a.send();
    a.deliver(theirFirst);
    a.deliver();
    await sending;

    await settle(a);

    await expectBoth(a, b, key, 9);
    expect(told(a)).toEqual([notSaved(stored, key, 7, 'replaced')]);
  });

  it('and the value typed anew before it was heard of is the one named', async () => {
    const { key, stored, a, b } = firstBoxHolds(count, 5);
    a.loseNextWrite();
    a.change(entered(key, 7));
    await a.send();
    a.change(entered(key, 8));
    await saves(b, entered(key, 9));

    await settle(a);

    await expectBoth(a, b, key, 9);
    expect(told(a)).toEqual([notSaved(stored, key, 8, 'replaced')]);
  });

  it('and their answer about it stays too', async () => {
    const { key, stored, a, b } = firstBoxHolds(count, null);
    a.loseNextWrite();
    a.change(entered(key, 7));
    await a.send();
    await saves(b, entered(key, 0), played(key));

    await settle(a);

    await expectBoth(a, b, key, 0);
    expect(storedTournament().absences?.[key]).toBe('played');
    expect(told(a)).toEqual([notSaved(stored, key, 7, 'replaced')]);
  });

  for (const again of [7, null]) {
    it(`and A can enter ${again} again, told no second time`, async () => {
      const { key, a, b } = firstBoxHolds(count, 5);
      a.loseNextWrite();
      a.change(entered(key, again));
      await a.send();
      await saves(b, entered(key, 9));
      a.deliver();

      a.change(entered(key, again));
      a.deliver();
      await a.send();

      await expectBoth(a, b, key, again);
      expect(told(a)).toHaveLength(1);
    });
  }

  it('the only score of the tournament, cleared', async () => {
    const full = scoreCurrentRound(ffa(count), 0);
    const [key, score] = Object.entries(full.scores)[0];
    storeTournament({ ...full, scores: { [key]: score } });
    const [a, b] = [createAdmin(), createAdmin()];
    a.loseNextAnswer();
    a.change(entered(key, null));
    await a.send();
    await saves(b, entered(key, 9));

    await settle(a);

    await expectBoth(a, b, key, 9);
    expect(told(a)).toEqual([notSaved(full, key, null, 'replaced')]);
  });

  it('their title too, and A is told of a dropped change', async () => {
    const { a, b } = firstBoxHolds(count, null);
    a.loseNextAnswer();
    a.change(retitled('Mine'));
    await a.send();
    await saves(b, retitled('Theirs'));

    await settle(a);

    expect(storedTournament().title).toBe('Theirs');
    expect(a.shown().title).toBe('Theirs');
    expect(a.stored).toHaveLength(1);
    expect(toldOfAChange(a)).toBe(true);
  });
});

describe.each(COUNTS)('%i players: after a failed send with nobody else in the box', (count) => {
  it('is saved by the next try, with no notice', async () => {
    const {
      first: [key],
      a,
      b,
    } = twoScoresMissing(count);
    a.loseNextWrite();
    a.change(entered(key, 7));
    await a.send();

    await a.send();

    await expectBoth(a, b, key, 7);
    expect(a.stored).toHaveLength(1);
    expect(a.reports).toEqual([]);
  });

  it('is sent again after a snapshot that brings their score of another box', async () => {
    const {
      first: [key],
      second: [other],
      a,
      b,
    } = twoScoresMissing(count);
    a.loseNextWrite();
    a.change(entered(key, 7));
    await a.send();
    await saves(b, entered(other, 9));

    await settle(a);

    await expectBoth(a, b, key, 7);
    expect(scoreIn(storedTournament(), other)).toBe(9);
    expect(a.reports).toEqual([]);
  });

  for (const then of [8, null]) {
    it(`sends ${then} over one's own stored 7 when the next send fails too`, async () => {
      const { key, a, b } = firstBoxHolds(count, 5);
      a.loseNextAnswer();
      a.change(entered(key, 7));
      await a.send();
      a.loseNextWrite();
      a.change(entered(key, then));
      await a.send();

      await settle(a);

      await expectBoth(a, b, key, then);
      expect(a.reports).toEqual([]);
    });
  }
});
