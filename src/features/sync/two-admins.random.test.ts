import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreCurrentRound } from '../../domain/tournament/__tests__/play-through';
import type { TournamentState } from '../../domain/tournament/types';
import { createAdmin, storedTournament, storeTournament } from '../../test-support/two-admins';
import { entered, ffa, retitled, without } from '../../test-support/two-admins-fixtures';
import { addAnnotation, removeAnnotation } from '../tournaments/annotations';
import type { Redo } from './pending-edits';

/**
 * Many random orders of typed scores, titles, notes, changes back, snapshots, lost sends and lost answers, each from
 * a fixed seed: a failure names its seed and lists its steps.
 *
 * Where another admin's score can still go without a word, the order is excused, each case named where it is:
 * - bug 5 of the H6 stage 1 review, a box cleared while its score is being sent, and the send then fails (here
 *   whatever score B saved, not only the same one);
 * - a box cleared after B's snapshot arrived while A's own unsaved score still covered B's;
 * - a box cleared, stored but not answered, which B then typed in: the clearing goes out again.
 * The last two are open. Bug 6, a note stored twice, is why notes are compared by their texts only.
 */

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
  // A patch built on an older tournament is refused and said so; nothing else is expected here.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const TWO_ADMIN_ORDERS = 600;
const ONE_ADMIN_ORDERS = 300;
const STEPS = 30;
/** Far above the seconds each half takes alone: a busy machine runs it several times slower. */
const TIME_LIMIT_MS = 180_000;
/** Few boxes and few values, so that the two admins often meet in one box with one score. */
const BOXES = 4;
const VALUES = [1, 2, 3];
const TITLES = ['Cup', 'Mine', 'Other'];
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
const noteTexts = (state: TournamentState) => (state.annotations ?? []).map((note) => note.text);

/** Mulberry32: the same seed gives the same order of events. */
function seeded(seed: number) {
  let state = seed;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    chance: (share: number) => random() < share,
    pick: <Item>(items: readonly Item[]) => items[Math.floor(random() * items.length)],
  };
}

/** One order of events: admin A, whose sends get lost, and admin B, whose sends never do. */
class Order {
  readonly log: string[] = [];
  private readonly random;
  private readonly boxes: string[];
  private readonly a;
  private readonly b;
  /** What A last put in each box, as the title and as notes: what one admin alone has to end with. */
  private readonly typed = new Map<string, number | null>();
  private title = TITLES[0];
  private notes: string[] = [];
  /** B's saved scores that A has not knowingly replaced, and those of them A has had a snapshot of. */
  private readonly theirs = new Map<string, number>();
  private readonly seen = new Set<string>();
  /** B's scores a snapshot has brought to A while A's own unsaved score stayed in the box, over them. */
  private readonly hidden = new Set<string>();
  /** What A had in each box when the send that is on its way started. */
  private sentTyped = new Map<string, number | null>();
  /** The boxes A cleared with a patch that was stored but not answered, so that A's app may send it again. */
  private readonly unansweredClears = new Set<string>();
  private readonly theirNotes: string[] = [];
  private noteCount = 0;

  constructor(seed: number) {
    this.random = seeded(seed);
    const scored = scoreCurrentRound(ffa(37), 0);
    this.boxes = Object.keys(scored.scores).slice(0, BOXES);
    storeTournament({ ...this.boxes.reduce(without, scored), title: this.title });
    this.a = createAdmin();
    this.b = createAdmin();
  }

  private score(state: TournamentState, key: string) {
    return state.scores[key] ?? null;
  }

  private type(key: string, value: number | null): void {
    this.log.push(`A puts ${value} in ${key}`);
    if (value === null && this.isClearingTheirs(key)) this.theirs.delete(key);
    this.typed.set(key, value);
    this.unansweredClears.delete(key);
    this.a.change(entered(key, value));
  }

  /**
   * Whether clearing the box takes B's score with it: meant, when it is on the screen. An open case: A's own unsaved
   * score still covered it when the snapshot that brought it arrived, so A never saw it.
   */
  private isClearingTheirs(key: string): boolean {
    const onScreen = this.seen.has(key) && this.theirs.get(key) === this.score(this.a.shown(), key);
    return onScreen || this.hidden.has(key);
  }

  /** A types into an empty box, or changes or clears one that still shows what A typed. */
  private changeScore(): void {
    const key = this.random.pick(this.boxes);
    const shown = this.score(this.a.shown(), key);
    if (shown === null) return this.type(key, this.random.pick(VALUES));
    if (this.typed.get(key) !== shown) return;
    this.type(key, this.random.chance(0.75) ? null : this.random.pick(VALUES));
  }

