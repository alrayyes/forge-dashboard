import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Route } from '@playwright/test';
import { actionError } from './action-error-helper';
import { dashboardBody } from './dashboard-body-helper';
import { issueDetailsBody } from './details-body-helper';
import { forgeHealth } from './forge-health-helper';
import { test } from './server-fixture';
import { settleAnimations } from './settle-animations-helper';

// The issue dialog closes its issue from the menu of its state pill, with or
// without a comment (#7278). A close asks for no confirmation: a snackbar
// offers Undo and stays until dismissed. A comment posts first and the close
// second, so a half that failed is named and only that half is offered again.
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

type Answer = { status: number; body?: unknown };

type Posted = { path: string; body: Record<string, unknown> };

// The forge follows what was posted: a close makes the issue closed, a
// reopen makes it open again. The details endpoint reports that state.
async function start(
  page: Page,
  answers: Partial<Record<'close' | 'reopen' | 'comment', Answer[]>> = {},
  {
    reachable = true,
    reasons = false,
  }: { reachable?: boolean; reasons?: boolean } = {},
) {
  const state = { closed: false as boolean, posted: [] as Posted[] };
  const queue = {
    close: [...(answers.close ?? [])],
    reopen: [...(answers.reopen ?? [])],
    comment: [...(answers.comment ?? [])],
  };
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
          forges: [forgeHealth('github', { reachable })],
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
          closeReasonSupported: reasons,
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
      const answer = queue[kind].shift() ?? { status: 204 };
      if (answer.status === 204) {
        if (kind === 'close') state.closed = true;
        if (kind === 'reopen') state.closed = false;
      }
      return route.fulfill({
        status: answer.status,
        contentType: 'application/json',
        body: answer.body === undefined ? '' : JSON.stringify(answer.body),
      });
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

const footer = (dialog: ReturnType<Page['locator']>) =>
  dialog.locator('.details-footer');

const pill = (dialog: ReturnType<Page['locator']>) =>
  dialog.locator('#details-state-pill');

const snackbar = (dialog: ReturnType<Page['locator']>) =>
  dialog.locator('.issue-snackbar');

async function choose(dialog: ReturnType<Page['locator']>, name: string) {
  await pill(dialog).click();
  await dialog.getByRole('menuitem', { name, exact: true }).click();
}

test('the Open pill offers Close and Close with a comment, and the footer only the link to the forge', async ({
  page,
}) => {
  const { dialog } = await start(page);

  await expect(footer(dialog).getByRole('button')).toHaveCount(0);
  await expect(
    footer(dialog).getByRole('link', { name: /Open on/ }),
  ).toHaveCount(0);
  await expect(dialog.locator('a.open-on-forge')).toBeVisible();
  await pill(dialog).click();
  await expect(dialog.getByRole('menuitem')).toHaveText([
    'Close issue',
    'Close with a comment',
  ]);
  await expect(dialog.getByRole('menuitem').first()).toBeFocused();
});

test('where the forge records why, the menu offers both reasons and sends the one chosen', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {}, { reasons: true });
  await pill(dialog).click();
  await expect(dialog.getByRole('menuitem')).toHaveText([
    'Close as completed',
    'Close as not planned',
    'Close with a comment',
  ]);
  await dialog.getByRole('menuitem', { name: 'Close as not planned' }).click();

  await expect(pill(dialog)).toContainText('Closed');
  expect(state.posted[0].body.reason).toBe('not_planned');
});

test('Close closes at once, leaves the dialog open on Closed and focuses Undo', async ({
  page,
}) => {
  const { dialog, state } = await start(page);
  await choose(dialog, 'Close issue');

  await expect(
    snackbar(dialog).getByRole('button', { name: 'Undo' }),
  ).toBeFocused();
  await expect(snackbar(dialog)).toContainText('Closed #7');
  await expect(pill(dialog)).toContainText('Closed');
  expect(state.posted).toEqual([
    {
      path: 'close',
      body: {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 7,
      },
    },
  ]);
});

test('Escape closes the menu without closing the dialog', async ({ page }) => {
  const { dialog, state } = await start(page);
  await pill(dialog).click();
  await page.keyboard.press('Escape');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('menu')).toHaveCount(0);
  await expect(pill(dialog)).toBeFocused();
  expect(state.posted).toEqual([]);
});

