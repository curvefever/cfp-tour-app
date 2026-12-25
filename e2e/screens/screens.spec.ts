import { mkdirSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  fixtureTournaments,
  fixtureIndexEntry,
  STANDINGS_TABS,
  storedState,
  tournamentListIndex,
  type FixtureTournament,
} from './fixtures';

/**
 * Screenshot spec for the visual redesign: opens each fixture tournament as a signed-out viewer and saves a
 * full-page PNG of every viewer tab, desktop and phone, to `e2e-screens/<fixture>/<tab>-<width>.png`, next to
 * the design boards they are compared with. The database is replaced by the page's test hooks, so no real
 * tournament id is ever opened. Run with `pnpm run test:screens`.
 */

const WIDTHS = [1280, 390] as const;
const OUTPUT_DIR = 'e2e-screens';

// A bright, recognisable picture standing in for a lobby screenshot (the page reads it from the browser cache).
const LOBBY_COLOURS = ['#e8b923', '#48e271', '#e0353d', '#6ed2ff', '#9b6be0', '#fc8a14'];

function lobbyPicture(seed: number): string {
  const slots = LOBBY_COLOURS.map(
    (colour, index) =>
      `<rect x="${40 + index * 96}" y="${150 + ((index + seed) % 2) * 40}" width="80" height="110" rx="8" fill="${colour}"/>`,
  ).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#0f1a2b"/><rect width="640" height="60" fill="${LOBBY_COLOURS[seed % LOBBY_COLOURS.length]}"/>${slots}</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function collectConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  return errors;
}

interface ServedPage {
  index: Record<string, unknown>;
  stored: Record<string, unknown>;
  screenshots: Record<string, string>;
}

/** Stands in for the database: the tournament list, each stored tournament and the cached lobby screenshots. */
async function serve(page: Page, served: ServedPage): Promise<void> {
  await page.addInitScript(({ index, stored, screenshots }) => {
    window.__CURVE_TOUR_INDEX__ = index;
    window.__CURVE_TOUR_SYNC_TRANSPORT__ = {
      update: () => Promise.resolve({ status: 'saved' }),
      subscribe(tournamentId, onValue) {
        if (tournamentId in stored) onValue(stored[tournamentId]);
        return () => {};
      },
    };
    try {
      for (const [id, picture] of Object.entries(screenshots))
        window.localStorage.setItem(`curveFFA_img_${id}`, picture);
    } catch {
      // Without storage the screenshots simply do not show.
    }
  }, served);
}

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForSelector('main[data-hydrated="true"]');
}

async function capture(page: Page, fixtureId: string, name: string): Promise<void> {
  const directory = `${OUTPUT_DIR}/${fixtureId}`;
  mkdirSync(directory, { recursive: true });
  // Let the views settle (fonts, effects that run after hydration).
  await page.waitForTimeout(400);
  await page.screenshot({
    path: `${directory}/${name}.png`,
    fullPage: true,
  });
}

function fileName(tab: string, suffix: string): string {
  return `${tab.toLowerCase().replace(/\W+/g, '-')}-${suffix}`;
}

/**
 * The rounds row of the Bracket scrolls sideways inside the page (whose content is capped at 1280 px), so a plain
 * capture cuts it at the viewport's edge. This lifts the cap, widens the viewport to the whole row plus the page
 * padding, captures it and puts everything back.
 */
async function captureFullBracket(page: Page, fixtureId: string, name: string, width: number): Promise<void> {
  const rounds = page.locator('#br-rounds');
  const padding = await rounds.evaluate((element) => window.innerWidth - element.clientWidth);
  const height = page.viewportSize()?.height ?? 900;
  const uncap = await page.addStyleTag({ content: 'main { max-width: none !important; }' });
  const rowWidth = await rounds.evaluate((element) => element.scrollWidth);
  await page.setViewportSize({ width: rowWidth + padding, height });
  await capture(page, fixtureId, `${name}-${width}`);
  await uncap.evaluate((element) => (element as Element).remove());
  await page.setViewportSize({ width, height });
}

/** The width the page is laid out in: the window without the strip `html` reserves for the scrollbar (none on a touch screen). */
function pageWidth(page: Page): Promise<number> {
  return page.evaluate(() => document.body.getBoundingClientRect().width);
}

/** The page is never wider than the viewport: nothing makes a phone scroll sideways. */
async function expectNoSidewaysPageScroll(page: Page, width: number): Promise<void> {
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, 'no sideways page scroll').toBeLessThanOrEqual(width);
}

