import { describe, expect, it, vi } from 'vitest';
import { renameIndividual } from '../../domain/tournament/roster-edits';
import { createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { TournamentRound, TournamentState } from '../../domain/tournament/types';
import { marshalForFirebase } from './firebase-marshal';
import { lostBoxScores, mergeRemote, PendingEdits, readStored, type Redo } from './pending-edits';

const NONE: ReadonlySet<string> = new Set();

/** The state shown after `payload` arrives, the scores of the given keys changed here and not yet sent. */
function merged(
  current: TournamentState,
  payload: unknown,
  dirtyScores: string[] = [],
  dirtyFinalScores: string[] = [],
) {
  const stored = readStored(payload);
  if (!stored) return null;
  const previous = { ...current, scores: { ...current.scores }, finalScores: { ...current.finalScores } };
  for (const key of dirtyScores) previous.scores[key] = -1;
  for (const key of dirtyFinalScores) previous.finalScores[key] = -1;
  const edits = new PendingEdits();
  edits.record(previous, current);
  return edits.rebase(current, stored, null, NONE).state;
}

describe('a snapshot over scores not yet sent', () => {
  const current = createDefaultTournamentState({
    scores: { a: 1, b: 2 },
    finalScores: { x: 5 },
    curRound: 3,
  });

  it('is no tournament when the remote value is not an object', () => {
    expect(merged(current, null)).toBeNull();
    expect(merged(current, 'nope')).toBeNull();
    expect(merged(current, [1, 2])).toBeNull();
  });

  it('keeps a dirty score key at its current value and takes remote for a non-dirty one', () => {
    expect(merged(current, { scores: { a: 99, b: 100 } }, ['a'])?.scores).toEqual({ a: 1, b: 100 });
  });

  it('keeps a dirty finalScore key at its current value and takes remote for a non-dirty one', () => {
    expect(merged(current, { finalScores: { x: 999 } }, [], ['x'])?.finalScores).toEqual({ x: 5 });
  });

  it('drops a score key the remote no longer has, unless it was edited here and not yet sent', () => {
    expect(merged(current, { scores: {} }, ['a'])?.scores).toEqual({ a: 1 });
    expect(merged(current, { scores: {} })?.scores).toEqual({});
  });

  it('treats a missing remote scores map as empty', () => {
    const state = merged(current, { curRound: 0 });
    expect(state?.scores).toEqual({});
    expect(state?.finalScores).toEqual({});
  });

  it('keeps a dirty finalScore key the remote lacks, and drops the others', () => {
    const local = createDefaultTournamentState({ finalScores: { x: 5, y: 6 } });
    expect(merged(local, { finalScores: {} }, [], ['x'])?.finalScores).toEqual({ x: 5 });
  });

  it('keeps a score deleted here deleted, even when the remote still has it', () => {
    const local = createDefaultTournamentState({ scores: { b: 2 } });
    expect(merged(local, { scores: { a: 1, b: 2 } }, ['a'])?.scores).toEqual({ b: 2 });
  });

  it('takes every other field from the remote when nothing is waiting for it', () => {
    const state = merged(current, { curRound: 7, title: 'Remote Title' });
    expect(state?.curRound).toBe(7);
    expect(state?.title).toBe('Remote Title');
  });
});

describe('PendingEdits', () => {
  const revision = { draw: 'draw0001', scores: 'score001' };
  const rounds = [{}, {}] as TournamentRound[];
  const base = createDefaultTournamentState({ revision, rounds, scores: { 'r0-rm0-p0': 5 } });
  const drawn = { ...base, revision: { draw: 'draw0002', scores: 'score002' } };

  /** The result when `stored` arrives over one change made on `base`. */
  function after(change: Redo, stored: TournamentState, asFunction = true, ownIds = NONE) {
    const next = change(base);
    const edits = new PendingEdits();
    edits.record(base, next, asFunction ? change : undefined);
    const payload = readStored(marshalForFirebase(stored))!;
    const result = edits.rebase(next, payload, base, ownIds);
    return { ...result, waiting: edits.all().length };
  }

  const reserve: Redo = (current) => ({
    ...current,
    reserveIndividuals: [...current.reserveIndividuals, { name: 'Ana' }],
  });
  const score: Redo = (current) => ({ ...current, scores: { ...current.scores, 'r0-rm0-p1': 3 } });

  it('gives a change of the draw up when the stored draw moved', () => {
    expect(after(reserve, drawn)).toMatchObject({ changeDropped: true, waiting: 0 });
  });

  it('works it out again when the draw that moved was moved from here', () => {
    const result = after(reserve, drawn, true, new Set(['draw0002']));
    expect(result).toMatchObject({ changeDropped: false, waiting: 1 });
    expect(result.state.reserveIndividuals).toEqual([{ name: 'Ana' }]);
  });

  it('keeps a finished state while the scores are those it was worked out from', () => {
    const result = after(reserve, { ...base, title: 'Renamed' }, false);
    expect(result).toMatchObject({ changeDropped: false, waiting: 1 });
    expect(result.state).toMatchObject({ title: 'Renamed', reserveIndividuals: [{ name: 'Ana' }] });
  });

  it('gives a finished state up once another score is stored', () => {
    const scored = { ...base, scores: { ...base.scores, 'r0-rm1-p0': 7 } };
    const result = after(reserve, scored, false);
    expect(result).toMatchObject({ changeDropped: true, waiting: 0 });
    expect(result.state.reserveIndividuals).toEqual([]);
  });

  it('works a function out again over another score', () => {
    const scored = { ...base, scores: { ...base.scores, 'r0-rm1-p0': 7 } };
    expect(after(reserve, scored)).toMatchObject({ changeDropped: false, waiting: 1 });
  });

  it('says nothing about a change given up when what it wanted is stored', () => {
    expect(after(reserve, reserve(drawn))).toMatchObject({ changeDropped: false, waiting: 0 });
  });

  it('gives up a change of the draw that the newer tournament refuses', () => {
    const once: Redo = (current) => (current.title ? current : { ...reserve(current), confirmedCount: 1 });
    expect(after(once, { ...base, title: 'Renamed' })).toMatchObject({ changeDropped: true, waiting: 0 });
  });

  it('gives up a change that throws on the newer tournament', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const throwing: Redo = (current) => {
      if (current.title) throw new Error('no such room');
      return reserve(current);
    };
    expect(after(throwing, { ...base, title: 'Renamed' })).toMatchObject({ changeDropped: true });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reports a score as late once its round is no longer in play', () => {
    const moved = { ...drawn, curRound: 1 };
    const result = after(score, moved);
    expect(result).toMatchObject({
      lateScores: [{ key: 'r0-rm0-p1', value: 3, reason: 'round-closed', unit: null }],
      changeDropped: false,
    });
    expect(result.state.scores).toEqual({ 'r0-rm0-p0': 5 });
  });

  it('keeps a score of a round still in play, whatever else of the draw moved', () => {
    const result = after(score, drawn);
    expect(result).toMatchObject({ lateScores: [], waiting: 1 });
    expect(result.state.scores).toEqual({ 'r0-rm0-p0': 5, 'r0-rm0-p1': 3 });
  });

  it('reports a score as late when the tournament went back to draft', () => {
    const draft = { ...drawn, rounds: [], scores: {} };
    expect(after(score, draft).lateScores).toEqual([
      { key: 'r0-rm0-p1', value: 3, reason: 'round-closed', unit: null },
    ]);
  });

  it('reports a late tie decision as a dropped change', () => {
    const decide: Redo = (current) => ({ ...current, tieResolutions: { 'r0-rm0': 'Ana', 'r0-best': 'Bo' } });
    const before = { ...base, tieResolutions: { 'r1-best': 'Cy' } };
    const edits = new PendingEdits();
    edits.record(before, decide(before), decide);
    const result = edits.rebase(decide(before), { ...drawn, curRound: 1 }, before, NONE);
    expect(result).toMatchObject({ lateScores: [], changeDropped: true });
  });

  it('takes back a field only a given-up change had added', () => {
    const offer: Redo = (current) => ({ ...current, redrawOffer: { round: 1 } as never });
    const result = after(offer, drawn);
    expect(result).toMatchObject({ changeDropped: true });
    expect(result.state).not.toHaveProperty('redrawOffer');
  });

  it('gives a score up once: the next snapshot neither brings it back nor names it again', () => {
    const seats = (first: string) => [[first, 'B'].map((name, index) => ({ name, room: index + 1 }))];
    const drawnSeats = { ...base, players: ['A', 'B', 'C'], assignments: seats('A') as never };
    const both: Redo = (current) => ({
      ...current,
      scores: { ...current.scores, 'r0-rm1-p0': 9, 'r0-rm2-p0': 4 },
    });
    const moved = { ...drawnSeats, assignments: seats('C') as never, revision: drawn.revision };
    const edits = new PendingEdits();
    const next = both(drawnSeats);
    edits.record(drawnSeats, next, both);
    const first = edits.rebase(next, moved, drawnSeats, NONE);
    expect(first.lateScores.map((score) => score.key)).toEqual(['r0-rm1-p0']);

    const second = edits.rebase(first.state, { ...moved, title: 'Renamed' }, moved, NONE);
    expect(second.state.scores).toEqual({ 'r0-rm0-p0': 5, 'r0-rm2-p0': 4 });
    expect(second.lateScores).toEqual([]);
  });

  it('adds no empty map for a set-back path that nothing holds', () => {
    const before = createDefaultTournamentState({
      info: { scheduledAt: null, rulesText: 'Rules', screenshots: [] },
    });
    const added = { ...before, info: { ...before.info, roundNotes: { 1: 'Late' } } } as TournamentState;
    const edits = new PendingEdits();
    // Run again, this change writes nothing: neither side holds its path.
    edits.record(before, added, (current) => current);

    const { state } = edits.rebase(before, before, before, NONE, () => true);

    expect(state.info).not.toHaveProperty('roundNotes');
  });

  it('records an updater React ran twice once', () => {
    const edits = new PendingEdits();
    edits.record(base, score(base), score);
    edits.record(base, score(base), score);
    expect(edits.all()).toHaveLength(1);
  });

  it('records nothing for a change that changes nothing', () => {
    const edits = new PendingEdits();
    edits.record(base, { ...base });
    expect(edits.all()).toEqual([]);
  });

  it('keeps what the current state holds and the stored one does not name', () => {
    const current = createDefaultTournamentState({ title: 'Cup' });
    expect(mergeRemote(current, { curRound: 2 } as TournamentState)).toMatchObject({
      title: 'Cup',
      curRound: 2,
      scores: {},
    });
  });
});

