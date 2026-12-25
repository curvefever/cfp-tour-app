import { withoutRetiredLogic } from '../../domain/tournament/retired-brackets';
import { createDefaultSetup } from '../../domain/tournament/state-defaults';
import type { PersistedSetup } from '../../domain/tournament/types';
import { changedDescription, setupDescription } from '../tournaments/tournament-summary';
import { unmarshalFromFirebase } from './firebase-marshal';
import { PushRetry } from './push-retry';
import type { PatchTransport } from './sync-transport';

export type SetupTransport = PatchTransport<Record<string, string>>;

export interface SetupSyncOptions {
  transport: SetupTransport | null;
  onRemote(setup: PersistedSetup): void;
  onError(message: string): void;
  delayMs?: number;
}

type SetupKey = keyof PersistedSetup;

const SETUP_KEYS = Object.keys(createDefaultSetup()) as SetupKey[];

/** The stored setup as the app reads it: text fields only, anything missing at its default, a retired bracket as the one that replaced it. */
export function decodeStoredSetup(value: unknown): PersistedSetup {
  const decoded = unmarshalFromFirebase(value);
  const record = decoded && typeof decoded === 'object' ? (decoded as Record<string, unknown>) : {};
  const setup: Record<string, unknown> = { ...createDefaultSetup() };
  for (const key of SETUP_KEYS) if (typeof record[key] === 'string') setup[key] = record[key];
  return withoutRetiredLogic(setup as unknown as PersistedSetup);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Keeps one tournament's Setup form in step with Firebase, field by field: a local edit is sent as a patch of
 * just the fields edited here and not yet sent, a remote value replaces every other field, and nothing is sent
 * before the stored setup has been received.
 */
export class SetupSync {
  private readonly transport: SetupTransport | null;
  private readonly onRemote: (setup: PersistedSetup) => void;
  private readonly onError: (message: string) => void;
  private readonly delayMs: number;
  private current: PersistedSetup;
  private base: PersistedSetup | null = null;
  private tournamentId: string | null = null;
  private readonly dirty = new Set<SetupKey>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;
  private pushInFlight = false;
  /** Settles when the push in flight has; null while nothing is being sent. */
  private inFlight: Promise<void> | null = null;
  private remoteReceivedSincePush = false;
  private readonly retry = new PushRetry();

  constructor(initial: PersistedSetup, options: SetupSyncOptions) {
    this.current = initial;
    this.transport = options.transport;
    this.onRemote = options.onRemote;
    this.onError = options.onError;
    this.delayMs = options.delayMs ?? 400;
  }

  configure(tournamentId: string | null): void {
    this.retry.reset();
    if (tournamentId === this.tournamentId) return;
    this.tournamentId = tournamentId;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.base = null;
    this.dirty.clear();
    if (!tournamentId || !this.transport) return;
    this.unsubscribe = this.transport.subscribe(
      tournamentId,
      (payload) => this.receive(payload),
      (error) => this.onError(errorMessage(error)),
    );
  }

  /**
   * Sends what is waiting now instead of after the debounce, e.g. before leaving the tournament or signing in again.
   * A push already in flight is waited for first, and what was typed during a send is sent after it, until nothing
   * is left. A send that fails ends the wait: it leaves its edits for the retry, and typing never keeps it going.
   */
  async flush(): Promise<void> {
    this.retry.reset();
    for (;;) {
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      if (this.inFlight) {
        await this.inFlight;
        continue;
      }
      // A push that failed leaves no timer behind, but its edits are still unsent: `push` finds them in the diff.
      if (!(await this.push())) return;
    }
  }

  /** True once this tournament's stored setup has arrived: the form then shows it, with the edits made here. */
  hasReceived(tournamentId: string): boolean {
    return this.tournamentId === tournamentId && this.base !== null;
  }

  /** The form now holds `current`, loaded from this device or from another tournament: nothing is pending. */
  reset(current: PersistedSetup): void {
    this.current = current;
    this.dirty.clear();
  }

  updateLocal(previous: PersistedSetup, next: PersistedSetup): void {
    this.retry.reset();
    this.current = next;
    for (const key of SETUP_KEYS) {
      if (previous[key] === next[key]) continue;
      this.dirty.add(key);
    }
    this.schedulePush();
  }

  dispose(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private schedulePush(): void {
    if (!this.transport || !this.tournamentId) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.push(), this.delayMs);
  }

  /** The fields edited here and not yet sent, whose value still differs from what is stored. */
  private changedFields(base: PersistedSetup | null): Record<string, string> {
    const changed: Record<string, string> = {};
    for (const key of [...this.dirty]) {
      const value = this.current[key];
      if (typeof value === 'string' && value !== base?.[key]) changed[key] = value;
      else this.dirty.delete(key);
    }
    return changed;
  }

  /** After a failed push: try again after the next delay of the schedule, unless an edit already has a push waiting. */
  private scheduleRetry(): void {
    if (this.timer || !this.transport || !this.tournamentId) return;
    const delay = this.retry.next();
    if (delay !== null) this.timer = setTimeout(() => void this.push(), delay);
  }

  /** True when a patch was sent and accepted; false when nothing was sent or the send failed. */
  private async push(): Promise<boolean> {
    let settleInFlight: () => void = () => {};
    this.timer = null;
    if (!this.transport || !this.tournamentId) return false;
    if (this.pushInFlight) {
      this.schedulePush();
      return false;
    }
    // The tournament exists in Firebase before it is edited: wait for its stored setup, then send the difference.
    if (!this.base) return false;
    const atPush = this.current;
    const patch = this.changedFields(this.base);
    if (!Object.keys(patch).length) {
      this.dirty.clear();
      return false;
    }
    const summary = changedDescription(
      this.base ? setupDescription(this.base) : {},
      setupDescription(atPush),
    );
    this.pushInFlight = true;
    this.inFlight = new Promise<void>((resolve) => (settleInFlight = resolve));
    this.remoteReceivedSincePush = false;
    try {
      if (Object.keys(summary).length) await this.transport.update(this.tournamentId, patch, summary);
      else await this.transport.update(this.tournamentId, patch);
      if (!this.remoteReceivedSincePush) this.base = { ...this.base, ...patch };
      for (const [key, value] of Object.entries(patch)) {
        if (this.current[key as SetupKey] === value) this.dirty.delete(key as SetupKey);
      }
      this.retry.reset();
      return true;
    } catch (error) {
      this.onError(errorMessage(error));
      this.scheduleRetry();
      return false;
    } finally {
      this.pushInFlight = false;
      this.inFlight = null;
      settleInFlight();
    }
  }

  private receive(payload: unknown): void {
    this.retry.reset();
    if (!payload) {
      this.base = null;
      return;
    }
    const remote = decodeStoredSetup(payload);
    this.base = remote;
    this.remoteReceivedSincePush = true;
    const next: Record<string, unknown> = { ...this.current };
    let changed = false;
    for (const key of SETUP_KEYS) {
      if (this.dirty.has(key) || next[key] === remote[key]) continue;
      next[key] = remote[key];
      changed = true;
    }
    if (changed) {
      this.current = next as unknown as PersistedSetup;
      this.onRemote(this.current);
    }
    // Edits made before the first snapshot arrived can go out now.
    this.schedulePush();
  }
}
