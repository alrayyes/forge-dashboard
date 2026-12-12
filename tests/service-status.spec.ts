import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { closeStream, installFakeStream } from './fake-stream-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';

// The page asks GET /api/v1/status what the service is doing. While it is
// starting the page says so, and names no forge; while it stops it says
// Restarting; and a release it was not loaded with becomes a Reload prompt that
// nothing acts on by itself.

type Status = { phase: 'starting' | 'ready' | 'stopping'; version: string };

const pr = {
  forge: 'github',
  repo: 'acme/app',
  number: 42,
  title: 'Pull request 42',
  url: 'https://example.com/42',
  author: 'alice',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
};

async function open(
  page: Page,
  status: Status,
  url = '/pull-requests.html',
  prs: (typeof pr)[] = [],
) {
  await installFakeStream(page);
  await page.route(/\/api\/v1\/status$/, (route) =>
    route.fulfill({
      json: status,
      headers: { 'Cache-Control': 'no-store' },
    }),
  );
  await page.route(/\/api\/v1\/dashboard(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        ...fullDashboard(prs),
        readIntervalSeconds: 1,
        forges: [
          forgeHealth('github', { reachable: false, errorKind: 'unreachable' }),
        ],
      },
    }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      json: pullRequestDetailsBody({
        description: {
          text: 'Body.',
          format: 'markdown',
          truncated: false,
          edited: false,
          reactions: {
            thumbsUp: { count: 0, logins: [] },
            thumbsDown: { count: 0, logins: [] },
          },
        },
        comments: [],
        commentCount: 0,
        commentsTruncated: false,
        releaseNotes: null,
      }),
    }),
  );
  // The page's first answer is the release it loaded with: a spec changes the
  // version only after it.
  const first = page.waitForResponse(/\/api\/v1\/status$/);
  await page.goto(url);
  await first;
}

