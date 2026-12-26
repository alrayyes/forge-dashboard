import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page } from '@playwright/test';
import { countFields, navCountsFor } from './nav-counts-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import {
  type MockPR,
  makePR,
  snapshot as pullSnapshot,
  stubStream,
} from './stable-rows-helper';

// When an update lands on a list the reader has been using. What holds a list
// is a component test (board-holds); this is the whole page: the live stream,
// real taps and keys, and where the rows end up, at phone, tablet and desktop.

test.use({ reducedMotion: 'reduce' });

const SIZES = [
  { width: 390, height: 844, touch: true },
  { width: 768, height: 1024, touch: true },
  { width: 1280, height: 800, touch: false },
];

function issue(number: number) {
  return {
    forge: 'github',
    repo: 'alrayyes/forge-dashboard',
    number,
    title: `Issue ${number}`,
    url: `https://example.com/issues/${number}`,
    author: 'claude',
    labels: [],
    createdAt: new Date(Date.now() - 3600_000).toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 60_000).toISOString(),
  };
}

const ISSUES = Array.from({ length: 20 }, (_, i) => issue(i + 1));

// Opened long ago by the list's sort, so it arrives above what is on screen.
const opened = {
  ...issue(99),
  updatedAt: new Date(Date.now() - 86_400_000).toISOString(),
};

const snapshot = (issues: ReturnType<typeof issue>[]) => ({
  ...fullDashboard([], issues),
  ...countFields(navCountsFor([], issues.length)),
});

const pulls = (prs: MockPR[]) => fullDashboard(pullSnapshot(prs).pullRequests);

async function open(page: Page) {
  await stubStream(page);
  await page.route('**/api/v1/dashboard', (route) =>
    route.fulfill({ json: snapshot(ISSUES) }),
  );
  await page.goto('/issues.html');
  await expect(rows(page)).toHaveCount(ISSUES.length);
}

async function push(page: Page, data: unknown) {
  await page.waitForFunction(
    () =>
      (window as unknown as { __es?: { onmessage: unknown } }).__es
        ?.onmessage != null,
  );
  await page.evaluate((body) => window.__push(body), data);
}

const rows = (page: Page) => page.locator('#issue-rows .row');
const title = (page: Page, n: number) =>
  page.getByRole('button', { name: `#${n} Issue ${n}`, exact: true });
const top = async (row: Locator) => (await row.boundingBox())?.y ?? 0;

for (const { width, height, touch } of SIZES) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height }, hasTouch: touch });

    test('an issue opened while the page is scrolled down appears, and the rows on screen stay', async ({
      page,
    }) => {
      await open(page);
      await title(page, 12).evaluate((el) =>
        el.scrollIntoView({ block: 'center' }),
      );
      const before = await top(title(page, 12));

      await push(page, snapshot([opened, ...ISSUES]));

      await expect(rows(page)).toHaveCount(21);
      expect(Math.abs((await top(title(page, 12))) - before)).toBeLessThan(2);
      // The list holds as many rows as the navigation says are open.
      await expect(
        page.locator('a[href="/issues.html"]:visible').first(),
      ).toContainText('21');
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    });

    test('a row pressed and its dialog closed no longer holds the list', async ({
      page,
    }) => {
      await open(page);
      const row = title(page, 20);
      await (touch ? row.tap() : row.click());
      const close = page
        .getByRole('dialog')
        .getByRole('button', { name: 'Close details' });
      await (touch ? close.tap() : close.click());
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.mouse.move(0, 0);

      await push(page, snapshot([opened, ...ISSUES.slice(1)]));

      await expect(title(page, 99)).toBeVisible();
      await expect(title(page, 1)).toHaveCount(0);
    });
  });
}

test('a row with keyboard focus holds the list until focus leaves', async ({
  page,
}) => {
  await open(page);
  await title(page, 20).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(title(page, 20)).toBeFocused();

  await push(page, snapshot([opened, ...ISSUES]));
  await expect(rows(page)).toHaveCount(20);

  await title(page, 20).blur();
  await expect(rows(page)).toHaveCount(21);
});

test('the mouse resting on the list holds it until it leaves', async ({
  page,
}) => {
  await open(page);
  await title(page, 20).hover();

  await push(page, snapshot([opened, ...ISSUES]));
  await expect(rows(page)).toHaveCount(20);

  await page.mouse.move(0, 0);
  await expect(rows(page)).toHaveCount(21);
});

test.describe('on the pull requests page', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('a row tapped and its dialog closed no longer holds the list', async ({
    page,
  }) => {
    await stubStream(page);
    await page.route('**/api/v1/dashboard', (route) =>
      route.fulfill({ json: pulls([makePR(1), makePR(2)]) }),
    );
    await page.goto('/pull-requests.html');
    await page.getByRole('button', { name: '#1 Pull request 1' }).tap();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close details' })
      .tap();

    await push(page, pulls([makePR(1), makePR(2), makePR(3)]));

    await expect(page.locator('#pr-rows .row')).toHaveCount(3);
  });
});