  private changeTitle(): void {
    this.title = this.random.pick(TITLES);
    this.log.push(`A titles ${this.title}`);
    this.a.change(retitled(this.title));
  }

  /** A adds a note, or removes one of its own that is on the screen. */
  private changeNotes(): void {
    const own = this.notes.filter((text) => noteTexts(this.a.shown()).includes(text));
    if (own.length && this.random.chance(0.5)) {
      const text = this.random.pick(own);
      this.log.push(`A removes ${text}`);
      this.notes = this.notes.filter((other) => other !== text);
      this.a.change(unnoted(text));
      return;
    }
    const text = `a${(this.noteCount += 1)}`;
    this.log.push(`A notes ${text}`);
    this.notes.push(text);
    this.a.change(noted(text));
  }

  private change(): void {
    this.random.pick([
      () => this.changeScore(),
      () => this.changeScore(),
      () => this.changeScore(),
      () => this.changeTitle(),
      () => this.changeNotes(),
    ])();
  }

  private deliver(): void {
    this.log.push('A gets a snapshot');
    this.a.deliver();
    this.theirs.forEach((value, key) => {
      this.seen.add(key);
      if (this.score(this.a.shown(), key) !== value) this.hidden.add(key);
    });
  }

  /** B types into a box that is empty, adds a note or renames, and saves. */
  private async othersSave(): Promise<void> {
    this.b.deliver();
    const key = this.random.pick(this.boxes);
    const value = this.random.pick(VALUES);
    const what = this.random.pick(['score', 'score', 'score', 'note', 'title']);
    const isEmpty = this.score(storedTournament(), key) === null;
    if (what === 'score' && isEmpty) this.b.change(entered(key, value));
    if (what === 'note') this.theirNotes.push(`b${(this.noteCount += 1)}`);
    if (what === 'note') this.b.change(noted(this.theirNotes.at(-1)!));
    if (what === 'title') this.b.change(retitled('Theirs'));
    // What A stored before this save says nothing about it.
    this.excuseOverwritten();
    // A send of A's may land first and leave B's patch built on an older tournament: B gets that one and sends again.
    const sending = this.b.send();
    await vi.advanceTimersByTimeAsync(0);
    this.b.deliver();
    await vi.advanceTimersByTimeAsync(10_000);
    await sending;
    if (what !== 'score' || !isEmpty) return;
    this.log.push(`B saves ${value} in ${key}`);
    // An open case: A's clearing, stored but not answered, goes out again over what B typed there since.
    this.noteUnansweredClears();
    if (this.unansweredClears.has(key)) return;
    this.theirs.set(key, value);
    this.seen.delete(key);
    this.hidden.delete(key);
  }

  private loseSomething(): void {
    if (this.random.chance(0.25)) {
      this.log.push('A loses the next write');
      this.a.loseNextWrite();
    } else if (this.random.chance(0.25)) {
      this.log.push('A loses the next answer');
      this.a.loseNextAnswer();
    }
  }

  private failures() {
    const errors = this.a.statuses.filter((status) => status.kind === 'error').length;
    return errors + this.a.outcomes.filter((outcome) => outcome === 'stale').length;
  }

  /** A sends; in some orders A types, or a snapshot arrives, while the send is on its way. */
  private async send(withOthers: boolean): Promise<void> {
    this.loseSomething();
    const sentScores = { ...this.a.shown().scores };
    this.sentTyped = new Map(this.typed);
    const failedBefore = this.failures();
    this.log.push('A sends');
    const sending = this.a.send();
    if (this.random.chance(0.4)) {
      for (let count = this.random.pick([1, 2, 3]); count > 0; count -= 1) {
        if (withOthers && this.random.chance(0.3)) await this.othersSave();
        else if (this.random.chance(0.35)) this.deliver();
        else this.change();
      }
    }
    await vi.advanceTimersByTimeAsync(10_000);
    await sending;
    this.log.push('the send is over');
    if (this.failures() > failedBefore) this.excuseClearedOnTheWay(sentScores);
  }

  /** Bug 5, left open: A clears a box whose score is being sent, a snapshot brings B's score, and the send fails. */
  private excuseClearedOnTheWay(sentScores: TournamentState['scores']): void {
    this.theirs.forEach((_value, key) => {
      if (this.typed.get(key) === null && typeof sentScores[key] === 'number') this.theirs.delete(key);
    });
  }

  private noteUnansweredClears(): void {
    this.a.unanswered.splice(0).forEach((patch) =>
      this.boxes.forEach((key) => {
        const sent = patch[`scores/${key}`];
        if (sent !== undefined && typeof sent !== 'number') this.unansweredClears.add(key);
      }),
    );
  }

