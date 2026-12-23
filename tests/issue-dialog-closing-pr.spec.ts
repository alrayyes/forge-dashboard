import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';

// The issue dialog lists the pull requests that will close the issue, drawn
// by the same code as the pill on the issue row. Mocks /api/v1/dashboard and the
// issue details endpoint only and writes no saved state.

const NOW = new Date();
const ago = (minutes: number) =>
  new Date(NOW.getTime() - minutes * 60_000).toISOString();
const REPO = 'alrayyes/forge-dashboard';

const none = { passed: 0, running: 0, waiting: 0, failed: 0 };
const linked = (number: number, overrides: Record<string, unknown> = {}) => ({
  forge: 'github',
  repo: REPO,
  number,
  draft: false,
  pageUrl: `/pull-requests.html?pr=github/${REPO}/${number}`,
  ci: 'success',
  checks: { ...none, passed: 3 },
  awaitingWorkflowApproval: false,
  runAwaitingApproval: 'not_waiting',
  ...overrides,
});

const issue = (
  number: number,
  linkedPullRequests: unknown[],
  referencedByPullRequests: unknown[] = [],
) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Issue ${number}`,
  url: `https://example.com/issues/${number}`,
  author: 'ryankes',
  labels: [{ name: 'enhancement' }],
  createdAt: ago(60),
  updatedAt: ago(5),
  linkedPullRequests,
  referencedByPullRequests,
  shippedIn: [],
});

const pullRequest = (number: number) => ({
  forge: 'github',
  repo: REPO,
  number,
  title: `Pull request ${number}`,
  url: `https://example.com/pull/${number}`,
  author: 'ryankes',
  draft: false,
  ci: 'success',
  labels: [],
  createdAt: ago(60),
  updatedAt: ago(5),
  mergeStatus: 'mergeable',
  behind: false,
  kind: 'regular',
  closesIssues: [],
});

async function mockBoard(
  page: Page,
  issues: () => unknown[],
  pullRequests: unknown[] = [],
) {
  await page.route('**/api/v1/dashboard/stream*', (route) => route.abort());
  const snapshot = (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        dashboardBody({
          generatedAt: new Date().toISOString(),
          forges: [forgeHealth('github')],
          pullRequests,
          issues: issues(),
        }),
      ),
    });
  await page.route('**/api/v1/dashboard/refresh', snapshot);
  await page.route('**/api/v1/dashboard*', snapshot);
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: 'The pull request text.',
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
      ),
    }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: 'The issue text.',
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
          state: 'open',
        }),
      ),
    }),
  );
}

const rowPills = (page: Page) =>
  page.locator('#issue-rows .row').first().locator('.linked-pr');
const dialog = (page: Page) =>
  page.getByRole('dialog', { name: /^Issue details/ });
const dialogPills = (page: Page) => dialog(page).locator('.linked-pr');
const openDialog = (page: Page) =>
  page.locator('#issue-rows .row').first().locator('button.title').click();

test('the dialog shows the closing pull request with the row pill text and its name led by the relation', async ({
  page,
}) => {
  await mockBoard(page, () => [issue(1, [linked(12)])]);
  await page.goto('/issues.html');
  await openDialog(page);

  await expect(dialog(page)).toBeVisible();
  await expect(dialogPills(page)).toHaveCount(1);
  const name = await rowPills(page).getAttribute('aria-label');
  await expect(dialogPills(page)).toHaveAttribute(
    'aria-label',
    `Closed by: ${(name ?? '')
      .replace(/, pull request, closes this issue$/, '')
      .replace('Closed by #12', 'PR #12 · Open')}`,
  );
  // The band says the state in words, and its row label names the relation.
  await expect(dialogPills(page)).toHaveText(
    ((await rowPills(page).textContent()) ?? '').replace(
      '#12',
      'PR #12 · Open',
    ),
  );
  await expect(dialogPills(page)).toHaveAttribute('href', linked(12).pageUrl);
});

