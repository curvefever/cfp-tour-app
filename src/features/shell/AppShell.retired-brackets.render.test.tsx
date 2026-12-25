// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadStored } from '../../domain/tournament/__tests__/old-tournaments-pins';
import { rosterFor, testRuntime } from '../../domain/tournament/__tests__/test-fixtures';
import { generateTournament } from '../../domain/tournament/generation';
import { createDefaultSetup, createDefaultTournamentState } from '../../domain/tournament/state-defaults';
import type { ActiveTab, PersistedSetup, TournamentState } from '../../domain/tournament/types';
import { normalizePersistedSetup } from '../../lib/persistence/live-state';
import { renderApp, tabsFor } from '../../test-support/test-app';
import { settingsFromSnapshot } from '../admin/copy-settings/past-tournament-settings';
import { marshalForFirebase } from '../sync/firebase-marshal';
import { decodeStoredSetup, SetupSync, type SetupTransport } from '../sync/setup-sync';
import { cleanSetup } from '../tournaments/tournament-lifecycle.shared';
import type { FixtureTournament } from '../../../e2e/screens/fixtures';

// jsdom has no layout engine: the few browser APIs the tabs read are stubbed with their "nothing matches" answers.
window.matchMedia ??= (query) =>
  ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }) as unknown as MediaQueryList;

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

/** The brackets no longer in the app, upper and lower and Kings Valley: what a stored tournament and a stored Setup form still do. */

const STORED = [
  { name: 'upper-lower-31-table', status: 'published' },
  { name: 'upper-lower-31-table-v1', status: 'published' },
  { name: 'upper-lower-37-bracket', status: 'published' },
  { name: 'upper-lower-1v1-uneven-wins-finished', status: 'finished' },
] as const;

const frozenFile = (name: string) =>
  resolve(process.cwd(), `src/domain/tournament/__tests__/retired-brackets/${name}.json`);

const fixtureOf = ({
  name,
  status,
}: Pick<FixtureTournament, 'status'> & { name: string }): FixtureTournament => ({
  id: name,
  state: loadStored(JSON.parse(readFileSync(frozenFile(name), 'utf8'))),
  status,
  tabs: [],
});

/** A form as one tournament stored it: the two numbers upper and lower typed are still in it. */
const STORED_FORM = {
  ...createDefaultSetup({ poolingPhase: 'qual-table', qualAdv: '16' }),
  scheduleLogic: 'upper-lower',
  upperLowerAdvance: '24',
  upperLowerUpper: '8',
};

const withoutOldFields = (setup: PersistedSetup) => {
  expect(setup.scheduleLogic).toBe('layered');
  expect(Object.keys(setup)).not.toContain('upperLowerAdvance');
  expect(Object.keys(setup)).not.toContain('upperLowerUpper');
};

describe.each(STORED)('the stored tournament $name', (stored) => {
  const fixture = fixtureOf(stored);
  const show = (tab: ActiveTab) => renderApp(fixture, { role: 'admin', tab });

  it('lists its Bracket, Rankings and Admin tabs', () => {
    const keys = tabsFor(fixture, 'admin').map((tab) => tab.key);
    expect(keys).toEqual(expect.arrayContaining(['bracket', 'rankings', 'admin']));
  });

  it('draws its Bracket, with its bracket rounds', () => {
    const text = show('bracket').container.textContent;
    const names = fixture.state.rounds.flatMap((round) => (round.isWaterfall ? [round.customLabel] : []));
    // A decided bracket folds its early rounds away: the last three are on screen whatever has been played.
    const last = names.slice(-3);
    expect(last).toHaveLength(3);
    for (const name of last) expect(text).toContain(name);
  });

  it('draws its Rankings, every player in them', () => {
    const text = show('rankings').container.textContent;
    for (const player of fixture.state.players as string[]) expect(text).toContain(player);
  });

  it('recaps its settings as an upper and lower bracket', () => {
    const view = show('admin');
    expect(view.container.textContent).toContain('Upper and lower bracket');
    expect(view.container.textContent).not.toContain('Advance to bracket');
  });
});

/** Each with the stripes its exit chips draw: green up or through, yellow stays, orange down, red out. */
const KINGS_VALLEY = [
  {
    name: 'kings-valley-2v2v2v2-37-table',
    status: 'published',
    tones: [],
  },
  {
    name: 'kings-valley-2v2v2v2-37-ladder',
    status: 'published',
    tones: ['green', 'yellow', 'orange', 'red'],
  },
  {
    name: 'kings-valley-1v1-13-ladder',
    status: 'published',
    tones: ['green', 'orange', 'red'],
  },
  {
    name: 'kings-valley-31-finished',
    status: 'finished',
    // Its decided ladder rounds are folded away.
    tones: ['green', 'yellow', 'red'],
  },
] as const;

const unitNames = (state: TournamentState): string[] =>
  state.players.map((unit) => (typeof unit === 'string' ? unit : unit.teamName));