test('the pill opens on an arrow key and the arrows, Home and End move through the items', async ({
  page,
}) => {
  const { dialog } = await start(page);
  const items = dialog.getByRole('menuitem');
  await pill(dialog).focus();
  await page.keyboard.press('ArrowDown');

  await expect(dialog.getByRole('menu')).toBeVisible();
  await expect(items.first()).toBeFocused();

  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();

  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();

  await page.keyboard.press('ArrowUp');
  await expect(items.last()).toBeFocused();
});

test('a second press on the pill closes the menu', async ({ page }) => {
  const { dialog } = await start(page);
  await pill(dialog).click();
  await expect(dialog.getByRole('menu')).toBeVisible();
  await pill(dialog).click();

  await expect(dialog.getByRole('menu')).toHaveCount(0);
});

test('Undo posts the reopen and the pill says Open again', async ({ page }) => {
  const { dialog, state } = await start(page);
  await choose(dialog, 'Close issue');
  await snackbar(dialog).getByRole('button', { name: 'Undo' }).click();

  await expect(pill(dialog)).toContainText('Open');
  await expect(snackbar(dialog)).toHaveCount(0);
  expect(state.posted.map((p) => p.path)).toEqual(['close', 'reopen']);
});

test('the snackbar stays until dismissed, and the Closed pill still offers Reopen', async ({
  page,
}) => {
  const { dialog, state } = await start(page);
  await choose(dialog, 'Close issue');
  await snackbar(dialog).getByRole('button', { name: 'Dismiss' }).click();

  await expect(snackbar(dialog)).toHaveCount(0);
  await expect(pill(dialog)).toBeFocused();
  await choose(dialog, 'Reopen issue');
  await expect(pill(dialog)).toContainText('Open');
  expect(state.posted.map((p) => p.path)).toEqual(['close', 'reopen']);
});

test('Close with a comment posts the comment, then closes', async ({
  page,
}) => {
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
  expect(state.posted).toEqual([
    {
      path: 'comment',
      body: {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 7,
        body: 'Fixed in the last release.',
      },
    },
    {
      path: 'close',
      body: {
        forge: 'github',
        fullName: 'alrayyes/forge-dashboard',
        number: 7,
      },
    },
  ]);
});

test('a blank comment cannot be sent', async ({ page }) => {
  const { dialog, state } = await start(page);
  await choose(dialog, 'Close with a comment');
  await dialog.getByRole('textbox', { name: 'Comment' }).fill('   ');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();

  await expect(dialog.locator('.details-feedback')).toContainText(
    'Write a comment first',
  );
  expect(state.posted).toEqual([]);
});

test('Escape in the comment field closes the field, not the dialog', async ({
  page,
}) => {
  const { dialog } = await start(page);
  await choose(dialog, 'Close with a comment');
  await page.keyboard.press('Escape');

  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Comment' })).toHaveCount(0);
});

test('a comment that posted but a close that failed says which half happened and retries only the close', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {
    close: [
      {
        status: 502,
        body: actionError({ code: 'forge_error', message: 'Bad gateway.' }),
      },
    ],
  });
  await choose(dialog, 'Close with a comment');
  await dialog.getByRole('textbox', { name: 'Comment' }).fill('Done.');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();

  await expect(dialog.locator('.details-feedback')).toContainText(
    'Your comment was posted. The issue is still open.',
  );
  const retry = footer(dialog).getByRole('button', { name: 'Retry close' });
  await expect(retry).toBeVisible();
  await expect(
    footer(dialog).getByRole('button', { name: 'Retry comment' }),
  ).toHaveCount(0);
  await retry.click();

  await expect(pill(dialog)).toContainText('Closed');
  expect(state.posted.map((p) => p.path)).toEqual([
    'comment',
    'close',
    'close',
  ]);
});

test('a comment that failed posts nothing and retries the comment', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {
    comment: [
      {
        status: 502,
        body: actionError({ code: 'forge_error', message: 'Bad gateway.' }),
      },
    ],
  });
  await choose(dialog, 'Close with a comment');
  await dialog.getByRole('textbox', { name: 'Comment' }).fill('Done.');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();

  await expect(dialog.locator('.details-feedback')).toContainText(
    'Your comment was not posted. The issue is still open.',
  );
  await footer(dialog).getByRole('button', { name: 'Retry comment' }).click();

  await expect(pill(dialog)).toContainText('Closed');
  expect(state.posted.map((p) => p.path)).toEqual([
    'comment',
    'comment',
    'close',
  ]);
});