test('the dialog pill shows the same CI state as the row, failing and passing', async ({
  page,
}) => {
  const failing = linked(12, {
    ci: 'failure',
    checks: { ...none, passed: 2, failed: 1 },
  });
  const passing = linked(13);
  await mockBoard(page, () => [issue(1, [failing, passing])]);
  await page.goto('/issues.html');
  await openDialog(page);
  await expect(dialogPills(page)).toHaveCount(2);

  // The row draws the pipeline as a glyph, the dialog as the full pill; both
  // carry the same state class and the same text colour.
  const signature = (pill: Locator) =>
    pill.evaluate((el) => {
      const node = el.querySelector('.ci-pill, .ci-glyph');
      if (!node) return null;
      const state = ['success', 'failure', 'pending', 'awaiting', 'none'].find(
        (c) => node.classList.contains(c),
      );
      return { state, color: getComputedStyle(node).color };
    });
  for (const i of [0, 1]) {
    await expect
      .poll(async () => {
        const [inDialog, inRow] = [
          await signature(dialogPills(page).nth(i)),
          await signature(rowPills(page).nth(i)),
        ];
        return inDialog?.state === inRow?.state && inDialog?.state;
      })
      .toBeTruthy();
  }
  // The two pipelines differ, so the comparison above is not vacuous.
  expect(await signature(dialogPills(page).nth(0))).not.toEqual(
    await signature(dialogPills(page).nth(1)),
  );
});

test('an issue nothing closes shows no pills in the dialog', async ({
  page,
}) => {
  await mockBoard(page, () => [issue(1, [])]);
  await page.goto('/issues.html');
  await openDialog(page);

  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('.linked-prs')).toHaveCount(0);
});

test('the pills follow the pull request list while the dialog stays open', async ({
  page,
}) => {
  let list: unknown[] = [];
  await mockBoard(page, () => [issue(1, list)]);
  const refresh = () =>
    page.evaluate(() =>
      document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
    );
  await page.goto('/issues.html');
  await openDialog(page);
  await expect(dialog(page)).toBeVisible();
  await expect(dialogPills(page)).toHaveCount(0);
  const name = await dialog(page).getAttribute('aria-label');
  const group = (label: string) =>
    dialog(page).getByRole('group', { name: label });
  await expect(group('Labels')).toBeVisible();

  list = [linked(12)];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(1);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).locator('.related-band')).toBeVisible();
  await expect(group('Labels')).toBeVisible();
  await expect(dialog(page)).toHaveAttribute('aria-label', name ?? '');

  list = [linked(12, { draft: true }), linked(13)];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(2);
  await expect(dialogPills(page).first()).toContainText('· Draft');

  list = [];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();
  await expect(group('Labels')).toBeVisible();
  await expect(dialog(page).locator('.related-band')).toHaveCount(0);
  await expect(dialog(page)).toHaveAttribute('aria-label', name ?? '');
});

test('focus on a pill survives a poll that changes the list', async ({
  page,
}) => {
  let list: unknown[] = [linked(12), linked(13)];
  await mockBoard(page, () => [issue(1, list)]);
  const refresh = () =>
    page.evaluate(() =>
      document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
    );
  const focusedHref = () =>
    page.evaluate(() => document.activeElement?.getAttribute('href') ?? null);
  await page.goto('/issues.html');
  await openDialog(page);
  await dialogPills(page).nth(1).focus();
  await expect.poll(focusedHref).toBe(linked(13).pageUrl);

  // The other pill is replaced: focus stays on the same one.
  list = [linked(11), linked(13)];
  await refresh();
  await expect(dialogPills(page).first()).toHaveAttribute(
    'href',
    linked(11).pageUrl,
  );
  await expect.poll(focusedHref).toBe(linked(13).pageUrl);

  // The focused one goes: focus stays inside the dialog, not on the page.
  list = [linked(11)];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(1);
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.tagName))
    .not.toBe('BODY');
  expect(
    await dialog(page).evaluate((d) => d.contains(document.activeElement)),
  ).toBe(true);
});

test('focus outside the pills stays put when a poll changes the list', async ({
  page,
}) => {
  let list: unknown[] = [linked(12)];
  await mockBoard(page, () => [issue(1, list)]);
  const refresh = () =>
    page.evaluate(() =>
      document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
    );
  const focusedIsDialog = () =>
    dialog(page).evaluate((d) => document.activeElement === d);
  await page.goto('/issues.html');
  await openDialog(page);
  // Park focus on the dialog itself: not a pill, and not the close button
  // the restore would fall back to.
  await dialog(page).evaluate((d) => {
    d.tabIndex = -1;
    d.focus();
  });
  await expect.poll(focusedIsDialog).toBe(true);

  list = [linked(12), linked(13)];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(2);
  await expect.poll(focusedIsDialog).toBe(true);

  list = [];
  await refresh();
  await expect(dialogPills(page)).toHaveCount(0);
  await expect.poll(focusedIsDialog).toBe(true);
});