/** The notes panel and the "?" box of the Bracket, when the fixture asks for them, saved with the top of the page. */
async function captureBracketPanels(page: Page, fixture: FixtureTournament, width: number): Promise<void> {
  if (fixture.notesPanel) {
    await page.getByRole('button', { name: 'Notes about this tournament' }).click();
    await expect(page.getByRole('dialog', { name: 'Notes' })).toBeVisible();
    if (width < 701) await expectTapTarget(page.getByRole('button', { name: 'Close' }));
    await page.screenshot({
      path: `${OUTPUT_DIR}/${fixture.id}/notes-panel-${width}.png`,
      clip: { x: 0, y: 0, width, height: 640 },
    });
    await page.getByRole('button', { name: 'Close' }).click();
  }
  if (fixture.infoBox) {
    await page.getByRole('button', { name: 'How to read the bracket' }).click();
    await expect(page.getByRole('dialog', { name: 'How to read the bracket' })).toBeVisible();
    if (width < 701) await expectTapTarget(page.getByRole('button', { name: 'Close' }));
    await page.screenshot({
      path: `${OUTPUT_DIR}/${fixture.id}/info-box-${width}.png`,
      clip: { x: 0, y: 0, width, height: 760 },
    });
    await page.getByRole('button', { name: 'Close' }).click();
  }
}

/** A followed unit on a phone: the follow row (input, icons) with its banner on a line of its own. */
async function captureFollowRow(page: Page, fixture: FixtureTournament): Promise<void> {
  if (!fixture.follow) return;
  await page.locator('#br-follow-input').fill(fixture.follow);
  await capture(page, fixture.id, 'bracket-follow-390');
  await page.locator('#br-follow-input').fill('');
}

/**
 * On a phone the podium shows what is first across the top, the others side by side under it (when there is a
 * podium). Units level on a rank share it, so several cards can be "first".
 */
async function expectPodiumStacked(page: Page): Promise<void> {
  const podium = page.getByRole('region', { name: 'Podium' });
  if ((await podium.count()) === 0) return;
  const cards = await podium.evaluate((section) =>
    [...section.children].map((card) => {
      const { top, bottom, left, width } = card.getBoundingClientRect();
      return { place: card.textContent?.slice(0, 3) ?? '', top, bottom, left, width };
    }),
  );
  const first = cards.filter((card) => card.place === '1st');
  const others = cards.filter((card) => card.place !== '1st');
  expect(first.length, 'a first place').toBeGreaterThan(0);
  for (const card of first) expect(card.width, `${card.place} spans the page`).toBeGreaterThan(300);
  const lowestFirst = Math.max(...first.map((card) => card.bottom));
  for (const card of others)
    expect(card.top, `${card.place} is under 1st`).toBeGreaterThanOrEqual(lowestFirst);
  if (others.length === 2) {
    const [left, right] = [...others].sort((one, two) => one.left - two.left);
    expect(right.top, 'the two cards share a line').toBeLessThan(left.bottom);
    expect(left.top, 'the two cards share a line').toBeLessThan(right.bottom);
    expect(left.width, 'two cards side by side').toBeLessThan(300);
  }
}

/** The Info tab on a phone: Exit tournament view ends the page, the lobby screenshots are small thumbnails in one row. */
async function expectPhoneInfo(page: Page, fixture: FixtureTournament): Promise<void> {
  await expectNoSidewaysPageScroll(page, 390);
  const exit = page.getByRole('button', { name: 'Exit tournament view' });
  await expect(exit, 'one visible Exit button').toHaveCount(1);
  const exitTop = await exit.evaluate((element) => element.getBoundingClientRect().top + window.scrollY);
  const rulesBottom = await page
    .getByRole('link', { name: /General tournament rules/ })
    .evaluate((element) => element.getBoundingClientRect().bottom + window.scrollY);
  expect(exitTop, 'Exit comes after the rules link').toBeGreaterThanOrEqual(rulesBottom);
  const exitBox = await exit.boundingBox();
  expect(exitBox?.height ?? 0, 'Exit is a 44 px target').toBeGreaterThanOrEqual(44);
  expect(exitBox?.width ?? 999, 'Exit keeps its own width').toBeLessThan(300);
  if (!fixture.screenshotIds?.length) return;
  const thumbs = await page.getByRole('button', { name: 'Screenshot', exact: true }).evaluateAll((elements) =>
    elements.map((element) => {
      const { top, width, height } = element.getBoundingClientRect();
      return { top, width, height };
    }),
  );
  expect(thumbs.length, 'a thumbnail per screenshot').toBe(fixture.screenshotIds.length);
  for (const thumb of thumbs) {
    expect([thumb.width, thumb.height], 'a 160 x 100 thumbnail').toEqual([160, 100]);
    expect(thumb.top, 'all in one row').toBe(thumbs[0].top);
  }
}

