import AxeBuilder from '@axe-core/playwright';
import { expect, type Page } from '@playwright/test';
import { pullRequestDetailsBody } from './details-body-helper';
import { fullDashboard } from './server-fields-helper';
import { test } from './server-fixture';
import { settle } from './settle-helper';

// With a modal dialog open the page behind it stays put and shows no second
// scrollbar. The lock is one app-wide rule, so one journey proves the wheel on
// the pull request dialog and a sweep proves every other <dialog> the pages
// render gets the same lock.

test.use({ viewport: { width: 390, height: 700 } });

const pr = (number: number) => ({
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/${number}`,
  author: 'claude',
  draft: false,
  kind: 'regular',
  ci: 'success',
  labels: [] as { name: string; color: string }[],
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  mergeStatus: 'mergeable',
  behind: false,
  closesIssues: [],
});

async function board(page: Page) {
  const rows = Array.from({ length: 30 }, (_, i) => pr(i + 1));
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  await page.route('**/api/v1/dashboard*', (route) =>
    route.fulfill({ json: fullDashboard(rows) }),
  );
  await page.route('**/api/v1/pull-requests/details*', (route) =>
    route.fulfill({
      json: pullRequestDetailsBody({
        description: {
          text: 'A description',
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
  await page.goto('/pull-requests.html');
  await expect(page.locator('#pr-rows .row').first()).toBeVisible();
}

const html = (page: Page, prop: string) =>
  page.evaluate(
    (p) => getComputedStyle(document.documentElement).getPropertyValue(p),
    prop,
  );

test('wheeling past the end of the dialog leaves the page where it was', async ({
  page,
}) => {
  await board(page);
  await page.evaluate(() => window.scrollTo(0, 200));
  const before = await page.evaluate(() => window.scrollY);
  expect(before).toBeGreaterThan(0);
  const width = await page.evaluate(() => document.documentElement.clientWidth);
  // At rest the page reserves no gutter, so no other layout moves.
  expect(await html(page, 'scrollbar-gutter')).toBe('auto');

  await page.locator('#pr-rows .row button.title').first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await settle(page);

  expect(await html(page, 'overflow-y')).toBe('hidden');
  expect(await html(page, 'scrollbar-gutter')).toBe('stable');
  expect(await page.evaluate(() => document.documentElement.clientWidth)).toBe(
    width,
  );

  await dialog.hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, 600);
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(await html(page, 'overflow-y')).not.toBe('hidden');
  expect(await html(page, 'scrollbar-gutter')).toBe('auto');
  expect(await page.evaluate(() => window.scrollY)).toBe(before);
  await page.mouse.wheel(0, 300);
  await expect
    .poll(() => page.evaluate(() => window.scrollY))
    .toBeGreaterThan(before);
});

const expected: Record<string, string[]> = {
  '/pull-requests.html': [
    'details-dialog',
    'filter-sheet',
    'image-lightbox',
    'live-details',
    'more-sheet',
    'pipeline-dialog',
    'rerun-all-dialog',
    'update-all-dialog',
  ],
  '/insights.html': ['filter-sheet', 'more-sheet'],
};

for (const path of ['/pull-requests.html', '/insights.html']) {
  test(`every modal dialog on ${path} locks the page`, async ({ page }) => {
    await board(page);
    await page.goto(path);
    // Some dialogs come in a chunk fetched after the page is drawn (#8832).
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.querySelectorAll('dialog')]
            .map((el) => el.id || el.classList[0])
            .sort(),
        ),
      )
      .toEqual([...expected[path]].sort());
    await settle(page);
    const found = await page.evaluate(() => {
      const results: {
        id: string;
        locked: boolean;
        contained: boolean;
      }[] = [];
      for (const el of document.querySelectorAll('dialog')) {
        el.showModal();
        const scrollers = [el, ...el.querySelectorAll<HTMLElement>('*')].filter(
          (n) => {
            const o = getComputedStyle(n).overflowY;
            return (
              (o === 'auto' || o === 'scroll') && !n.matches('.run-output-text')
            );
          },
        );
        results.push({
          id: el.id || el.classList[0],
          locked:
            getComputedStyle(document.documentElement).overflowY === 'hidden',
          contained: [el, ...scrollers].every(
            (n) => getComputedStyle(n).overscrollBehaviorY === 'contain',
          ),
        });
        el.close();
      }
      return results;
    });
    // Not vacuous: the dialogs each page renders are named, and none arrived
    // since the wait above.
    expect(found.map((d) => d.id).sort()).toEqual(expected[path].sort());
    for (const d of found) {
      expect(d, d.id).toEqual({ id: d.id, locked: true, contained: true });
    }
  });
}

// The other modal callers (advisories, the bulk-action confirms, the wide log,
// the image viewer) are not in the DOM until opened. They share the rule, so
// it is asserted against a dialog built here, with a scroll area inside, and
// the run log's own `auto` is proven to survive it.
test('a rendered modal and its scroll areas follow the shared rule', async ({
  page,
}) => {
  await board(page);
  const result = await page.evaluate(() => {
    const dialog = document.createElement('dialog');
    dialog.innerHTML =
      '<div id="area" style="overflow-y:auto;height:50px"><p style="height:400px">x</p></div>' +
      '<pre class="run-output-text" style="overflow-y:auto;height:50px">y</pre>';
    document.body.append(dialog);
    dialog.showModal();
    const get = (sel: string) =>
      getComputedStyle(dialog.querySelector(sel) as Element)
        .overscrollBehaviorY;
    const out = {
      locked: getComputedStyle(document.documentElement).overflowY,
      dialog: getComputedStyle(dialog).overscrollBehaviorY,
      area: get('#area'),
      log: get('.run-output-text'),
    };
    dialog.close();
    dialog.remove();
    return out;
  });
  expect(result).toEqual({
    locked: 'hidden',
    dialog: 'contain',
    area: 'contain',
    log: 'auto',
  });
});