const banner = (page: Page) => page.locator('#error-banner');
const prompt = (page: Page) => page.locator('#reload-prompt');
const tags = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.describe('the service is starting', () => {
  test('says Starting up, not that a forge is unreachable, and clears when ready', async ({
    page,
  }) => {
    const status: Status = { phase: 'starting', version: '1.0.0' };
    await open(page, status);
    await expect(banner(page)).toHaveText(/Starting up\. Back in a moment\./);
    await expect(banner(page)).toHaveAttribute('role', 'status');
    await expect(page.locator('#unreachable-banner')).toHaveCount(0);

    status.phase = 'ready';
    await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
    await expect(page.locator('#unreachable-banner')).toBeVisible();
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, size] of [
      ['desktop', { width: 1280, height: 800 }],
      ['390px', { width: 390, height: 844 }],
    ] as const) {
      test(`has no axe violations at ${name}, ${scheme}`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(size);
        await open(page, { phase: 'starting', version: '1.0.0' });
        await expect(banner(page)).toHaveText(/Starting up/);
        const results = await new AxeBuilder({ page }).withTags(tags).analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});

test('says Restarting when the stream ends and the service is stopping', async ({
  page,
}) => {
  const status: Status = { phase: 'ready', version: '1.0.0' };
  await open(page, status);
  await expect(banner(page)).toHaveCount(0);

  status.phase = 'stopping';
  await closeStream(page);
  await expect(banner(page)).toHaveText(/Restarting\. Back in a moment\./);

  status.phase = 'ready';
  await expect(banner(page)).toHaveCount(0, { timeout: 10_000 });
});

test.describe('a new version', () => {
  test('offers a Reload and leaves the page and an unsaved edit alone', async ({
    page,
  }) => {
    const status: Status = { phase: 'ready', version: '1.0.0' };
    await open(page, status, '/settings.html#connections');
    const input = page.locator('#forgejo-url');
    await input.fill('https://git.example.com');
    await page.evaluate(() => {
      (window as unknown as { loadedMarker: number }).loadedMarker = 1;
    });
    await expect(prompt(page)).toHaveCount(0);

    status.version = '1.1.0';
    await closeStream(page).catch(() => {});
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await expect(prompt(page)).toHaveText(
      /A new version is available: 1\.0\.0 becomes 1\.1\.0\./,
    );
    await expect(
      prompt(page).getByRole('button', { name: 'Reload' }),
    ).toBeVisible();

    await page.waitForTimeout(500);
    await expect(input).toHaveValue('https://git.example.com');
    expect(
      await page.evaluate(
        () => (window as unknown as { loadedMarker?: number }).loadedMarker,
      ),
    ).toBe(1);
  });

  test('names the newest release when a third arrives', async ({ page }) => {
    const status: Status = { phase: 'ready', version: '1.0.0' };
    await open(page, status);
    status.version = '1.1.0';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await expect(prompt(page)).toHaveText(/1\.1\.0/);
    status.version = '1.2.0';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await expect(prompt(page)).toHaveText(
      /A new version is available: 1\.0\.0 becomes 1\.2\.0\./,
    );
  });

  // A browser test: the list is read and rendered by the running page.
  test('What changed lists the releases since this page loaded, as one', async ({
    page,
  }) => {
    const release = (version: string, notes: string) => ({
      version,
      date: '2026-01-01',
      url: '',
      notes,
    });
    let reads = 0;
    page.on('request', (request) => {
      if (request.url().endsWith('/changelog.json')) reads++;
    });
    await page.route('**/changelog.json', (route) =>
      route.fulfill({
        json: {
          releases: [
            release('1.2.0', '### Features\n\n* newer thing'),
            release('1.1.0', '### Features\n\n* older thing'),
            release('1.0.0', '### Features\n\n* already there'),
          ],
        },
      }),
    );
    await page.setViewportSize({ width: 390, height: 844 });
    const status: Status = { phase: 'ready', version: '1.0.0' };
    await open(page, status);
    status.version = '1.2.0';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await prompt(page).getByRole('button', { name: 'What changed' }).click();
    const card = page.getByRole('region', { name: '1.0.0 to 1.2.0' });
    await expect(card.getByRole('listitem')).toHaveText([
      'newer thing',
      'older thing',
    ]);
    await expect(card.getByRole('heading', { name: 'Features' })).toHaveCount(
      1,
    );
    const results = await new AxeBuilder({ page }).withTags(tags).analyze();
    expect(results.violations).toEqual([]);

    // Another answer naming the same releases changes nothing.
    const toggle = prompt(page).getByRole('button', { name: 'What changed' });
    await toggle.focus();
    const answered = page.waitForResponse(/\/api\/v1\/status$/);
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await answered;
    await page.waitForTimeout(500);
    await expect(toggle).toBeFocused();
    expect(reads).toBe(1);
  });

  test('leaves an open dialog open', async ({ page }) => {
    const status: Status = { phase: 'ready', version: '1.0.0' };
    await open(page, status, '/pull-requests.html', [pr]);
    await page.getByRole('button', { name: /^#42 / }).click();
    const dialog = page.getByRole('dialog', { name: /^Pull request details/ });
    await expect(dialog).toBeVisible();

    status.version = '1.1.0';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    await expect(prompt(page)).toHaveText(
      /A new version is available: 1\.0\.0 becomes 1\.1\.0\./,
    );
    await expect(dialog).toBeVisible();
  });

  test('Reload loads the page again', async ({ page }) => {
    const status: Status = { phase: 'ready', version: '1.0.0' };
    await open(page, status);
    status.version = '1.1.0';
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vite:preloadError')),
    );
    const reload = prompt(page).getByRole('button', { name: 'Reload' });
    await reload.click();
    await page.waitForLoadState('load');
    // The new page learns the new version as its own: nothing is offered.
    await expect(prompt(page)).toHaveCount(0);
  });

  for (const scheme of ['light', 'dark'] as const) {
    for (const [name, size] of [
      ['desktop', { width: 1280, height: 800 }],
      ['390px', { width: 390, height: 844 }],
    ] as const) {
      test(`the prompt has no axe violations at ${name}, ${scheme}`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize(size);
        const status: Status = { phase: 'ready', version: '1.0.0' };
        await open(page, status);
        status.version = '1.1.0';
        await page.evaluate(() =>
          window.dispatchEvent(new Event('vite:preloadError')),
        );
        await expect(prompt(page)).toBeVisible();
        const results = await new AxeBuilder({ page }).withTags(tags).analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});
