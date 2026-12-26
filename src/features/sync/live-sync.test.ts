import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { removeRosterUnit } from '../../domain/tournament/unit-removal';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import { settingsFromForm } from '../../domain/tournament/tournament-settings';
import { advanceTournamentRound } from '../../domain/tournament/transitions';
import type { TournamentState } from '../../domain/tournament/types';
import {
  buildState,
  scoreCurrentRound,
  type SweepConfig,
} from '../../domain/tournament/__tests__/play-through';
import { simulateFirebaseStorage } from './firebase-storage-simulation';
import {
  FIREBASE_EMPTY_ARRAY_SENTINEL_KEY,
  FIREBASE_EMPTY_OBJECT_SENTINEL_KEY,
  FIREBASE_NULL_SENTINEL_KEY,
  SyncCoordinator,
  marshalForFirebase,
  unmarshalFromFirebase,
  type SyncStatus,
  type SyncTransport,
} from './live-sync';
import type { PatchOutcome } from './tournament-write.shared';

const SAVED: PatchOutcome = { status: 'saved' };
/** The write id and the stamps each patch goes with. */
const STAMP = expect.objectContaining({ writeId: expect.any(String) });

/** The patch of the first score of a tournament: its own path, and the empty map's marker removed. */
const firstScore = (key: string, value: number) => ({
  [`scores/${key}`]: value,
  [`scores/${FIREBASE_EMPTY_OBJECT_SENTINEL_KEY}`]: null,
});

describe('marshalForFirebase / unmarshalFromFirebase', () => {
  it('round-trips null through nested objects and arrays', () => {
    const original = { a: null, b: [1, null, { c: null }], d: { e: [null] } };
    const marshaled = marshalForFirebase(original);
    expect(marshaled).toEqual({
      a: { [FIREBASE_NULL_SENTINEL_KEY]: true },
      b: [1, { [FIREBASE_NULL_SENTINEL_KEY]: true }, { c: { [FIREBASE_NULL_SENTINEL_KEY]: true } }],
      d: { e: [{ [FIREBASE_NULL_SENTINEL_KEY]: true }] },
    });
    expect(unmarshalFromFirebase(marshaled)).toEqual(original);
  });

  it('leaves non-null primitives and plain objects untouched', () => {
    expect(marshalForFirebase(0)).toBe(0);
    expect(marshalForFirebase('x')).toBe('x');
    expect(marshalForFirebase(undefined)).toBe(undefined);
    expect(unmarshalFromFirebase({ a: 1 })).toEqual({ a: 1 });
  });

  it('treats the sentinel key as a truthiness check, not a strict === true check', () => {
    // A falsy sentinel value must NOT be unmarshaled back to null.
    expect(unmarshalFromFirebase({ [FIREBASE_NULL_SENTINEL_KEY]: false })).toEqual({
      [FIREBASE_NULL_SENTINEL_KEY]: false,
    });
    // Any other truthy sentinel value still counts.
    expect(unmarshalFromFirebase({ [FIREBASE_NULL_SENTINEL_KEY]: 1 })).toBe(null);
  });
});

