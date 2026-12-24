import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { answerAbsence } from '../../domain/tournament/absence-answers';
import { goBack } from '../../domain/tournament/go-back';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { resolveTournamentTie, setFinalScore } from '../../domain/tournament/score-edits';
import { finalScoreKey, parseScoreKey } from '../../domain/tournament/scoring';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storedValue, storeTournament } from '../../test-support/two-admins';
import {
  entered,
  ffa,
  nextRound,
  retitled,
  setBackScore,
  twoScoresMissing,
  without,
} from '../../test-support/two-admins-fixtures';
import { addAnnotation, removeAnnotation } from '../tournaments/annotations';
import { startTournament } from '../tournaments/tournament-lifecycle.server-fns';
import type { Redo } from './pending-edits';
import { buildTournamentPatch, withoutServerOwned } from './tournament-patch';

vi.mock('@tanstack/react-start', () => import('../../test-support/server-fn'));
vi.mock('@tanstack/react-start/server', () => ({
  getRequest: () => new Request('https://tournaments-test.curvefever.pro/_serverFn/x'),
}));
vi.mock('./firebase-admin.server', () => import('../../test-support/fake-firebase'));
vi.mock('../auth/server/tour-permissions.server', () => ({
  requireTourAdminPermission: () => Promise.resolve(),
}));

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

type Admin = ReturnType<typeof createAdmin>;

/** A snapshot and a send, twice: the second round sends what the first one repaired. */
async function settle(admin: Admin) {
  for (let round = 0; round < 2; round += 1) {
    admin.deliver();
    await admin.send();
  }
}

const NOTED_AT = '2026-12-24T10:00:00Z';
const noted =
  (text: string): Redo =>
  (current) => ({ ...current, annotations: addAnnotation(current.annotations ?? [], text, NOTED_AT) });
const unnoted =
  (text: string): Redo =>
  (current) => ({
    ...current,
    annotations: removeAnnotation(current.annotations ?? [], { text, timestamp: NOTED_AT }),
  });
const reserved =
  (name: string): Redo =>
  (current) => ({ ...current, reserves: [...(current.reserves as string[]), name] });
const unreserved =
  (name: string): Redo =>
  (current) => ({ ...current, reserves: (current.reserves as string[]).filter((entry) => entry !== name) });

const noteTexts = (state: TournamentState) => (state.annotations ?? []).map((note) => note.text);

/** The Final of a `count`-player tournament, open for two admins. */
function inTheFinal(count: number) {
  let stored = ffa(count);
  for (let guard = 0; guard < 12 && !stored.rounds[stored.curRound].isFinal; guard += 1)
    stored = nextRound(stored)(scoreCurrentRound(stored, 0));
  storeTournament(stored);
  const unit = stored.assignments[stored.curRound][0].name;
  return { stored, unit, a: createAdmin(), b: createAdmin() };
}

