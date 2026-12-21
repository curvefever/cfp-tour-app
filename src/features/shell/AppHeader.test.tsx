// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAGE_WIDTH } from '../../components/ui';
import { AppHeader } from './AppHeader';
import { SpectatorBand } from './SpectatorBand';

afterEach(cleanup);

const tabs = [
  { key: 'tournaments' as const, label: 'Tournaments' },
  { key: 'info' as const, label: 'Info' },
  { key: 'bracket' as const, label: 'Bracket' },
];

function renderHeader(
  options: {
    onSelectTab?: () => void;
    onSignOut?: () => void;
    onViewAsSpectator?: () => void;
    role?: string;
    signedIn?: boolean;
    tournamentLoaded?: boolean;
  } = {},
) {
  return render(
    <AppHeader
      account={
        options.signedIn
          ? {
              name: 'Test Host',
              role: options.role ?? 'Tour Host',
              onSignOut: options.onSignOut ?? (() => undefined),
              onViewAsSpectator: options.onViewAsSpectator,
            }
          : null
      }
      activeTab='bracket'
      onHome={() => undefined}
      onSelectTab={options.onSelectTab ?? (() => undefined)}
      tabs={tabs}
      tournamentLoaded={options.tournamentLoaded ?? true}
    />,
  );
}

describe('AppHeader on a phone', () => {
  it('lists Tournaments twice, one per breakpoint, both opening the same tab', () => {
    const onSelectTab = vi.fn();
    const view = renderHeader({ onSelectTab });

    const buttons = view.getAllByRole('button', { name: 'Tournaments' });
    expect(buttons).toHaveLength(2);
    const [phone, desktop] = [
      buttons.find((button) => button.className.includes('min-[700px]:hidden')),
      buttons.find((button) => button.className.includes('max-[700px]:hidden')),
    ];
    expect(phone).toBeDefined();
    expect(desktop).toBeDefined();
    expect(phone).not.toBe(desktop);
    expect(view.getByRole('navigation', { name: 'Tournament sections' }).contains(desktop ?? null)).toBe(
      true,
    );
    expect(view.getByRole('navigation', { name: 'Tournament sections' }).contains(phone ?? null)).toBe(false);

    fireEvent.click(phone as HTMLElement);
    fireEvent.click(desktop as HTMLElement);
    expect(onSelectTab.mock.calls).toEqual([['tournaments'], ['tournaments']]);
  });

  it('keeps one app-name button whose accessible name is the long name', () => {
    const view = renderHeader();

    expect(view.getAllByRole('button', { name: 'CFP Tournament Hub' })).toHaveLength(1);
    expect(view.getByText('CFP Tour Hub')).toBeDefined();
  });

  it('hides the long name in the narrow-window range only while a tournament is loaded', () => {
    const hidesInRange = (tournamentLoaded: boolean) => {
      const view = renderHeader({ tournamentLoaded });
      const button = view.getByRole('button', { name: 'CFP Tournament Hub' });
      const name = within(button).getByText('CFP Tournament Hub');
      view.unmount();
      return name.className.includes('min-[700px]:max-[940px]:hidden');
    };

    expect(hidesInRange(true)).toBe(true);
    expect(hidesInRange(false)).toBe(false);
  });
});

describe('AppHeader account circle', () => {
  it("is one button named after the admin's name and role, showing the initial", () => {
    const view = renderHeader({ signedIn: true });

    const button = view.getByRole('button', { name: 'Signed in as Test Host · Tour Host' });
    expect(button.textContent).toBe('T');
  });

  it('names the button without a role part when there is no role', () => {
    const view = renderHeader({ role: '', signedIn: true });

    expect(view.getByRole('button', { name: 'Signed in as Test Host' }).textContent).toBe('T');
  });

  it('opens a panel with the name and role above a menu of exactly the two items', () => {
    const onSignOut = vi.fn();
    const view = renderHeader({ onSignOut, onViewAsSpectator: () => undefined, signedIn: true });

    fireEvent.click(view.getByRole('button', { name: /Signed in as/ }));

    expect(view.getByText('Test Host')).toBeDefined();
    expect(view.getByText('Tour Host')).toBeDefined();
    const menu = view.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['View as spectator', 'Sign out']);
    expect(menu.contains(view.getByText('Test Host'))).toBe(false);

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Sign out' }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it('offers only "Sign out" without a way to view as spectator, and no role line without a role', () => {
    const view = renderHeader({ role: '', signedIn: true });

    fireEvent.click(view.getByRole('button', { name: /Signed in as/ }));

    const menu = view.getByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Sign out']);
    expect(menu.parentElement?.children).toHaveLength(2);
    expect(menu.parentElement?.firstElementChild?.children).toHaveLength(1);
  });
});

describe('the page width', () => {
  it('the header and the spectator band use the width of the page content', () => {
    const header = renderHeader();
    expect(header.container.querySelector(`header > div.${PAGE_WIDTH.split(' ').join('.')}`)).not.toBeNull();
    header.unmount();
    const band = render(<SpectatorBand onBack={() => undefined} />);
    expect(band.container.querySelector(`div > div.${PAGE_WIDTH.split(' ').join('.')}`)).not.toBeNull();
  });

  it('no tab sets a width of its own', () => {
    for (const file of [
      'info/InfoView.tsx',
      'admin/AdminTournamentList.tsx',
      'admin/LoadedTournamentAdmin.tsx',
    ]) {
      const source = readFileSync(join(process.cwd(), 'src/features', file), 'utf8');
      expect(source).not.toMatch(/\bmax-w-(270|295|310)\b/);
    }
  });
});
