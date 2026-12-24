import type { TournamentState } from '../../domain/tournament/types';
import { holds, type GivenUp, type PendingEdit } from './pending-edits';
import { seatOfPath } from './score-seats';

/** A write that failed: what it carried, and may have stored all the same. */
export interface FailedWrite {
  paths: readonly string[];
  state: TournamentState;
  edits: readonly PendingEdit[];
}

/** A value a failed write sent and that was set back since. */
interface SetBack {
  path: string;
  /** The states that hold the value that was sent and the one wanted instead. */
  sent: TournamentState;
  wanted: TournamentState;
  /** The patches sent since, and whether one of them was answered as saved. */
  later: Set<string>;
  saved: boolean;
}

const overlaps = (first: string, second: string) =>
  first === second || first.startsWith(`${second}/`) || second.startsWith(`${first}/`);

/**
 * Which paths of the pending changes are set back while a failed write is waiting to be settled: `now` holds there
 * what `base` does, and no patch still on its way writes them. Applied to a newer tournament again, the change and the
 * change back would write the old value over what another admin stored meanwhile.
 */
export function setBackSince(
  writes: readonly (FailedWrite & { failed?: boolean })[],
  base: TournamentState,
  now: TournamentState,
): (path: string) => boolean {
  if (!writes.some((write) => write.failed)) return () => false;
  const onTheirWay = writes.filter((write) => !write.failed).flatMap((write) => write.paths);
  return (path) => holds(base, now, [path]) && !onTheirWay.some((other) => overlaps(other, path));
}

/** A set-back value that stays as it was sent: a score is named, anything else is a dropped change. */
function tellSetBack({ path, sent, wanted }: SetBack, givenUp: GivenUp): void {
  const [map, key] = path.split('/');
  if (map !== 'scores' && map !== 'finalScores') {
    givenUp.changeDropped = true;
    return;
  }
  const value = wanted[map]?.[key];
  givenUp.lateScores.push({
    key,
    value: typeof value === 'number' ? value : null,
    reason: 'set-back',
    unit: null,
    ...seatOfPath(sent, path),
  });
}

/** The values set back after a failed write, each kept until a snapshot tells what became of the one sent. */
export class SetBacks {
  private readonly byPath = new Map<string, SetBack>();

  /** Notes what a failed write sent and `now` has set back to what `base` holds. */
  note(
    failed: readonly FailedWrite[],
    pending: readonly PendingEdit[],
    base: TournamentState,
    now: TournamentState,
  ): void {
    for (const write of failed) {
      const since = pending.filter((edit) => !write.edits.includes(edit)).flatMap((edit) => edit.paths);
      for (const path of write.paths) {
        if (holds(write.state, now, [path]) || !holds(base, now, [path])) continue;
        if (!since.some((other) => overlaps(other, path))) continue;
        const known = this.byPath.get(path) ?? { later: new Set<string>(), saved: false };
        this.byPath.set(path, { ...known, path, sent: write.state, wanted: now });
      }
    }
  }

  /** A patch is about to be sent: what it writes again is no longer waiting to be judged. */
  sending(id: string, paths: readonly string[]): void {
    paths.forEach((path) => this.byPath.delete(path));
    this.byPath.forEach((entry) => entry.later.add(id));
  }

  saved(id: string): void {
    this.byPath.forEach((entry) => (entry.saved ||= entry.later.has(id)));
  }

  /** What the admin has changed again is not judged any more. */
  forgetChanged(previous: TournamentState, next: TournamentState): void {
    [...this.byPath.keys()]
      .filter((path) => !holds(previous, next, [path]))
      .forEach((path) => this.byPath.delete(path));
  }

  /**
   * Judges, once, the values nothing was sent after, and those `stored` has a later patch of (`landed`, or one saved
   * before). One whose sent value is stored is told, unless that write is `proven` ours and nothing was sent since:
   * then the change back is applied again.
   */
  judge(stored: TournamentState, landed: ReadonlySet<string>, proven: boolean): GivenUp {
    const givenUp: GivenUp = { lateScores: [], changeDropped: false };
    for (const entry of [...this.byPath.values()]) {
      const sentSince = entry.later.size > 0;
      if (sentSince && !entry.saved && ![...entry.later].some((id) => landed.has(id))) continue;
      this.byPath.delete(entry.path);
      if (!sentSince && proven) continue;
      if (holds(stored, entry.sent, [entry.path])) tellSetBack(entry, givenUp);
    }
    return givenUp;
  }

  clear(): void {
    this.byPath.clear();
  }
}