describe.each([31, 37, 43, 53])('a wanted entry beside one removed again (%i players)', (count) => {
  it.each([[[]], [['old']]])('keeps the second note; notes before: %j', async (before: string[]) => {
    const annotations = before.map((text) => ({ text, timestamp: NOTED_AT }));
    storeTournament({ ...ffa(count), annotations });
    const a = createAdmin();
    a.loseNextWrite();
    a.change(noted('typo'));
    await a.send();
    a.change(noted('second'));
    a.change(unnoted('typo'));
    await settle(a);

    expect(noteTexts(storedTournament())).toEqual([...before, 'second']);
    expect(noteTexts(a.shown())).toEqual([...before, 'second']);
    expect(a.reports).toEqual([]);
  });

  it('keeps the second note, placed after one another admin added meanwhile', async () => {
    storeTournament({ ...ffa(count), annotations: [{ text: 'old', timestamp: NOTED_AT }] });
    const [a, b] = [createAdmin(), createAdmin()];
    a.loseNextWrite();
    a.change(noted('typo'));
    await a.send();
    a.change(noted('second'));
    a.change(unnoted('typo'));
    b.change(noted('theirs'));
    await b.send();
    await settle(a);

    expect(noteTexts(storedTournament())).toEqual(['old', 'theirs', 'second']);
    expect(noteTexts(a.shown())).toEqual(['old', 'theirs', 'second']);
  });

  it.each([[[]], [['Old']]])('keeps the second reserve; reserves before: %j', async (before: string[]) => {
    storeTournament({ ...ffa(count), reserves: before });
    const a = createAdmin();
    a.loseNextWrite();
    a.change(reserved('Typo'));
    await a.send();
    a.change(reserved('Bo'));
    a.change(unreserved('Typo'));
    await settle(a);

    expect(storedTournament().reserves).toEqual([...before, 'Bo']);
    expect(a.shown().reserves).toEqual([...before, 'Bo']);
    expect(a.reports).toEqual([]);
  });

  it('removes a reserve again, without a word, once another admin has typed a score', async () => {
    const { second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(reserved('Typo'));
    await a.send();
    a.change(unreserved('Typo'));
    b.deliver();
    b.change(entered(...second));
    await b.send();
    await settle(a);

    expect(storedTournament().reserves).toEqual([]);
    expect(storedTournament().scores[second[0]]).toBe(second[1]);
    expect(a.reports).toEqual([]);
  });
});

describe.each([31, 37, 43, 53])('a change built on one that is set back (%i players)', (count) => {
  it('keeps a score typed in a round opened by a send that failed and then taken back', async () => {
    const stored = scoreCurrentRound(ffa(count), 0);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    a.loseNextWrite();
    a.change(nextRound(a.shown()));
    await a.send();
    const opened = a.shown();
    const key = Object.keys(scoreCurrentRound(opened, 0).scores).find(
      (candidate) => parseScoreKey(candidate)!.roundIndex === opened.curRound,
    )!;
    a.change(entered(key, 44));
    a.change(goBack);
    b.change(retitled('Theirs'));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[key]).toBe(44);
    expect(a.shown().scores[key]).toBe(44);
    expect(storedTournament().curRound).toBe(stored.curRound);
    expect(a.reports).toEqual([]);
  });

  it('keeps a Final score typed between a rename that failed and the rename back', async () => {
    const { unit, a, b } = inTheFinal(count);
    a.loseNextWrite();
    a.change((current) => renameIndividual(current, unit, 'New'));
    await a.send();
    a.change((current) => setFinalScore(current, finalScoreKey(1, 'New'), 7));
    a.change((current) => renameIndividual(current, 'New', unit));
    b.change(retitled('Theirs'));
    await b.send();
    await settle(a);

    expect(storedTournament().finalScores[finalScoreKey(1, unit)]).toBe(7);
    expect(a.shown().finalScores[finalScoreKey(1, unit)]).toBe(7);
    expect(a.reports).toEqual([]);
  });
});

describe.each([31, 37, 43, 53])('a box typed in and cleared (%i players)', (count) => {
  it('keeps the score another admin saved, while a different write is proven ours', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    b.change(entered(second[0], second[1] + 20));
    await b.send();
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(...second));
    a.change(entered(second[0], null));
    await settle(a);

    expect(storedTournament().scores[second[0]]).toBe(second[1] + 20);
    expect(a.shown().scores[second[0]]).toBe(second[1] + 20);
    expect(a.reports).toEqual([]);
  });

  it.each([
    { theirs: 0, told: true },
    { theirs: 20, told: false },
  ])(
    'keeps their score when a title is proven and the score never arrived (theirs + $theirs)',
    async ({ theirs, told }) => {
      const { stored, first, a, b } = twoScoresMissing(count);
      const [key, value] = first;
      a.loseNextAnswer();
      a.change(retitled('Mine'));
      await a.send();
      a.loseNextWrite();
      a.change(entered(key, value));
      await a.send();
      a.change(entered(key, null));
      b.change(entered(key, value + theirs));
      await b.send();
      await settle(a);

      expect(storedTournament().scores[key]).toBe(value + theirs);
      expect(a.shown().scores[key]).toBe(value + theirs);
      expect(storedTournament().title).toBe('Mine');
      expect(a.reports).toEqual(
        told ? [expect.objectContaining({ lateScores: [setBackScore(stored, key, null)] })] : [],
      );
    },
  );

  it('repairs the box the proven write sent, and keeps their score in another one', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    b.change(entered(second[0], second[1] + 20));
    await b.send();
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(first[0], null));
    a.change(entered(...second));
    a.change(entered(second[0], null));
    await settle(a);

    expect(storedTournament().scores[first[0]] ?? null).toBeNull();
    expect(storedTournament().scores[second[0]]).toBe(second[1] + 20);
    expect(a.reports).toEqual([]);
  });

  it.each(['the snapshot arrives first', 'the clearing is sent first'])(
    'keeps their score when nothing has failed: %s',
    async (order) => {
      const { second, a, b } = twoScoresMissing(count);
      b.change(entered(second[0], second[1] + 20));
      await b.send();
      a.change(entered(second[0], second[1] + 5));
      a.change(entered(second[0], null));
      if (order === 'the clearing is sent first') await a.send();
      await settle(a);

      expect(storedTournament().scores[second[0]]).toBe(second[1] + 20);
      expect(a.shown().scores[second[0]]).toBe(second[1] + 20);
      expect(a.outcomes).toEqual([]);
      expect(a.reports).toEqual([]);
    },
  );

  it('is not named once another admin has closed the round', async () => {
    const scored = scoreCurrentRound(ffa(count), 0);
    const [key, value] = Object.entries(scored.scores).at(-1) as [string, number];
    storeTournament(without(scored, key));
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(entered(key, value));
    a.change(entered(key, null));
    // Far above every other score, so that it makes no tie that would block the round.
    b.change(entered(key, value + 1007));
    b.change(nextRound(b.shown()));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[key]).toBe(value + 1007);
    expect(a.outcomes).toEqual([]);
    expect(a.reports).toEqual([]);
  });

  it('keeps their score in a stored box changed and changed back', async () => {
    const stored = scoreCurrentRound(ffa(count), 0);
    const [key, value] = Object.entries(stored.scores)[0] as [string, number];
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    b.change(entered(key, value + 20));
    await b.send();
    a.change(entered(key, value + 5));
    a.change(entered(key, value));
    await settle(a);

    expect(storedTournament().scores[key]).toBe(value + 20);
    expect(a.outcomes).toEqual([]);
  });
});

