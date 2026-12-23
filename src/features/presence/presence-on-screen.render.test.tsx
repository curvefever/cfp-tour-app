// @vitest-environment jsdom
import { presenceSubscribed, pushPresence, renderProviderApp } from '../../test-support/provider-app';
import { act, fireEvent, type RenderResult, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { settle, type AppRole } from '../../test-support/test-app';
import { fixtureTournaments, type FixtureTournament } from '../../../e2e/screens/fixtures';
import { PRESENCE_LEAVE_DELAY_MS } from './presence-sender';
import { setSetupPresence } from './presence.server-fns';

function fixtureOf(id: string): FixtureTournament {
  return fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
}

const quarters = fixtureOf('ffa37-quarters');
const drawn = fixtureOf('drawn-ffa-31');

async function open(fixture: FixtureTournament, tab: string, role: AppRole = 'admin'): Promise<RenderResult> {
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
