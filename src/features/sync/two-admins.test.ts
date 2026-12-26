import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildState, scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import { atEntry, indexOf, scoreRound } from '../../domain/tournament/__tests__/dependency-play-fixtures';
import { withDependencyPlay } from '../../domain/tournament/__tests__/qual-waterfall';
import { UPPER_LOWER_GRAPH } from '../../domain/tournament/__tests__/upper-lower-graph';
import { addAnnotation } from '../tournaments/annotations';
import { correctionSave, tieDecisionEdit } from '../bracket/correction-draft';
import { answerAbsence } from '../../domain/tournament/absence-answers';
import { addWalkUpIndividual } from '../../domain/tournament/reserves';
import { isCurrentRound } from '../../domain/tournament/round-columns';
import { createTournamentRuntime } from '../../domain/tournament/runtime';
import { goBack } from '../../domain/tournament/go-back';
import { moveUnitToRoom } from '../../domain/tournament/lineup-edit';
import { detectTieBreaks } from '../../domain/tournament/room-ties';
import { swapTeamMember } from '../../domain/tournament/member-swaps';
import { setFinalScore, setRoomTieDecision, setRoundScore } from '../../domain/tournament/score-edits';
import { finalScoreKey, parseScoreKey, scoreKey } from '../../domain/tournament/scoring';
import { swapSeats } from '../../domain/tournament/seat-swap';
import { renameIndividual, renameTeamMember } from '../../domain/tournament/roster-edits';
import { resetTournamentState } from '../../domain/tournament/tournament-resets';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { swapIndividualResult } from '../../domain/tournament/unit-swaps';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storedValue, storeTournament } from '../../test-support/two-admins';
import {
  entered,
  ffa,
  nextRound,
  setBackScore,
  twoScoresMissing,
  without,
} from '../../test-support/two-admins-fixtures';
import type { Redo } from './pending-edits';
import { seatOfPath } from './score-seats';
import { buildTournamentPatch, withoutServerOwned } from './tournament-patch';
import {
  finishTournament,
  returnTournamentToDraft,
  startTournament,
} from '../tournaments/tournament-lifecycle.server-fns';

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
    const unit = seatOfPath(stored, `scores/${key}`)!.unit;
    expect(b.reports).toEqual([
      expect.objectContaining({
        lateScores: [{ key, value, reason: 'round-closed', unit }],
        changeDropped: false,
      }),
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

describe.each([31, 37, 43, 53])(
  'one admin alone and a snapshot older than a saved write (%i players)',
  (count) => {
    const rename: Redo = (current) => ({ ...current, title: 'Renamed' });

    it('keeps a score of the round it opened itself', async () => {
      const stored = scoreCurrentRound(ffa(count), 0);
      storeTournament(stored);
      const a = createAdmin();
      a.change(rename);
      await a.send();
      const older = storedValue();
      const press = nextRound(a.shown());
      a.change(press);
      await a.send();
      const key = scoreKey(stored.curRound + 1, 1, 0);
      a.change(typed(key, 9));
      a.deliver(older);
      a.deliver();
      await a.send();

      expectStored(alone(stored, rename, press, typed(key, 9)));
      expect(a.reports).toEqual([]);
    });

    it('keeps a finished-state Next Round after its two last scores', async () => {
      const scored = scoreCurrentRound(ffa(count), 0);
      const [first, second] = Object.entries(scored.scores).slice(-2) as [string, number][];
      const stored = without(without(scored, first[0]), second[0]);
      storeTournament(stored);
      const a = createAdmin();
      a.change(typed(...first));
      await a.send();
      const older = storedValue();
      a.change(typed(...second));
      await a.send();
      const press = nextRound(a.shown());
      a.set(press);
      a.deliver(older);
      a.deliver();
      await a.send();

      expectStored(alone(stored, typed(...first), typed(...second), press));
      expect(a.reports).toEqual([]);
    });

    it('keeps a second roster change, over a draw stamp from an earlier session', async () => {
      const stored = { ...ffa(count), revision: { draw: 'earlier1', scores: 'earlier1' } };
      storeTournament(stored);
      const a = createAdmin();
      a.change(rename);
      await a.send();
      const older = storedValue();
      a.change(reserve('Ana'));
      await a.send();
      a.change(reserve('Bo'));
      a.deliver(older);
      a.deliver();
      await a.send();

      expect(storedTournament().reserves).toEqual(['Ana', 'Bo']);
      expect(a.reports).toEqual([]);
    });

    it('builds on its own write when the older snapshot arrives before the answer', async () => {
      const stored = scoreCurrentRound(ffa(count), 0);
      storeTournament(stored);
      const a = createAdmin();
      a.change(rename);
      await a.send();
      const older = storedValue();
      const press = nextRound(a.shown());
      a.deliverBeforeAnswer(() => older);
      a.change(press);
      await a.send();
      const key = scoreKey(stored.curRound + 1, 1, 0);
      a.change(typed(key, 9));
      await a.send();

      expect(a.outcomes).toEqual(['saved', 'saved', 'saved']);
      expectStored(alone(stored, rename, press, typed(key, 9)));
    });
  },
);

/** Who sits where the box of `key` is. */
const seated = (state: TournamentState, key: string) => seatOfPath(state, `scores/${key}`)?.unit;

describe.each([31, 37, 43, 53])(
  'a score in a round only a dropped Next Round had opened (%i players)',
  (count) => {
    it('is stored with the press when the press can be run again', async () => {
      const stored = scoreCurrentRound(ffa(count), 0);
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      a.change(nextRound(a.shown()));
      const key = scoreKey(stored.curRound + 1, 1, 0);
      a.change(typed(key, 9));
      // Another admin only corrects a score meanwhile.
      const [corrected, value] = Object.entries(stored.scores)[0] as [string, number];
      b.change(typed(corrected, value + 1));
      await b.send();
      a.deliver();
      await a.send();

      expect(storedTournament().curRound).toBe(stored.curRound + 1);
      expect(storedTournament().scores[key]).toBe(9);
      expect(a.reports).toEqual([]);
    });

    it('is not stored when the press is dropped, and is told with it', async () => {
      const stored = scoreCurrentRound(ffa(count), 0);
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      a.change(nextRound(a.shown()));
      const key = scoreKey(stored.curRound + 1, 1, 0);
      const unit = seated(a.shown(), key)!;
      a.change(typed(key, 9));
      b.change(reserve('Bo'));
      await b.send();
      a.deliver();
      await a.send();

      expect(storedTournament().curRound).toBe(stored.curRound);
      expect(storedTournament().scores[key]).toBeUndefined();
      expect(a.shown().scores[key]).toBeUndefined();
      expect(a.reports).toEqual([
        expect.objectContaining({
          lateScores: [{ key, value: 9, reason: 'round-not-opened', unit }],
          changeDropped: true,
        }),
      ]);
    });
  },
);

describe.each([31, 37, 43, 53])('a score waiting while another unit takes its seat (%i players)', (count) => {
  const scoredAll = () => scoreCurrentRound(ffa(count), 0);
  /** A qualification round with nothing scored, the box of room 1's first seat, and who sits there. */
  function unscored() {
    const stored = { ...scoredAll(), scores: {} };
    const key = scoreKey(stored.curRound, 1, 0);
    return { stored, key, unit: seated(stored, key)!, elsewhere: scoreKey(stored.curRound, 2, 0) };
  }

  const changes: [string, (current: TournamentState, unit: string) => TournamentState][] = [
    [
      'swaps seats',
      (current, unit) => {
        const other = seated(current, scoreKey(current.curRound, 3, 0))!;
        const result = swapSeats(current, current.curRound, unit, other);
        return result.ok ? result.state : current;
      },
    ],
    [
      'replaces the player',
      (current, unit) => {
        const result = swapIndividualResult(current, unit, 'Zed');
        return result.status === 'done' ? result.state : current;
      },
    ],
    ['removes the player', (current, unit) => removeRosterUnit(current, unit)],
    [
      'moves the player to another room',
      (current, unit) => {
        const smallest = current.rounds[current.curRound].rooms.length;
        const result = moveUnitToRoom(current, current.curRound, unit, smallest);
        return result.ok ? result.state : current;
      },
    ],
  ];

  it.each(changes)(
    'is not saved when another admin %s; a score of another seat is',
    async (_name, change) => {
      const { stored, key, unit, elsewhere } = unscored();
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      a.change((current) => change(current, unit));
      await a.send();
      expect(seated(storedTournament(), key)).not.toBe(unit);
      b.change(typed(key, 9));
      b.change(typed(elsewhere, 4));
      await b.sendOutdated();

      expect(storedTournament().scores[key]).toBeUndefined();
      expect(storedTournament().scores[elsewhere]).toBe(4);
      expect(b.reports).toEqual([
        expect.objectContaining({
          lateScores: [{ key, value: 9, reason: 'seat-changed', unit }],
          changeDropped: false,
        }),
      ]);
    },
  );

  it('is not saved when Previous, corrected scores and Next Round arrive as one snapshot', async () => {
    const played = scoredAll();
    const stored = nextRound(played)(played);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(goBack);
    await a.send();
    a.deliver();
    for (const [correctedKey, value] of Object.entries(played.scores).slice(0, 12))
      a.change(typed(correctedKey, value! + 40));
    await a.send();
    a.deliver();
    a.set((current) => nextRound(current)(current));
    await a.send();
    // A box of the round that another player holds in the new draw.
    const key = Object.keys(scoreCurrentRound(stored, 0).scores).find(
      (box) =>
        parseScoreKey(box)!.roundIndex === stored.curRound &&
        seated(storedTournament(), box) !== seated(b.shown(), box),
    )!;
    const unit = seated(b.shown(), key)!;
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBeUndefined();
    expect(b.reports).toEqual([
      expect.objectContaining({ lateScores: [{ key, value: 9, reason: 'seat-changed', unit }] }),
    ]);
  });
});

describe('a member of a team changed under a waiting score', () => {
  it('is not saved for the member who took the slot', async () => {
    const setup = { gameFormat: 'team-2v2', qualAdv: '8' } as const;
    const stored = buildState({ label: '13 teams', count: 13, setup, teams: true })!;
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const key = scoreKey(0, 1, 0, null, 1);
    const typedFor = seatOfPath(b.shown(), `scores/${key}`)!;
    a.change((current) => swapTeamMember(current, typedFor.unit, 1, { name: 'Zed' }));
    await a.send();
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBeUndefined();
    expect(b.reports).toEqual([
      expect.objectContaining({ lateScores: [{ key, value: 9, reason: 'seat-changed', ...typedFor }] }),
    ]);
  });
});

describe.each([31, 37, 43, 53])(
  'a Final score waiting while the other admin goes back (%i players)',
  (count) => {
    it('is not stored, and its admin is told', async () => {
      let stored = ffa(count);
      for (let guard = 0; guard < 12 && !stored.rounds[stored.curRound].isFinal; guard += 1)
        stored = nextRound(stored)(scoreCurrentRound(stored, 0));
      expect(stored.rounds[stored.curRound].isFinal).toBe(true);
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      const unit = stored.assignments[stored.curRound][0].name;
      const key = finalScoreKey(1, unit);
      a.change(goBack);
      await a.send();
      b.change((current) => setFinalScore(current, key, 7));
      await b.sendOutdated();

      expect(storedTournament().curRound).toBeLessThan(stored.curRound);
      expect(storedTournament().finalScores[key]).toBeUndefined();
      expect(b.reports).toEqual([
        expect.objectContaining({ lateScores: [{ key, value: 7, reason: 'round-closed', unit }] }),
      ]);
    });
  },
);

describe('what is settled is not applied again', () => {
  it("does not send a title back over another admin's, renamed while a score was on its way", async () => {
    const scored = scoreCurrentRound(ffa(37), 0);
    const [key, value] = Object.entries(scored.scores)[0] as [string, number];
    storeTournament(without(scored, key));
    const [a, b] = [createAdmin(), createAdmin()];
    const older = storedValue();
    a.change((current) => ({ ...current, title: 'Mine' }));
    a.change(typed(key, value));
    // A snapshot from before the write arrives while it is on its way, and the other admin renames right after it.
    a.deliverBeforeAnswer(() => older);
    const sending = a.send();
    b.deliver();
    b.change((current) => ({ ...current, title: 'Theirs' }));
    await b.send();
    await sending;
    await vi.advanceTimersByTimeAsync(3_600_000);
    a.deliver();

    expect(storedTournament().title).toBe('Theirs');
    expect(a.shown().title).toBe('Theirs');
  });

  const note =
    (text: string): Redo =>
    (current) => ({
      ...current,
      annotations: addAnnotation(current.annotations ?? [], text, '2026-12-23T10:00:00Z'),
    });

  it("does not lay a saved score over another admin's later correction", async () => {
    const scored = scoreCurrentRound(ffa(37), 0);
    const [key, value] = Object.entries(scored.scores)[0] as [string, number];
    storeTournament(without(scored, key));
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(typed(key, value));
    // Sent by the debounce, as in the app: a flush would look for more to send and clear what it found sent.
    await vi.advanceTimersByTimeAsync(3_600_000);
    b.deliver();
    b.change(typed(key, value + 100));
    await b.send();
    a.deliver();
    await a.send();

    expect(a.shown().scores[key]).toBe(value + 100);
    expect(storedTournament().scores[key]).toBe(value + 100);
  });

  it('keeps both of two tournament notes added at once', async () => {
    storeTournament(ffa(37));
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(note('one'));
    b.change(note('two'));
    await a.send();
    await b.sendOutdated();

    expect(storedTournament().annotations!.map((entry) => entry.text)).toEqual(['one', 'two']);
  });

  it('knows a write with a lost answer by its stamp, when another admin has since renamed', async () => {
    storeTournament(ffa(37));
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(note('one'));
    a.change((current) => ({ ...current, title: 'Mine' }));
    a.loseNextAnswer();
    await a.send();
    b.deliver();
    b.change((current) => ({ ...current, title: 'Theirs' }));
    await b.send();
    a.deliver();
    await a.send();

    expect(storedTournament().annotations).toHaveLength(1);
    expect(storedTournament().title).toBe('Theirs');
  });
});

describe.each([31, 37, 43, 53])('an older snapshot arriving during a send (%i players)', (count) => {
  const edits: [string, Redo, (state: TournamentState) => unknown][] = [
    ['title', (current) => ({ ...current, title: 'New title' }), (state) => state.title],
    [
      'confirmation',
      (current) => ({ ...current, confirmations: { ...current.confirmations, P1: true } }),
      (state) => state.confirmations?.P1,
    ],
    [
      'rules text',
      (current) => ({ ...current, info: { ...current.info!, rulesText: 'New rules' } }),
      (state) => state.info?.rulesText,
    ],
  ];

  it.each(edits)('does not send the %s back to what it was', async (_name, change, read) => {
    const scored = scoreCurrentRound(ffa(count), 0);
    const [first, second] = Object.entries(scored.scores).slice(-2) as [string, number][];
    storeTournament(without(without(scored, first[0]), second[0]));
    const a = createAdmin();
    a.change(typed(...first));
    await a.send();
    const older = storedValue();
    a.change(change);
    await a.send();
    const wanted = read(storedTournament());
    a.deliverBeforeAnswer(() => older);
    a.change(typed(...second));
    // By the debounce, and then whatever it schedules by itself.
    await vi.advanceTimersByTimeAsync(3_600_000);
    await vi.advanceTimersByTimeAsync(3_600_000);

    expect(a.outcomes).toEqual(['saved', 'saved', 'saved']);
    expect(read(storedTournament())).toEqual(wanted);
    expect(storedTournament().scores[second[0]]).toBe(second[1]);
    // The snapshots of the later writes follow the old one, as Firebase sends them in order.
    a.deliver();
    expect(read(a.shown())).toEqual(wanted);
    expect(a.reports).toEqual([]);
  });
});

describe.each([31, 37, 43, 53])('a waiting score whose player is renamed meanwhile (%i players)', (count) => {
  const rename =
    (name: string): Redo =>
    (current) =>
      renameIndividual(current, name, `${name}x`);

  it('is saved for them', async () => {
    const stored = { ...scoreCurrentRound(ffa(count), 0), scores: {} };
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const key = scoreKey(stored.curRound, 1, 0);
    const name = seated(stored, key)!;
    a.change(rename(name));
    await a.send();
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(seated(storedTournament(), key)).toBe(`${name}x`);
    expect(storedTournament().scores[key]).toBe(9);
    expect(b.reports).toEqual([]);
  });

  it('is not saved when they were then swapped out of the seat', async () => {
    const stored = { ...scoreCurrentRound(ffa(count), 0), scores: {} };
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const key = scoreKey(stored.curRound, 1, 0);
    const [name, other] = [seated(stored, key)!, seated(stored, scoreKey(stored.curRound, 2, 0))!];
    a.change(rename(name));
    a.change((current) => {
      const result = swapSeats(current, current.curRound, `${name}x`, other);
      return result.ok ? result.state : current;
    });
    await a.send();
    expect(seated(storedTournament(), key)).toBe(other);
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBeUndefined();
    expect(b.reports).toEqual([
      expect.objectContaining({ lateScores: [{ key, value: 9, reason: 'seat-changed', unit: name }] }),
    ]);
  });

  it('follows its finalist to the new name in the Final', async () => {
    let stored = ffa(count);
    for (let guard = 0; guard < 12 && !stored.rounds[stored.curRound].isFinal; guard += 1)
      stored = nextRound(stored)(scoreCurrentRound(stored, 0));
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const name = stored.assignments[stored.curRound][0].name;
    a.change(rename(name));
    await a.send();
    b.change((current) => setFinalScore(current, finalScoreKey(1, name), 7));
    await b.sendOutdated();

    expect(storedTournament().finalScores).toEqual({ [finalScoreKey(1, `${name}x`)]: 7 });
    expect(b.shown().finalScores).toEqual(storedTournament().finalScores);
    expect(b.reports).toEqual([]);
  });
});

describe("a team member's box under another admin's change", () => {
  const setup = { gameFormat: 'team-2v2', qualAdv: '8' } as const;
  const teams = () => buildState({ label: '13 teams', count: 13, setup, teams: true })!;
  const key = scoreKey(0, 1, 0, null, 1);

  it('keeps a waiting score when the member is renamed', async () => {
    const stored = teams();
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const { unit, member } = seatOfPath(stored, `scores/${key}`)!;
    a.change((current) => renameTeamMember(current, unit, 1, `${member}x`));
    await a.send();
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBe(9);
    expect(b.reports).toEqual([]);
  });

  it("keeps a waiting score when the team's other member is replaced", async () => {
    const stored = teams();
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const { unit } = seatOfPath(stored, `scores/${key}`)!;
    a.change((current) => swapTeamMember(current, unit, 0, { name: 'Zed' }));
    await a.send();
    b.change(typed(key, 9));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBe(9);
    expect(b.reports).toEqual([]);
  });

  it('keeps a correction to a past round when the member is replaced in a later one', async () => {
    const entry = teams();
    const stored = nextRound(entry)(scoreCurrentRound(entry, 2));
    expect(stored.curRound).toBe(1);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    const { unit } = seatOfPath(stored, `scores/${key}`)!;
    a.change((current) => swapTeamMember(current, unit, 1, { name: 'Zed' }));
    await a.send();
    b.change(typed(key, 77));
    await b.sendOutdated();

    expect(storedTournament().scores[key]).toBe(77);
    expect(b.reports).toEqual([]);
  });
});

/** Back to draft as the screen presses it; nothing is stored until `store` runs. */
function pressBackToDraft(admin: ReturnType<typeof createAdmin>, stored: TournamentState) {
  const reset = resetTournamentState(admin.shown());
  const patch = buildTournamentPatch(withoutServerOwned(stored), withoutServerOwned(reset))!;
  const write = admin.ownWrite(reset);
  const data = { tournamentId: 'cup', patch, writeId: write.writeId };
  return { write, store: () => returnTournamentToDraft({ data }) };
}

/** Back to draft as the screen does it; `meanwhile` happens before the call's answer is in. */
async function sendToDraft(
  admin: ReturnType<typeof createAdmin>,
  stored: TournamentState,
  meanwhile: () => Promise<void> = () => Promise.resolve(),
) {
  const { write, store } = pressBackToDraft(admin, stored);
  await store();
  await meanwhile();
  write.saved();
  admin.change(resetTournamentState);
}

describe.each([31, 37, 43, 53])(
  "an unsent title carried back to draft, then another admin's (%i players)",
  (count) => {
    const title =
      (text: string): Redo =>
      (current) => ({ ...current, title: text });

    it.each([
      ['after', false],
      ['before', true],
    ])('is not sent again over theirs, typed %s the answer is in', async (_name, early) => {
      const stored = scoreCurrentRound(ffa(count), 0);
      storeTournament(stored);
      const a = createAdmin();
      const rename = async () => {
        // Opened now, the other admin holds nothing the reset removed.
        const b = createAdmin();
        b.change(title('Theirs'));
        await b.send();
        a.deliver();
      };
      a.change(title('Mine'));
      await sendToDraft(a, stored, early ? rename : undefined);
      if (!early) await rename();
      await a.send();

      expect(storedTournament().title).toBe('Theirs');
      expect(a.shown().title).toBe('Theirs');
      expect(a.reports).toEqual([]);
    });
  },
);

describe.each([31, 37, 43, 53])('one admin, before the snapshot of a status change (%i players)', (count) => {
  it('keeps a seat swap made right after Start', async () => {
    const stored = { ...ffa(count, false), scores: {} };
    storeTournament(stored);
    const a = createAdmin();
    const older = storedValue();
    const write = a.ownWrite({ ...a.shown(), curRound: 0 });
    const data = { tournamentId: 'cup', patch: { curRound: 0 }, writeId: write.writeId };
    await startTournament({ data });
    write.saved();
    a.change((current) => ({ ...current, curRound: 0, started: true }));
    // A snapshot from before Start is no news.
    a.deliver(older);
    expect(a.shown().started).toBe(true);
    const [key, otherKey] = [scoreKey(0, 1, 0), scoreKey(0, 2, 0)];
    const [unit, other] = [seated(stored, key)!, seated(stored, otherKey)!];
    a.change((current) => {
      const result = swapSeats(current, 0, unit, other);
      return result.ok ? result.state : current;
    });
    await a.sendOutdated();

    expect(seated(storedTournament(), key)).toBe(other);
    expect(a.reports).toEqual([]);
  });

  it('keeps a change made right after sending it back to draft', async () => {
    const stored = scoreCurrentRound(ffa(count), 0);
    storeTournament(stored);
    const a = createAdmin();
    await sendToDraft(a, stored);
    a.change(reserve('Bo'));
    await a.sendOutdated();

    expect(storedTournament().reserves).toEqual(['Bo']);
    expect(a.reports).toEqual([]);
  });
});

describe('a change that takes nothing from the other admin', () => {
  const key = scoreKey(0, 1, 0);
  const unscored = () => ({ ...scoreCurrentRound(ffa(37), 0), scores: {} });

  it('clears the only score while the other admin adds a reserve', async () => {
    storeTournament({ ...unscored(), scores: { [key]: 5 } });
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(reserve('Bo'));
    await a.send();
    b.set((current) => ({ ...current, scores: {} }));
    await b.sendOutdated();

    expect(b.reports).toEqual([]);
    expect(storedTournament().scores[key]).toBeUndefined();
  });

  it('names no score that is stored as it was typed', async () => {
    const { stored, key: last, value } = lastScoreMissing(37);
    const [a, b] = [createAdmin(), createAdmin()];
    a.change(typed(last, value));
    a.change(nextRound(a.shown()));
    await a.send();
    b.change(typed(last, value));
    await b.sendOutdated();

    expect(storedTournament().curRound).toBe(stored.curRound + 1);
    expect(b.reports).toEqual([]);
  });
});

describe.each([31, 37, 43, 53])('a note carried back to draft (%i players)', (count) => {
  const note =
    (text: string): Redo =>
    (current) => ({
      ...current,
      annotations: addAnnotation(current.annotations ?? [], text, '2026-12-23T10:00:00Z'),
    });

  it("is not replaced by another admin's note added before it was stored", async () => {
    const stored = scoreCurrentRound(ffa(count), 0);
    storeTournament(stored);
    const [a, b] = [createAdmin(), createAdmin()];
    b.change(note('two'));
    a.change(note('one'));
    await sendToDraft(a, stored);
    await b.sendOutdated();

    expect(storedTournament().annotations!.map((entry) => entry.text)).toEqual(['one', 'two']);
  });
});

/** Start as the screen presses it, with what is still unsent; nothing is stored until `store` runs. */
function beginStart(admin: ReturnType<typeof createAdmin>, stored: TournamentState) {
  const started = { ...admin.shown(), curRound: 0 };
  const patch = buildTournamentPatch(withoutServerOwned(stored), withoutServerOwned(started)) ?? {
    curRound: 0,
  };
  const write = admin.ownWrite(started);
  const data = { tournamentId: 'cup', patch, writeId: write.writeId };
  return { write, store: () => startTournament({ data }) };
}

/** Start pressed and stored; its answer is not in yet. */
async function pressStart(admin: ReturnType<typeof createAdmin>, stored: TournamentState) {
  const { write, store } = beginStart(admin, stored);
  await store();
  return write;
}

describe.each([31, 37, 43, 53])(
  'a change carried by Start whose snapshot comes before the answer (%i players)',
  (count) => {
    const removeFirst: Redo = (current) => ({
      ...current,
      reserves: (current.reserves as string[]).slice(1),
    });
    const changes: [string, Redo, string[]][] = [
      ['an added reserve', reserve('Bo'), ['X', 'Y', 'Z', 'Bo']],
      ['a reserve removed by its place', removeFirst, ['Y', 'Z']],
    ];

    /** A draft tournament with three reserves, and an admin whose change to them Start carries. */
    async function startCarrying(change: Redo) {
      const stored = { ...ffa(count, false), scores: {}, reserves: ['X', 'Y', 'Z'] };
      storeTournament(stored);
      const a = createAdmin();
      a.change(change);
      const write = await pressStart(a, stored);
      a.deliver();
      // The debounce runs out while the answer is still on its way.
      await a.send();
      return { a, write };
    }

    it.each(changes)('is applied once when the answer is lost: %s', async (_name, change, wanted) => {
      const { a } = await startCarrying(change);
      a.deliver();

      expect(storedTournament().reserves).toEqual(wanted);
      expect(a.shown().reserves).toEqual(wanted);
      expect(a.reports).toEqual([]);
    });

    it.each(changes)('is applied once when the answer is slow: %s', async (_name, change, wanted) => {
      const { a, write } = await startCarrying(change);
      write.saved();
      a.change((current) => ({ ...current, curRound: 0, started: true }));
      a.deliver();
      await a.send();

      expect(storedTournament().reserves).toEqual(wanted);
      expect(a.shown().reserves).toEqual(wanted);
      expect(a.reports).toEqual([]);
    });
  },
);

describe.each([31, 37, 43, 53])('while Start waits for its answer (%i players)', (count) => {
  const title =
    (text: string): Redo =>
    (current) => ({ ...current, title: text });
  /** What the screen does once the answer is in. */
  const showStarted: Redo = (current) => ({ ...current, curRound: 0, started: true });

  function drafted() {
    const stored = { ...ffa(count, false), scores: {} };
    storeTournament(stored);
    return { stored, a: createAdmin() };
  }

  it("does not pass over another admin's newer tournament, seen before the answer", async () => {
    const { stored, a } = drafted();
    const write = await pressStart(a, stored);
    const b = createAdmin();
    b.change(reserve('Theirs'));
    await b.send();
    a.deliver();
    write.saved();
    a.change(showStarted);
    // A title stamps nothing: the snapshot with it carries the same stamps as the one before.
    b.change(title('Renamed'));
    await b.send();
    a.deliver();

    expect(a.shown().title).toBe('Renamed');
    expect(a.shown().reserves).toEqual(['Theirs']);
  });

  it('keeps the carried change waiting through a snapshot from before the call was stored', async () => {
    const { a } = drafted();
    a.change(reserve('Bo'));
    // The call never reaches the database.
    a.ownWrite({ ...a.shown(), curRound: 0 });
    a.deliver();
    await a.send();

    expect(storedTournament().reserves).toEqual(['Bo']);
  });

  it('keeps a change made in the meantime', async () => {
    const { stored, a } = drafted();
    const write = await pressStart(a, stored);
    a.change(reserve('Late'));
    write.saved();
    a.change(showStarted);
    a.deliver();
    await a.send();

    expect(storedTournament().reserves).toEqual(['Late']);
    expect(a.shown().reserves).toEqual(['Late']);
  });

  it("does not send the title it carried over another admin's, before any snapshot", async () => {
    const { stored, a } = drafted();
    a.change(title('Mine'));
    const write = await pressStart(a, stored);
    write.saved();
    a.change(showStarted);
    const b = createAdmin();
    b.change(title('Theirs'));
    await b.send();
    // Nothing has reached this admin since the press.
    await a.send();

    expect(storedTournament().title).toBe('Theirs');
  });
});

/**
 * The debounce runs out and the patch goes out; `meanwhile` happens while it is on its way, after its snapshot was
 * taken. The patch is then answered, and nothing else goes out.
 */
async function sendPatchWith(admin: ReturnType<typeof createAdmin>, meanwhile: () => void) {
  admin.deliverBeforeAnswer(() => {
    const snapshot = storedValue();
    meanwhile();
    return snapshot;
  });
  await vi.advanceTimersByTimeAsync(3_600_000);
}

describe.each([31, 37, 43, 53])(
  'an earlier patch answered while a status change waits (%i players)',
  (count) => {
    it('applies a change Start carries once, when the answer of Start is not in', async () => {
      const stored = { ...ffa(count, false), scores: {}, reserves: ['X'] };
      storeTournament(stored);
      const a = createAdmin();
      let storeStart: () => Promise<unknown> = () => Promise.resolve();
      a.change(reserve('One'));
      await sendPatchWith(a, () => {
        a.change(reserve('Two'));
        storeStart = beginStart(a, stored).store;
      });
      await storeStart();
      a.deliver();
      await a.send();

      expect(storedTournament().reserves).toEqual(['X', 'One', 'Two']);
      expect(a.shown().reserves).toEqual(['X', 'One', 'Two']);
      expect(a.reports).toEqual([]);
    });

    it('names no score that back to draft removed', async () => {
      const scored = scoreCurrentRound(ffa(count), 0);
      const [first, second] = Object.entries(scored.scores).slice(-2) as [string, number][];
      const stored = without(without(scored, first[0]), second[0]);
      storeTournament(stored);
      const a = createAdmin();
      let storeDraft: () => Promise<unknown> = () => Promise.resolve();
      a.change(typed(...first));
      await sendPatchWith(a, () => {
        a.change(typed(...second));
        storeDraft = pressBackToDraft(a, stored).store;
      });
      await storeDraft();
      a.deliver();
      await a.send();

      expect(storedTournament().scores ?? {}).toEqual({});
      expect(a.shown().scores).toEqual({});
      expect(a.reports).toEqual([]);
    });
  },
);

/** A value of an FFA 37 an admin changes and sets back: the title, or a stored score. */
function setBackCase(kind: 'title' | 'score') {
  const stored = { ...scoreCurrentRound(ffa(37), 0), title: 'Cup' };
  const [[key, value], [otherKey, otherValue]] = Object.entries(stored.scores) as [string, number][];
  storeTournament(without(stored, otherKey));
  const titled =
    (title: string): Redo =>
    (current) => ({ ...current, title });
  const own =
    kind === 'title'
      ? { first: titled('Mine'), back: titled('Cup'), theirs: titled('Theirs'), was: 'Cup', newer: 'Theirs' }
      : {
          first: typed(key, value + 10),
          back: typed(key, value),
          theirs: typed(key, value + 20),
          was: value,
          newer: value + 20,
        };
  return {
    ...own,
    read: (state: TournamentState) => (kind === 'title' ? state.title : state.scores[key]),
    /** A later change of another value. */
    later: typed(otherKey, otherValue),
    laterStored: () => storedTournament().scores[otherKey] === otherValue,
    a: createAdmin(),
    b: createAdmin(),
  };
}

describe.each(['title', 'score'] as const)('a %s set back after a write whose answer is lost', (kind) => {
  /** The first change sent and failing, the value set back, and that sent: nothing differs from what is known. */
  async function setBack(lose: 'answer' | 'write') {
    const context = setBackCase(kind);
    const { a, first, back } = context;
    if (lose === 'answer') a.loseNextAnswer();
    else a.loseNextWrite();
    a.change(first);
    await a.send();
    a.change(back);
    await a.send();
    return context;
  }

  /** Another admin changes the same value, when the first write never reached the server. */
  async function othersWrite({ b, theirs }: ReturnType<typeof setBackCase>) {
    b.change(theirs);
    await b.send();
  }

  async function settle({ a }: ReturnType<typeof setBackCase>) {
    a.deliver();
    await a.send();
  }

  it.each([false, true])('stores the old value when the write was stored (later edit: %s)', async (more) => {
    const context = await setBack('answer');
    const { a, later, read, was, laterStored } = context;
    if (more) a.change(later);
    await settle(context);

    expect(read(storedTournament())).toBe(was);
    expect(read(a.shown())).toBe(was);
    expect(laterStored()).toBe(more);
    expect(a.reports).toEqual([]);
    expect(a.statuses.at(-1)).toEqual({ kind: 'active' });
  });

  it.each([false, true])("keeps another admin's newer value (later edit: %s)", async (more) => {
    const context = await setBack('write');
    const { a, later, read, newer, laterStored } = context;
    await othersWrite(context);
    if (more) a.change(later);
    await settle(context);

    expect(read(storedTournament())).toBe(newer);
    expect(read(a.shown())).toBe(newer);
    expect(laterStored()).toBe(more);
    expect(a.reports).toEqual([]);
  });

  it('keeps the undo through the push of the timer and one after it', async () => {
    const context = setBackCase(kind);
    const { a, first, back, read, was } = context;
    a.loseNextAnswer();
    a.change(first);
    await a.send();
    a.change(back);
    // The timer the change back started does the push.
    await vi.advanceTimersByTimeAsync(3_600_000);
    await a.send();
    expect(a.outcomes).toEqual(['saved']);
    await settle(context);

    expect(read(storedTournament())).toBe(was);
    expect(read(a.shown())).toBe(was);
  });
});

describe.each([31, 37, 43, 53])('a score cleared after a write that never arrived (%i players)', (count) => {
  it.each(['nothing', 'another score, sent after', 'another score, sent with', 'another score, send fails'])(
    'keeps the same score another admin saved, and tells; typed after the clearing: %s',
    async (after) => {
      const { stored, first, second, a, b } = twoScoresMissing(count);
      const [key, value] = first;
      a.loseNextWrite();
      a.change(entered(key, value));
      await a.send();
      a.change(entered(key, null));
      if (after !== 'another score, sent with') await a.send();
      b.change(entered(key, value));
      await b.send();
      if (after !== 'nothing') a.change(entered(...second));
      if (after === 'another score, send fails') {
        a.loseNextWrite();
        await a.send();
      }
      if (after === 'another score, sent with') {
        a.loseNextWrite();
        await a.send();
      }
      a.deliver();
      await a.send();
      a.deliver();
      await a.send();

      expect(storedTournament().scores[key]).toBe(value);
      expect(a.shown().scores[key]).toBe(value);
      expect(storedTournament().scores[second[0]]).toBe(after === 'nothing' ? undefined : second[1]);
      expect(a.outcomes).toEqual(after === 'nothing' ? [] : ['saved']);
      expect(a.reports).toEqual([
        expect.objectContaining({
          lateScores: [setBackScore(stored, key, null)],
          changeDropped: false,
        }),
      ]);
    },
  );
});

describe.each([31, 37, 43, 53])(
  'a Final score cleared after a write that never arrived (%i players)',
  (count) => {
    it('keeps the same score another admin saved, and tells', async () => {
      let stored = ffa(count);
      for (let guard = 0; guard < 12 && !stored.rounds[stored.curRound].isFinal; guard += 1)
        stored = nextRound(stored)(scoreCurrentRound(stored, 0));
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      const unit = stored.assignments[stored.curRound][0].name;
      const key = finalScoreKey(1, unit);
      const score =
        (value: number | null): Redo =>
        (current) =>
          setFinalScore(current, key, value);
      a.loseNextWrite();
      a.change(score(7));
      await a.send();
      a.change(score(null));
      await a.send();
      b.change(score(7));
      await b.send();
      a.deliver();
      await a.send();

      expect(storedTournament().finalScores[key]).toBe(7);
      expect(a.shown().finalScores[key]).toBe(7);
      expect(a.outcomes).toEqual([]);
      expect(a.reports).toEqual([
        expect.objectContaining({ lateScores: [{ key, value: null, reason: 'set-back', unit }] }),
      ]);
    });
  },
);

/** A qualification round of `count` players with a stored 0 answered "played", and another score not stored yet. */
function answeredZero(count: number) {
  const scored = scoreCurrentRound(ffa(count), 0);
  const [[key], [otherKey, otherValue]] = Object.entries(scored.scores) as [string, number][];
  const played: Redo = (current) => answerAbsence(current, [key], 'played');
  const stored = played(entered(key, 0)(without(scored, otherKey)));
  storeTournament(stored);
  return { key, other: entered(otherKey, otherValue), otherKey, otherValue, played, a: createAdmin() };
}

describe.each([31, 37, 43, 53])('a 0 typed again after a write that never arrived (%i players)', (count) => {
  const cases = [
    { after: 'no send', again: false, send: 'none' },
    { after: 'a send that fails', again: false, send: 'lost' },
    { after: 'the answer given again', again: true, send: 'none' },
    { after: 'the answer given again, with nothing left to send', again: true, send: 'tried' },
    { after: 'a send that is saved', again: false, send: 'tried' },
  ];

  it.each(cases)('brings nothing of that write back; after it: $after', async ({ again, send }) => {
    const { key, other, otherKey, otherValue, played, a } = answeredZero(count);
    const b = createAdmin();
    a.loseNextWrite();
    a.change(entered(key, 120));
    await a.send();
    a.change(entered(key, 0));
    if (again) a.change(played);
    if (send === 'lost') a.loseNextWrite();
    if (send !== 'none') await a.send();
    // A saved send emptied the absences, which stamps the draw.
    b.deliver();
    b.change(other);
    await b.send();
    a.deliver();
    await a.send();
    a.deliver();
    await a.send();

    const answer = again ? 'played' : undefined;
    for (const state of [storedTournament(), a.shown()]) {
      expect(state.scores[key]).toBe(0);
      expect(state.scores[otherKey]).toBe(otherValue);
      expect(state.absences?.[key]).toBe(answer);
    }
    expect(a.reports).toEqual([]);
    expect(a.statuses.at(-1)).toEqual({ kind: 'active' });
  });
});

describe.each([31, 37, 43, 53])(
  'a Final score cleared after a write that never arrived, its finalist then renamed (%i players)',
  (count) => {
    it('does not bring the score back under the new name', async () => {
      let stored = ffa(count);
      for (let guard = 0; guard < 12 && !stored.rounds[stored.curRound].isFinal; guard += 1)
        stored = nextRound(stored)(scoreCurrentRound(stored, 0));
      storeTournament(stored);
      const [a, b] = [createAdmin(), createAdmin()];
      const unit = stored.assignments[stored.curRound][0].name;
      const score =
        (value: number | null): Redo =>
        (current) =>
          setFinalScore(current, finalScoreKey(1, unit), value);
      a.loseNextWrite();
      a.change(score(7));
      await a.send();
      a.change(score(null));
      b.change((current) => renameIndividual(current, unit, 'Renamed'));
      await b.send();
      a.deliver();
      await a.send();

      for (const state of [storedTournament(), a.shown()]) {
        expect(state.finalScores[finalScoreKey(1, unit)] ?? null).toBeNull();
        expect(state.finalScores[finalScoreKey(1, 'Renamed')] ?? null).toBeNull();
      }
      expect(a.reports).toEqual([]);
    });
  },
);

describe.each([31, 37, 43, 53])(
  'another box typed and cleared while a failed score is set back (%i players)',
  (count) => {
    it.each(['before the snapshot', 'with nothing left to send'])(
      'keeps the score another admin saved in it: %s',
      async (when) => {
        const { first, second, a, b } = twoScoresMissing(count);
        a.loseNextWrite();
        a.change(entered(...first));
        await a.send();
        a.change(entered(first[0], null));
        a.change(entered(...second));
        a.change(entered(second[0], null));
        if (when === 'with nothing left to send') await a.send();
        b.change(entered(second[0], second[1] + 20));
        await b.send();
        a.deliver();
        await a.send();

        expect(storedTournament().scores[second[0]]).toBe(second[1] + 20);
        expect(a.shown().scores[second[0]]).toBe(second[1] + 20);
        expect(a.reports).toEqual([]);
      },
    );
  },
);

/** Two values of an FFA 37 sent together: the one of `kind`, and a score that stays. */
function laterSendCase(kind: 'title' | 'score') {
  const { stored, first, second, a } = twoScoresMissing(37);
  const [key, value] = first;
  const retitle =
    (title: string): Redo =>
    (current) => ({ ...current, title });
  const own =
    kind === 'title'
      ? { sent: retitle('Mine'), back: retitle('Cup'), was: 'Cup', isSent: 'Mine' }
      : { sent: entered(key, value), back: entered(key, null), was: null, isSent: value };
  return {
    ...own,
    stored,
    a,
    key,
    other: second,
    // An empty box reads the same whether it was never stored or was cleared.
    read: (state: TournamentState) => (kind === 'title' ? state.title : (state.scores[key] ?? null)),
  };
}

describe.each(['title', 'score'] as const)('a %s set back, and a later send before the snapshot', (kind) => {
  const cases = [
    { values: 'one', order: 'answer first', lose: 'answer' },
    { values: 'one', order: 'snapshot first', lose: 'answer' },
    { values: 'two', order: 'answer first', lose: 'answer' },
    { values: 'two', order: 'snapshot first', lose: 'answer' },
    { values: 'one', order: 'answer first', lose: 'write' },
    { values: 'one', order: 'snapshot first', lose: 'write' },
    { values: 'two', order: 'answer first', lose: 'write' },
    { values: 'two', order: 'snapshot first', lose: 'write' },
  ];

  it.each(cases)('$values sent, $lose lost, $order', async ({ values, order, lose }) => {
    const { a, sent, back, was, isSent, stored, key, other, read } = laterSendCase(kind);
    if (lose === 'answer') a.loseNextAnswer();
    else a.loseNextWrite();
    a.change(sent);
    if (values === 'two') a.change(entered(...other));
    await a.send();
    a.change(back);
    if (values === 'one') {
      await a.send();
      a.change(entered(...other));
    }
    if (order === 'snapshot first') {
      a.deliverBeforeAnswer();
      await a.send();
    } else await a.sendOutdated();
    await a.send();

    // After a lost answer the next send of a score waits for the snapshot, which shows what was stored: a score set
    // back is then really taken back. So is a title when that send is answered before the snapshot.
    const titleTakenBack = values === 'two' && order === 'answer first';
    const stays = lose === 'answer' && kind === 'title' && !titleTakenBack;
    const tells =
      stays || (lose === 'answer' && kind === 'score' && values === 'two' && order === 'snapshot first');
    const kept = stays ? isSent : was;
    expect(read(storedTournament())).toBe(kept);
    expect(read(a.shown())).toBe(kept);
    expect(storedTournament().scores[other[0]]).toBe(other[1]);
    expect(a.shown().scores[other[0]]).toBe(other[1]);
    const told =
      kind === 'title'
        ? { lateScores: [], changeDropped: true }
        : { lateScores: [setBackScore(stored, key, null)], changeDropped: false };
    expect(a.reports).toEqual(tells ? [expect.objectContaining(told)] : []);
  });
});

describe('two scores sent and set back, one replaced by another admin', () => {
  it('keeps theirs without a word, and tells of the other', async () => {
    const { stored, first, second, a, b } = twoScoresMissing(37);
    a.loseNextAnswer();
    a.change(entered(...first));
    a.change(entered(...second));
    await a.send();
    a.change(entered(first[0], null));
    a.change(entered(second[0], null));
    await a.send();
    b.deliver();
    b.change(entered(first[0], first[1] + 20));
    await b.send();
    a.deliver();
    await a.send();

    expect(storedTournament().scores[first[0]]).toBe(first[1] + 20);
    expect(a.shown().scores[first[0]]).toBe(first[1] + 20);
    expect(a.shown().scores[second[0]]).toBe(second[1]);
    expect(a.reports).toEqual([
      expect.objectContaining({ lateScores: [setBackScore(stored, second[0], null)], changeDropped: false }),
    ]);
  });
});

const finish = () => finishTournament({ data: { tournamentId: 'cup' } });

describe.each([31, 37, 43, 53])('a tournament finished by another admin (%i players)', (count) => {
  it('takes a waiting note, and tells of the waiting score and title', async () => {
    const { stored, key, value, a } = lastScoreMissing(count);
    a.change(typed(key, value));
    a.change((current) => ({
      ...current,
      annotations: addAnnotation(current.annotations ?? [], 'Late', '2026-12-23T10:00:00Z'),
    }));
    a.change((current) => ({ ...current, title: 'Mine' }));
    await finish();
    a.deliver();

    const unit = seatOfPath(stored, `scores/${key}`)!.unit;
    expect(a.reports).toEqual([
      expect.objectContaining({
        lateScores: [{ key, value, reason: 'finished', unit }],
        changeDropped: true,
      }),
    ]);
    expect(a.shown().scores[key]).toBeUndefined();
    expect(a.shown().title).toBe(stored.title);
    await a.send();
    await a.send();
    expect(a.outcomes).toEqual(['saved']);
    expect(storedTournament().annotations!.map((entry) => entry.text)).toEqual(['Late']);
    expect(storedTournament().scores[key]).toBeUndefined();
  });

  it('sends nothing for a waiting score alone', async () => {
    const { key, value, a } = lastScoreMissing(count);
    a.change(typed(key, value));
    await finish();
    a.deliver();
    await a.send();

    expect(a.outcomes).toEqual([]);
    expect(a.reports).toHaveLength(1);
  });
});

describe.each([31, 37, 43, 53])('two corrections of one past room (%i players)', (count) => {
  const [first, second] = ['r0-rm1-p0', 'r0-rm1-p1'];

  /** A Save of the ✎ box of the first room of Round 1 with one score typed in it. */
  const corrects = (key: string, value: number) =>
    correctionSave({ roundIndex: 0, room: 1, edits: [entered(key, value)] }, Date.now()).redo;

  /** Round 1 played and Round 2 in play, open for two admins. */
  function pastRound() {
    const result = advanceTournamentRound(scoreCurrentRound(ffa(count), 0));
    if (result.status !== 'advanced') throw new Error('could not move on');
    storeTournament(result.state);
    return { a: createAdmin(), b: createAdmin() };
  }

  it('stores both when the second box is saved after the first one arrived', async () => {
    const { a, b } = pastRound();
    const theirs = corrects(second, 90002);
    a.change(corrects(first, 90001));
    await a.send();
    b.deliver();

    b.change(theirs);
    await b.send();

    expect(storedTournament().scores[first]).toBe(90001);
    expect(storedTournament().scores[second]).toBe(90002);
    expect(storedTournament().scoreCorrections).toHaveLength(2);
    expect(b.reports).toEqual([]);
  });

  it('tells the one who saves before the other one arrived, and keeps theirs', async () => {
    const { a, b } = pastRound();
    a.change(corrects(first, 90001));
    await a.send();

    b.change(corrects(second, 90002));
    await b.sendOutdated();

    expect(storedTournament().scores[first]).toBe(90001);
    expect(storedTournament().scores[second]).not.toBe(90002);
    expect(b.shown().scores[first]).toBe(90001);
    expect(b.reports.map((report) => report.changeDropped)).toEqual([true]);
  });

  const key = 'r0-rm1-s90001';

  const unitsOfRoomA = () =>
    storedTournament()
      .assignments[0].filter((entry) => entry.room === 1)
      .map((entry) => entry.name);

  /** A Save of the box: `scores` typed, and the tie of the room's first two seats decided. */
  const decides = (ranked: string[], shared: string[], ...scores: Redo[]) =>
    correctionSave(
      {
        roundIndex: 0,
        room: 1,
        edits: [...scores, (current) => setRoomTieDecision(current, key, { ranked, shared })],
      },
      Date.now(),
    ).redo;

  const firstOfTie = (state: TournamentState) => (state.tieResolutions[key] as string[])[0];

  it('stores a tie one admin decides again, and keeps it over a third decision saved before it arrived', async () => {
    const { a, b } = pastRound();
    const units = unitsOfRoomA();

    a.change(decides([units[0]], [], entered(first, 90001), entered(second, 90001)));
    await a.send();
    b.deliver();
    b.change(decides([units[1]], []));
    await b.send();

    expect(firstOfTie(storedTournament())).toBe(units[1]);
    expect(storedTournament().scoreCorrections?.[1]).toMatchObject({ ties: [90001] });
    expect(b.reports).toEqual([]);

    a.change(decides([], units.slice(0, 2)));
    await a.sendOutdated();

    expect(firstOfTie(storedTournament())).toBe(units[1]);
    expect(firstOfTie(a.shown())).toBe(units[1]);
    expect(a.reports.map((report) => report.changeDropped)).toEqual([true]);
  });

  it('drops a tie decided in the box when a rename got there first, and tells the admin', async () => {
    const { a, b } = pastRound();
    const units = unitsOfRoomA();
    a.change(decides([units[0]], [], entered(first, 90001), entered(second, 90001)));
    await a.send();
    b.deliver();
    const shown = b.shown();
    const tie = detectTieBreaks(0, shown.rounds[0], shown)[key];
    const asked = { shown, roundIndex: 0, room: 1, key, tie };
    const pick = tieDecisionEdit(asked, { ranked: [units[1]], shared: [] });
    a.change((current) => renameIndividual(current, units[1], 'Renamed Elsewhere'));
    await a.send();

    b.change(correctionSave({ roundIndex: 0, room: 1, edits: [pick] }, Date.now()).redo);
    await b.sendOutdated();

    expect(firstOfTie(storedTournament())).toBe(units[0]);
    expect(storedTournament().scoreCorrections).toHaveLength(1);
    expect(b.reports.map((report) => report.changeDropped)).toEqual([true]);
  });
});