/** The 0 in the box of `key`, answered "played". */
const played =
  (key: string): Redo =>
  (current) =>
    answerAbsence(current, [key], 'played');

/** The tie at `score` in the room of `key`, decided for its first unit; also gives the decision's key. */
function tieAt(key: string, score: number) {
  const { roundIndex, room } = parseScoreKey(key)!;
  const found = (state: TournamentState) =>
    Object.entries(detectTieBreaks(roundIndex, state.rounds[roundIndex], state)).find(
      ([, tie]) => tie.rm === room && tie.score === score,
    )!;
  const decided: Redo = (current) => {
    const [tieKey, tie] = found(current);
    return resolveTournamentTie(current, tieKey, tie.players[0].name);
  };
  return { decided, keyIn: (state: TournamentState) => found(state)[0] };
}

/** A stored score of the room of `key`, other than its own. */
function scoreBeside(stored: TournamentState, key: string): number {
  const room = (other: string) => `${parseScoreKey(other)!.roundIndex}-${parseScoreKey(other)!.room}`;
  return Object.entries(stored.scores).find(
    ([other]) => other !== key && room(other) === room(key),
  )![1] as number;
}

describe.each([31, 37, 43, 53])(
  'a box typed and cleared, then used by another admin (%i players)',
  (count) => {
    /** B types 0 in the box and answers it "played". */
    async function theyAnswerZero(b: Admin, key: string) {
      b.change(entered(key, 0));
      b.change(played(key));
      await b.send();
    }

    function expectTheirAnswer(a: Admin, key: string) {
      for (const state of [storedTournament(), a.shown()]) {
        expect(state.scores[key]).toBe(0);
        expect(state.absences?.[key]).toBe('played');
      }
      expect(a.reports).toEqual([]);
    }

    it.each([true, false])('keeps their 0 and their answer; the send failed: %s', async (failed) => {
      const { first, a, b } = twoScoresMissing(count);
      const [key, value] = first;
      if (failed) a.loseNextWrite();
      a.change(entered(key, value));
      if (failed) await a.send();
      a.change(entered(key, null));
      await theyAnswerZero(b, key);
      await settle(a);

      expectTheirAnswer(a, key);
      expect(a.outcomes).toEqual([]);
    });

    it('keeps their decision on a tie in the room', async () => {
      const { stored, first, a, b } = twoScoresMissing(count);
      const [key] = first;
      const score = scoreBeside(stored, key);
      const tie = tieAt(key, score);
      a.loseNextWrite();
      // Above every score in the room: with it, their tie does not exist.
      a.change(entered(key, score + 1007));
      await a.send();
      a.change(entered(key, null));
      b.change(entered(key, score));
      b.change(tie.decided);
      await b.send();
      const tieKey = tie.keyIn(storedTournament());
      const decision = storedTournament().tieResolutions[tieKey];
      await settle(a);

      expect(decision).toBeTruthy();
      for (const state of [storedTournament(), a.shown()]) {
        expect(state.scores[key]).toBe(score);
        expect(state.tieResolutions[tieKey]).toEqual(decision);
      }
      expect(a.outcomes).toEqual([]);
      expect(a.reports).toEqual([]);
    });

    it('keeps their answer while a Next Round and the Previous after it still wait', async () => {
      const scored = scoreCurrentRound(ffa(count), 0);
      const [key, value] = Object.entries(scored.scores)[0] as [string, number];
      storeTournament(without(scored, key));
      const [a, b] = [createAdmin(), createAdmin()];
      a.loseNextWrite();
      a.change(entered(key, value));
      a.change(nextRound(a.shown()));
      await a.send();
      a.change(goBack);
      a.change(entered(key, null));
      await theyAnswerZero(b, key);
      await settle(a);

      expectTheirAnswer(a, key);
      expect(storedTournament().curRound).toBe(scored.curRound);
      expect(a.shown().curRound).toBe(scored.curRound);
    });

    it('keeps their answer while another change of the draw waits', async () => {
      const { first, a, b } = twoScoresMissing(count);
      const [key, value] = first;
      a.loseNextWrite();
      a.change(entered(key, value));
      await a.send();
      a.change(entered(key, null));
      a.change(reserved('Mine'));
      await theyAnswerZero(b, key);
      await settle(a);

      expectTheirAnswer(a, key);
      expect(storedTournament().reserves).toContain('Mine');
    });
  },
);