function createDeferredWrite() {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<PatchOutcome>((res, rej) => {
    resolve = () => res(SAVED);
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('SyncCoordinator', () => {
  let statuses: SyncStatus[];
  let remoteStates: ReturnType<typeof createDefaultTournamentState>[];
  let onStatus: (status: SyncStatus) => void;
  let onRemote: (state: ReturnType<typeof createDefaultTournamentState>) => void;

  beforeEach(() => {
    vi.useFakeTimers();
    statuses = [];
    remoteStates = [];
    onStatus = (status) => statuses.push(status);
    onRemote = (state) => remoteStates.push(state);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function createTransport(overrides: Partial<SyncTransport> = {}): SyncTransport {
    return {
      update: vi.fn(() => Promise.resolve(SAVED)),
      subscribe: vi.fn(() => vi.fn()),
      ...overrides,
    };
  }

  /** A transport whose subscription handler the test can call, to play the snapshots Firebase sends. */
  function subscribeCapturing(overrides: Partial<SyncTransport> = {}) {
    const handlers: { onValue: (payload: unknown) => void } = { onValue: () => {} };
    const subscribe = vi.fn((_id: string, cb: (payload: unknown) => void) => {
      handlers.onValue = cb;
      return vi.fn();
    });
    return { handlers, transport: createTransport({ subscribe, ...overrides }) };
  }

  /** A writer on t1 that has received the stored tournament, so it knows what Firebase holds. */
  function startWriter(stored = createDefaultTournamentState(), overrides: Partial<SyncTransport> = {}) {
    const { handlers, transport } = subscribeCapturing(overrides);
    const coordinator = new SyncCoordinator(stored, { transport, onRemote, onStatus });
    coordinator.configure('writer', 't1');
    handlers.onValue(marshalForFirebase(stored));
    return { coordinator, handlers, transport };
  }

  /** The write id of the first patch sent: what the server stamps what it stores with. */
  const writeIdOf = (update: SyncTransport['update']) => vi.mocked(update).mock.calls[0][2].writeId;

  it('takes no answer about the tournament left behind for the one now open', async () => {
    const deferred = createDeferredWrite();
    const empty = createDefaultTournamentState();
    const { coordinator } = startWriter(empty, { update: vi.fn(() => deferred.promise) });
    coordinator.updateLocal(empty, createDefaultTournamentState({ title: 'One' }));
    await vi.advanceTimersByTimeAsync(400);
    coordinator.setCurrent(createDefaultTournamentState({ title: 'Two' }));
    coordinator.configure('writer', 't2');
    deferred.resolve();
    await vi.advanceTimersByTimeAsync(0);
    // Nothing of t2 has arrived: t1's write must not pass for what it holds.
    expect(coordinator.storedState()).toBeNull();
  });

  describe('configure', () => {
    it('reports idle when given no tournamentId', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      // The coordinator already starts as { mode: 'writer', tournamentId: null } internally,
      // so configuring with the same writer/null pair would be a no-op (subscriptionChanged
      // stays false) -- use 'viewer' so the mode change actually triggers the idle path.
      coordinator.configure('viewer', null);
      expect(statuses).toEqual([{ kind: 'idle' }]);
      expect(transport.subscribe).not.toHaveBeenCalled();
    });

    it('reports unavailable when a tournamentId is set but there is no transport', () => {
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport: null,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      expect(statuses).toEqual([{ kind: 'unavailable' }]);
    });

    it('connects and subscribes with the given tournamentId', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      expect(statuses).toEqual([{ kind: 'connecting' }]);
      expect(transport.subscribe).toHaveBeenCalledTimes(1);
      expect(transport.subscribe).toHaveBeenCalledWith('t1', expect.any(Function), expect.any(Function));
    });

    it('sends nothing before the first snapshot, then sends the edits made meanwhile as a patch', async () => {
      const { handlers, transport } = subscribeCapturing();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      coordinator.updateLocal(
        createDefaultTournamentState(),
        createDefaultTournamentState({ scores: { a: 1 } }),
      );
      await vi.advanceTimersByTimeAsync(1000);
      expect(transport.update).not.toHaveBeenCalled();

      handlers.onValue(marshalForFirebase(createDefaultTournamentState()));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(transport.update).toHaveBeenCalledWith('t1', firstScore('a', 1), STAMP);
    });

    it('is a no-op when re-called with the same mode and tournamentId', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      coordinator.configure('viewer', 't1');
      expect(transport.subscribe).toHaveBeenCalledTimes(1);
    });

    it('re-subscribes when the tournamentId changes', () => {
      const unsubscribe = vi.fn();
      const transport = createTransport({ subscribe: vi.fn(() => unsubscribe) });
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      coordinator.configure('viewer', 't2');
      expect(unsubscribe).toHaveBeenCalledTimes(1);
      expect(transport.subscribe).toHaveBeenCalledTimes(2);
    });
  });

  describe('debounce and coalescing', () => {
    it('does not write before delayMs elapses', async () => {
      const { coordinator, transport } = startWriter();
      await vi.advanceTimersByTimeAsync(400); // the push the snapshot itself scheduled
      coordinator.updateLocal(
        createDefaultTournamentState(),
        createDefaultTournamentState({ scores: { a: 1 } }),
      );
      await vi.advanceTimersByTimeAsync(399);
      expect(transport.update).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(transport.update).toHaveBeenCalledTimes(1);
    });

    it('collapses several rapid updates into a single write, timed from the last call', async () => {
      const { coordinator, transport } = startWriter();
      const base = createDefaultTournamentState();
      coordinator.updateLocal(base, createDefaultTournamentState({ scores: { a: 1 } }));
      await vi.advanceTimersByTimeAsync(200);
      coordinator.updateLocal(base, createDefaultTournamentState({ scores: { a: 2 } }));
      await vi.advanceTimersByTimeAsync(200);
      expect(transport.update).not.toHaveBeenCalled(); // 400ms since the *first* call, but only 200ms since the last
      coordinator.updateLocal(base, createDefaultTournamentState({ scores: { a: 3 } }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
    });
  });

  describe('in-flight push guard', () => {
    it('coalesces a push scheduled while a write is still in flight, rather than firing concurrently', async () => {
      const deferred = createDeferredWrite();
      const update = vi.fn().mockReturnValueOnce(deferred.promise).mockResolvedValue(SAVED);
      const { coordinator } = startWriter(createDefaultTournamentState(), { update });
      const base = createDefaultTournamentState();
      coordinator.updateLocal(base, createDefaultTournamentState({ scores: { a: 1 } }));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);

      coordinator.updateLocal(
        createDefaultTournamentState({ scores: { a: 1 } }),
        createDefaultTournamentState({ scores: { a: 2 } }),
      );
      await vi.advanceTimersByTimeAsync(400);
      // The first write is still pending -- the scheduled push must coalesce, not fire a second write.
      expect(update).toHaveBeenCalledTimes(1);

      deferred.resolve();
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(2);
    });

    it('keeps a key dirty if it changes again while its earlier push is still in flight, so a stale remote value cannot silently overwrite it', async () => {
      const deferred = createDeferredWrite();
      const update = vi.fn(() => deferred.promise);
      const stored = createDefaultTournamentState({ scores: { a: 0 } });
      const { coordinator, handlers } = startWriter(stored, { update });
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 1 } }));
      await vi.advanceTimersByTimeAsync(400); // push starts, snapshots a: 1, awaits the write
      expect(update).toHaveBeenCalledTimes(1);

      // Key changes again before the in-flight write resolves.
      coordinator.updateLocal(
        createDefaultTournamentState({ scores: { a: 1 } }),
        createDefaultTournamentState({ scores: { a: 2 } }),
      );

      deferred.resolve();
      await vi.advanceTimersByTimeAsync(0); // let the in-flight push's continuation run

      // A remote update now arrives echoing the stale pushed value (1). Since 'a' no
      // longer matches what was pushed (current is 2), it must still be dirty -- the
      // merge should protect the local value 2, not overwrite it with the stale 1.
      handlers.onValue({ scores: { a: 1 }, revision: { scores: writeIdOf(update) } });
      expect(remoteStates.at(-1)?.scores.a).toBe(2);
    });
  });

  describe('patch pushes', () => {
    const empty = () => createDefaultTournamentState();

    it('sends only patches once the stored tournament is known', async () => {
      const { coordinator, transport } = startWriter();
      coordinator.updateLocal(empty(), createDefaultTournamentState({ curRound: 2 }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(transport.update).toHaveBeenCalledWith('t1', { curRound: 2 }, STAMP);
    });

    it('sends one score as one path', async () => {
      const withScore = createDefaultTournamentState({ scores: { a: 1 } });
      const { coordinator, transport } = startWriter(withScore);
      coordinator.updateLocal(withScore, createDefaultTournamentState({ scores: { a: 1, b: 2 } }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { 'scores/b': 2 }, STAMP);
    });

    it('skips a push when nothing differs from what Firebase holds', async () => {
      const { coordinator, transport } = startWriter();
      coordinator.schedulePush();
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).not.toHaveBeenCalled();
    });

    it('patches against the remote snapshot once one has arrived', async () => {
      const { handlers, transport } = subscribeCapturing();
      const coordinator = new SyncCoordinator(empty(), { transport, onRemote, onStatus });
      coordinator.configure('writer', 't1');
      const stored = createDefaultTournamentState({ scores: { a: 1 }, curRound: 1 });
      handlers.onValue(marshalForFirebase(stored));
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 1, b: 2 }, curRound: 1 }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { 'scores/b': 2 }, STAMP);
    });

    it('sends nothing after the stored tournament disappears, until it is back', async () => {
      const { coordinator, handlers, transport } = startWriter();
      handlers.onValue(null);
      coordinator.updateLocal(empty(), createDefaultTournamentState({ scores: { a: 3 } }));
      await vi.advanceTimersByTimeAsync(1000);
      expect(transport.update).not.toHaveBeenCalled();

      handlers.onValue(marshalForFirebase(empty()));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', firstScore('a', 3), STAMP);
    });

    it('keeps its own dirty score when a remote snapshot arrives between two pushes, and still sends it', async () => {
      const { handlers, transport } = subscribeCapturing();
      const start = createDefaultTournamentState({ scores: { a: 0 } });
      const coordinator = new SyncCoordinator(start, { transport, onRemote, onStatus });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(start));
      coordinator.updateLocal(start, createDefaultTournamentState({ scores: { a: 5 } }));
      // Another admin's score arrives, with the old value of 'a', before the push goes out.
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ scores: { a: 0, z: 9 } })));
      expect(remoteStates.at(-1)?.scores).toEqual({ a: 5, z: 9 });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { 'scores/a': 5 }, STAMP);
    });

    it('lays a saved write over a snapshot from before it, and sends none of it again', async () => {
      const { handlers, transport } = subscribeCapturing();
      const deferred = createDeferredWrite();
      transport.update = vi.fn().mockReturnValueOnce(deferred.promise).mockResolvedValue(SAVED);
      const start = createDefaultTournamentState({ scores: { a: 0 } });
      const coordinator = new SyncCoordinator(start, { transport, onRemote, onStatus });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(start));
      coordinator.updateLocal(start, createDefaultTournamentState({ scores: { a: 5 } }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);

      // A snapshot from before our write: another admin's value for the same key, and one for another.
      const theirs = createDefaultTournamentState({
        scores: { a: 9, b: 3 },
        revision: { scores: 'theirs01' },
      });
      handlers.onValue(marshalForFirebase(theirs));
      deferred.resolve();
      await vi.advanceTimersByTimeAsync(0);
      coordinator.schedulePush();
      await vi.advanceTimersByTimeAsync(400);
      // The write's own snapshot is still to come: nothing has to be sent for it, or over what others write.
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(remoteStates.at(-1)?.scores).toEqual({ a: 5, b: 3 });
      expect(coordinator.storedState()?.scores).toEqual({ a: 5, b: 3 });
    });

    it('lays nothing over a snapshot that came after the one carrying the write', async () => {
      const { handlers, transport } = subscribeCapturing();
      const deferred = createDeferredWrite();
      transport.update = vi.fn().mockReturnValueOnce(deferred.promise).mockResolvedValue(SAVED);
      const start = createDefaultTournamentState({ scores: { a: 0 } });
      const coordinator = new SyncCoordinator(start, { transport, onRemote, onStatus });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(start));
      coordinator.updateLocal(start, createDefaultTournamentState({ scores: { a: 5 } }));
      await vi.advanceTimersByTimeAsync(400);
      const [, , { writeId }] = vi.mocked(transport.update).mock.calls[0];

      // Both arrive before the answer: the write itself, then another admin's change to the same score.
      for (const [a, scores] of [
        [5, writeId],
        [7, 'theirs01'],
      ] as const) {
        const snapshot = createDefaultTournamentState({ scores: { a }, revision: { scores } });
        handlers.onValue(marshalForFirebase(snapshot));
      }
      deferred.resolve();
      await vi.advanceTimersByTimeAsync(400);

      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(remoteStates.at(-1)?.scores.a).toBe(7);
      expect(coordinator.storedState()?.scores.a).toBe(7);
    });

    it('forgets what it knew of one tournament when it switches to another', async () => {
      const { coordinator, handlers, transport } = startWriter();
      coordinator.configure('writer', 't2');
      coordinator.updateLocal(empty(), createDefaultTournamentState({ scores: { a: 4 } }));
      await vi.advanceTimersByTimeAsync(1000);
      // Nothing goes out as a patch against t1's contents before t2's own snapshot has arrived.
      expect(transport.update).not.toHaveBeenCalled();

      handlers.onValue(marshalForFirebase(empty()));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(transport.update).toHaveBeenCalledWith('t2', firstScore('a', 4), STAMP);
    });

    it('stops protecting a score that was edited and then put back before the push', async () => {
      const { handlers, transport } = subscribeCapturing();
      const start = createDefaultTournamentState({ scores: { a: 1 } });
      const coordinator = new SyncCoordinator(start, { transport, onRemote, onStatus });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(start));
      const edited = createDefaultTournamentState({ scores: { a: 2 } });
      coordinator.updateLocal(start, edited);
      coordinator.updateLocal(edited, start);
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).not.toHaveBeenCalled();

      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ scores: { a: 7 } })));
      expect(remoteStates.at(-1)?.scores.a).toBe(7);
    });

    it('never puts the status fields or the id in a patch, and takes them from the snapshot', async () => {
      const stored = createDefaultTournamentState({ tournamentId: 't1', started: false });
      const { coordinator, handlers, transport } = startWriter(stored);
      coordinator.updateLocal(
        stored,
        createDefaultTournamentState({
          tournamentId: 'other',
          started: true,
          lifecycle: { status: 'draft', testRun: false, createdAt: 1, finishedAt: null },
          curRound: 2,
        }),
      );
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { curRound: 2 }, STAMP);

      const revision = { draw: writeIdOf(transport.update), scores: writeIdOf(transport.update) };
      handlers.onValue(marshalForFirebase({ ...stored, started: true, curRound: 2, revision }));
      expect(remoteStates.at(-1)?.started).toBe(true);
    });

    it('sends the changed list fields with the patch, and none when they did not change', async () => {
      const describe = (state: TournamentState) => ({ title: state.title, unitCount: state.players.length });
      const stored = createDefaultTournamentState({ title: 'Old' });
      const { handlers, transport } = subscribeCapturing();
      const coordinator = new SyncCoordinator(stored, { transport, onRemote, onStatus, describe });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(stored));
      coordinator.updateLocal(stored, createDefaultTournamentState({ title: 'New' }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenLastCalledWith('t1', { title: 'New' }, STAMP, { title: 'New' });

      const renamed = createDefaultTournamentState({ title: 'New' });
      coordinator.updateLocal(renamed, createDefaultTournamentState({ title: 'New', curRound: 1 }));
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenLastCalledWith('t1', { curRound: 1 }, STAMP);
    });

    it('sends what is waiting at once on flush, without waiting for the debounce', async () => {
      const stored = createDefaultTournamentState();
      const { coordinator, transport } = startWriter(stored);
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 1 } }));
      await coordinator.flush();
      expect(transport.update).toHaveBeenCalledWith('t1', firstScore('a', 1), STAMP);
      await vi.advanceTimersByTimeAsync(1000);
      expect(transport.update).toHaveBeenCalledTimes(1);
    });

    it('waits for the push in flight on flush, then sends the score typed meanwhile', async () => {
      const stored = createDefaultTournamentState();
      let release: () => void = () => {};
      const update = vi
        .fn<SyncTransport['update']>()
        .mockImplementationOnce(
          () => new Promise<PatchOutcome>((resolve) => (release = () => resolve(SAVED))),
        )
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(stored, { update });
      const first = createDefaultTournamentState({ scores: { a: 1 } });
      coordinator.updateLocal(stored, first);
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);
      coordinator.updateLocal(first, createDefaultTournamentState({ scores: { a: 1, b: 2 } }));

      let flushed = false;
      const flushing = coordinator.flush().then(() => (flushed = true));
      await vi.advanceTimersByTimeAsync(1000);
      expect(flushed).toBe(false);
      expect(update).toHaveBeenCalledTimes(1);

      release();
      await flushing;
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { 'scores/b': 2 }, STAMP);
    });

    it('sends a score typed during the send that flush itself started, before it ends', async () => {
      const stored = createDefaultTournamentState();
      let release: () => void = () => {};
      const update = vi
        .fn<SyncTransport['update']>()
        .mockImplementationOnce(
          () => new Promise<PatchOutcome>((resolve) => (release = () => resolve(SAVED))),
        )
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(stored, { update });
      const first = createDefaultTournamentState({ scores: { a: 1 } });
      coordinator.updateLocal(stored, first);

      let flushed = false;
      const flushing = coordinator.flush().then(() => (flushed = true));
      await vi.advanceTimersByTimeAsync(0);
      expect(update).toHaveBeenCalledTimes(1);
      coordinator.updateLocal(first, createDefaultTournamentState({ scores: { a: 1, b: 2 } }));

      release();
      await flushing;
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { 'scores/b': 2 }, STAMP);
      expect(flushed).toBe(true);
    });

    it('ends the flush when a send fails, even with a score typed during it', async () => {
      const stored = createDefaultTournamentState();
      let fail: (error: Error) => void = () => {};
      const update = vi
        .fn<SyncTransport['update']>()
        .mockImplementation(() => new Promise<PatchOutcome>((_resolve, reject) => (fail = reject)));
      const { coordinator } = startWriter(stored, { update });
      const first = createDefaultTournamentState({ scores: { a: 1 } });
      coordinator.updateLocal(stored, first);

      const flushing = coordinator.flush();
      await vi.advanceTimersByTimeAsync(0);
      coordinator.updateLocal(first, createDefaultTournamentState({ scores: { a: 1, b: 2 } }));
      fail(new Error('offline'));
      await flushing;

      expect(update).toHaveBeenCalledTimes(1);
      expect(statuses.at(-1)).toMatchObject({ kind: 'error' });
    });

    it('keeps a score whose push was refused, and sends it on the next flush', async () => {
      const stored = createDefaultTournamentState();
      const update = vi
        .fn<SyncTransport['update']>()
        .mockRejectedValueOnce(new Error('Your CFP session has expired — sign in again.'))
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(stored, { update });
      const typed = createDefaultTournamentState({ scores: { a: 5 } });
      coordinator.updateLocal(stored, typed);
      await vi.advanceTimersByTimeAsync(400);
      expect(statuses.at(-1)).toEqual({
        kind: 'error',
        message: 'Your CFP session has expired — sign in again.',
      });

      await coordinator.flush();
      expect(update).toHaveBeenLastCalledWith('t1', firstScore('a', 5), STAMP);
      expect(statuses.at(-1)).toEqual({ kind: 'active' });
    });

    it('does not let a snapshot take back a score whose push was refused', async () => {
      const stored = createDefaultTournamentState();
      const update = vi.fn<SyncTransport['update']>().mockRejectedValue(new Error('expired'));
      const { coordinator, handlers } = startWriter(stored, { update });
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 5 } }));
      await vi.advanceTimersByTimeAsync(400);

      handlers.onValue(marshalForFirebase(stored));
      expect(remoteStates.at(-1)?.scores.a).toBe(5);
    });

    it('does not let the dirty scores of the tournament it left protect the next one', () => {
      const stored = createDefaultTournamentState({ scores: { a: 0 } });
      const { coordinator, handlers } = startWriter(stored);
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 9 } }));
      coordinator.configure('writer', 't2');
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ scores: { a: 4 } })));
      expect(remoteStates.at(-1)?.scores.a).toBe(4);
    });

    it('does not bring back the scores another admin cleared, when nothing was edited here', async () => {
      const played = createDefaultTournamentState({
        scores: { 'r0-rm1-p0': 7, 'r0-rm1-p1': 3 },
        finalScores: { x: 4 },
        curRound: 2,
      });
      const { handlers, transport } = startWriter(played);
      await vi.advanceTimersByTimeAsync(1000);
      expect(transport.update).not.toHaveBeenCalled();

      // Another admin sends the tournament back to draft: no scores, round 0.
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ curRound: 0 })));
      await vi.advanceTimersByTimeAsync(1000);
      expect(transport.update).not.toHaveBeenCalled();
      expect(remoteStates.at(-1)?.scores).toEqual({});
      expect(remoteStates.at(-1)?.finalScores).toEqual({});
    });

    it('still sends a score edited here when a snapshot without that key arrives first', async () => {
      const stored = createDefaultTournamentState();
      const { coordinator, handlers, transport } = startWriter(stored);
      coordinator.updateLocal(stored, createDefaultTournamentState({ scores: { a: 5 } }));
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ curRound: 1 })));
      expect(remoteStates.at(-1)?.scores).toEqual({ a: 5 });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', firstScore('a', 5), STAMP);
    });

    it('never sends the screenshot list of the info block, which only the upload functions write', async () => {
      const stored = createDefaultTournamentState({
        info: { scheduledAt: null, rulesText: '', screenshots: ['image00000001'] },
      });
      const { coordinator, handlers, transport } = startWriter(stored);
      // This tab's copy lacks an upload another admin made, and has a rules text of its own.
      coordinator.updateLocal(
        stored,
        createDefaultTournamentState({ info: { scheduledAt: null, rulesText: 'No pause', screenshots: [] } }),
      );
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(transport.update).toHaveBeenCalledWith('t1', { 'info/rulesText': 'No pause' }, STAMP);

      handlers.onValue(
        marshalForFirebase(
          createDefaultTournamentState({
            info: {
              scheduledAt: null,
              rulesText: 'No pause',
              screenshots: ['image00000001', 'image00000002'],
            },
          }),
        ),
      );
      expect(remoteStates.at(-1)?.info?.screenshots).toEqual(['image00000001', 'image00000002']);
    });

    it('never sends the settings pictures, which only the picture functions write', async () => {
      const stored = createDefaultTournamentState({
        info: {
          scheduledAt: null,
          rulesText: '',
          screenshots: [],
          notePictures: { Final: { round: 'image00000001' } },
        },
      });
      const { coordinator, handlers, transport } = startWriter(stored);
      // This tab's copy lacks a picture another admin added, and has a game note of its own.
      coordinator.updateLocal(
        stored,
        createDefaultTournamentState({
          info: { scheduledAt: null, rulesText: '', screenshots: [], gameNotes: { Final: { g1: 'Zap' } } },
        }),
      );
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledTimes(1);
      expect(transport.update).toHaveBeenCalledWith(
        't1',
        {
          'info/gameNotes/Final': { g1: 'Zap' },
          [`info/gameNotes/${FIREBASE_EMPTY_OBJECT_SENTINEL_KEY}`]: null,
        },
        STAMP,
      );

      handlers.onValue(
        marshalForFirebase(
          createDefaultTournamentState({
            info: {
              scheduledAt: null,
              rulesText: '',
              screenshots: [],
              gameNotes: { Final: { g1: 'Zap' } },
              notePictures: { Final: { round: 'image00000001', g1: 'image00000002' } },
            },
          }),
        ),
      );
      expect(remoteStates.at(-1)?.info?.notePictures).toEqual({
        Final: { round: 'image00000001', g1: 'image00000002' },
      });
    });

    it("keeps an edit that is not sent yet when a snapshot with someone else's change arrives", async () => {
      const stored = createDefaultTournamentState({ title: 'Cup' });
      const { coordinator, handlers, transport } = startWriter(stored);
      coordinator.updateLocal(stored, createDefaultTournamentState({ title: 'Cup 2' }));
      // The echo of an earlier save, with another admin's change to the round.
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ title: 'Cup', curRound: 3 })));
      expect(remoteStates.at(-1)).toMatchObject({ title: 'Cup 2', curRound: 3 });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { title: 'Cup 2' }, STAMP);
    });

    it('keeps a typed rules text while the screenshot list next to it arrives from the server', () => {
      const stored = createDefaultTournamentState({
        info: { scheduledAt: null, rulesText: '', screenshots: [] },
      });
      const { coordinator, handlers } = startWriter(stored);
      coordinator.updateLocal(
        stored,
        createDefaultTournamentState({ info: { scheduledAt: null, rulesText: 'No pause', screenshots: [] } }),
      );
      handlers.onValue(
        marshalForFirebase(
          createDefaultTournamentState({
            info: { scheduledAt: null, rulesText: '', screenshots: ['image00000001'] },
          }),
        ),
      );
      expect(remoteStates.at(-1)?.info).toEqual({
        scheduledAt: null,
        rulesText: 'No pause',
        screenshots: ['image00000001'],
      });
    });

    it('takes the remote value for a field with nothing waiting to be sent', () => {
      const stored = createDefaultTournamentState({ title: 'Cup' });
      const { handlers } = startWriter(stored);
      handlers.onValue(marshalForFirebase(createDefaultTournamentState({ title: 'Renamed' })));
      expect(remoteStates.at(-1)?.title).toBe('Renamed');
    });

    it('resends after a failed push', async () => {
      const update = vi
        .fn<SyncTransport['update']>()
        .mockRejectedValueOnce(new Error('offline'))
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), createDefaultTournamentState({ curRound: 1 }));
      await vi.advanceTimersByTimeAsync(400);
      expect(statuses.at(-1)).toEqual({ kind: 'error', message: 'offline' });
      coordinator.schedulePush();
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { curRound: 1 }, STAMP);
    });
  });

  describe('the stamps of a patch', () => {
    const revision = { draw: 'draw0001', scores: 'score001', notes: 'note0001' };
    const stored = createDefaultTournamentState({ revision });
    const sentWith = (builtOn: typeof revision) => ({ writeId: expect.any(String), builtOn });

    it('sends the stamps of the last snapshot received', async () => {
      const { coordinator, handlers, transport } = startWriter(stored);
      const second = { ...stored, curRound: 1 };
      coordinator.updateLocal(stored, second);
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenLastCalledWith('t1', { curRound: 1 }, sentWith(revision));

      const later = { draw: 'draw0002', scores: 'score002', notes: 'note0001' };
      const received = { ...second, revision: later };
      handlers.onValue(marshalForFirebase(received));
      coordinator.updateLocal(received, { ...received, curRound: 2 });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenLastCalledWith('t1', { curRound: 2 }, sentWith(later));
    });

    it('never sends the stamps as part of the patch, also from a state that has none', async () => {
      const { coordinator, transport } = startWriter(stored);
      const { revision: _revision, ...local } = stored;
      coordinator.updateLocal(stored, { ...local, curRound: 1 });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { curRound: 1 }, STAMP);
    });
  });

  describe('a stale answer', () => {
    const stored = createDefaultTournamentState({ revision: { draw: 'draw0001', scores: 'score001' } });
    const STALE: PatchOutcome = { status: 'stale' };
    const next = { ...stored, curRound: 1 };
    const sendsOnce = () =>
      vi.fn<SyncTransport['update']>().mockResolvedValueOnce(STALE).mockResolvedValue(SAVED);

    it('is never treated as saved: the change stays and goes out again on the next snapshot', async () => {
      const update = sendsOnce();
      const { coordinator, handlers } = startWriter(stored, { update });
      coordinator.updateLocal(stored, next);
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);
      // No error, and nothing says it is stored.
      expect(statuses).not.toContainEqual(expect.objectContaining({ kind: 'error' }));
      expect(coordinator.storedState()?.curRound).toBe(stored.curRound);

      const newer = { ...stored, title: 'Renamed' };
      handlers.onValue(marshalForFirebase(newer));
      expect(remoteStates.at(-1)).toMatchObject({ curRound: 1, title: 'Renamed' });
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { curRound: 1 }, STAMP);
    });

    it('goes out again at once when a snapshot arrived during the push', async () => {
      let answer: (outcome: PatchOutcome) => void = () => {};
      const update = vi
        .fn<SyncTransport['update']>()
        .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
        .mockResolvedValue(SAVED);
      const { coordinator, handlers } = startWriter(stored, { update });
      coordinator.updateLocal(stored, next);
      await vi.advanceTimersByTimeAsync(400);
      handlers.onValue(marshalForFirebase({ ...stored, title: 'Renamed' }));
      answer(STALE);
      await vi.advanceTimersByTimeAsync(0);
      expect(update).toHaveBeenCalledTimes(2);
    });

    it('goes out again with the retry when no snapshot comes', async () => {
      const update = sendsOnce();
      const { coordinator } = startWriter(stored, { update });
      coordinator.updateLocal(stored, next);
      await vi.advanceTimersByTimeAsync(400 + 2_000);
      expect(update).toHaveBeenCalledTimes(2);
    });

    it('ends a flush as a failed send when no snapshot comes within 3 s', async () => {
      const update = vi.fn<SyncTransport['update']>().mockResolvedValue(STALE);
      const { coordinator } = startWriter(stored, { update });
      coordinator.updateLocal(stored, next);
      let done = false;
      void coordinator.flush().then(() => (done = true));
      await vi.advanceTimersByTimeAsync(2_999);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(done).toBe(true);
      expect(statuses.at(-1)).toMatchObject({ kind: 'error' });
    });
  });

  describe('pending changes and a newer snapshot', () => {
    it("keeps my unsent note on one round and another admin's note on a different one", async () => {
      const withNotes = (roundNotes: Record<string, string>) =>
        createDefaultTournamentState({
          info: { scheduledAt: null, rulesText: '', screenshots: [], roundNotes },
        });
      const stored = withNotes({ 'Round 3': 'old' });
      const { coordinator, handlers, transport } = startWriter(stored);
      coordinator.updateLocal(stored, withNotes({ 'Round 3': 'old', 'Round 1': 'mine' }));
      handlers.onValue(marshalForFirebase(withNotes({ 'Round 3': 'old', 'Round 2': 'theirs' })));
      expect(remoteStates.at(-1)?.info?.roundNotes).toEqual({
        'Round 1': 'mine',
        'Round 2': 'theirs',
        'Round 3': 'old',
      });
      await vi.advanceTimersByTimeAsync(400);
      expect(transport.update).toHaveBeenCalledWith('t1', { 'info/roundNotes/Round 1': 'mine' }, STAMP);
    });

    it('does not run a change again that stamps nothing and is already stored', async () => {
      const notes = (roundNotes: Record<string, string>) =>
        createDefaultTournamentState({
          info: { scheduledAt: null, rulesText: '', screenshots: [], roundNotes },
        });
      const stored = notes({ 'Round 1': 'first', 'Round 2': 'second' });
      /** Moves every note one round on, as a change of the round numbering does. */
      const shift = (current: typeof stored) => ({
        ...current,
        info: {
          ...current.info!,
          roundNotes: Object.fromEntries(
            Object.entries(current.info!.roundNotes!).map(([name, text]) => [
              `Round ${Number(name.slice(6)) + 1}`,
              text,
            ]),
          ),
        },
      });
      const update = vi.fn<SyncTransport['update']>().mockReturnValue(new Promise(() => {}));
      const { coordinator, handlers } = startWriter(stored, { update });
      coordinator.updateLocal(stored, shift(stored), shift);
      await vi.advanceTimersByTimeAsync(400);
      handlers.onValue(marshalForFirebase(shift(stored)));
      expect(remoteStates.at(-1)?.info?.roundNotes).toEqual({ 'Round 2': 'first', 'Round 3': 'second' });
    });

    it('hands what it could not keep to onGivenUp, with the state now shown', () => {
      const onGivenUp = vi.fn();
      const stored = createDefaultTournamentState({ revision: { draw: 'draw0001' } });
      const { handlers, transport } = subscribeCapturing();
      const coordinator = new SyncCoordinator(stored, { transport, onRemote, onStatus, onGivenUp });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(stored));
      coordinator.updateLocal(stored, { ...stored, curRound: 1 });
      handlers.onValue(marshalForFirebase({ ...stored, curRound: 2, revision: { draw: 'draw0002' } }));
      expect(onGivenUp).toHaveBeenCalledTimes(1);
      expect(onGivenUp.mock.calls[0][0]).toMatchObject({
        lateScores: [],
        changeDropped: true,
        state: { curRound: 2 },
      });
    });
  });

  describe('retry after a failed push', () => {
    const empty = () => createDefaultTournamentState();
    const edited = (curRound: number) => createDefaultTournamentState({ curRound });
    const offline = () => new Error('offline');

    it('ends active once nothing is left to send after a failure', async () => {
      const update = vi.fn<SyncTransport['update']>().mockResolvedValue({ status: 'stale' });
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      const flushed = coordinator.flush();
      await vi.advanceTimersByTimeAsync(3_000);
      await flushed;
      expect(statuses.at(-1)).toMatchObject({ kind: 'error' });
      const sends = update.mock.calls.length;

      coordinator.updateLocal(edited(1), empty());
      await vi.advanceTimersByTimeAsync(400);

      expect(statuses.at(-1)).toEqual({ kind: 'active' });
      expect(update).toHaveBeenCalledTimes(sends);
    });

    it('sends again after 2 s and 5 s until it goes through, and the status ends active', async () => {
      const update = vi
        .fn<SyncTransport['update']>()
        .mockRejectedValueOnce(offline())
        .mockRejectedValueOnce(offline())
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);
      expect(statuses.at(-1)).toEqual({ kind: 'error', message: 'offline' });
      await vi.advanceTimersByTimeAsync(1_999);
      expect(update).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      expect(update).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(update).toHaveBeenCalledTimes(3);
      expect(update).toHaveBeenLastCalledWith('t1', { curRound: 1 }, STAMP);
      expect(statuses.at(-1)).toEqual({ kind: 'active' });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).toHaveBeenCalledTimes(3);
    });

    it('tries exactly four times when it always fails, then waits', async () => {
      const update = vi.fn<SyncTransport['update']>().mockRejectedValue(offline());
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400 + 2_000 + 5_000 + 15_000);
      expect(update).toHaveBeenCalledTimes(4);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).toHaveBeenCalledTimes(4);
      expect(statuses.at(-1)).toEqual({ kind: 'error', message: 'offline' });
    });

    it('starts the count over with a new edit after the three retries', async () => {
      const update = vi.fn<SyncTransport['update']>().mockRejectedValue(offline());
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).toHaveBeenCalledTimes(4);
      coordinator.updateLocal(edited(1), edited(2));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).toHaveBeenCalledTimes(8);
    });

    it('lets a new edit during a retry wait send at the debounce, and sends once', async () => {
      const update = vi
        .fn<SyncTransport['update']>()
        .mockRejectedValueOnce(offline())
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1_000);
      coordinator.updateLocal(edited(1), edited(2));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { curRound: 2 }, STAMP);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).toHaveBeenCalledTimes(2);
    });

    it('adds no retry when an edit made during the failed push already has a push waiting', async () => {
      const held = createDeferredWrite();
      const update = vi
        .fn<SyncTransport['update']>()
        .mockReturnValueOnce(held.promise)
        .mockResolvedValue(SAVED);
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400);
      expect(update).toHaveBeenCalledTimes(1);
      // The push is in flight; this edit's debounce is waiting when it fails.
      coordinator.updateLocal(edited(1), edited(2));
      held.reject(offline());
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync(2_500);
      expect(update).toHaveBeenCalledTimes(2);
      expect(update).toHaveBeenLastCalledWith('t1', { curRound: 2 }, STAMP);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(update).toHaveBeenCalledTimes(2);
    });

    /** Whether each patch sent so far said it follows a failed one. */
    const marks = (update: SyncTransport['update']) =>
      vi.mocked(update).mock.calls.map((call) => call[2].afterFailed ?? 'unmarked');

    const failsOnce = () =>
      vi.fn<SyncTransport['update']>().mockRejectedValueOnce(offline()).mockResolvedValue(SAVED);

    it('marks what it sends after a failed push, until a send is saved', async () => {
      const update = failsOnce();
      const { coordinator } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400 + 2_000);
      coordinator.updateLocal(edited(1), edited(2));
      await vi.advanceTimersByTimeAsync(400);
      expect(marks(update)).toEqual(['unmarked', true, 'unmarked']);
    });

    it('marks nothing once a snapshot carries the write that failed', async () => {
      const update = failsOnce();
      const { coordinator, handlers } = startWriter(empty(), { update });
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(400);
      // It was stored all the same.
      const stamp = writeIdOf(update);
      handlers.onValue(marshalForFirebase({ ...edited(1), revision: { draw: stamp, scores: stamp } }));
      coordinator.updateLocal(edited(1), edited(2));
      await vi.advanceTimersByTimeAsync(400);
      expect(marks(update)).toEqual(['unmarked', 'unmarked']);
    });

    it('does not retry in viewer mode', async () => {
      const update = vi.fn<SyncTransport['update']>().mockRejectedValue(offline());
      const { handlers, transport } = subscribeCapturing({ update });
      const coordinator = new SyncCoordinator(empty(), { transport, onRemote, onStatus });
      coordinator.configure('viewer', 't1');
      handlers.onValue(marshalForFirebase(empty()));
      coordinator.updateLocal(empty(), edited(1));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(update).not.toHaveBeenCalled();
    });
  });

  describe('receive', () => {
    it('reports waiting on a falsy payload in viewer mode', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      const subscribeCall = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0];
      const onValue = subscribeCall[1] as (payload: unknown) => void;
      statuses.length = 0;
      onValue(null);
      expect(statuses).toEqual([{ kind: 'waiting' }]);
    });

    it('reports waiting on a falsy payload in writer mode too: the tournament is not stored', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      const onValue = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0][1] as (
        payload: unknown,
      ) => void;
      statuses.length = 0;
      onValue(null);
      expect(statuses).toEqual([{ kind: 'waiting' }]);
      expect(remoteStates).toEqual([]);
    });

    it('applies a remote update and reports active on a real payload', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      const onValue = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0][1] as (
        payload: unknown,
      ) => void;
      onValue({ curRound: 5 });
      expect(remoteStates.at(-1)?.curRound).toBe(5);
      expect(statuses.at(-1)).toEqual({ kind: 'active' });
    });
  });

  describe('transport error callback', () => {
    it('reports stale in viewer mode', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('viewer', 't1');
      const onError = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0][2] as (
        error: unknown,
      ) => void;
      statuses.length = 0;
      onError(new Error('boom'));
      expect(statuses).toEqual([{ kind: 'stale' }]);
    });

    it('reports an error with the Error message in writer mode', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      const onError = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0][2] as (
        error: unknown,
      ) => void;
      statuses.length = 0;
      onError(new Error('boom'));
      expect(statuses).toEqual([{ kind: 'error', message: 'boom' }]);
    });

    it('reports an error via String() for a thrown non-Error value in writer mode', () => {
      const transport = createTransport();
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      const onError = (transport.subscribe as ReturnType<typeof vi.fn>).mock.calls[0][2] as (
        error: unknown,
      ) => void;
      statuses.length = 0;
      onError('plain string failure');
      expect(statuses).toEqual([{ kind: 'error', message: 'plain string failure' }]);
    });
  });

  describe('dispose', () => {
    it('clears a pending scheduled push and unsubscribes', async () => {
      const update = vi.fn(() => Promise.resolve(SAVED));
      const unsubscribe = vi.fn();
      const handlers: { onValue: (payload: unknown) => void } = { onValue: () => {} };
      const subscribe = vi.fn((_id: string, cb: (payload: unknown) => void) => {
        handlers.onValue = cb;
        return unsubscribe;
      });
      const transport = createTransport({ update, subscribe });
      const coordinator = new SyncCoordinator(createDefaultTournamentState(), {
        transport,
        onRemote,
        onStatus,
      });
      coordinator.configure('writer', 't1');
      handlers.onValue(marshalForFirebase(createDefaultTournamentState()));
      coordinator.updateLocal(
        createDefaultTournamentState(),
        createDefaultTournamentState({ scores: { a: 1 } }),
      );
      coordinator.dispose();
      await vi.advanceTimersByTimeAsync(1000);
      expect(update).not.toHaveBeenCalled();
      expect(unsubscribe).toHaveBeenCalledTimes(1);
    });
  });
});