// https://github.com/alrayyes/forge-dashboard/issues/2666
test('a click on the closing pull request in the dialog opens its dialog and stays on the page', async ({
  page,
}) => {
  await mockBoard(page, () => [issue(1, [linked(12)])], [pullRequest(12)]);
  await page.goto('/issues.html');
  await openDialog(page);
  const before = page.url();
  const historyBefore = await page.evaluate(() => history.length);

  await dialogPills(page).first().click();

  await expect(
    page.getByRole('dialog', { name: /^Pull request details/ }),
  ).toBeVisible();
  await expect(dialog(page)).toHaveCount(0);
  expect(page.url()).toBe(before);
  expect(await page.evaluate(() => history.length)).toBe(historyBefore);

  // Back leaves the Issues page the way it was, with no stray entry.
  await page.keyboard.press('Escape');
  await expect(page.locator('#issue-rows .row')).toHaveCount(1);
  expect(page.url()).toBe(before);
});

test('the pull request dialog opened from the issue dialog gives focus back to the row pill', async ({
  page,
}) => {
  await mockBoard(page, () => [issue(1, [linked(12)])], [pullRequest(12)]);
  await page.goto('/issues.html');
  await openDialog(page);
  await dialogPills(page).first().click();
  const prDialog = page.getByRole('dialog', { name: /^Pull request details/ });
  await expect(prDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(prDialog).toBeHidden();
  await expect(rowPills(page).first()).toBeFocused();
});

test('a modified click on the dialog pill is left to the browser and opens the page in a new tab', async ({
  page,
  context,
}) => {
  await mockBoard(page, () => [issue(1, [linked(12)])], [pullRequest(12)]);
  await page.goto('/issues.html');
  await openDialog(page);
  const before = page.url();

  const opened = context.waitForEvent('page');
  await dialogPills(page)
    .first()
    .click({ modifiers: ['Control'] });
  const tab = await opened;

  await tab.waitForURL(/\/pull-requests\.html\?pr=github\//);
  expect(page.url()).toBe(before);
  await expect(dialog(page)).toBeVisible();
});

test(`has no axe violations with a closing pull request in the dialog, light and dark at every width`, async ({
  page,
}) => {
  for (const width of [1280, 390]) {
    for (const scheme of ['light', 'dark'] as const) {
      await test.step(`${width}px ${scheme}`, async () => {
        await mockBoard(page, () => [issue(1, [linked(12)])]);

        await page.setViewportSize({ width, height: 800 });

        await page.emulateMedia({ colorScheme: scheme });

        await page.goto('/issues.html');

        await openDialog(page);

        await expect(dialogPills(page)).toHaveCount(1);

        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
          .analyze();

        expect(results.violations).toEqual([]);
      });
    }
  }
});

test('the dialog lists the referencing pull requests under Referenced by, after the closing one, and follows a poll', async ({
  page,
}) => {
  let list = [issue(1, [linked(12)], [linked(13)])];
  await mockBoard(page, () => list);
  await page.goto('/issues.html');
  await openDialog(page);

  await expect(dialog(page)).toBeVisible();
  await expect(dialogPills(page)).toHaveCount(2);
  await expect(dialog(page).locator('.related-label')).toHaveText([
    'Closed by',
    'Referenced by',
  ]);
  await expect(dialogPills(page).first()).toHaveAccessibleName(
    /^Closed by: PR #12 · Open /,
  );
  await expect(dialogPills(page).last()).toHaveAccessibleName(
    /^Referenced by: PR #13 · Open /,
  );

  list = [issue(1, [linked(12)], [linked(13), linked(14)])];
  await page.evaluate(() =>
    document.querySelector<HTMLElement>('#force-refresh-button')?.click(),
  );
  await expect(dialogPills(page)).toHaveCount(3);
});