describe('the score lost with a box that goes before it is left', () => {
  const round = (numGames = 1) => ({ roundNum: 1, rooms: [2], numGames }) as unknown as TournamentRound;
  const typedOn = createDefaultTournamentState({
    players: ['Ana', 'Bo'],
    rounds: [round(), round()],
    assignments: [
      [
        { name: 'Ana', room: 1 },
        { name: 'Bo', room: 1 },
      ],
      [],
    ],
    curRound: 0,
  });
  const key = 'r0-rm1-p0';
  const typed = (value: number | null) => ({ ...typedOn, scores: { [key]: value } });
  const closed = { ...typedOn, curRound: 1 };
  const swapped = { ...typedOn, assignments: [[...typedOn.assignments[0]].reverse(), []] };
  const named = (value: number | null, reason: string) => [{ key, value, reason, unit: 'Ana' }];

  it('is named when its round is no longer in play', () => {
    expect(lostBoxScores(typedOn, typed(7), closed, typedOn)).toEqual(named(7, 'round-closed'));
  });

  it('is named when someone else now sits in its seat', () => {
    expect(lostBoxScores(typedOn, typed(7), swapped, typedOn)).toEqual(named(7, 'seat-changed'));
  });

  it('says so when its round was opened by a change that was never stored', () => {
    expect(lostBoxScores(typedOn, typed(7), closed, closed)).toEqual(named(7, 'round-not-opened'));
  });

  it('is named as emptied', () => {
    const fiveStored = { ...typed(5), curRound: 1 };
    expect(lostBoxScores(typed(5), typed(null), fiveStored, typedOn)).toEqual(named(null, 'round-closed'));
  });

  it('says the box closed while its seat can still take it', () => {
    expect(lostBoxScores(typedOn, typed(7), typedOn, typedOn)).toEqual(named(7, 'box-closed'));
  });

  it('names who sits there now once the player was renamed', () => {
    const renamed = renameIndividual(typedOn, 'Ana', 'Anna');
    expect(lostBoxScores(typedOn, typed(7), renamed, typedOn)).toEqual([
      { key, value: 7, reason: 'box-closed', unit: 'Anna' },
    ]);
  });

  it('finds a renamed finalist by the new name', () => {
    const final = createDefaultTournamentState({
      players: ['Ana', 'Bo'],
      rounds: [{ ...round(), isFinal: true }],
      assignments: typedOn.assignments.slice(0, 1),
    });
    const next = { ...final, finalScores: { 'game1-Ana': 7 } };
    const renamed = renameIndividual(final, 'Ana', 'Anna');
    expect(lostBoxScores(final, next, renamed, final)).toEqual([
      { key: 'game1-Anna', value: 7, reason: 'box-closed', unit: 'Anna' },
    ]);
  });

  it('says so when the tournament was finished', () => {
    const finished = { ...typedOn, lifecycle: { status: 'finished' } as TournamentState['lifecycle'] };
    expect(lostBoxScores(typedOn, typed(7), finished, typedOn)).toEqual(named(7, 'finished'));
  });

  it('is not named when the finished tournament holds the value all the same', () => {
    const lifecycle = { status: 'finished' } as TournamentState['lifecycle'];
    expect(lostBoxScores(typedOn, typed(7), { ...typed(7), lifecycle }, typedOn)).toEqual([]);
  });

  it('is not named when the newer tournament already holds the value', () => {
    expect(lostBoxScores(typedOn, typed(7), typed(7), typedOn)).toEqual([]);
  });

  it('is not named when it is stored all the same, or changes nothing', () => {
    expect(lostBoxScores(typedOn, typed(7), { ...closed, scores: { [key]: 7 } }, typedOn)).toEqual([]);
    expect(lostBoxScores(typedOn, typed(null), closed, typedOn)).toEqual([]);
  });
});
