import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { forgeHealth } from './forge-health-helper';
import { filtersInSheet, test } from './server-fixture';

// The owner's report on #4093 after #4095: pressing a choice's name, picture
// or the empty space beside it must tick it, in every pick filter (repo,
// author, label). The spots, sizes and Space key are proved on the control in
// web/src/lib/pick-row-press.component.ts, with real mouse and touch input.
// What stays here is that the two pages that mount the filters (the list and
// Insights) put a pressed name through to the page, on a desktop and a phone.

function pr(repo: string, n: number, author = 'alice') {
  return {
    forge: 'github',
    repo,
    number: n,
    title: `Change ${n}`,
    url: `https://example.com/${n}`,
    author,
    draft: false,
    ci: 'success',
    mergeStatus: 'mergeable',
    labels: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

const PRS = [
  pr('alrayyes/app', 1, 'alice'),
  pr('alrayyes/lib', 2, 'bob'),
  { ...pr('alrayyes/web', 3, 'alice'), forge: 'forgejo' },
];
const ISSUES = PRS.map((p, i) => ({ ...p, number: 10 + i }));

async function open(
  page: Page,
  which: 'repo' | 'author' | 'label',
  path: string,
) {
  await page.route('**/api/v1/dashboard/stream*', (route: Route) =>
    route.abort(),
  );
  await page.route('**/api/v1/dashboard*', (route: Route) =>
    route.fulfill({
      json: dashboardBody({
        generatedAt: new Date().toISOString(),
        forges: [
          forgeHealth('github', { repoCount: 2 }),
          forgeHealth('forgejo'),
        ],
        pullRequests: PRS.map((p, i) => ({
          ...p,
          labels: [{ name: i === 0 ? 'bug' : 'docs', color: 'd73a4a' }],
        })),
        issues: ISSUES.map((p, i) => ({
          ...p,
          labels: [{ name: i === 0 ? 'bug' : 'docs', color: 'd73a4a' }],
        })),
        repos: [],
        hiddenDrafts: 0,
      }),
    }),
  );
  await page.goto(path);
  await expect(
    page.locator('#shared-repo-filter-button').first(),
  ).toBeAttached();
  const filters = page.getByRole('button', { name: /^Filters/ });
  const button = page.locator(`#shared-${which}-filter-button:visible`).first();
  // The bar is not drawn until the list is known (#4276), so wait for either
  // the Filters button (phone) or the pick button itself (desktop).
  // Wider screens draw both (#5896).
  await expect(filters.or(button).first()).toBeVisible();
  if (await filtersInSheet(page)) await filters.click();
  await button.click();
  return button.locator('xpath=..');
}

async function rect(el: Locator) {
  const b = await el.boundingBox();
  if (!b) throw new Error('not laid out');
  return b;
}

const sizes = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone 390', width: 390, height: 844 },
] as const;
const kinds = [
  { which: 'repo', first: 'alrayyes/app' },
  { which: 'author', first: 'alice' },
  { which: 'label', first: 'bug' },
] as const;

const pages = ['/pull-requests.html', '/insights.html'];

for (const size of sizes) {
  for (const kind of kinds) {
    for (const path of pages) {
      test.describe(`${kind.which} row on ${path}, mouse, ${size.name}`, () => {
        test.use({
          viewport: { width: size.width, height: size.height },
          hasTouch: size.name !== 'desktop',
          isMobile: size.name !== 'desktop',
        });
        test('a real press on the name ticks it', async ({ page }) => {
          const host = await open(page, kind.which, path);
          const row = host
            .locator('.label-filter-option', { hasText: kind.first })
            .first();
          // The list opens under its button, which can sit at the foot of the
          // phone sheet, so scroll to the row as a person would.
          await row.scrollIntoViewIfNeeded();
          const r = await rect(row);
          const n = await rect(row.locator('.pick-name'));
          const x = n.x + n.width / 2;
          const y = r.y + r.height / 2;
          const input = row.getByRole('checkbox');
          if (size.name === 'desktop') await page.mouse.click(x, y);
          else await page.touchscreen.tap(x, y);
          await expect(input).toBeChecked();
          const button = host.locator('.label-filter-button').first();
          // The panel stays open, and the pick is applied: the button no
          // longer reads "All ...".
          await expect(button).toHaveAttribute('aria-expanded', 'true');
          await expect(button).not.toHaveText(/^All /);
        });
      });
    }
  }
}
