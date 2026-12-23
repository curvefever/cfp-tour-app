import type { TournamentRevision } from '../../domain/tournament/types';
import { STAMP_NAMES, type StampName } from './write-kinds';

const entry = (stamp: StampName, id: string | undefined) => `${stamp}:${id ?? ''}`;
const entriesOf = (revision: TournamentRevision = {}) =>
  STAMP_NAMES.map((stamp) => entry(stamp, revision[stamp]));

/**
 * Tells a snapshot taken before a saved write of this tab from news. No stamp id is used twice, so a snapshot that
 * still holds one a saved write replaced is older than that write, and everything it says has been said since.
 */
export class StampHistory {
  private readonly seen = new Set<string>();
  private readonly replaced = new Set<string>();

  see(revision: TournamentRevision | undefined): void {
    entriesOf(revision).forEach((value) => this.seen.add(value));
  }

  /** The stamp values seen so far: what a write sent now can replace. */
  known(): string[] {
    return [...this.seen];
  }

  /** A write was saved: of the values known when it was sent, those of the stamps it set are gone for good. */
  replace(known: readonly string[], written: readonly StampName[], writeId: string): void {
    for (const stamp of written) {
      const own = entry(stamp, writeId);
      const old = known.filter((value) => value.startsWith(`${stamp}:`) && value !== own);
      old.forEach((value) => this.replaced.add(value));
      this.seen.add(own);
    }
  }

  isOutdated(revision: TournamentRevision | undefined): boolean {
    return entriesOf(revision).some((value) => this.replaced.has(value));
  }
}
