import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { setFinalScore } from '../../domain/tournament/score-edits';
import { finalScoreKey } from '../../domain/tournament/scoring';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storeTournament } from '../../test-support/two-admins';
import {
  entered,
  ffa,
  nextRound,
  retitled,
  twoScoresMissing,
  without,
} from '../../test-support/two-admins-fixtures';
import { correctionSave } from '../bracket/correction-draft';

/**
 * What this tab sends after a failed send is refused when any score changed since its last snapshot: neither the retry
 * nor a later send replaces a score another admin saved that has not arrived here.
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

/** How the notice names a value of this admin's that another admin's replaced. */
const replaced = (key: string, value: number) => expect.objectContaining({ key, value, reason: 'replaced' });
const told = (admin: Admin) => admin.reports.flatMap((report) => report.lateScores);

async function saves(admin: Admin, key: string, value: number) {
  admin.change(entered(key, value));
  await admin.send();
}

/** A snapshot arrives, and what is still waiting goes out. */
async function catchUp(admin: Admin) {
  admin.deliver();
  await admin.send();
}

/** A types 7 into an empty box, and that send never arrives. */
async function lostSeven(count: number) {
  const { first, second, a, b } = twoScoresMissing(count);
  a.loseNextWrite();
  await saves(a, first[0], 7);
  return { a, b, key: first[0], other: second[0] };
}

/** Round 1 played, for two admins to correct. */
function pastRound(count: number) {
  const result = advanceTournamentRound(scoreCurrentRound(ffa(count), 0));
  if (result.status !== 'advanced') throw new Error('The round did not advance.');
  storeTournament(result.state);
  return { stored: result.state, a: createAdmin(), b: createAdmin() };
}

/** ✎ Save of one score in the second room of round 1. */
const corrected = (key: string, value: number) =>
  correctionSave({ roundIndex: 0, room: 1, edits: [entered(key, value)] }, Date.now()).redo;

function atTheFinal(count: number): TournamentState {
  let state: TournamentState = ffa(count);
  for (let round = 0; round < 12 && !state.rounds[state.curRound].isFinal; round += 1)
    state = nextRound(state)(scoreCurrentRound(state, 0));
  return state;
}

/** Who plays round 2, seat by seat. */
const roundTwo = (state: TournamentState) => state.assignments[1].map((unit) => unit.name);