/** The FORMAT card of Info opens the schedule picture in a window: saved with the picture drawn and nothing to scroll sideways, closed by Close. */
async function captureSchedulePreview(page: Page, fixtureId: string, width: number): Promise<void> {
  await page.getByRole('button', { name: /Preview the whole schedule/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Schedule' });
  await expect(dialog).toBeVisible();
  const picture = dialog.getByRole('img', { name: /^The schedule of/ });
  await expect(picture).toBeVisible();
  // The picture is drawn to the window's width: its frame scrolls down only.
  const frame = await picture.evaluate((image) => {
    const { scrollWidth, clientWidth } = image.parentElement!;
    return { scrollWidth, clientWidth };
  });
  expect(frame.scrollWidth, 'the frame has nothing to scroll sideways').toBeLessThanOrEqual(
    frame.clientWidth,
  );
  if (width < 701) await expectTapTarget(dialog.getByRole('button', { name: 'Close' }));
  await page.screenshot({ path: `${OUTPUT_DIR}/${fixtureId}/schedule-window-${width}.png` });
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toBeHidden();
}

/** The Standings tab on a phone: a row tapped open, then the explanation unfolded. */
async function capturePhoneStandings(page: Page, fixtureId: string): Promise<void> {
  const rows = page.locator('#st-content').getByRole('button', { expanded: false });
  await rows.filter({ hasText: 'Player 09' }).click();
  await rows.filter({ hasText: 'Player 11' }).click();
  await capture(page, fixtureId, 'qualification-rows-open-390');
  await expectNoSidewaysPageScroll(page, 390);
  await page.getByRole('button', { name: 'How qualification works' }).click();
  await capture(page, fixtureId, 'qualification-explained-390');
  await expectNoSidewaysPageScroll(page, 390);
}

/** Every visible control of a phone page is at least 44 px each way (a link inside a sentence is not a control). */
async function expectNoSmallControls(page: Page): Promise<void> {
  const small = await page.evaluate(() => {
    const controls = document.querySelectorAll(
      'button, a[href], input, select, textarea, [role="tab"], [role="menuitem"]',
    );
    return [...controls].flatMap((element) => {
      const style = getComputedStyle(element);
      const { width, height } = element.getBoundingClientRect();
      const hidden = style.display === 'none' || style.visibility === 'hidden' || width === 0 || height === 0;
      const sentenceLink = element.tagName === 'A' && element.closest('p, li') !== null;
      const label = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 40);
      return hidden || sentenceLink || (width >= 43.5 && height >= 43.5)
        ? []
        : [`${label} ${Math.round(width)}x${Math.round(height)}`];
    });
  });
  expect(small, 'controls under 44 px').toEqual([]);
}

/** A control a finger can hit: at least 44 px each way. */
async function expectTapTarget(control: Locator): Promise<void> {
  await expect(control).toBeVisible();
  const box = await control.boundingBox();
  expect(box?.width ?? 0, 'tap target width').toBeGreaterThanOrEqual(44);
  expect(box?.height ?? 0, 'tap target height').toBeGreaterThanOrEqual(44);
}

/** The Bracket's round strip on a phone: the standings item, then a round picked from the group's list. */
async function capturePhoneStrip(page: Page, fixtureId: string): Promise<void> {
  const strip = page.getByRole('tablist', { name: 'Rounds' });
  await strip.getByRole('tab', { name: /^Qualification/ }).click();
  await capture(page, fixtureId, 'bracket-standings-390');
  await strip.getByRole('tab', { name: /^R1–3/ }).click();
  await capture(page, fixtureId, 'bracket-group-menu-390');
  await page.getByRole('menuitem', { name: /^Round 2/ }).click();
  await capture(page, fixtureId, 'bracket-group-pick-390');
  await expectNoSidewaysPageScroll(page, 390);
  await strip.getByRole('tab', { name: /^Round 4/ }).click();
}

/** Hovers the n-th exit icon of the Bracket and saves the area around its pop-up. */
async function captureExitPopup(page: Page, fixtureId: string, nth: number, width: number): Promise<void> {
  const icon = page.getByRole('button', { name: /Where players go from/ }).nth(nth);
  await icon.scrollIntoViewIfNeeded();
  await icon.hover();
  await expect(page.getByRole('tooltip')).toBeVisible();
  const box = await icon.boundingBox();
  if (!box) throw new Error('the exit icon has no box');
  const x = Math.max(0, box.x - 300);
  const y = Math.max(0, box.y - 6);
  await page.screenshot({
    path: `${OUTPUT_DIR}/${fixtureId}/exit-popup-${nth}-${width}.png`,
    clip: { x, y, width: Math.min(width - x, 380), height: 260 },
  });
  await page.mouse.move(0, 0);
}

const POPUP_FIXTURE = 'ffa43-quarters';

/** Opens the Bracket of the fixture with the settings bands hidden, on the Final (the one round with settings). */
async function openHiddenFinal(page: Page, width: number): Promise<void> {
  const fixture = fixtureTournaments().find((entry) => entry.id === POPUP_FIXTURE);
  if (!fixture) throw new Error(`the ${POPUP_FIXTURE} fixture is missing`);
  await page.addInitScript(() => window.localStorage.setItem('curveFFA_round_settings_hidden', 'hidden'));
  await serve(page, servedFor(fixture));
  await open(page, `/?t=${fixture.id}`);
  await page
    .getByRole('navigation', { name: 'Tournament sections' })
    .getByRole('button', { name: /Bracket/ })
    .click();
  // A phone shows one round at a time: its strip picks the Final.
  if (width < 700)
    await page
      .getByRole('tab', { name: /^Final/ })
      .first()
      .click();
}

/** The full-size view's overlay covers the whole page, and nothing (header, sticky panels, other columns) is drawn over it. */
async function expectViewOnTop(page: Page): Promise<void> {
  const pageRight = await pageWidth(page);
  const covered = await page.evaluate((width) => {
    const dialog = document.querySelector('[role="dialog"]');
    const overlay = dialog?.parentElement;
    if (!dialog || !overlay) return ['no dialog'];
    const { innerHeight: height } = window;
    const box = dialog.getBoundingClientRect();
    const points: Array<[number, number]> = [
      [4, 4],
      [width - 4, 4],
      [4, height - 4],
      [width - 4, height - 4],
      [width / 2, 4],
      [box.left + 8, box.top + 8],
      [box.right - 8, box.top + 8],
      [box.left + box.width / 2, box.top + box.height / 2],
      [box.left + 8, box.bottom - 8],
      [box.right - 8, box.bottom - 8],
    ];
    return points
      .filter(([x, y]) => !overlay.contains(document.elementFromPoint(x, y)))
      .map(([x, y]) => `${Math.round(x)},${Math.round(y)}`);
  }, pageRight);
  expect(covered, 'points where something is drawn over the full-size view').toEqual([]);
}

/** The colour painted at a point of the screen: [red, green, blue]. */
async function paintedColour(page: Page, x: number, y: number): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
  return page.evaluate(
    async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const context = document.createElement('canvas').getContext('2d');
      if (!context) throw new Error('no canvas to read the colour with');
      context.drawImage(image, 0, 0);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    },
    `data:image/png;base64,${png.toString('base64')}`,
  );
}