describe.each(KINGS_VALLEY)('the stored tournament $name', (stored) => {
  const fixture = fixtureOf(stored);
  const show = (tab: ActiveTab) => renderApp(fixture, { role: 'admin', tab });

  it('lists its Bracket, Rankings and Admin tabs', () => {
    const keys = tabsFor(fixture, 'admin').map((tab) => tab.key);
    expect(keys).toEqual(expect.arrayContaining(['bracket', 'rankings', 'admin']));
  });

  it('draws its Bracket, with the stripes of its exit chips', () => {
    const { container } = show('bracket');
    for (const tone of stored.tones) {
      expect(container.querySelector(`span[aria-hidden="true"].w-1.bg-cfp-${tone}`), tone).not.toBeNull();
    }
    expect(container.textContent).toContain('Round 1');
  });

  it('draws its Rankings, every unit in them', () => {
    const text = show('rankings').container.textContent;
    for (const name of unitNames(fixture.state)) expect(text).toContain(name);
  });

  it('recaps its settings as Kings Valley', () => {
    expect(show('admin').container.textContent).toContain('Kings Valley');
  });
});

describe('Next Round on a stored Kings Valley', () => {
  it('says why it does not go on', () => {
    window.confirm = () => true;
    const fixture = fixtureOf({ name: 'kings-valley-2v2v2v2-37-ladder', status: 'published' });
    renderApp(fixture, { role: 'admin', tab: 'bracket' });
    fireEvent.click(screen.getByRole('button', { name: /Next Round/ }));
    expect(document.body.textContent).toContain('this tournament can be viewed, but not played on.');
  });
});

describe('a stored form that names Kings Valley', () => {
  const form = { ...createDefaultSetup(), scheduleLogic: 'kings-valley' as const };

  it('reads as the ladder wherever a form is read, its snapshot left as it was', () => {
    expect(decodeStoredSetup(marshalForFirebase(form)).scheduleLogic).toBe('ladder');
    expect(normalizePersistedSetup(form).scheduleLogic).toBe('ladder');
    expect(cleanSetup(form).scheduleLogic).toBe('ladder');
    const copied = settingsFromSnapshot({ settings: form, title: 'Past' });
    if (!copied.ok) throw new Error(copied.reason);
    expect(copied.settings.scheduleLogic).toBe('ladder');
    expect(form.scheduleLogic).toBe('kings-valley');
  });
});

describe('a stored form that names upper and lower', () => {
  it('reads as the layered bracket wherever a form is read', () => {
    withoutOldFields(decodeStoredSetup(marshalForFirebase(STORED_FORM)));
    withoutOldFields(normalizePersistedSetup(STORED_FORM));
    withoutOldFields(cleanSetup(STORED_FORM));
  });

  it('is copied from a past tournament as the layered bracket, its snapshot left as it was', () => {
    const snapshot = { settings: STORED_FORM, title: 'Past' };
    for (const result of [settingsFromSnapshot(snapshot), settingsFromSnapshot(snapshot, STORED_FORM)]) {
      if (!result.ok) throw new Error(result.reason);
      expect(result.settings.scheduleLogic).toBe('layered');
    }
    expect(snapshot.settings.scheduleLogic).toBe('upper-lower');
  });

  it('is not written back until a field is edited, and then only that field', async () => {
    vi.useFakeTimers();
    const transport: SetupTransport = {
      update: vi.fn(async () => {}),
      subscribe: vi.fn((_id: string, onValue: (payload: unknown) => void) => {
        onValue(marshalForFirebase(STORED_FORM));
        return vi.fn();
      }),
    };
    let form = createDefaultSetup();
    const sync = new SetupSync(form, {
      transport,
      onRemote: (setup) => (form = setup),
      onError: () => {},
    });
    sync.configure('t1');
    await vi.advanceTimersByTimeAsync(10_000);
    expect(form.scheduleLogic).toBe('layered');
    expect(transport.update).not.toHaveBeenCalled();
    sync.updateLocal(form, { ...form, qualAdv: '24' });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(transport.update).toHaveBeenCalledWith('t1', { qualAdv: '24' });
    sync.dispose();
    vi.useRealTimers();
  });

  it('generates a layered bracket', () => {
    const form = decodeStoredSetup(marshalForFirebase(STORED_FORM));
    const state: TournamentState = createDefaultTournamentState({
      confirmedCount: 31,
      players: rosterFor(form.gameFormat, 31),
    });
    expect(generateTournament(state, form, testRuntime()).status).toBe('generated');
  });

  it('shows no upper and lower refusal on the Setup tab', () => {
    const form = decodeStoredSetup(marshalForFirebase(STORED_FORM));
    const draft: FixtureTournament = {
      id: 'draft',
      state: createDefaultTournamentState({
        confirmedCount: 31,
        players: rosterFor(form.gameFormat, 31),
      }),
      status: 'published',
      setup: form,
      tabs: [],
    };
    const view = renderApp(draft, { role: 'admin', tab: 'admin' });
    expect(view.container.textContent).toContain('Layered bracket');
    expect(view.container.textContent).not.toMatch(/upper and lower/i);
  });
});