/** What a subscriber reads after `value` was pushed through the real marshalling and Firebase's storage rules. */
const throughFirebase = (value: unknown) =>
  unmarshalFromFirebase(simulateFirebaseStorage(marshalForFirebase(value)));

describe('lossless Firebase encoding of empty values', () => {
  it('marks empty arrays and objects, at any depth', () => {
    expect(marshalForFirebase({ a: [], b: {}, c: [[], [1]], d: { e: [] } })).toEqual({
      a: { [FIREBASE_EMPTY_ARRAY_SENTINEL_KEY]: true },
      b: { [FIREBASE_EMPTY_OBJECT_SENTINEL_KEY]: true },
      c: [{ [FIREBASE_EMPTY_ARRAY_SENTINEL_KEY]: true }, [1]],
      d: { e: { [FIREBASE_EMPTY_ARRAY_SENTINEL_KEY]: true } },
    });
  });

  it('unmarshals each marker back, checked before the generic object branch', () => {
    expect(unmarshalFromFirebase({ [FIREBASE_EMPTY_ARRAY_SENTINEL_KEY]: true })).toEqual([]);
    expect(unmarshalFromFirebase({ [FIREBASE_EMPTY_OBJECT_SENTINEL_KEY]: true })).toEqual({});
    expect(unmarshalFromFirebase({ a: { [FIREBASE_EMPTY_ARRAY_SENTINEL_KEY]: true } })).toEqual({ a: [] });
  });

  it.each([
    ['nested empty arrays and objects', { a: { b: [], c: {} }, d: [[]], e: { f: { g: [] } } }],
    ['empty arrays inside arrays', { rooms: [[], [1, 2], [], []] }],
    ['a leading empty per-round entry', { byes: [[], ['P1'], []] }],
    ['all-empty arrays', { byes: [[], [], []], luckyLosers: [[], []] }],
    ['null among values', { a: [1, null, 3], b: { c: null }, d: [null, []] }],
    [
      'the exact live shape',
      { byes: [[], [], ['P6', 'P9', 'P4', 'P12']], luckyLosers: [[], [], [], ['a', 'b']] },
    ],
    ['a whole state made only of empty containers', { a: [], b: {} }],
    [
      'the presses of a Custom bracket, one that drew nothing and one that sent nothing',
      {
        waterfallSteps: [
          { sent: [1, 2], drew: [] },
          { sent: [], drew: [4], reopened: true },
        ],
      },
    ],
    ['no presses yet', { waterfallSteps: [] }],
  ])('round-trips %s', (_label, value) => {
    expect(throughFirebase(value)).toEqual(value);
  });

  it('simulator sanity check: a nulls-only marshal loses the empty arrays as it did live', () => {
    const nullsOnly = (value: unknown): unknown => {
      if (value === null) return { [FIREBASE_NULL_SENTINEL_KEY]: true };
      if (Array.isArray(value)) return value.map(nullsOnly);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, nullsOnly(child)]));
      }
      return value;
    };
    const byes = [[], [], ['P6', 'P9', 'P4', 'P12']];
    expect(simulateFirebaseStorage(nullsOnly({ byes }))).toEqual({
      byes: { '2': ['P6', 'P9', 'P4', 'P12'] },
    });
    expect(simulateFirebaseStorage(nullsOnly({ byes: [['x'], [], ['y']] }))).toEqual({
      byes: [['x'], null, ['y']],
    });
    expect(simulateFirebaseStorage(nullsOnly({ rooms: [] }))).toBeUndefined();
  });

  it('round-trips a settings snapshot, including empty-string fields', () => {
    const settings = settingsFromForm(createDefaultSetup());
    expect(throughFirebase({ settings })).toEqual({ settings });
  });
});

