import AxeBuilder from '@axe-core/playwright';
import { expect, type Locator, type Page, type Route } from '@playwright/test';
import {
  actionsFooter,
  closeActionsDialog,
  openActionsDialog,
} from './actions-dialog-helper';
import { dashboardBody } from './dashboard-body-helper';
import { pullRequestDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { fullDashboard, fullPullRequest } from './server-fields-helper';
import { test } from './server-fixture';

// #6509: while the row's own merge runs, the auto-merge switch (row) and the
// dialog's Enable and Cancel auto-merge buttons are inert: aria-disabled, still
// focusable, the reason in their description, and a click, Enter or Space
// sends nothing. They work again once the merge fails.

const now = new Date().toISOString();
const REASON = 'The merge is under way.';

const ARMED = {
  autoMergeEnabled: true,
  ci: 'success',
  mergeStatus: 'mergeable',
  autoMerge: { state: 'waiting', code: '', message: 'Waiting.' },
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'close' },
    { action: 'cancel_auto_merge' },
  ],
};

const IDLE = {
  autoMergeEnabled: false,
  ci: 'success',
  mergeStatus: 'mergeable',
  allowedActions: [
    { action: 'merge', primary: true },
    { action: 'close' },
    { action: 'auto_merge' },
  ],
};

const makePR = (over: Record<string, unknown>) =>
  fullPullRequest({
    forge: 'forgejo',
    repo: 'alrayyes/dotfiles',
    number: 42,
    title: 'Add structured logging',
    url: 'https://example.com/42',
    author: 'ryankes',
    draft: false,
    ci: 'success',
    labels: [],
    createdAt: now,
    updatedAt: now,
    behind: false,
    kind: 'regular',
    ...over,
  } as { ci: string });

async function serve(page: Page, state: Record<string, unknown>) {
  const pr = makePR(state);
  const asked: string[] = [];
  let release: () => void = () => {};
  const gate = new Promise<void>((r) => {
    release = r;
  });
  await page.route('**/api/v1/dashboard/stream*', (r) => r.abort());
  for (const glob of ['**/api/v1/dashboard*', '**/api/v1/dashboard/refresh*'])
    await page.route(glob, (route: Route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(
          dashboardBody({
            ...fullDashboard([pr]),
            forges: [forgeHealth('forgejo')],
          }),
        ),
      }),
    );
  await page.route('**/api/v1/pull-requests/details*', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(
        pullRequestDetailsBody({
          description: {
            text: 'The description.',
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
  for (const path of ['auto-merge', 'auto-merge/cancel'])
    await page.route(`**/api/v1/pull-requests/${path}`, (route: Route) => {
      asked.push(path);
      return route.fulfill({ status: 204 });
    });
  // The merge request is held, then refused.
  await page.route('**/api/v1/pull-requests/merge', async (route: Route) => {
    await gate;
    return route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'merge failed', code: 'unknown' }),
    });
  });
  return { asked, fail: () => release() };
}

/** Starts the merge from the dialog's footer and leaves it held. */
async function startMerge(row: Locator) {
  const dialog = await openActionsDialog(row);
  const footer = actionsFooter(dialog);
  await footer.getByRole('button', { name: 'Merge', exact: true }).click();
  await footer.getByRole('button', { name: 'Confirm merge?' }).click();
  return dialog;
}

/** Click, Enter and Space on an inert control send nothing. */
async function pressAll(page: Page, control: Locator) {
  await control.focus();
  await control.click({ force: true });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(control).toBeFocused();
}

const cases = [
  { name: 'Cancel auto-merge', state: ARMED },
  { name: 'Enable auto-merge', state: IDLE },
];

for (const c of cases) {
  test(`dialog ${c.name} is inert while merging and works again after it fails`, async ({
    page,
  }) => {
    const server = await serve(page, c.state);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const dialog = await startMerge(row);
    const control = actionsFooter(dialog).getByRole('button', {
      name: c.name,
      exact: true,
    });
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    await expect(control).toHaveAttribute('title', new RegExp(REASON));
    await pressAll(page, control);
    expect(server.asked).toEqual([]);

    server.fail();
    await expect(control).not.toHaveAttribute('aria-disabled', 'true');
    await control.click({ force: true });
    await expect.poll(() => server.asked.length).toBe(1);
  });
}

test('the row switch is inert while merging and works again after it fails', async ({
  page,
}) => {
  const server = await serve(page, ARMED);
  await page.goto('/pull-requests.html');
  const row = page.locator('#pr-rows .row').first();
  const toggle = row.getByRole('switch', { name: 'Auto-merge' });
  await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
  const dialog = await startMerge(row);
  await closeActionsDialog(dialog);
  await expect(toggle).toHaveAttribute('aria-disabled', 'true');
  await expect(toggle).toHaveAttribute('title', new RegExp(REASON));
  await expect(toggle).not.toHaveAttribute('aria-busy', 'true');
  await pressAll(page, toggle);
  expect(server.asked).toEqual([]);

  server.fail();
  await expect(toggle).not.toHaveAttribute('aria-disabled', 'true');
  await toggle.click({ force: true });
  await expect.poll(() => server.asked.length).toBe(1);
});

for (const width of [390, 768, 1280]) {
  test(`axe finds nothing on the inert switch at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const server = await serve(page, ARMED);
    await page.goto('/pull-requests.html');
    const row = page.locator('#pr-rows .row').first();
    const dialog = await startMerge(row);
    const control = actionsFooter(dialog).getByRole('button', {
      name: 'Cancel auto-merge',
      exact: true,
    });
    await expect(control).toHaveAttribute('aria-disabled', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await closeActionsDialog(dialog);
    await expect(
      row.getByRole('switch', { name: 'Auto-merge' }),
    ).toHaveAttribute('aria-disabled', 'true');
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    server.fail();
  });
}
