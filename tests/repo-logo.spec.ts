import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { proxiedImage, routeImage } from './proxied-image';
import { test } from './server-fixture';

// A repository's own logo shows beside its name on the pull request rows and
// on the Repositories page when the forge has one, and nothing otherwise.
// https://github.com/alrayyes/forge-dashboard/issues/2001

const LOGO = 'https://repository-images.githubusercontent.com/1/logo';
const BROKEN = 'https://repository-images.githubusercontent.com/1/broken';

const IMAGE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="#2c7a4b"/></svg>',
);

const REPOS = [
  { name: 'with-logo', logoUrl: LOGO },
  { name: 'no-logo', logoUrl: '' },
  { name: 'http-logo', logoUrl: 'http://repository-images.example.com/1/x' },
  { name: 'broken-logo', logoUrl: BROKEN },
];

function repo({ name, logoUrl }: { name: string; logoUrl: string }) {
  return {
    forge: 'github',
    fullName: `alrayyes/${name}`,
    url: `https://github.com/alrayyes/${name}`,
    ...(logoUrl ? { logoUrl } : {}),
    hasWebhook: false,
    canManageWebhooks: false,
    ignored: false,
    ignoredPRs: false,
    ignoredIssues: false,
    autoUpdateBranch: false,
  };
}

function pr(number: number, name: string) {
  return {
    forge: 'github',
    repo: `alrayyes/${name}`,
    number,
    title: `PR in ${name}`,
    url: `https://github.com/alrayyes/${name}/pull/${number}`,
    author: 'claude',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date(Date.now() - (100 - number) * 1000).toISOString(),
    mergeStatus: 'mergeable',
  };
}

async function mock(page: Page) {
  await routeImage(page, LOGO, (route: Route) =>
    route.fulfill({ status: 200, contentType: 'image/svg+xml', body: IMAGE }),
  );
  await routeImage(page, BROKEN, (route: Route) => route.abort());
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github', { repoCount: REPOS.length })],
          pullRequests: REPOS.map((r, i) => pr(i + 1, r.name)),
          issues: [],
          openIssueCount: 0,
          repos: REPOS.map(repo),
          hiddenDrafts: 0,
        }),
      ),
    }),
  );
}

async function openRows(page: Page) {
  await mock(page);
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows > .row')).toHaveCount(REPOS.length);
}

const repoCell = (page: Page, name: string) =>
  page
    .locator('#pr-rows > .row', { hasText: `PR in ${name}` })
    .locator('.repo');

test.describe('Repository logo (#2001)', () => {
  test('a repository with a logo shows it left of the name on its rows', async ({
    page,
  }) => {
    await openRows(page);
    const cell = repoCell(page, 'with-logo');
    await expect(cell.locator('img.repo-logo')).toHaveAttribute(
      'src',
      proxiedImage(LOGO),
    );
    await expect(cell.locator('.repo-name')).toHaveText('alrayyes/with-logo');
  });

  test('the logo is decorative, the name already says which repository', async ({
    page,
  }) => {
    await openRows(page);
    await expect(
      repoCell(page, 'with-logo').locator('img.repo-logo'),
    ).toHaveAttribute('alt', '');
  });

  test('a repository with no logo draws nothing extra on a row', async ({
    page,
  }) => {
    await openRows(page);
    await expect(repoCell(page, 'no-logo').locator('img')).toHaveCount(0);
    await expect(
      repoCell(page, 'no-logo').locator('.logo-placeholder'),
    ).toHaveCount(0);
  });

  test('an http logo is never loaded', async ({ page }) => {
    await openRows(page);
    await expect(repoCell(page, 'http-logo').locator('img')).toHaveCount(0);
  });

  test('a logo that fails to load falls back to the name alone', async ({
    page,
  }) => {
    await openRows(page);
    const cell = repoCell(page, 'broken-logo');
    await expect(cell.locator('img')).toHaveCount(0);
    await expect(cell.locator('.repo-name')).toHaveText('alrayyes/broken-logo');
  });

  test('Settings, Repositories shows it beside the repository name too', async ({
    page,
  }) => {
    await mock(page);
    await page.goto('/settings.html#repositories');
    const rows = page.locator('#repositories-rows tr');
    await expect(rows).toHaveCount(REPOS.length);
    await expect(
      rows.filter({ hasText: 'alrayyes/with-logo' }).locator('img.repo-logo'),
    ).toHaveAttribute('src', proxiedImage(LOGO));
    await expect(
      rows.filter({ hasText: 'alrayyes/no-logo' }).locator('img'),
    ).toHaveCount(0);
    await expect(
      rows.filter({ hasText: 'alrayyes/no-logo' }).locator('.logo-placeholder'),
    ).toHaveCount(1);
  });

  test('Settings, Repositories draws a logo over its initial, in the same box (#5124)', async ({
    page,
  }) => {
    await mock(page);
    await page.goto('/settings.html#repositories');
    const rows = page.locator('#repositories-rows tr');
    const box = rows
      .filter({ hasText: 'alrayyes/with-logo' })
      .locator('.logo-placeholder');
    await expect(box).toHaveClass(/has-picture/);
    const img = box.locator('img.repo-logo');
    await expect(img).toHaveAttribute('alt', '');
    await expect
      .poll(async () => {
        const [outer, inner] = [
          await box.boundingBox(),
          await img.boundingBox(),
        ];
        return [inner?.x === outer?.x, inner?.y === outer?.y, inner?.width];
      })
      .toEqual([true, true, 16]);

    const broken = rows.filter({ hasText: 'alrayyes/broken-logo' });
    await expect(broken.locator('img')).toHaveCount(0);
    await expect(broken.locator('.logo-placeholder')).not.toHaveClass(
      /has-picture/,
    );
  });

  test('a Settings, Repositories cell reads as the bare repository name, with or without a logo', async ({
    page,
  }) => {
    await mock(page);
    await page.goto('/settings.html#repositories');
    await expect(page.locator('#repositories-rows tr')).toHaveCount(
      REPOS.length,
    );
    // The cell also carries the row's polling-only note; the name leads it.
    const names = (
      await page
        .locator('#repositories-rows tr td:nth-child(2)')
        .allTextContents()
    ).map((t) => t.trim().split(/\s+/)[0]);

    expect(names.sort()).toEqual(REPOS.map((r) => `alrayyes/${r.name}`).sort());
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`Settings, Repositories with a logo has no accessibility violations in ${scheme} mode`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await mock(page);
      await page.goto('/settings.html#repositories');
      await expect(
        page
          .locator('#repositories-rows tr', { hasText: 'alrayyes/with-logo' })
          .locator('img.repo-logo'),
      ).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(results.violations).toEqual([]);
    });

    for (const width of [1280, 390]) {
      test(`rows with a logo have no accessibility violations in ${scheme} mode at ${width}px`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await openRows(page);
        await expect(
          repoCell(page, 'with-logo').locator('img.repo-logo'),
        ).toBeVisible();
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();
        expect(results.violations).toEqual([]);
      });
    }
  }
});