test('a refused permission takes the menu away and prints the reason', async ({
  page,
}) => {
  const reason =
    'Changing an issue needs write access to issues: give the token Issues (Read and write).';
  const { dialog } = await start(page, {
    close: [
      {
        status: 403,
        body: actionError({ code: 'permission', message: reason }),
      },
    ],
  });
  await choose(dialog, 'Close issue');

  await expect(footer(dialog)).toContainText(reason);
  await expect(pill(dialog)).toHaveCount(0);
  await expect(dialog.locator('.details-state')).toContainText('Open');
});

test('a spent rate limit takes the menu away and gives the reset time', async ({
  page,
}) => {
  const { dialog } = await start(page, {
    close: [
      {
        status: 429,
        body: actionError({
          code: 'rate_limited',
          message: 'Limit reached.',
          resetsAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      },
    ],
  });
  await choose(dialog, 'Close issue');

  await expect(footer(dialog)).toContainText('rate limit');
  await expect(pill(dialog)).toHaveCount(0);
});

test('an unreachable forge offers no menu, with the reason', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {}, { reachable: false });

  await expect(footer(dialog)).toContainText("can't be reached");
  await expect(pill(dialog)).toHaveCount(0);
  expect(state.posted).toEqual([]);
});

test('a refused Undo says why in the snackbar and the menu still offers Reopen', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {
    reopen: [
      {
        status: 502,
        body: actionError({ code: 'forge_error', message: 'Bad gateway.' }),
      },
    ],
  });
  await choose(dialog, 'Close issue');
  await snackbar(dialog).getByRole('button', { name: 'Undo' }).click();

  await expect(snackbar(dialog)).toContainText("Couldn't reopen #7: ");
  await expect(pill(dialog)).toContainText('Closed');
  await choose(dialog, 'Reopen issue');
  await expect(pill(dialog)).toContainText('Open');
  expect(state.posted.map((p) => p.path)).toEqual([
    'close',
    'reopen',
    'reopen',
  ]);
});

test('the pill and Undo are 44px on a phone, and nothing runs off the side', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { dialog } = await start(page);
  const tall = async (target: ReturnType<Page['locator']>) =>
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);

  await tall(pill(dialog));
  await pill(dialog).click();
  for (const item of await dialog.getByRole('menuitem').all()) {
    await tall(item);
    const box = await item.boundingBox();
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
  }
  await page.keyboard.press('Escape');
  await choose(dialog, 'Close issue');
  await tall(snackbar(dialog).getByRole('button', { name: 'Undo' }));
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(0);
});

test('a comment dropped after a half-done close is not reused for the next one', async ({
  page,
}) => {
  const { dialog, state } = await start(page, {
    close: [
      {
        status: 502,
        body: actionError({ code: 'forge_error', message: 'Bad gateway.' }),
      },
    ],
  });
  await choose(dialog, 'Close with a comment');
  await dialog.getByRole('textbox', { name: 'Comment' }).fill('First.');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();
  await expect(
    footer(dialog).getByRole('button', { name: 'Retry close' }),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await choose(dialog, 'Close with a comment');
  await dialog.getByRole('textbox', { name: 'Comment' }).fill('Second.');
  await dialog.getByRole('button', { name: 'Comment and close' }).click();

  await expect(pill(dialog)).toContainText('Closed');
  expect(
    state.posted.filter((p) => p.path === 'comment').map((p) => p.body.body),
  ).toEqual(['First.', 'Second.']);
});

// One test per theme and width, not one test for all four: the journey is about
// 20 axe scans, and four of them in one test spend the 30 s budget together, so
// on a slow shard the last (dark 390 px) times out wherever it happens to be
// (#7452). Each now has the whole budget to itself.
for (const scheme of ['light', 'dark'] as const) {
  for (const width of [1280, 390]) {
    test(`has no axe violations in the footer, the comment field and the closed state in ${scheme} at ${width}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });

      await page.emulateMedia({ colorScheme: scheme });

      const { dialog } = await start(page);

      await expectNoViolations(page);

      await pill(dialog).click();

      await expectNoViolations(page);

      await dialog
        .getByRole('menuitem', { name: 'Close with a comment' })
        .click();

      await expect(
        dialog.getByRole('textbox', { name: 'Comment' }),
      ).toBeVisible();

      await expectNoViolations(page);

      await dialog.getByRole('textbox', { name: 'Comment' }).fill('Done.');

      await dialog.getByRole('button', { name: 'Comment and close' }).click();

      await expect(snackbar(dialog)).toBeVisible();

      await expectNoViolations(page);

      await pill(dialog).click();
      await expect(
        dialog.getByRole('menuitem', { name: 'Reopen issue' }),
      ).toBeVisible();

      await expectNoViolations(page);
    });
  }
}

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
