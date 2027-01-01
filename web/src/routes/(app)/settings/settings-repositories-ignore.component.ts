// Ignore on a repo row flips in place, like Auto-update and Rebase bots: the
// row stays where it is and says what is ignored in words. The separate
// "Ignored (N)" list is gone; Ignored is a filter on the same list.
// Moved from tests/settings-repositories-ignore.spec.ts (#5931). Ticket #4854.

import {
  AxeBuilder,
  expect,
  type Page,
  type Route,
  test,
} from '../../../lib/page/pipeline-run-output-harness';
import {
  dashboardBody,
  openRepositories,
} from './settings-repositories-harness';

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  forge: 'github',
  fullName: `owner/${name}`,
  url: `https://example.test/owner/${name}`,
  hasWebhook: true,
  canManageWebhooks: true,
  ignored: false,
  ignoredPRs: false,
  ignoredIssues: false,
  autoUpdateBranch: false,
  rebaseBots: false,
  autoUpdateBranchOwn: false,
  rebaseBotsOwn: false,
  ...extra,
});

async function open(
  page: Page,
  width: number,
  scheme: 'light' | 'dark',
  repos: Record<string, unknown>[],
) {
  await page.setViewportSize({ width, height: 800 });
  await page.emulateMedia({ colorScheme: scheme });
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [],
          pullRequests: [],
          issues: [],
          repos,
        }),
      ),
    }),
  );
  await openRepositories();
  await expect(page.locator('#repositories-rows tr').first()).toBeVisible();
}

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [320, 390, 1280]) {
    test.describe(`${width}px, ${scheme}`, () => {
      test('Ignore flips in place, says the scope in words, and flips back', async ({
        page,
      }) => {
        await open(page, width, scheme, [repo('a'), repo('b'), repo('c')]);
        const posts: string[] = [];
        await page.route(
          (url) => /\/api\/v1\/repos\/(ignore|unignore)$/.test(url.pathname),
          (route) => {
            posts.push(new URL(route.request().url()).pathname);
            return route.fulfill({ status: 204 });
          },
        );
        const rows = page.locator('#repositories-rows tr');
        const select = page.getByRole('combobox', { name: 'Ignore owner/b' });
        const gap = async () =>
          (await rows.nth(1).boundingBox())!.y -
          (await rows.first().boundingBox())!.y;
        const before = await gap();
        const heightBefore = (await rows.nth(1).boundingBox())!.height;

        await select.selectOption('prs');
        await expect(rows.nth(1)).toContainText('Ignored: pull requests');
        await expect(select).toHaveValue('prs');
        await expect(select).toHaveAttribute('data-ignored', 'true');
        await expect(rows).toHaveText([/owner\/a/, /owner\/b/, /owner\/c/]);
        await expect(page.locator('#repositories-status')).toContainText(
          'owner/b is now ignored',
        );
        // The row keeps its place in the list and is never shorter.
        expect(await gap()).toBe(before);
        expect(
          (await rows.nth(1).boundingBox())!.height,
        ).toBeGreaterThanOrEqual(heightBefore);
        await expect(page.locator('#repositories-ignored')).toHaveCount(0);
        await axe(page);

        // Nothing spills sideways and the control is a reachable target.
        const fit = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth,
          inner: window.innerWidth,
        }));
        expect(fit.scroll).toBeLessThanOrEqual(fit.inner);
        const box = (await select.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(24);
        expect(box.height).toBeGreaterThanOrEqual(24);
        expect(box.x + box.width).toBeLessThanOrEqual(fit.inner);

        // Another scope is reachable from the row, in place.
        await select.selectOption('both');
        await expect(rows.nth(1)).toContainText(
          'Ignored: pull requests and issues',
        );

        await select.selectOption('');
        await expect(rows.nth(1)).not.toContainText('Ignored:');
        await expect(select).not.toHaveAttribute('data-ignored', 'true');
        await expect(rows).toHaveCount(3);
        expect(posts).toEqual([
          '/api/v1/repos/ignore',
          '/api/v1/repos/ignore',
          '/api/v1/repos/unignore',
        ]);
        await axe(page);
      });

      test('the Ignored filter hides, shows or isolates ignored repos', async ({
        page,
      }) => {
        await open(page, width, scheme, [
          repo('a'),
          repo('b', { ignored: true, ignoredIssues: true }),
        ]);
        const rows = page.locator('#repositories-rows tr');
        const group = page.getByRole('radiogroup', { name: 'Ignored' });
        const pill = (name: string) => group.getByRole('radio', { name });

        // The default keeps today's view: ignored repos are hidden.
        await expect(pill('Hide')).toHaveAttribute('aria-checked', 'true');
        await expect(rows).toHaveText([/owner\/a/]);

        await pill('All').click();
        await expect(pill('All')).toHaveAttribute('aria-checked', 'true');
        await expect(rows).toHaveCount(2);
        await expect(rows.nth(1)).toContainText('Ignored: issues');
        await expect(
          rows.nth(1).getByRole('combobox', { name: 'Ignore owner/b' }),
        ).toHaveValue('issues');
        await axe(page);

        await pill('Only').click();
        await expect(rows).toHaveText([/owner\/b/]);

        await page.getByRole('button', { name: 'Clear filters' }).click();
        await expect(pill('Hide')).toHaveAttribute('aria-checked', 'true');
        await expect(rows).toHaveText([/owner\/a/]);
      });

      test('a repo just ignored stays visible until the filter changes', async ({
        page,
      }) => {
        await open(page, width, scheme, [repo('a'), repo('b')]);
        await page.route('**/api/v1/repos/ignore', (route) =>
          route.fulfill({ status: 204 }),
        );
        const rows = page.locator('#repositories-rows tr');
        await page
          .getByRole('combobox', { name: 'Ignore owner/a' })
          .selectOption('both');
        // The default view hides ignored repos, yet the row stays to undo.
        await expect(rows).toHaveCount(2);
        await expect(rows.first()).toContainText('Ignored:');

        const group = page.getByRole('radiogroup', { name: 'Ignored' });
        await group.getByRole('radio', { name: 'All' }).click();
        await group.getByRole('radio', { name: 'Hide' }).click();
        await expect(rows).toHaveText([/owner\/b/]);
      });

      test('a reload shows the saved state, not the kept row', async ({
        page,
      }) => {
        const saved = new Set<string>();
        await page.route('**/api/v1/repos/ignore', async (route) => {
          saved.add('owner/a');
          await route.fulfill({ status: 204 });
        });
        await open(page, width, scheme, [repo('a'), repo('b')]);
        // The server now reports what was saved.
        await page.unroute('**/api/v1/dashboard*');
        await page.route('**/api/v1/dashboard*', (route: Route) =>
          route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(
              dashboardBody({
                generatedAt: new Date().toISOString(),
                forges: [],
                pullRequests: [],
                issues: [],
                repos: [
                  repo('a', {
                    ignored: saved.has('owner/a'),
                    ignoredPRs: saved.has('owner/a'),
                  }),
                  repo('b'),
                ],
              }),
            ),
          }),
        );
        const rows = page.locator('#repositories-rows tr');
        await page
          .getByRole('combobox', { name: 'Ignore owner/a' })
          .selectOption('prs');
        await expect(rows).toHaveCount(2);
        await openRepositories();
        await expect(rows).toHaveText([/owner\/b/]);
      });

      test('the Only view with nothing left ignored names the filter', async ({
        page,
      }) => {
        await open(page, width, scheme, [
          repo('a', { ignored: true, ignoredPRs: true, ignoredIssues: true }),
          repo('b'),
          repo('c'),
        ]);
        await page.route('**/api/v1/repos/unignore', (route) =>
          route.fulfill({ status: 204 }),
        );
        const only = page
          .getByRole('radiogroup', { name: 'Ignored' })
          .getByRole('radio', { name: 'Only' });
        await only.click();
        await page
          .getByRole('combobox', { name: 'Ignore owner/a' })
          .selectOption('');
        // The pick keeps the group; picking it again lets go of the row.
        await only.click();
        await expect(page.locator('#repositories-no-results')).toHaveText(
          'No repos match these filters. No repo is ignored.',
        );
      });
    });
  }
}