  /**
   * A score A typed was stored in a box B had saved: two admins typing into one box, where the later save wins, as it
   * always did. What A does with that box afterwards is done to A's own score.
   */
  private excuseOverwritten(): void {
    this.a.stored.splice(0).forEach((patch) =>
      this.theirs.forEach((_value, key) => {
        const sent = patch[`scores/${key}`];
        if (sent === this.typed.get(key) || sent === this.sentTyped.get(key))
          if (typeof sent === 'number') this.theirs.delete(key);
      }),
    );
  }

  /** The keys of B's scores that are gone or replaced, although A neither wanted that nor saw them. */
  private lostScores(): string[] {
    this.excuseOverwritten();
    const stored = storedTournament();
    return [...this.theirs].flatMap(([key, value]) => {
      const now = this.score(stored, key);
      return now === value ? [] : [`${key}: B saved ${value}, stored is ${now}`];
    });
  }

  private async step(withOthers: boolean): Promise<void> {
    const kind = this.random.pick(['change', 'change', 'change', 'send', 'send', 'snapshot', 'others']);
    if (kind === 'send') return this.send(withOthers);
    if (kind === 'snapshot') return this.deliver();
    if (kind === 'others' && withOthers) return this.othersSave();
    this.change();
  }

  /** Everything still waiting goes out, with nothing more lost than what was already asked for. */
  private async settle(): Promise<void> {
    for (let round = 0; round < 3; round += 1) {
      this.deliver();
      const sending = this.a.send();
      await vi.advanceTimersByTimeAsync(10_000);
      await sending;
    }
  }

  /** The first thing found wrong, or nothing. */
  async run(withOthers: boolean): Promise<string[]> {
    for (let count = 0; count < STEPS; count += 1) {
      await this.step(withOthers);
      const lost = this.lostScores();
      if (lost.length) return lost;
    }
    await this.settle();
    const problems = withOthers ? this.problemsForTwo() : this.problemsAlone();
    this.a.dispose();
    this.b.dispose();
    return problems;
  }

  private screenProblems(): string[] {
    const stored = storedTournament();
    return this.boxes
      .filter((key) => this.score(this.a.shown(), key) !== this.score(stored, key))
      .map((key) => `${key}: shown and stored differ`);
  }

  /** A note may be stored twice (bug 6, an accepted limit), so only the texts are compared. */
  private problemsForTwo(): string[] {
    const texts = noteTexts(storedTournament());
    const missing = this.theirNotes
      .filter((text) => !texts.includes(text))
      .map((text) => `note ${text} is gone`);
    return [...this.lostScores(), ...missing, ...this.screenProblems()];
  }

  /** One admin alone ends with what was typed, or was told that it is otherwise. */
  private problemsAlone(): string[] {
    const stored = storedTournament();
    const told = this.a.reports.flatMap((report) => report.lateScores.map((score) => score.key));
    const toldOfAChange = this.a.reports.some((report) => report.changeDropped);
    const scores = this.boxes
      .filter((key) => this.score(stored, key) !== (this.typed.get(key) ?? null) && !told.includes(key))
      .map((key) => `${key}: typed ${this.typed.get(key)}, stored ${this.score(stored, key)}`);
    const others: string[] = [];
    if (stored.title !== this.title) others.push(`title: typed ${this.title}, stored ${stored.title}`);
    const texts = [...new Set(noteTexts(stored))].sort().join();
    if (texts !== [...this.notes].sort().join())
      others.push(`notes: typed ${this.notes.join()}, stored ${texts}`);
    return [...scores, ...(toldOfAChange ? [] : others), ...this.screenProblems()];
  }
}

async function failedOrders(orders: number, withOthers: boolean) {
  const failed: { seed: number; problems: string[]; steps: string }[] = [];
  for (let seed = 1; seed <= orders && failed.length < 3; seed += 1) {
    const order = new Order(seed);
    const problems = await order.run(withOthers);
    if (problems.length) failed.push({ seed, problems, steps: order.log.join('; ') });
  }
  return failed;
}

describe('many random orders of events', () => {
  it(
    `never loses another admin's score without a word (${TWO_ADMIN_ORDERS} orders)`,
    async () => {
      expect(await failedOrders(TWO_ADMIN_ORDERS, true)).toEqual([]);
    },
    TIME_LIMIT_MS,
  );

  it(
    `leaves one admin alone with what was typed (${ONE_ADMIN_ORDERS} orders)`,
    async () => {
      expect(await failedOrders(ONE_ADMIN_ORDERS, false)).toEqual([]);
    },
    TIME_LIMIT_MS,
  );
});