describe.each([31, 37, 43, 53])('a send after a failed one (%i players)', (count) => {
  it("keeps another admin's score when the retry goes out before the snapshot", async () => {
    const { a, b, key } = await lostSeven(count);
    await saves(b, key, 5);
    await vi.advanceTimersByTimeAsync(2_000);
    await catchUp(a);

    expect(storedTournament().scores[key]).toBe(5);
    expect(a.shown().scores[key]).toBe(5);
    expect(b.shown().scores[key]).toBe(5);
    expect(told(a)).toEqual([replaced(key, 7)]);
    expect(a.outcomes).toEqual(['stale']);
  });

  it.each(['after the refusal', 'while the resend is out'])(
    "keeps another admin's score when another is typed first; the snapshot arrives %s",
    async (when) => {
      const { a, b, key, other } = await lostSeven(count);
      await saves(b, key, 5);
      a.change(entered(other, 9));
      if (when === 'after the refusal') await a.sendOutdated();
      else {
        a.deliverBeforeAnswer();
        await a.send();
      }

      expect(storedTournament().scores[key]).toBe(5);
      expect(storedTournament().scores[other]).toBe(9);
      expect(a.shown().scores[key]).toBe(5);
      expect(a.shown().scores[other]).toBe(9);
      expect(told(a)).toEqual([replaced(key, 7)]);
      expect(a.outcomes).toEqual(['stale', 'saved']);
    },
  );

  it('stores the score after the snapshot, without a notice, when the other admin saved another box', async () => {
    const { a, b, key, other } = await lostSeven(count);
    await saves(b, other, 5);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(storedTournament().scores[key]).toBeUndefined();
    await catchUp(a);

    expect(storedTournament().scores[key]).toBe(7);
    expect(storedTournament().scores[other]).toBe(5);
    expect(a.shown().scores[other]).toBe(5);
    expect(a.reports).toEqual([]);
  });

  it('holds the score back while no live updates arrive, and stores it when they are back', async () => {
    const { a, b, key, other } = await lostSeven(count);
    await saves(b, other, 5);
    await vi.advanceTimersByTimeAsync(60_000);

    expect(a.outcomes).toEqual(['stale', 'stale', 'stale']);
    expect(storedTournament().scores[key]).toBeUndefined();
    expect(a.shown().scores[key]).toBe(7);
    expect(a.statuses.at(-1)).toMatchObject({ kind: 'error' });
    await catchUp(a);

    expect(storedTournament().scores[key]).toBe(7);
    expect(storedTournament().scores[other]).toBe(5);
    expect(a.statuses.at(-1)).toEqual({ kind: 'active' });
    expect(a.reports).toEqual([]);
  });

  it('tells one admin alone of nobody else who changed a score', async () => {
    const { first, second, a } = twoScoresMissing(count);
    const [key, other] = [first[0], second[0]];
    a.loseNextAnswer();
    await saves(a, key, 1);
    a.change(entered(key, null));
    a.change(entered(other, 4));
    const sending = a.send();
    await vi.advanceTimersByTimeAsync(5_000);
    await sending;
    a.change(entered(key, 3));
    a.loseNextWrite();
    await a.send();
    await catchUp(a);

    expect(storedTournament().scores[key]).toBe(3);
    expect(storedTournament().scores[other]).toBe(4);
    expect(a.shown().scores[key]).toBe(3);
    expect(a.reports).toEqual([]);
  });

  it('holds a title sent after a failed score back too, while the scores have moved', async () => {
    const { a, b, key, other } = await lostSeven(count);
    await saves(b, other, 5);
    a.change(entered(key, null));
    a.change(retitled('Mine'));
    const sending = a.send();
    await vi.advanceTimersByTimeAsync(0);

    expect(a.outcomes).toEqual(['stale']);
    expect(storedTournament().title).toBe('Cup');
    a.deliver();
    await sending;

    expect(storedTournament().title).toBe('Mine');
    expect(a.stored).toEqual([{ title: 'Mine' }]);
    expect(a.reports).toEqual([]);
  });

  it('keeps the correction of the same seat by another admin over a ✎ Save that failed, and tells', async () => {
    const { a, b } = pastRound(count);
    const seat = 'r0-rm1-p0';
    a.loseNextWrite();
    a.change(corrected(seat, 90001));
    await a.send();
    b.change(corrected(seat, 90002));
    await b.send();
    await a.sendOutdated();
    await catchUp(a);

    expect(storedTournament().scores[seat]).toBe(90002);
    expect(a.shown().scores[seat]).toBe(90002);
    expect(told(a)).toEqual([replaced(seat, 90001)]);
  });

  it('keeps the correction of another seat of the room over a ✎ Save that failed, and tells', async () => {
    const { stored, a, b } = pastRound(count);
    const [seat, theirs] = ['r0-rm1-p0', 'r0-rm1-p1'];
    a.loseNextWrite();
    a.change(corrected(seat, 90001));
    await a.send();
    b.change(corrected(theirs, 90002));
    await b.send();
    await a.sendOutdated();
    await catchUp(a);

    expect(storedTournament().scores[theirs]).toBe(90002);
    expect(storedTournament().scores[seat]).toBe(stored.scores[seat]);
    expect(a.shown().scores[theirs]).toBe(90002);
    expect(a.reports).toEqual([expect.objectContaining({ changeDropped: true })]);
  });

  it('stores a Final score under the new name of its finalist, without a notice', async () => {
    const final = atTheFinal(count);
    storeTournament(final);
    const [a, b] = [createAdmin(), createAdmin()];
    const unit = final.assignments[final.curRound][0].name;
    a.loseNextWrite();
    a.change((current) => setFinalScore(current, finalScoreKey(1, unit), 7));
    await a.send();
    b.change((current) => renameIndividual(current, unit, 'Renamed'));
    await b.send();
    await a.sendOutdated();
    await catchUp(a);

    expect(storedTournament().finalScores[finalScoreKey(1, 'Renamed')]).toBe(7);
    expect(storedTournament().finalScores[finalScoreKey(1, unit)]).toBeUndefined();
    expect(a.reports).toEqual([]);
  });

  it("draws the next round from another admin's score when Next Round follows the failed one", async () => {
    const scored = scoreCurrentRound(ffa(count), 0);
    const [key] = Object.keys(scored.scores);
    storeTournament(without(scored, key));
    const [a, b] = [createAdmin(), createAdmin()];
    a.loseNextWrite();
    await saves(a, key, 90000);
    await saves(b, key, 1);
    a.change(nextRound(a.shown()));
    await a.sendOutdated();
    await catchUp(a);

    const drawnWith = (value: number) => roundTwo(nextRound(scored)(entered(key, value)(scored)));
    expect(drawnWith(1)).not.toEqual(drawnWith(90000));
    expect(roundTwo(storedTournament())).toEqual(drawnWith(1));
    expect(storedTournament().scores[key]).toBe(1);
    expect(told(a)).toEqual([replaced(key, 90000)]);
  });
});