describe('real tournament states survive the Firebase round trip', () => {
  const clone = (state: TournamentState) => JSON.parse(JSON.stringify(state)) as TournamentState;

  interface Removal {
    at: number;
    victim: (state: TournamentState) => string;
  }

  /** Snapshots the state after every round; the round-tripped copy must equal the original and advance identically. */
  function checkEveryRound(config: SweepConfig, removals: Removal[] = []): TournamentState {
    let state = buildState(config) as TournamentState;
    const teamSize = config.teams ? 3 : 0;
    const pending = [...removals];
    for (let guard = 0; guard < 40; guard += 1) {
      for (const removal of pending.filter((entry) => entry.at === state.curRound)) {
        pending.splice(pending.indexOf(removal), 1);
        state = removeRosterUnit(state, removal.victim(state));
      }
      const roundTripped = throughFirebase(clone(state)) as TournamentState;
      expect(roundTripped, `${config.label}: state at round index ${state.curRound}`).toEqual(clone(state));
      if (state.rounds[state.curRound].isFinal) break;
      const original = advanceTournamentRound(scoreCurrentRound(state, teamSize));
      const viaFirebase = advanceTournamentRound(scoreCurrentRound(roundTripped, teamSize));
      expect(viaFirebase.status, `${config.label}: advancing from round index ${state.curRound}`).toBe(
        original.status,
      );
      if (original.status !== 'advanced' || viaFirebase.status !== 'advanced') break;
      expect(clone(viaFirebase.state)).toEqual(clone(original.state));
      state = original.state;
    }
    return state;
  }

  const oneVsOne = (
    count: number,
    scheduleLogic: string,
    oddCountStrategy: string,
    extra: Record<string, unknown> = {},
  ): SweepConfig => ({
    label: `1v1 ${count} ${scheduleLogic} '${oddCountStrategy}'`,
    count,
    teams: false,
    setup: {
      gameFormat: 'individual-1v1',
      scheduleLogic,
      oddCountStrategy,
      ...extra,
    } as SweepConfig['setup'],
  });

  const firstSeated = (state: TournamentState) =>
    state.assignments[state.curRound].find((entry) => entry.room !== null)!.name;

  it('1v1 12, double elimination, "Bye"', () => {
    const state = checkEveryRound(oneVsOne(12, 'double-elimination', 'bye', { poolingPhase: 'none' }));
    expect(state.rounds[state.curRound].isFinal).toBe(true);
  });

  it('FFA 17, shared Final', () => {
    const state = checkEveryRound({
      label: 'FFA 17 shared Final',
      count: 17,
      teams: false,
      setup: {
        gameFormat: 'ffa-individual',
        scheduleLogic: 'double-elimination-shared-final',
        poolingPhase: 'none',
      },
    });
    expect(state.rounds[state.curRound].isFinal).toBe(true);
  });

  it('1v1 12 "Bye" with a removal in the WB final (the walkover)', () => {
    const state = checkEveryRound(oneVsOne(12, 'double-elimination', 'bye', { poolingPhase: 'none' }), [
      { at: 10, victim: firstSeated },
    ]);
    expect(state.rounds[state.curRound].bracket).toBe('grand-final');
    expect(state.rounds.some((round) => round.rooms.length === 0)).toBe(true);
  });

  it('1v1 10 "Bye" with two removals in the first WB round (the empty walkover)', () => {
    const state = checkEveryRound(oneVsOne(10, 'double-elimination', 'bye', { poolingPhase: 'none' }), [
      { at: 2, victim: firstSeated },
      { at: 2, victim: firstSeated },
    ]);
    expect(state.rounds[state.curRound].bracket).toBe('grand-final');
    expect(state.rounds.some((round) => round.players === 0)).toBe(true);
  });

  it('a 1v1 9-player Group Stage', () => {
    checkEveryRound(
      oneVsOne(9, 'single-elimination', 'bye', {
        poolingPhase: 'group-stage',
        groupSize: '3',
        qualifiersPerGroup: '2',
      }),
    );
  });
});