/** The strip kept for the scrollbar, beside the overlay, has the colour of the dimmed page (seen in its left margin). */
async function expectScrollbarStripDimmed(page: Page, width: number): Promise<void> {
  expect(await pageWidth(page), 'a strip is kept for the scrollbar').toBeLessThan(width);
  const margin = await paintedColour(page, 4, 896);
  const strip = await paintedColour(page, width - 4, 896);
  // The overlay and the strip's own colour round differently.
  const difference = Math.max(...strip.map((channel, index) => Math.abs(channel - (margin[index] ?? 0))));
  expect(
    difference,
    `the strip (${strip.join()}) is dimmed as the page (${margin.join()})`,
  ).toBeLessThanOrEqual(1);
}

function servedFor(fixture: FixtureTournament): ServedPage {
  return {
    index: { [fixture.id]: fixtureIndexEntry(fixture) },
    stored: { [fixture.id]: storedState(fixture) },
    screenshots: Object.fromEntries(
      [
        ...(fixture.screenshotIds ?? []),
        ...Object.values(fixture.notePictures ?? {}).flatMap((slots) => Object.values(slots)),
      ].map((id, index) => [id, lobbyPicture(index)]),
    ),
  };
}

test.describe('screenshots of the viewer tabs', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Europe/Paris' });

  let consoleErrors: string[];

  test.beforeEach(({ page }) => {
    consoleErrors = collectConsoleErrors(page);
  });

  test.afterEach(() => {
    expect(consoleErrors, 'expected zero console errors').toEqual([]);
  });

  for (const width of WIDTHS) {
    for (const fixture of fixtureTournaments()) {
      test(`${fixture.id} at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await serve(page, servedFor(fixture));
        await open(page, `/?t=${fixture.id}`);
        const nav = page.getByRole('navigation', { name: 'Tournament sections' });

        for (const tab of fixture.tabs) {
          await nav.getByRole('button', { name: new RegExp(tab) }).click();
          await capture(page, fixture.id, fileName(tab, String(width)));
          if (width === WIDTHS[1]) await expectNoSmallControls(page);
          if (tab === 'Info' && width === WIDTHS[1]) await expectPhoneInfo(page, fixture);
          if (tab === 'Info' && fixture.id === 'layered-31')
            await captureSchedulePreview(page, fixture.id, width);
          if ((tab === 'Rankings' || tab === 'Players') && width === WIDTHS[1]) {
            await expectNoSidewaysPageScroll(page, width);
            await expectPodiumStacked(page);
          }
          if (STANDINGS_TABS.includes(tab) && width === WIDTHS[1]) {
            await expectNoSidewaysPageScroll(page, width);
            if (fixture.id === 'ffa37-quarters') await capturePhoneStandings(page, fixture.id);
          }
          if (tab === 'Bracket' && width === WIDTHS[1]) {
            await expectNoSidewaysPageScroll(page, width);
            await captureBracketPanels(page, fixture, width);
            await captureFollowRow(page, fixture);
            if (fixture.id === 'ffa37-quarters') await capturePhoneStrip(page, fixture.id);
          }
          if (tab === 'Bracket' && width === WIDTHS[0]) {
            await captureFullBracket(page, fixture.id, 'bracket-full', width);
            // The "?" (and the notes icon before it) sit at the far right of the follow row.
            const rightGap = await page.locator('[aria-label="How to read the bracket"]').evaluate((help) => {
              // The row holds the follow box and the icons (the preview before the start has the icons alone): the toolbar's parent.
              const row = help.parentElement?.parentElement;
              return row ? row.getBoundingClientRect().right - help.getBoundingClientRect().right : null;
            });
            expect(rightGap, 'the "?" is at the right edge of the follow row').not.toBeNull();
            expect(rightGap ?? 99).toBeLessThanOrEqual(4);
            // The standings column's title is never cut, even beside the longest tag (TEMPORARY) and both icons.
            const standingsTitle = page.locator('[data-standings-column] h2');
            if ((await standingsTitle.count()) > 0) {
              const fits = await standingsTitle.evaluate((title) => title.scrollWidth <= title.clientWidth);
              expect(fits, 'the standings title fits').toBe(true);
            }
            await captureBracketPanels(page, fixture, width);
            for (const nth of fixture.exitPopups ?? []) await captureExitPopup(page, fixture.id, nth, width);
            if (fixture.follow) {
              await page.locator('#br-follow-input').fill(fixture.follow);
              await captureFullBracket(page, fixture.id, 'bracket-follow-full', width);
              const standingsTab = fixture.tabs.find((tab) => STANDINGS_TABS.includes(tab));
              if (standingsTab) {
                // The follow is stored per browser, so the standings tab shows the same banner.
                await nav.getByRole('button', { name: new RegExp(standingsTab) }).click();
                await capture(page, fixture.id, fileName('Standings follow', String(width)));
                await page
                  .getByRole('button', { name: /Where players go from/ })
                  .first()
                  .focus();
                await capture(page, fixture.id, fileName('Standings exit popup', String(width)));
                await nav.getByRole('button', { name: /Bracket/ }).click();
              }
              await page.locator('#br-follow-input').fill('');
            }
          }
        }
      });
    }

    // The pop-up button to open, by its place among the visible title bar buttons: the first round with a note, and, in the
    // double elimination wave box, the losers round (third with a note; second on a phone, which shows one box).
    for (const [fixtureId, popupIndex] of [
      ['waterfall-column-19', 0],
      ['double-elim-1v1-16', width === WIDTHS[0] ? 2 : 1],
    ] as const) {
      test(`the round settings hidden in ${fixtureId}: title bar buttons open the notes at ${width}px`, async ({
        page,
      }) => {
        const fixture = fixtureTournaments().find((entry) => entry.id === fixtureId);
        if (!fixture) throw new Error(`the ${fixtureId} fixture is missing`);
        await page.setViewportSize({ width, height: 900 });
        await page.addInitScript(() =>
          window.localStorage.setItem('curveFFA_round_settings_hidden', 'hidden'),
        );
        await serve(page, servedFor(fixture));
        await open(page, `/?t=${fixture.id}`);
        await page
          .getByRole('navigation', { name: 'Tournament sections' })
          .getByRole('button', { name: /Bracket/ })
          .click();
        await expect(page.locator('button[aria-label="Round settings"][aria-pressed="false"]')).toBeVisible();
        await expect(page.getByRole('note')).toHaveCount(0);
        await capture(page, fixture.id, fileName('Settings hidden', String(width)));
        const button = page
          .locator('button[aria-label="Round settings"][aria-expanded]:visible')
          .nth(popupIndex);
        await button.focus();
        await expect(page.getByRole('tooltip')).toBeVisible();
        // The viewport, not the whole page: the button is scrolled into view and the sticky header would cover the pop-up
        // anywhere else in a full-page capture.
        await page.waitForTimeout(400);
        await page.screenshot({
          path: `${OUTPUT_DIR}/${fixture.id}/${fileName('Settings hidden popup', String(width))}.png`,
        });
      });
    }

    test(`a settings picture opens full size from the pop-up, above everything, at ${width}px`, async ({
      page,
    }) => {
      const errors = collectConsoleErrors(page);
      await page.setViewportSize({ width, height: 900 });
      await openHiddenFinal(page, width);
      const button = page.locator('button[aria-label="Round settings"][aria-expanded]:visible');
      await button.focus();
      const popup = page.getByRole('tooltip');
      await expect(popup).toBeVisible();
      await expect(popup.getByRole('img')).toHaveCount(2);
      await popup.getByRole('button', { name: /Picture of Final · Game 1/ }).click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText('Final · Game 1');
      await expect(dialog).toContainText('Powers: Ghost');
      await expectViewOnTop(page);
      await expectScrollbarStripDimmed(page, width);
      const box = await dialog.boundingBox();
      if (!box) throw new Error('the full-size view has no box');
      // The pop-up must stay open under the view while the mouse moves over it.
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(200);
      await expect(dialog).toBeVisible();
      await page.screenshot({
        path: `${OUTPUT_DIR}/${POPUP_FIXTURE}/settings-picture-full-size-${width}.png`,
      });
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog).toHaveCount(0);
      expect(errors).toEqual([]);
    });

    test(`a settings picture opens from the keyboard and Escape closes the full-size view at ${width}px`, async ({
      page,
    }) => {
      test.skip(width !== WIDTHS[0], 'a keyboard check once is enough');
      await page.setViewportSize({ width, height: 900 });
      await openHiddenFinal(page, width);
      await page.locator('button[aria-label="Round settings"][aria-expanded]:visible').focus();
      // The pictures are read from the cache a moment after the pop-up opens; they take the focus once they are buttons.
      await expect(page.getByRole('button', { name: /Picture of Final · Game 1/ })).toBeVisible();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: /Picture of Final · Game 1/ })).toBeFocused();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
    });

    test(`the tournament list at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      // The one ongoing tournament loads by itself; its own fixture is the Quarters one.
      const ongoing = fixtureTournaments().find((fixture) => fixture.id === 'ffa37-quarters');
      if (!ongoing) throw new Error('the ffa37-quarters fixture is missing');
      const live = { ...ongoing, id: 'live-cup' };
      await serve(page, {
        index: tournamentListIndex(Date.now()),
        stored: { 'live-cup': storedState(live) },
        screenshots: {},
      });
      await open(page, '/');
      // On a phone this button sits in the header line, outside the tab row; only one is ever visible.
      await page.getByRole('button', { name: 'Tournaments', exact: true }).click();
      await capture(page, 'tournament-list', fileName('Tournaments', String(width)));
    });

    test(`the Log in link sits below every card at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 600 });
      await serve(page, { index: tournamentListIndex(Date.now()), stored: {}, screenshots: {} });
      await open(page, '/');
      // In page coordinates, so the same holds in a full-page capture and while scrolling.
      const { link, lowestCard } = await page.evaluate(() => {
        const top = (element: Element) => element.getBoundingClientRect().top + window.scrollY;
        const bottom = (element: Element) => element.getBoundingClientRect().bottom + window.scrollY;
        const login = [...document.querySelectorAll('#view-tournaments button')].find((button) =>
          /Log in as admin/.test(button.textContent ?? ''),
        );
        const cards = [...document.querySelectorAll('#view-tournaments ul li button')];
        return { link: login ? top(login) : null, lowestCard: Math.max(...cards.map(bottom)) };
      });
      expect(link, 'the Log in link is on the page').not.toBeNull();
      expect(link ?? 0).toBeGreaterThanOrEqual(lowestCard);
      const position = await page
        .getByRole('button', { name: 'Log in as admin' })
        .evaluate((element) => getComputedStyle(element).position);
      expect(position, 'the link is part of the page, not fixed to the screen').not.toBe('fixed');
      if (width < 701) {
        // On a phone it is centred, and a finger can hit it.
        const box = await page.getByRole('button', { name: 'Log in as admin' }).boundingBox();
        const centre = (await pageWidth(page)) / 2;
        expect((box?.x ?? 0) + (box?.width ?? 0) / 2, 'the link is centred').toBeCloseTo(centre, -1);
        expect(box?.height ?? 0, 'the link is a 44 px target').toBeGreaterThanOrEqual(44);
        await expectNoSidewaysPageScroll(page, width);
      }
    });

    test(`the unavailable-link notice at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await serve(page, { index: tournamentListIndex(Date.now()), stored: {}, screenshots: {} });
      await open(page, '/?t=missing-cup');
      await expect(page.getByText("This tournament isn't available.")).toBeVisible();
      await capture(page, 'tournament-list', fileName('Unavailable', String(width)));
    });
  }

  test.describe('the settings bands', () => {
    const BAND_MINIMUM = 59;
    const TITLE_BAR_HEIGHT = 46;
    const BODY_GAP = 18;
    const TOLERANCE = 0.5;

    interface OpenColumn {
      title: string;
      titleTop: number;
      bandHeight: number;
      bodyTop: number;
    }

    async function openBracket(page: Page, fixtureId: string, width: number): Promise<void> {
      const fixture = fixtureTournaments().find((entry) => entry.id === fixtureId);
      if (!fixture) throw new Error(`the ${fixtureId} fixture is missing`);
      await page.setViewportSize({ width, height: 900 });
      await serve(page, servedFor(fixture));
      await open(page, `/?t=${fixture.id}`);
      await page
        .getByRole('navigation', { name: 'Tournament sections' })
        .getByRole('button', { name: /Bracket/ })
        .click();
    }

    /** The open columns of the rounds strip (visible, with a band as a direct child): title bar, band and body. */
    async function openColumns(page: Page): Promise<OpenColumn[]> {
      return page.evaluate(() => {
        const strip = document.querySelector('#br-rounds');
        const columns = [...(strip?.children ?? [])].filter(
          (column) =>
            column.getBoundingClientRect().width > 0 &&
            [...column.children].some((child) => child.hasAttribute('data-settings-band')),
        );
        return columns.map((column) => {
          const children = [...column.children];
          const bandIndex = children.findIndex((child) => child.hasAttribute('data-settings-band'));
          const titleBar = children[bandIndex - 1];
          const band = children[bandIndex];
          const body = children[bandIndex + 1];
          if (!titleBar || !band || !body) throw new Error('a column lacks its title bar, band or body');
          return {
            title: titleBar.textContent ?? '',
            titleTop: titleBar.getBoundingClientRect().top,
            bandHeight: band.getBoundingClientRect().height,
            bodyTop: body.getBoundingClientRect().top,
          };
        });
      });
    }

    for (const fixtureId of ['ffa43-quarters', 'waterfall-column-19', 'double-elim-1v1-16']) {
      test(`each settings band takes its own height at 1280px in ${fixtureId}`, async ({ page }) => {
        await openBracket(page, fixtureId, WIDTHS[0]);
        const columns = await openColumns(page);
        expect(columns.length, 'open columns with a band').toBeGreaterThan(1);
        for (const column of columns) {
          expect(column.titleTop, `${column.title}: title bars level`).toBeCloseTo(
            columns[0]?.titleTop ?? 0,
            0,
          );
          expect(column.bandHeight, `${column.title}: band minimum`).toBeGreaterThanOrEqual(
            BAND_MINIMUM - TOLERANCE,
          );
          // No gap and no stretching: the body follows the band directly.
          const expectedTop = column.titleTop + TITLE_BAR_HEIGHT + column.bandHeight + BODY_GAP;
          expect(
            Math.abs(column.bodyTop - expectedTop),
            `${column.title}: body follows its band`,
          ).toBeLessThan(TOLERANCE);
        }
      });
    }

    test('only the Final, with game lines, has a band above 59 px at 1280px', async ({ page }) => {
      await openBracket(page, 'ffa43-quarters', WIDTHS[0]);
      const columns = await openColumns(page);
      const final = columns.filter((column) => /^Final/.test(column.title));
      const others = columns.filter((column) => !/^Final/.test(column.title));
      expect(final).toHaveLength(1);
      expect(final[0]?.bandHeight ?? 0, 'the Final band is taller').toBeGreaterThan(BAND_MINIMUM + TOLERANCE);
      expect(others.length, 'the other columns (standings column included)').toBeGreaterThan(1);
      for (const column of others) {
        expect(
          Math.abs(column.bandHeight - BAND_MINIMUM),
          `${column.title}: exactly the minimum`,
        ).toBeLessThan(TOLERANCE);
        expect(column.bodyTop, `${column.title}: rooms start level`).toBeCloseTo(others[0]?.bodyTop ?? 0, 0);
      }
    });

    test('a settings band has no minimum at 390px', async ({ page }) => {
      await openBracket(page, 'ffa43-quarters', WIDTHS[1]);
      const heights = await page.evaluate(() =>
        [...document.querySelectorAll('[data-settings-band]')]
          .map((band) => band.getBoundingClientRect())
          .filter((box) => box.width > 0)
          .map((box) => box.height),
      );
      expect(heights, 'one band is visible on a phone').toHaveLength(1);
      expect(heights[0] ?? 99).toBeLessThan(BAND_MINIMUM);
    });

    // The expected draw is for admins only (docs/views.md, Bracket): a viewer sees the slot labels until the draw.
    test('upper-lower-37 at 390px shows the slot labels of R6R and R6L, with no expected draw, in their one box', async ({
      page,
    }) => {
      await openBracket(page, 'upper-lower-37', WIDTHS[1]);
      await page.getByRole('tab', { name: /R6L/ }).click();
      await expect(page.getByText('EXPECTED', { exact: true })).toHaveCount(0);
      // R6L takes the first four ranks of each R5L room, R6R the next four, one under the other.
      for (const label of ['R5L · Room A, Rank 1', 'R5L · Room A, Rank 5']) {
        await expect(page.getByText(label, { exact: true }).filter({ visible: true })).toHaveCount(1);
      }
      await expectNoSidewaysPageScroll(page, WIDTHS[1]);
      mkdirSync(`${OUTPUT_DIR}/upper-lower-37`, { recursive: true });
      await page.screenshot({ path: `${OUTPUT_DIR}/upper-lower-37/bracket-390-slot-labels.png` });
    });
  });
});

