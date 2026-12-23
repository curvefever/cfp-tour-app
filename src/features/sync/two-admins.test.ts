import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { addAnnotation } from '../tournaments/annotations';
import { addWalkUpIndividual } from '../../domain/tournament/reserves';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import { createTournamentRuntime } from '../../domain/tournament/runtime';
import { setRoundScore } from '../../domain/tournament/score-edits';
import { parseScoreKey } from '../../domain/tournament/scoring';
import { newTournamentSetup } from '../../domain/tournament/state-defaults';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storeTournament } from '../../test-support/two-admins';
import type { Redo } from './pending-edits';
import { withoutServerOwned } from './tournament-patch';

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

/** Next Round as pressed on `pressedOn`: it never moves a tournament that has moved on since. */
function nextRound(pressedOn: TournamentState): Redo {
  return (current) => {
    if (current.curRound !== pressedOn.curRound) return current;
    const result = advanceTournamentRound(current);
    return result.status === 'advanced' ? result.state : current;
  };
}

/** The score `value` typed into the box of `key`. */
function typed(key: string, value: number): Redo {
  const { roundIndex, room } = parseScoreKey(key)!;
  return (current) => setRoundScore(current, key, value, roundIndex, room);
}

/** What one admin alone gets by doing `changes` in this order. */
const alone = (from: TournamentState, ...changes: Redo[]) =>
  changes.reduce((state, change) => change(state), from);

const expectStored = (expected: TournamentState) =>
  expect(withoutServerOwned(storedTournament())).toEqual(
    withoutServerOwned(JSON.parse(JSON.stringify(expected)) as TournamentState),
  );

/** `state` without the score of `key`. */
function without(state: TournamentState, key: string): TournamentState {
  const { [key]: _score, ...scores } = state.scores;
  return { ...state, scores };
}

const ffa = (count: number, started = true) => {
  const state = buildState({
    label: `FFA ${count}`,
    count,
    setup: { ...newTournamentSetup(), qualAdv: '16' },
    teams: false,
  })!;
  return { ...state, started };
};

/** A name added to the reserve list, as the Players tab does in an FFA. */
const reserve =
  (name: string): Redo =>
  (current) => ({ ...current, reserves: [...(current.reserves as string[]), name] });

/** A qualification round of `count` players with every score stored but the last one. */
function lastScoreMissing(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [key, value] = Object.entries(scored.scores).at(-1) as [string, number];
  const stored = without(scored, key);
  storeTournament(stored);
  return { stored, key, value, a: createAdmin(), b: createAdmin() };
}

describe.each([31, 37, 43, 53])('Next Round and the last score of a %i-player round', (count) => {
  it('draws from every score when the score is stored before the press', async () => {
    const { stored, key, value, a, b } = lastScoreMissing(count);
    const press = nextRound(a.shown());
    b.change(typed(key, value));
    await b.send();
    a.change(press);
    await a.sendOutdated();

    expect(a.outcomes).toEqual(['stale', 'saved']);
    expectStored(alone(stored, typed(key, value), press));
    expect(storedTournament().curRound).toBe(stored.curRound + 1);
    expect([...a.reports, ...b.reports]).toEqual([]);
    expect(a.statuses).not.toContainEqual(expect.objectContaining({ kind: 'error' }));
  });

  it('draws from every score when the score arrives while the press is still waiting to be sent', async () => {
    const { stored, key, value, a, b } = lastScoreMissing(count);
    const press = nextRound(a.shown());
    a.change(press);
    b.change(typed(key, value));
    await b.send();
    a.deliver();
    await a.send();

    expect(a.outcomes).toEqual(['saved']);
    expectStored(alone(stored, typed(key, value), press));
    expect(storedTournament().curRound).toBe(stored.curRound + 1);
    expect([...a.reports, ...b.reports]).toEqual([]);
  });

  it('refuses a score typed after the press landed, and tells the admin who typed it', async () => {
    const { stored, key, value, a, b } = lastScoreMissing(count);
    const press = nextRound(a.shown());
    a.change(press);
    await a.send();
    b.change(typed(key, value));
    await b.sendOutdated();

    expectStored(alone(stored, press));
    expect(storedTournament().scores[key]).toBeUndefined();
    expect(b.outcomes).toEqual(['stale']);
    expect(b.reports).toEqual([
      expect.objectContaining({ lateScores: [{ key, value }], changeDropped: false }),
    ]);
    expect(a.reports).toEqual([]);
  });

  it('keeps the round and says the press was dropped when the late score makes a tie that blocks', async () => {
    const { stored, key, a, b } = lastScoreMissing(count);
    const tying = Object.values(stored.scores).find(
      (value) => advanceTournamentRound(typed(key, value!)(stored)).status === 'blocked',
    )!;
    expect(tying).toBeDefined();
    const press = nextRound(a.shown());
    b.change(typed(key, tying));
    await b.send();
    a.change(press);
    await a.sendOutdated();

    expectStored(alone(stored, typed(key, tying)));
    expect(storedTournament().curRound).toBe(stored.curRound);
    expect(a.reports).toEqual([expect.objectContaining({ lateScores: [], changeDropped: true })]);
  });
});

