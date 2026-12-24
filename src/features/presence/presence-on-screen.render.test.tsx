// @vitest-environment jsdom
import {
  afterSyncDelay,
  presenceSubscribed,
  pushPresence,
  renderProviderApp,
} from '../../test-support/provider-app';
import { act, fireEvent, type RenderResult, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { settle, type AppRole } from '../../test-support/test-app';
import {
  fixtureTournaments,
  loadedState,
  storedState,
  type FixtureTournament,
} from '../../../e2e/screens/fixtures';
import { roundNoteRows } from '../../domain/tournament/round-notes';
import { PRESENCE_LEAVE_DELAY_MS } from './presence-sender';
import { setSetupPresence } from './presence.server-fns';

function fixtureOf(id: string): FixtureTournament {
  return fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
}

const quarters = fixtureOf('ffa37-quarters');
const drawn = fixtureOf('drawn-ffa-31');
const teams = fixtureOf('upcoming-teams-13');

const ROSTER_BOXES = [
  ['#cfg-roster', 'roster'],
  ['#cfg-reserves', 'reserves'],
  ['#cfg-reserve-individuals', 'reserveIndividuals'],
] as const;

const textBox = (view: RenderResult, id: string) =>
  view.container.querySelector<HTMLTextAreaElement>(id) as HTMLTextAreaElement;

async function open(fixture: FixtureTournament, tab: string, role: AppRole = 'admin') {
  const view = renderProviderApp({ fixtures: [fixture], role, address: `?t=${fixture.id}` });
  await settle();
  const tabs = view.getByRole('navigation', { name: 'Tournament sections' });
  fireEvent.click(within(tabs).getByRole('button', { name: tab }));
  await settle();
  return view;
}

/** The score boxes of the round in play, by the field each announces. */
function scoreBoxes(view: RenderResult): Map<string, HTMLInputElement[]> {
  const boxes = new Map<string, HTMLInputElement[]>();
  for (const box of view.container.querySelectorAll<HTMLInputElement>('input[data-presence-field]')) {
    const field = box.dataset.presenceField as string;
    boxes.set(field, [...(boxes.get(field) ?? []), box]);
  }
  return boxes;
}

/** The fields announced so far, `null` for a withdrawal. */
const announced = () => vi.mocked(setSetupPresence).mock.calls.map(([call]) => call.data.field);

async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('who is typing in a room', () => {
  it("shows another admin's name on the room's header, then two names, never one's own", async () => {
    const view = await open(quarters, 'Bracket');
    const [field] = [...scoreBoxes(view).keys()];
    expect(field).toMatch(/^scores\.r\d+\.rm1$/);

    pushPresence([['Alex', field]]);
    expect(view.getByRole('note', { name: 'Alex is editing' }).textContent).toBe('Alex');

    pushPresence([
      ['Sam', field],
      ['Alex', field],
    ]);
    expect(view.getByRole('note', { name: 'Alex and Sam are editing' }).textContent).toBe('Alex, Sam');

    // The announcement under this admin's own account id is not shown to them.
    pushPresence([['test-host', field]]);
    expect(view.queryByRole('note')).toBeNull();
  });

  it('announces a room once while its boxes are tabbed through', async () => {
    const view = await open(quarters, 'Bracket');
    const [[first, boxes], [second, others]] = [...scoreBoxes(view)];
    for (const box of boxes) {
      fireEvent.focus(box);
      fireEvent.blur(box);
    }
    fireEvent.focus(others[0]);
    await pass(PRESENCE_LEAVE_DELAY_MS * 2);
    expect(announced()).toEqual([first, second]);
    fireEvent.blur(others[0]);
    await pass(PRESENCE_LEAVE_DELAY_MS);
    expect(announced()).toEqual([first, second, null]);
  });

  it("shows on the Final's header", async () => {
    const view = await open(fixtureOf('ffa37-final-complete'), 'Bracket');
    pushPresence([['Alex', 'scores.final']]);
    const card = view.getByRole('note', { name: 'Alex is editing' }).closest('.outline-2') as HTMLElement;
    expect(within(card).getByRole('heading').textContent).toBe('Final');
  });

  it('shows in the strip above the rows of a one-room round without a header', async () => {
    const view = await open(fixtureOf('upper-lower-37'), 'Bracket');
    // One admin per round's first room, each under a name of their own.
    pushPresence(Array.from({ length: 30 }, (_, round) => [`Admin ${round}`, `scores.r${round}.rm1`]));
    const headerless = view
      .getAllByRole('note')
      .filter((note) => !(note.closest('.outline-2') as HTMLElement).querySelector('h3'));
    expect(headerless.length).toBeGreaterThan(0);
  });

  it('announces the Final from its score boxes', async () => {
    const view = await open(fixtureOf('ffa37-final-complete'), 'Bracket');
    const [[field, boxes]] = [...scoreBoxes(view)];
    fireEvent.focus(boxes[0]);
    await pass(PRESENCE_LEAVE_DELAY_MS);
    expect(field).toBe('scores.final');
    expect(announced()).toEqual(['scores.final']);
  });

  it('stops while an admin views as a spectator, without the page being mounted again', async () => {
    const view = await open(quarters, 'Bracket');
    const page = view.container.querySelector('#view-bracket');
    fireEvent.click(view.getByRole('button', { name: /Signed in/ }));
    fireEvent.click(view.getByRole('menuitem', { name: 'View as spectator' }));
    await settle();
    expect(presenceSubscribed()).toBe(false);
    expect(view.container.querySelector('#view-bracket')).toBe(page);
    fireEvent.click(view.getByRole('button', { name: /Back to admin view/ }));
    await settle();
    expect(presenceSubscribed()).toBe(true);
    expect(view.container.querySelector('#view-bracket')).toBe(page);
  });

  it('subscribes to nothing for a viewer', async () => {
    const view = await open(quarters, 'Bracket', 'viewer');
    expect(presenceSubscribed()).toBe(false);
    expect(view.queryByRole('note')).toBeNull();
  });
});

describe('the lock on a long text', () => {
  const rosterBox = (view: RenderResult) =>
    view.container.querySelector<HTMLTextAreaElement>('#cfg-roster') as HTMLTextAreaElement;
  const editAnyway = (view: RenderResult) => view.queryByRole('button', { name: 'Edit anyway' });

  it('shuts the box while another admin is in it, and opens it when they leave', async () => {
    const view = await open(drawn, 'Admin');
    expect(rosterBox(view).disabled).toBe(false);
    pushPresence([['Alex', 'roster']]);
    expect(rosterBox(view).disabled).toBe(true);
    expect(view.getByText('Alex is editing')).toBeTruthy();
    expect(editAnyway(view)).toBeTruthy();
    pushPresence([]);
    expect(rosterBox(view).disabled).toBe(false);
    expect(editAnyway(view)).toBeNull();
  });

  it('"Edit anyway" opens the box with the cursor in it, until the box is left', async () => {
    const view = await open(drawn, 'Admin');
    pushPresence([['Alex', 'roster']]);
    fireEvent.click(editAnyway(view) as HTMLElement);
    expect(rosterBox(view).disabled).toBe(false);
    expect(document.activeElement).toBe(rosterBox(view));
    expect(view.getByText('Alex is editing')).toBeTruthy();
    act(() => rosterBox(view).blur());
    expect(rosterBox(view).disabled).toBe(true);
  });

  it('leaves the box open to an admin already in it', async () => {
    const view = await open(drawn, 'Admin');
    act(() => rosterBox(view).focus());
    pushPresence([['Alex', 'roster']]);
    expect(rosterBox(view).disabled).toBe(false);
    expect(editAnyway(view)).toBeNull();
    expect(view.getByText('Alex is editing')).toBeTruthy();
  });

  it('shuts one note and not its neighbour, and the rules text on its own field', async () => {
    const view = await open(drawn, 'Admin');
    const box = (id: string) => view.container.querySelector<HTMLTextAreaElement>(id) as HTMLTextAreaElement;
    pushPresence([['Alex', 'info.roundNotes.0']]);
    expect(box('#info-round-note-0').disabled).toBe(true);
    expect(box('#info-round-note-1').disabled).toBe(false);
    expect(box('#info-rules-text').disabled).toBe(false);
    pushPresence([['Alex', 'info.rulesText']]);
    expect(box('#info-round-note-0').disabled).toBe(false);
    expect(box('#info-rules-text').disabled).toBe(true);
  });
});

describe('a long text and the admin in it', () => {
  it.each([
    [drawn, '#info-rules-text', 'info.rulesText'],
    [drawn, '#info-round-note-0', 'info.roundNotes.0'],
    ...ROSTER_BOXES.map(([id, field]) => [teams, id, field] as const),
  ] as const)('keeps %s %s open under the cursor, and shuts it once left', async (fixture, id, field) => {
    const view = await open(fixture, 'Admin');
    act(() => textBox(view, id).focus());
    pushPresence([['Alex', field]]);
    expect(textBox(view, id).disabled).toBe(false);
    act(() => textBox(view, id).blur());
    expect(textBox(view, id).disabled).toBe(true);
  });

  it('shuts each roster box for its own field alone, with its own button', async () => {
    const view = await open(teams, 'Admin');
    for (const [id, field] of ROSTER_BOXES) {
      pushPresence([['Alex', field]]);
      expect(ROSTER_BOXES.filter(([other]) => textBox(view, other).disabled)).toEqual([[id, field]]);
      fireEvent.click(view.getByRole('button', { name: 'Edit anyway' }));
      expect(document.activeElement).toBe(textBox(view, id));
      act(() => textBox(view, id).blur());
    }
  });

  it('locks a roster box again that was removed under the cursor and shown again', async () => {
    const view = await open(teams, 'Admin');
    const format = view.container.querySelector('#cfg-game-format') as HTMLSelectElement;
    const teamFormat = format.value;
    act(() => textBox(view, '#cfg-reserve-individuals').focus());

    // Removed while focused: no blur comes.
    fireEvent.change(format, { target: { value: 'ffa' } });
    expect(textBox(view, '#cfg-reserve-individuals')).toBeNull();
    fireEvent.change(format, { target: { value: teamFormat } });
    pushPresence([['Alex', 'reserveIndividuals']]);

    expect(textBox(view, '#cfg-reserve-individuals').disabled).toBe(true);
  });

  /** The stored tournament as published or finished. */
  const withStatus = (status: 'published' | 'finished') => {
    const stored = storedState(drawn) as { lifecycle?: object };
    return { ...stored, lifecycle: { ...stored.lifecycle, status } };
  };

  it.each([
    ['#info-rules-text', 'info.rulesText'],
    ['#info-round-note-0', 'info.roundNotes.0'],
  ])('locks %s again after a finish and a reopen that sent no blur', async (id, field) => {
    const view = await open(drawn, 'Admin');
    act(() => textBox(view, id).focus());

    view.sync.pushRemote(withStatus('finished'));
    expect(textBox(view, id).disabled).toBe(true);
    view.sync.pushRemote(withStatus('published'));
    pushPresence([['Alex', field]]);

    expect(textBox(view, id).disabled).toBe(true);
  });

  it('shows who is in a note under it, with a button that opens it', async () => {
    const view = await open(drawn, 'Admin');
    pushPresence([['Alex', 'info.roundNotes.0']]);
    const card = within(textBox(view, '#info-round-note-0').closest('.bg-surface-low') as HTMLElement);
    expect(card.getByText('Alex is editing')).toBeTruthy();
    fireEvent.click(card.getByRole('button', { name: 'Edit anyway' }));
    expect(textBox(view, '#info-round-note-0').disabled).toBe(false);
    expect(document.activeElement).toBe(textBox(view, '#info-round-note-0'));
  });

  /** The stored tournament with these as its rules text and first round note. */
  function storedWith(rulesText: string, note: string) {
    const state = loadedState(drawn);
    const [round] = roundNoteRows(state, state.info);
    const stored = storedState(drawn) as { info?: object };
    return { ...stored, info: { ...stored.info, rulesText, roundNotes: { [round.name]: note } } };
  }

  const TEXTS = [
    ['#info-rules-text', 'info.rulesText'],
    ['#info-round-note-0', 'info.roundNotes.0'],
  ] as const;

  it.each(TEXTS)(
    'sends nothing from %s opened and left unchanged, and shows the newer text',
    async (id, field) => {
      const view = renderProviderApp({ fixtures: [drawn], role: 'admin', address: `?t=${drawn.id}` });
      await settle();
      fireEvent.click(view.getByRole('button', { name: 'Admin' }));
      await settle();
      pushPresence([['Alex', field]]);
      fireEvent.click(view.getByRole('button', { name: 'Edit anyway' }));
      view.sync.pushRemote(storedWith('Alex wrote this', 'Alex noted this'));
      act(() => textBox(view, id).blur());
      await afterSyncDelay();
      expect(view.sync.update).not.toHaveBeenCalled();
      expect(textBox(view, id).value).toMatch(/^Alex /);
    },
  );

  it.each(TEXTS)('saves what was typed in %s over a newer text: the last save wins', async (id) => {
    const view = renderProviderApp({ fixtures: [drawn], role: 'admin', address: `?t=${drawn.id}` });
    await settle();
    fireEvent.click(view.getByRole('button', { name: 'Admin' }));
    await settle();
    act(() => textBox(view, id).focus());
    fireEvent.change(textBox(view, id), { target: { value: 'My own text' } });
    view.sync.pushRemote(storedWith('Alex wrote this', 'Alex noted this'));
    act(() => textBox(view, id).blur());
    await afterSyncDelay();
    expect(JSON.stringify(view.sync.update.mock.calls)).toContain('My own text');
    expect(textBox(view, id).value).toBe('My own text');
  });
});