// Saying what a toggle did adds a line above the rows. The page holds the
// control under the finger by adding blank room, and when the page is too short
// to scroll that room must not stretch the card down the screen (#6901).
for (const width of [390, 768, 1280]) {
  test(`${width}px: the card keeps its height after an Ignore toggle`, async ({
    page,
  }) => {
    const rows = [
      repo('a', { ignored: true, ignoredPRs: true }),
      repo('b'),
      repo('c'),
      repo('d'),
      repo('e'),
      ...Array.from({ length: 70 }, (_, i) =>
        repo(`z${i}`, { fullName: `other/z${i}` }),
      ),
    ];
    await open(page, width, 'light', rows);
    // A window taller than the page, so nothing can scroll.
    await page.setViewportSize({ width, height: 2000 });
    await page.route(
      (url) => /\/api\/v1\/repos\/(ignore|unignore)$/.test(url.pathname),
      (route) => route.fulfill({ status: 204 }),
    );
    await page
      .getByRole('radiogroup', { name: 'Ignored' })
      .getByRole('radio', { name: 'All' })
      .click();
    await page.locator('#repositories-search').fill('owner/');
    await expect(page.locator('#repositories-count')).toContainText(
      'Showing 5 of',
    );
    const card = page.locator('#repositories .card');
    const status = page.locator('#repositories-status');
    // What is under the last row: the card's own padding and nothing more.
    const under = () =>
      page.evaluate(() => {
        const box = (sel: string) =>
          document.querySelector(sel)!.getBoundingClientRect();
        return (
          box('#repositories .card').bottom - box('#repositories-rows').bottom
        );
      });
    const before = await under();

    await page
      .getByRole('combobox', { name: 'Ignore owner/b' })
      .selectOption('both');
    await expect(status).toContainText('is now ignored');
    expect(Math.abs((await under()) - before)).toBeLessThanOrEqual(1);
    await expect(card).toBeVisible();
  });
}