describe('two admins', () => {
  it('keeps a score for the room still in play when the other round is sent on', async () => {
    const entry = withDependencyPlay(atEntry(43, UPPER_LOWER_GRAPH));
    const [upper, lower] = [indexOf(entry, 'R4U'), indexOf(entry, 'R4L')];
    const scored = scoreRound(scoreRound(entry, upper), lower);
    const [key, value] = Object.entries(scored.scores).find(
      ([candidate]) => parseScoreKey(candidate)?.roundIndex === lower,
    ) as [string, number];
    const stored = without(scored, key);
    storeTournament({ ...stored, started: true });
    const [a, b] = [createAdmin(), createAdmin()];
    const press = nextRound(a.shown());

    a.change(press);
    await a.send();
    b.change(typed(key, value));
    await b.sendOutdated();

    expect(isCurrentRound(storedTournament(), upper)).toBe(false);
    expect(isCurrentRound(storedTournament(), lower)).toBe(true);
    expect(b.outcomes).toEqual(['stale', 'saved']);
    expectStored(alone({ ...stored, started: true }, press, typed(key, value)));
    expect(b.reports).toEqual([]);
  });

  it('advances once and reports nothing when both press Next Round', async () => {
    const stored = scoreCurrentRound(ffa(37), 0);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const press = nextRound(a.shown());

    a.change(press);
    await a.send();
    b.change(press);
    await b.sendOutdated();

    expectStored(alone(stored, press));
    expect(storedTournament().curRound).toBe(stored.curRound + 1);
    expect(b.shown().curRound).toBe(stored.curRound + 1);
    expect([...a.reports, ...b.reports]).toEqual([]);
  });

  it('stores one of two players added at once before the start, and tells the other admin', async () => {
    const stored = ffa(31, false);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const add =
      (name: string): Redo =>
      (current) => {
        const result = addWalkUpIndividual(current, name, {}, createTournamentRuntime());
        return result.status === 'added' ? result.state : current;
      };

    a.change(add('Ana'));
    b.change(add('Bo'));
    await a.send();
    await b.sendOutdated();

    expect(storedTournament().players).toContain('Ana');
    expect(storedTournament().players).not.toContain('Bo');
    expect(b.shown().players).toEqual(storedTournament().players);
    expect(b.reports).toEqual([expect.objectContaining({ changeDropped: true })]);
    expect(a.reports).toEqual([]);
  });

  it('stores both when one adds a reserve while the other types scores', async () => {
    const scored = scoreCurrentRound(ffa(43), 0);
    const [first, second, third] = Object.entries(scored.scores) as [string, number][];
    const stored = without(without(without(scored, first[0]), second[0]), third[0]);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];

    b.change(typed(...first));
    await b.send();
    a.change(reserve('Reserve'));
    await a.sendOutdated();
    b.change(typed(...second));
    await b.sendOutdated();
    b.change(typed(...third));
    await b.send();

    expectStored(alone(stored, typed(...first), reserve('Reserve'), typed(...second), typed(...third)));
    expect(storedTournament().reserves).toEqual(['Reserve']);
    expect([...a.reports, ...b.reports]).toEqual([]);
  });

  it('advances once when the press is stored but its answer is lost', async () => {
    const stored = scoreCurrentRound(ffa(37), 0);
    storeTournament(stored);
    const a = createAdmin();
    const press = nextRound(a.shown());

    a.loseNextAnswer();
    a.change(press);
    await a.send();
    a.deliver();
    await vi.advanceTimersByTimeAsync(60_000);
    await a.send();

    expectStored(alone(stored, press));
    expect(a.outcomes).toEqual(['saved']);
    expect(a.reports).toEqual([]);
    expect(a.statuses.at(-1)).toEqual({ kind: 'active' });
  });

  it('advances once when the retry after a lost answer goes out before the snapshot', async () => {
    const stored = scoreCurrentRound(ffa(37), 0);
    storeTournament(stored);
    const a = createAdmin();
    const press = nextRound(a.shown());

    a.loseNextAnswer();
    a.change(press);
    await a.send();
    await a.sendOutdated();

    expectStored(alone(stored, press));
    expect(a.outcomes).toEqual(['saved', 'stale']);
    expect(a.reports).toEqual([]);
  });

  it('writes a note once when its snapshot arrives before the answer', async () => {
    storeTournament(ffa(31));
    const a = createAdmin();

    a.deliverBeforeAnswer();
    a.change((current) => ({
      ...current,
      annotations: addAnnotation(current.annotations ?? [], 'Late start', '2026-12-23T10:00:00Z'),
    }));
    await a.send();
    await vi.advanceTimersByTimeAsync(60_000);
    await a.send();

    expect(storedTournament().annotations).toHaveLength(1);
    expect(a.shown().annotations).toHaveLength(1);
    expect(a.outcomes).toEqual(['saved']);
  });
});

describe('one admin alone', () => {
  it('sends a second draw change before the snapshot of the first, without a stale answer', async () => {
    const stored = scoreCurrentRound(ffa(37), 0);
    storeTournament(stored);
    const a = createAdmin();

    a.change(reserve('Ana'));
    await a.send();
    a.change(reserve('Bo'));
    await a.send();

    expect(a.outcomes).toEqual(['saved', 'saved']);
    expectStored(alone(stored, reserve('Ana'), reserve('Bo')));
    expect(storedTournament().reserves).toEqual(['Ana', 'Bo']);
  });

  it('keeps a finished-state Next Round pressed before the last score has come back', async () => {
    const scored = scoreCurrentRound(ffa(37), 0);
    const [key, value] = Object.entries(scored.scores).at(-1) as [string, number];
    const stored = without(scored, key);
    storeTournament(stored);
    const a = createAdmin();

    a.change(typed(key, value));
    await a.send();
    const press = nextRound(a.shown());
    a.set(press);
    a.deliver();
    await a.send();

    expect(a.outcomes).toEqual(['saved', 'saved']);
    expectStored(alone(stored, typed(key, value), press));
    expect(a.reports).toEqual([]);
  });
});