test.describe('screenshots with touch', () => {
  test.use({
    locale: 'en-GB',
    timezoneId: 'Europe/Paris',
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });

  test('a settings picture opens full size from the tapped pop-up, above everything, and closes', async ({
    page,
  }) => {
    const errors = collectConsoleErrors(page);
    await openHiddenFinal(page, 390);
    mkdirSync(`${OUTPUT_DIR}/${POPUP_FIXTURE}`, { recursive: true });
    await page.locator('button[aria-label="Round settings"][aria-expanded]:visible').tap();
    const popup = page.getByRole('tooltip');
    await expect(popup).toBeVisible();
    await popup.getByRole('button', { name: /Picture of Final · Game 1/ }).tap();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expectViewOnTop(page);
    await page.screenshot({
      path: `${OUTPUT_DIR}/${POPUP_FIXTURE}/settings-picture-full-size-touch-390.png`,
    });
    await dialog.getByRole('button', { name: 'Close' }).tap();
    await expect(dialog).toHaveCount(0);
    await expect(popup).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('the exit pop-ups open on tap, have a close button and stay inside the screen', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const fixture = fixtureTournaments().find((entry) => entry.id === 'ffa37-quarters');
    if (!fixture) throw new Error('the ffa37-quarters fixture is missing');
    await serve(page, servedFor(fixture));
    await open(page, `/?t=${fixture.id}`);
    const fixtureId = fixture.id;
    mkdirSync(`${OUTPUT_DIR}/${fixtureId}`, { recursive: true });

    // Each pop-up opens on tap, shows its close button and lies fully inside the 390 px screen, with no scrolling first.
    async function checkPopup(icon: Locator, picture: string): Promise<void> {
      await icon.tap();
      const popup = page.getByRole('tooltip');
      await expect(popup).toBeVisible();
      await expectTapTarget(page.getByRole('button', { name: 'Close' }));
      const edges = await popup.evaluate((element) => {
        const { left, right } = element.getBoundingClientRect();
        return { left, right };
      });
      expect(edges.left, 'the pop-up starts inside the screen').toBeGreaterThanOrEqual(0);
      expect(edges.right, 'the pop-up ends inside the screen').toBeLessThanOrEqual(390);
      const box = await icon.boundingBox();
      if (!box) throw new Error('the exit icon has no box');
      await page.screenshot({
        path: `${OUTPUT_DIR}/${fixtureId}/${picture}-390.png`,
        clip: { x: 0, y: Math.max(0, box.y - 6), width: 390, height: 260 },
      });
      await page.getByRole('button', { name: 'Close' }).tap();
      await expect(page.getByRole('tooltip')).toHaveCount(0);
    }

    // The shown box is Round 4: its Room A is the first exit icon on the page.
    await checkPopup(page.getByRole('button', { name: /Where players go from/ }).first(), 'exit-popup-touch');
    // The standings column is a tab of its own on a phone.
    await page.getByRole('tab', { name: /^Qualification/ }).tap();
    await checkPopup(
      page.getByRole('button', { name: 'Where players go from qualification' }),
      'exit-popup-touch-standings',
    );
    expect(errors, 'expected zero console errors').toEqual([]);
  });
});

test.describe('the rankings image', () => {
  test.use({ locale: 'en-GB', timezoneId: 'Europe/Paris' });

  // A finished tournament (podium colours) and a running one (those still in, the label "LIVE").
  for (const id of [
    'ffa37-finished',
    'ffa37-quarters',
    'teams2v2-13-finished',
    'teams-5v5-final',
    'teams-4v4-13',
    'long-names-teams3-13-finished',
  ]) {
    test(`${id}: Download image saves a PNG`, async ({ page }) => {
      const fixture = fixtureTournaments().find((candidate) => candidate.id === id);
      if (!fixture) throw new Error(`no fixture ${id}`);
      const errors = collectConsoleErrors(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await serve(page, servedFor(fixture));
      await open(page, `/?t=${id}`);
      await page
        .getByRole('navigation', { name: 'Tournament sections' })
        .getByRole('button', { name: /Rankings/ })
        .click();
      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download image' }).click();
      const file = await download;
      expect(file.suggestedFilename()).toMatch(/-rankings\.png$/);
      mkdirSync(`${OUTPUT_DIR}/${id}`, { recursive: true });
      await file.saveAs(`${OUTPUT_DIR}/${id}/rankings-image.png`);
      expect(errors, 'expected zero console errors').toEqual([]);
    });
  }
});