describe.each([31, 37, 43, 53])('what is typed while a send is on its way (%i players)', (count) => {
  it('keeps a score typed while an older snapshot arrives before the answer', async () => {
    const { first, second, a } = twoScoresMissing(count);
    a.change(entered(...first));
    const sending = a.send();
    a.change(entered(...second));
    a.deliver();
    await sending;
    await settle(a);

    expect(storedTournament().scores[first[0]]).toBe(first[1]);
    expect(storedTournament().scores[second[0]]).toBe(second[1]);
    expect(a.shown().scores[second[0]]).toBe(second[1]);
    expect(a.reports).toEqual([]);
  });

  it('sends a change back of what is being sent, with an older snapshot before the answer', async () => {
    const { first, a } = twoScoresMissing(count);
    a.change(retitled('Mine'));
    a.change(entered(...first));
    const sending = a.send();
    a.change(retitled('Cup'));
    a.change(entered(first[0], null));
    a.deliver();
    await sending;
    await settle(a);

    expect(storedTournament().title).toBe('Cup');
    expect(storedTournament().scores[first[0]] ?? null).toBeNull();
    expect(a.shown().title).toBe('Cup');
    expect(a.reports).toEqual([]);
  });

  it('sends a change back of what a send that failed before is carrying again', async () => {
    const { first, a, b } = twoScoresMissing(count);
    a.loseNextWrite();
    a.change(entered(...first));
    await a.send();
    const sending = a.send();
    a.change(entered(first[0], null));
    b.change(retitled('Theirs'));
    await b.send();
    a.deliver();
    await sending;
    await settle(a);

    expect(storedTournament().scores[first[0]] ?? null).toBeNull();
    expect(a.shown().scores[first[0]] ?? null).toBeNull();
    expect(a.reports).toEqual([]);
  });

  it('says nothing about a change back while its value is on the way again', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    b.deliver();
    b.change(entered(...second));
    await b.send();
    // Holds the value, under B's stamp: nothing proves it is this tab's.
    const beforeTheRetry = storedValue();
    const sending = a.send();
    a.change(entered(first[0], null));
    a.deliver(beforeTheRetry);
    await sending;
    await settle(a);

    expect(storedTournament().scores[first[0]] ?? null).toBeNull();
    expect(a.shown().scores[first[0]] ?? null).toBeNull();
    expect(a.reports).toEqual([]);
  });

  it('sends a change back of what Start is carrying', async () => {
    const stored = { ...ffa(count, false), scores: {}, title: 'Cup' };
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(retitled('Mine'));
    const started = { ...a.shown(), curRound: 0 };
    const write = a.ownWrite(started);
    const patch = buildTournamentPatch(withoutServerOwned(stored), withoutServerOwned(started))!;
    a.change(retitled('Cup'));
    // A newer snapshot from before the call is stored.
    b.change(reserved('Theirs'));
    await b.send();
    a.deliver();
    await startTournament({ data: { tournamentId: 'cup', patch, writeId: write.writeId } });
    write.saved();
    await settle(a);

    expect(storedTournament().title).toBe('Cup');
    expect(a.shown().title).toBe('Cup');
  });
});

