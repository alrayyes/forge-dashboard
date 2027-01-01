import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { dashboardBody } from './dashboard-body-helper';
import { issueDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { settleAnimations } from './settle-animations-helper';

// The issue dialog closes its issue from the menu of its state pill, with or
// without a comment (#7278). A close asks for no confirmation: a snackbar
// offers Undo. This keeps the one whole journey in the browser; the cases of
// the menu, the snackbar, the refusals and the layout are in
// web/src/routes/(app)/issues/dashboard-issue-close.component.ts (#5931).
// Mocks /api/v1/dashboard, the details endpoint and the three issue action
// endpoints only, so it needs no second user.
//
// Undo over a confirm step, and a menu button for the state:
// https://www.nngroup.com/articles/confirmation-dialog/
// https://www.w3.org/WAI/ARIA/apg/patterns/menu-button/

const NOW = new Date().toISOString();

const ISSUE = {
  forge: 'github',
  repo: 'alrayyes/forge-dashboard',
  number: 7,
  title: 'The page loses its place',
  url: 'https://example.com/issues/7',
  author: 'ryankes',
  labels: [],
  createdAt: NOW,
  updatedAt: NOW,
};

const noReactions = {
  thumbsUp: { count: 0, logins: [] },
  thumbsDown: { count: 0, logins: [] },
};

type Posted = { path: string; body: Record<string, unknown> };

// The forge follows what was posted: a close makes the issue closed, a
// reopen makes it open again. The details endpoint reports that state.
async function start(page: Page) {
  const state = { closed: false as boolean, posted: [] as Posted[] };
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
          forges: [forgeHealth('github')],
          pullRequests: [],
          issues: state.closed ? [] : [ISSUE],
        }),
      ),
    }),
  );
  await page.route('**/api/v1/issues/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        issueDetailsBody({
          state: state.closed ? 'closed' : 'open',
          closeReasonSupported: false,
          description: {
            text: 'It jumps back to the top.',
            format: 'markdown',
            truncated: false,
            edited: false,
            reactions: noReactions,
          },
          comments: [],
          commentCount: 0,
          commentsTruncated: false,
        }),
      ),
    }),
  );
  for (const kind of ['close', 'reopen', 'comment'] as const) {
    await page.route(`**/api/v1/issues/${kind}`, (route: Route) => {
      state.posted.push({
        path: kind,
        body: route.request().postDataJSON() ?? {},
      });
      if (kind === 'close') state.closed = true;
      if (kind === 'reopen') state.closed = false;
      return route.fulfill({ status: 204 });
    });
  }
  await page.goto('/issues.html');
  await page.getByRole('button', { name: /^#7 / }).click();
  const dialog = page.getByRole('dialog', { name: /^Issue details/ });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('It jumps back to the top.')).toBeVisible();
  return { state, dialog };
}

async function expectNoViolations(page: Page) {
  await settleAnimations(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(results.violations).toEqual([]);
}

const pill = (dialog: ReturnType<Page['locator']>) =>
  dialog.locator('#details-state-pill');

const snackbar = (dialog: ReturnType<Page['locator']>) =>
  dialog.locator('.issue-snackbar');

async function choose(dialog: ReturnType<Page['locator']>, name: string) {
  await pill(dialog).click();
  await dialog.getByRole('menuitem', { name, exact: true }).click();
}

test('an issue closes with a comment and Undo reopens it', async ({ page }) => {
  const { dialog, state } = await start(page);
  await choose(dialog, 'Close with a comment');
  const field = dialog.getByRole('textbox', { name: 'Comment' });
  await expect(field).toBeFocused();
  await field.fill('Fixed in the last release.');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();

  await expect(
    snackbar(dialog).getByRole('button', { name: 'Undo' }),
  ).toBeFocused();
  await expect(pill(dialog)).toContainText('Closed');
  await snackbar(dialog).getByRole('button', { name: 'Undo' }).click();

  await expect(pill(dialog)).toContainText('Open');
  expect(state.posted.map((p) => p.path)).toEqual([
    'comment',
    'close',
    'reopen',
  ]);
  await expectNoViolations(page);
});

test('the axe helper moves on from an animation that is paused or never finishes', async ({
  page,
}) => {
  test.setTimeout(15_000);
  await start(page);
  await page.evaluate(() => {
    const paused = document.body.animate(
      { opacity: [1, 0.99] },
      { duration: 1000 },
    );
    paused.pause();
    document.body.animate({ opacity: [1, 0.99] }, { duration: 1e9 });
  });

  await expectNoViolations(page);
  // The one that never ends is named, not just waited out.
  expect(await settleAnimations(page)).toHaveLength(1);
});

test('the axe helper waits for an animation that the first one sets off', async ({
  page,
}) => {
  test.setTimeout(15_000);
  await start(page);
  await page.evaluate(() => {
    const w = window as unknown as { second?: Animation };
    const first = document.body.animate(
      { opacity: [1, 0.99] },
      { duration: 300 },
    );
    first.finished.then(() => {
      w.second = document.body.animate(
        { opacity: [1, 0.99] },
        { duration: 300 },
      );
    });
  });

  expect(await settleAnimations(page)).toEqual([]);
  expect(
    await page.evaluate(
      () => (window as unknown as { second?: Animation }).second?.playState,
    ),
  ).toBe('finished');
});
