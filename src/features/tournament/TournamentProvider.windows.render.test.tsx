// @vitest-environment jsdom
import { fireEvent, within, type RenderResult } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderProviderApp, traverseHistory } from '../../test-support/provider-app';
import { settle } from '../../test-support/test-app';
import { fixtureTournaments, type FixtureTournament } from '../../../e2e/screens/fixtures';
import { Role } from '../auth/auth.shared';
import { readPageEntry } from './page-entry';

const api = vi.hoisted(() => ({ postJSON: vi.fn() }));
vi.mock('../../lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/api')>()),
  ...api,
}));

// Each test renders the whole app: more than the default five seconds when the suite runs in parallel.
vi.setConfig({ testTimeout: 30_000 });

const fixtureOf = (id: string) =>
  fixtureTournaments().find((fixture) => fixture.id === id) as FixtureTournament;
const quarters = fixtureOf('ffa37-quarters');
// With a second tournament running, a visitor with no link and no memory lands on the list.
const pooling = fixtureOf('ffa37-pooling');

const tabButton = (view: RenderResult, name: string) =>
  within(view.getByRole('navigation', { name: 'Tournament sections' })).getByRole('button', { name });
const isCurrent = (view: RenderResult, name: string) =>
  tabButton(view, name).getAttribute('aria-current') === 'page';

describe('Back with a window open over the page', () => {
  it('closes the schedule on the same tab, and the next Back goes to the tab before', async () => {
    const view = renderProviderApp({ fixtures: [quarters], role: 'viewer', address: `?t=${quarters.id}` });
    await settle();
    expect(isCurrent(view, 'Bracket')).toBe(true);
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    const entries = window.history.length;

    fireEvent.click(view.getByRole('button', { name: /Preview the whole schedule/ }));
    expect(view.getByRole('dialog')).toBeTruthy();
    expect(window.history.length).toBe(entries + 1);

    await traverseHistory(-1);
    expect(view.queryByRole('dialog')).toBeNull();
    expect(isCurrent(view, 'Info')).toBe(true);

    await traverseHistory(-1);
    expect(isCurrent(view, 'Bracket')).toBe(true);
  });

  it('is removed from the history by the Close button, so Back goes straight to the tab before', async () => {
    const view = renderProviderApp({ fixtures: [quarters], role: 'viewer', address: `?t=${quarters.id}` });
    await settle();
    fireEvent.click(tabButton(view, 'Info'));
    await settle();
    fireEvent.click(view.getByRole('button', { name: /Preview the whole schedule/ }));
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    await new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }));
    await settle();
    expect(view.queryByRole('dialog')).toBeNull();
    expect(isCurrent(view, 'Info')).toBe(true);

    await traverseHistory(-1);

    expect(isCurrent(view, 'Bracket')).toBe(true);
  });

  it('returns from the sign-in to Tournaments in one press, after signing in opened Admin', async () => {
    api.postJSON.mockResolvedValue({ username: 'Host', roles: [Role.TOUR_HOST], accessToken: 'token' });
    const view = renderProviderApp({ fixtures: [quarters, pooling], role: 'viewer' });
    await settle();
    expect(isCurrent(view, 'Tournaments')).toBe(true);
    const entries = window.history.length;

    fireEvent.click(view.getByRole('button', { name: 'Log in as admin' }));
    expect(window.history.length).toBe(entries + 1);
    fireEvent.change(view.getByLabelText('Email'), { target: { value: 'host@example.com' } });
    fireEvent.change(view.getByLabelText('Password'), { target: { value: 'secret' } });
    fireEvent.submit(view.getByLabelText('Email').closest('form')!);
    await settle();

    expect(view.queryByRole('dialog')).toBeNull();
    expect(isCurrent(view, 'Admin')).toBe(true);
    expect(window.history.length).toBe(entries + 1);

    await traverseHistory(-1);

    expect(isCurrent(view, 'Tournaments')).toBe(true);
  });

  it('Back closes the sign-in as Cancel does', async () => {
    const view = renderProviderApp({ fixtures: [quarters, pooling], role: 'viewer' });
    await settle();
    fireEvent.click(view.getByRole('button', { name: 'Log in as admin' }));
    expect(view.getByRole('dialog')).toBeTruthy();

    await traverseHistory(-1);

    expect(view.queryByRole('dialog')).toBeNull();
    expect(isCurrent(view, 'Tournaments')).toBe(true);
  });

  it('Back closes the delete question as Cancel does, and leaves the tournament loaded', async () => {
    const draftCup = { ...quarters, status: 'draft' } as unknown as FixtureTournament;
    const view = renderProviderApp({ fixtures: [draftCup], role: 'admin', address: `?t=${quarters.id}` });
    await settle();
    fireEvent.click(view.getByRole('button', { name: 'Delete tournament' }));
    expect(view.getByRole('dialog')).toBeTruthy();

    await traverseHistory(-1);

    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.getByRole('button', { name: 'Delete tournament' })).toBeTruthy();
    expect(window.location.search).toBe(`?t=${quarters.id}`);
  });

  it('after a tournament is deleted from the question, Back shows no window and breaks nothing', async () => {
    const draftCup = { ...quarters, status: 'draft' } as unknown as FixtureTournament;
    const view = renderProviderApp({ fixtures: [draftCup], role: 'admin', address: `?t=${quarters.id}` });
    await settle();
    fireEvent.click(view.getByRole('button', { name: 'Delete tournament' }));
    fireEvent.click(within(view.getByRole('dialog')).getByRole('button', { name: 'Delete' }));
    await settle();
    expect(readPageEntry(window.history.state)?.window).toBeUndefined();

    await traverseHistory(-1);

    expect(view.queryByRole('dialog')).toBeNull();
    expect(view.getByRole('navigation', { name: 'Tournament sections' })).toBeTruthy();
  });
});