describe.each([31, 37, 43, 53])('which writes are proven, and what was set back (%i players)', (count) => {
  it('does not take a write for ours when only one of its stamps is there', async () => {
    const { stored, first, second, a, b } = twoScoresMissing(count);
    const [key, value] = first;
    a.loseNextWrite();
    a.change(entered(key, value));
    await a.send();
    a.loseNextAnswer();
    a.change(noted('mine'));
    await a.send();
    a.change(entered(key, null));
    b.deliver();
    b.change(entered(...second));
    await b.send();
    b.change(entered(key, value));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[key]).toBe(value);
    expect(a.reports).toEqual([expect.objectContaining({ lateScores: [setBackScore(stored, key, null)] })]);
  });

  it('takes a set-back seen first by a snapshot for one, and tells', async () => {
    const { stored, first, second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(first[0], null));
    b.deliver();
    b.change(entered(...second));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[first[0]]).toBe(first[1]);
    expect(a.shown().scores[first[0]]).toBe(first[1]);
    expect(a.reports).toEqual([
      expect.objectContaining({ lateScores: [setBackScore(stored, first[0], null)] }),
    ]);
  });

  it('says nothing about a box cleared and then typed again', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(first[0], null));
    await a.send();
    a.change(entered(...first));
    b.deliver();
    b.change(entered(...second));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[first[0]]).toBe(first[1]);
    expect(a.shown().scores[first[0]]).toBe(first[1]);
    expect(a.reports).toEqual([]);
  });

  it('says nothing about a value changed to a third one', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(first[0], first[1] + 1));
    b.deliver();
    b.change(entered(...second));
    await b.send();
    await settle(a);

    expect(storedTournament().scores[first[0]]).toBe(first[1] + 1);
    expect(a.reports).toEqual([]);
  });

  it('notes no set-back for a score the tournament gave up, later corrected to the same value', async () => {
    const scored = scoreCurrentRound(ffa(count), 0);
    const [key, value] = Object.entries(scored.scores).at(-1) as [string, number];
    storeTournament(without(scored, key));
    const [a, b] = [createAdmin(), createAdmin()];
    a.loseNextWrite();
    a.change(entered(key, value));
    await a.send();
    // Far above every other score, so that it makes no tie that would block the round.
    b.change(entered(key, value + 1007));
    b.change(nextRound(b.shown()));
    await b.send();
    a.deliver();
    b.change(entered(key, value));
    await b.send();
    await settle(a);

    expect(a.reports).toEqual([
      expect.objectContaining({ lateScores: [expect.objectContaining({ reason: 'round-closed' })] }),
    ]);
  });

  it('waits for the later send before judging, and tells once it is stored', async () => {
    const { second, a } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(retitled('Mine'));
    await a.send();
    a.change(retitled('Cup'));
    await a.send();
    a.loseNextAnswer();
    a.change(entered(...second));
    await a.send();
    // Sent again, and lost: the title's set-back is noted once more.
    a.loseNextWrite();
    await a.send();
    await settle(a);

    expect(storedTournament().title).toBe('Mine');
    expect(a.shown().title).toBe('Mine');
    expect(a.reports).toEqual([expect.objectContaining({ changeDropped: true })]);
  });

  it('does not judge before the later send is stored', async () => {
    const { second, a } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(retitled('Mine'));
    await a.send();
    a.change(retitled('Cup'));
    await a.send();
    a.loseNextWrite();
    a.change(entered(...second));
    await a.send();
    await settle(a);

    expect(storedTournament().title).toBe('Cup');
    expect(a.reports).toEqual([]);
  });

  it('forgets a change back once it is sent again', async () => {
    const { second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(retitled('Mine'));
    await a.send();
    a.change(retitled('Cup'));
    await a.send();
    a.loseNextWrite();
    a.change(entered(...second));
    await a.send();
    // The snapshot proves 'Mine' is this tab's, so 'Cup' goes out after all.
    a.deliver();
    await a.send();
    b.deliver();
    b.change(retitled('Mine'));
    await b.send();
    await settle(a);

    expect(storedTournament().title).toBe('Mine');
    expect(storedTournament().scores[second[0]]).toBe(second[1]);
    expect(a.reports).toEqual([]);
  });

  it('forgets what was set back when another tournament is opened', async () => {
    const { first, second, a, b } = twoScoresMissing(count);
    a.loseNextAnswer();
    a.change(entered(...first));
    await a.send();
    a.change(entered(first[0], null));
    await a.send();
    a.reopen();
    b.deliver();
    b.change(entered(...second));
    await b.send();
    await settle(a);

    expect(a.reports).toEqual([]);
  });
});
